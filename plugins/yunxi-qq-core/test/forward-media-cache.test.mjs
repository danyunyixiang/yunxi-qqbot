import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  clearInboundImageL1Cache,
  loadInboundImages,
  normalizeQqUrlForCacheKey,
} from '../src/attachments.js'
import { expandForwardsDetailed } from '../src/forward.js'
import { GroupRingBuffer } from '../src/group-ring.js'
import { createInbound } from '../src/inbound.js'
import { readMessage, sanitizeForwardId } from '../src/onebot/segment.js'
import { SessionManager } from '../src/session.js'
import { CORE_TOOL_NAMES, registerCoreTools } from '../src/tools.js'

function makePng(markerByte) {
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex'),
    Buffer.from([0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, markerByte, 0x01, 0x02, 0x03]),
    Buffer.from('0000000049454e44ae426082', 'hex'),
  ])
}

function makeTempDir(prefix = 'yunxi-qq-fwd-cache-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

function makeFakeFetch(bytesOrMap, callLog = []) {
  return async (url) => {
    const urlStr = String(url)
    callLog.push(urlStr)
    const buf =
      typeof bytesOrMap === 'function'
        ? bytesOrMap(urlStr)
        : Buffer.isBuffer(bytesOrMap)
          ? bytesOrMap
          : bytesOrMap[urlStr]
    if (!buf) {
      return { ok: false, status: 404, headers: { get: () => '0' }, async arrayBuffer() { return Buffer.alloc(0) } }
    }
    return {
      ok: true,
      status: 200,
      headers: { get: () => String(buf.length) },
      async arrayBuffer() {
        return buf
      },
    }
  }
}

test('segment.js preserves inline forward content, resId, relaxed sanitizeForwardId, and imageItems fileUnique', () => {
  const inlineChild = [{ type: 'node', data: { user_id: '10001', nickname: 'Alice', content: 'hi' } }]
  const decoded = readMessage([
    { type: 'image', data: { url: 'https://gchat.qpic.cn/a.png?rkey=111', file_unique: 'uniq_abc' } },
    { type: 'forward', data: { id: '749991', res_id: 'res$abc%2B~1', content: inlineChild } },
  ])

  assert.deepEqual(decoded.images, ['https://gchat.qpic.cn/a.png?rkey=111'])
  assert.deepEqual(decoded.imageItems, [{ url: 'https://gchat.qpic.cn/a.png?rkey=111', fileUnique: 'uniq_abc' }])
  assert.equal(decoded.forwards.length, 1)
  assert.equal(decoded.forwards[0].id, '749991')
  assert.equal(decoded.forwards[0].resId, 'res$abc%2B~1')
  assert.deepEqual(decoded.forwards[0].content, inlineChild)

  assert.equal(sanitizeForwardId('res$abc%2B~1!'), 'res$abc%2B~1!')
  assert.equal(sanitizeForwardId('bad space id'), '')
  assert.equal(sanitizeForwardId('bad"quote'), '')
})

test('forward.js consumes inline nested content with ZERO RPC, supports OB11 node & raw_message, labels self, fixes nested charCount, warns on RPC error', async () => {
  const rpcCalls = []
  const warnLogs = []

  const adapter = {
    async getForwardMessage(id) {
      rpcCalls.push(id)
      if (id === 'primary-fail') {
        throw new Error('primary failed')
      }
      if (id === 'fallback-res-id') {
        return {
          messages: [
            {
              type: 'node',
              data: {
                uin: '90001',
                name: '云汐',
                content: [{ type: 'text', data: { text: '这是我自己发的' } }],
              },
            },
            {
              type: 'node',
              data: {
                user_id: '90001',
                content: [{ type: 'text', data: { text: '无昵称自己' } }],
              },
            },
            {
              sender: { user_id: 10002, nickname: '小王' },
              message: [],
              raw_message: 'raw_message 兜底文本',
            },
          ],
        }
      }
      if (id === 'always-fail') {
        throw new Error('NapCat boom')
      }
      throw new Error(`Unexpected RPC for ${id}`)
    },
  }

  // 1) Inline nested content (NapCat 4.18.42 pattern): ZERO get_forward_msg RPC!
  const inlineForward = {
    id: 'outer-1',
    resId: '',
    content: [
      {
        sender: { user_id: 10001, nickname: '小红' },
        message: [
          { type: 'text', data: { text: '看图 ' } },
          { type: 'image', data: { url: 'https://gchat.qpic.cn/pic1.png', file_unique: 'u1' } },
          { type: 'text', data: { text: ' 和 ' } },
          { type: 'image', data: { url: 'https://gchat.qpic.cn/pic2.png', file_unique: 'u2' } },
        ],
      },
      {
        sender: { user_id: 10002, nickname: '小王' },
        message: [
          {
            type: 'forward',
            data: {
              id: 'inner-napcat-id-would-throw',
              content: [
                {
                  sender: { user_id: 10003, nickname: '小李' },
                  message: [{ type: 'text', data: { text: '嵌套内层消息' } }],
                },
              ],
            },
          },
        ],
      },
    ],
  }

  const inlineRes = await expandForwardsDetailed(adapter, [inlineForward], {
    maxDepth: 2,
    maxMessages: 25,
    maxChars: 4000,
    selfId: '90001',
    selfName: '云汐',
    logger: { warn: (m) => warnLogs.push(m) },
  })
  assert.equal(rpcCalls.length, 0, 'Inline content MUST NOT call get_forward_msg RPC')
  assert.match(inlineRes.text, /小红：看图 \[图片#f1\] 和 \[图片#f2\]/)
  assert.match(inlineRes.text, /  小李：嵌套内层消息/)
  assert.equal(inlineRes.images.length, 2)
  assert.deepEqual(
    inlineRes.images.map((i) => ({ id: i.id, url: i.url, fileUnique: i.fileUnique, sender: i.sender })),
    [
      { id: 'f1', url: 'https://gchat.qpic.cn/pic1.png', fileUnique: 'u1', sender: '小红' },
      { id: 'f2', url: 'https://gchat.qpic.cn/pic2.png', fileUnique: 'u2', sender: '小红' },
    ],
  )

  // 2) Fallback from failed id to resId + OB11 node format + self identity + raw_message fallback
  const fallbackRes = await expandForwardsDetailed(
    adapter,
    [{ id: 'primary-fail', resId: 'fallback-res-id', content: null }],
    { selfId: '90001', selfName: '云汐', logger: { warn: (m) => warnLogs.push(m) } },
  )
  assert.deepEqual(rpcCalls, ['primary-fail', 'fallback-res-id'])
  assert.match(fallbackRes.text, /我自己\(云汐\)：这是我自己发的/)
  assert.match(fallbackRes.text, /我自己：无昵称自己/)
  assert.match(fallbackRes.text, /小王：raw_message 兜底文本/)

  // 3) RPC error logs via logger.warn
  const errRes = await expandForwardsDetailed(
    adapter,
    [{ id: 'always-fail', resId: '', content: null }],
    { logger: { warn: (m) => warnLogs.push(m) } },
  )
  assert.match(errRes.text, /\[合并转发·展开失败\]/)
  assert.ok(warnLogs.some((m) => /NapCat boom/.test(m)), 'RPC failure must be logged at warn level')

  // 4) Nested charCount MUST NOT be double-counted!
  // Create nested child line of 70 chars with maxChars=120 -> if double-counted (70*2=140 > 120), it would truncate!
  const charTestFwd = {
    id: 'char-root',
    content: [
      {
        sender: { nickname: 'A' },
        message: [
          {
            type: 'forward',
            data: {
              id: 'char-inner',
              content: [
                { sender: { nickname: 'B' }, message: [{ type: 'text', data: { text: 'x'.repeat(70) } }] },
              ],
            },
          },
        ],
      },
    ],
  }
  const charRes = await expandForwardsDetailed(adapter, [charTestFwd], {
    maxDepth: 2,
    maxMessages: 25,
    maxChars: 120,
  })
  assert.equal(charRes.truncated, false, 'Nested charCount must not double-count and falsely truncate')
  assert.match(charRes.text, new RegExp('x'.repeat(70)))
})

test('inbound.js: group reply-to-forward expands only when triggered, logs to chatlog, zero pre-download, slash commands pass noBubbleSplit:true', async () => {
  const dir = makeTempDir()
  try {
    const followups = []
    const sentCalls = []
    const rpcForwardCalls = []
    const fetchCalls = []

    const fakeAgent = {
      status: 'idle',
      session: { header: { id: 'fwd-sess-1' } },
      followup(msg) {
        followups.push(msg)
      },
      inject() {},
      async whenIdle() {},
    }

    const agents = {
      async create() {
        return { agent: fakeAgent, dispose() {} }
      },
      async resume() {
        throw new Error('not found')
      },
    }

    const config = {
      selfId: '90001',
      workspaceRoot: join(dir, 'workspace'),
      stateDir: join(dir, 'state'),
      imageCacheDir: join(dir, 'cache', 'inbound'),
      isolateByPeer: true,
      ownerIds: ['10001'],
      requireMention: true,
      replyToPrivate: true,
      privateMode: 'allowlist',
      privateAllow: ['10001'],
      groupMode: 'allowlist',
      groupAllow: ['20001'],
      mergeWindowMs: 0,
      chatLog: true,
      maxPrivateInboundImages: 200,
      maxGroupInboundImages: 80,
    }

    const manager = new SessionManager({ agents, selfId: '90001', config })
    const adapter = {
      connected: true,
      async getMessage(id) {
        if (Number(id) === 700) {
          return {
            sender: { user_id: 10002, nickname: '小王' },
            message: [
              {
                type: 'forward',
                data: {
                  id: 'quoted-fwd-700',
                  content: [
                    {
                      sender: { user_id: 10003, nickname: '小张' },
                      message: [
                        { type: 'text', data: { text: '长文本'.repeat(45) + ' ' } },
                        { type: 'image', data: { url: 'https://gchat.qpic.cn/fwd-pic-1.png', file_unique: 'fu_fwd_1' } },
                      ],
                    },
                  ],
                },
              },
            ],
          }
        }
        return null
      },
      async getForwardMessage(id) {
        rpcForwardCalls.push(id)
        return {
          messages: [
            { sender: { user_id: 10001, nickname: '主人' }, message: [{ type: 'text', data: { text: '私聊转发内容' } }] },
          ],
        }
      },
      async setInputStatus() {},
    }

    const sender = {
      async sendText(target, text, opts) {
        sentCalls.push({ target, text, opts })
        return { ok: true, messageId: 1 }
      },
    }
    const groupRing = new GroupRingBuffer()
    const inbound = createInbound({
      config,
      manager,
      adapter,
      sender,
      groupRing,
      fetchImpl: makeFakeFetch(makePng(1), fetchCalls),
      logger: { info() {}, warn() {}, debug() {} },
    })

    // 1) Un-triggered group forward -> stays [合并转发] in ring buffer, ZERO RPC!
    await inbound.onEvent({
      post_type: 'message',
      message_type: 'group',
      group_id: 20001,
      user_id: 10002,
      message_id: 700,
      sender: { nickname: '小王', user_id: 10002 },
      message: [{ type: 'forward', data: { id: 'untriggered-fwd' } }],
    })
    assert.equal(rpcForwardCalls.length, 0)
    assert.equal(followups.length, 0)

    // 2) Triggered group reply-to-forward -> expands without 120-char truncation, ZERO image downloads!
    await inbound.onEvent({
      post_type: 'message',
      message_type: 'group',
      group_id: 20001,
      user_id: 10001,
      message_id: 701,
      sender: { nickname: '主人', user_id: 10001 },
      message: [
        { type: 'reply', data: { id: '700' } },
        { type: 'at', data: { qq: '90001' } },
        { type: 'text', data: { text: ' 帮我看下这个转发' } },
      ],
    })
    await new Promise((r) => setTimeout(r, 30))

    assert.equal(fetchCalls.length, 0, 'Forward inner images MUST NOT be pre-downloaded')
    assert.equal(followups.length, 1)
    const userText = followups[0].content.map((b) => b.text).join('\n')
    assert.match(userText, /\[引用 小王\(10002\) 的合并转发\]/)
    assert.match(userText, new RegExp('长文本'.repeat(45)), 'Quoted forward MUST NOT be truncated to 120 chars')
    assert.match(userText, /\[图片#f1\]/)
    assert.match(userText, /qq_view_image/)

    const groupRecord = manager.findByPeer('group', '20001')
    assert.equal(groupRecord.forwardImages.size, 1)
    assert.equal(groupRecord.forwardImages.get('f1').url, 'https://gchat.qpic.cn/fwd-pic-1.png')
    assert.equal(groupRecord.turnViewedForwardImages, 0)

    // Verify daily chatlog contains expanded quoted forward content
    const groupLogDir = join(dir, 'workspace', '群_20001', '聊天记录')
    const logFile = readdirSync(groupLogDir)[0]
    const logContent = readFileSync(join(groupLogDir, logFile), 'utf8')
    assert.match(logContent, /\[引用合并转发\]/)
    assert.match(logContent, /\[图片#f1\]/)

    // 3) Private direct forward -> removes duplicate [合并转发]\n[合并转发内容] header!
    await inbound.onEvent({
      post_type: 'message',
      message_type: 'private',
      user_id: 10001,
      message_id: 702,
      sender: { nickname: '主人', user_id: 10001 },
      message: [{ type: 'forward', data: { id: 'priv-fwd-1' } }],
    })
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(followups.length, 2)
    const privText = followups[1].content.map((b) => b.text).join('\n')
    assert.doesNotMatch(privText, /\[合并转发\]\s*\n\s*\[合并转发内容\]/, 'Duplicate header must be removed')
    assert.match(privText, /\[合并转发内容\]\n主人：私聊转发内容/)

    // 4) Slash command -> passes { noBubbleSplit: true }
    sentCalls.length = 0
    await inbound.onEvent({
      post_type: 'message',
      message_type: 'private',
      user_id: 10001,
      message_id: 703,
      sender: { nickname: '主人', user_id: 10001 },
      message: '/help',
    })
    assert.equal(sentCalls.length, 1)
    assert.equal(sentCalls[0].opts.noBubbleSplit, true)

    manager.stop()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('tools.js qq_view_image: enforces 3/turn hard cap, session isolation, rejects arbitrary URL/path, renders multimodal blocks', async () => {
  const dir = makeTempDir()
  try {
    assert.ok(CORE_TOOL_NAMES.includes('qq_view_image'))
    assert.equal(CORE_TOOL_NAMES.length, 8)

    const registered = new Map()
    const ctx = {
      get: (name) =>
        name === 'tools'
          ? {
              register(tool) {
                registered.set(tool.name, tool)
                return () => registered.delete(tool.name)
              },
            }
          : null,
    }

    const recordA = {
      scope: 'private',
      peerId: '10001',
      label: '私聊 10001',
      turnViewedForwardImages: 0,
      forwardImages: new Map([
        ['f1', { id: 'f1', url: 'https://gchat.qpic.cn/img1.png', fileUnique: 'fu1', sender: 'A' }],
        ['f2', { id: 'f2', url: 'https://gchat.qpic.cn/img2.png', fileUnique: 'fu2', sender: 'B' }],
        ['f3', { id: 'f3', url: 'https://gchat.qpic.cn/img3.png', fileUnique: 'fu3', sender: 'C' }],
        ['f4', { id: 'f4', url: 'https://gchat.qpic.cn/img4.png', fileUnique: 'fu4', sender: 'D' }],
      ]),
    }
    const recordB = {
      scope: 'group',
      peerId: '20001',
      label: '群 20001',
      turnViewedForwardImages: 0,
      forwardImages: new Map(),
    }

    const manager = {
      getActiveRecord(exec) {
        return exec?.which === 'B' ? recordB : recordA
      },
    }
    const fetchCalls = []
    const store = {
      async saveImages(inputs) {
        return inputs.map((inp, i) => ({ id: `att-${i}`, mediaType: inp.mediaType }))
      },
    }

    registerCoreTools(ctx, {
      manager,
      sender: {},
      schedules: {},
      config: { imageCacheDir: join(dir, 'cache', 'inbound'), maxPrivateInboundImages: 200, maxGroupInboundImages: 80 },
      getAttachments: () => store,
      fetchImpl: makeFakeFetch(
        {
          'https://gchat.qpic.cn/img1.png': makePng(1),
          'https://gchat.qpic.cn/img2.png': makePng(2),
          'https://gchat.qpic.cn/img3.png': makePng(3),
          'https://gchat.qpic.cn/img4.png': makePng(4),
        },
        fetchCalls,
      ),
      logger: { info() {}, warn() {}, debug() {} },
    })

    const viewTool = registered.get('qq_view_image')
    assert.ok(viewTool)

    // 1) Cross-session isolation: session B cannot view session A's f1
    const crossRes = await viewTool.execute({ ids: ['f1'] }, { which: 'B' })
    assert.equal(crossRes.ok, false)
    assert.equal(crossRes.imageBlocks.length, 0)
    assert.equal(fetchCalls.length, 0)

    // 2) Rejects arbitrary URL & local path
    const arbitraryRes = await viewTool.execute(
      { ids: ['https://gchat.qpic.cn/img1.png', 'C:\\Windows\\win.ini'] },
      { which: 'A' },
    )
    assert.equal(arbitraryRes.ok, false)
    assert.equal(fetchCalls.length, 0)

    // 3) First call loads 2 images (f1, f2)
    const r1 = await viewTool.execute({ ids: ['f1', 'f2'] }, { which: 'A' })
    assert.equal(r1.ok, true)
    assert.deepEqual(r1.viewedIds, ['f1', 'f2'])
    assert.equal(r1.remainingQuota, 1)
    assert.equal(r1.imageBlocks.length, 2)
    const rendered = viewTool.output.render({ ids: ['f1', 'f2'] }, r1)
    assert.equal(rendered[0].type, 'text')
    assert.equal(rendered[1].type, 'image')
    assert.equal(rendered[2].type, 'image')

    // 4) Second call in same turn asks for [f3, f4] -> only loads f3 (cap 3!), skips f4
    const r2 = await viewTool.execute({ ids: ['f3', 'f4'] }, { which: 'A' })
    assert.equal(r2.ok, true)
    assert.deepEqual(r2.viewedIds, ['f3'])
    assert.equal(r2.remainingQuota, 0)
    assert.ok(r2.skipped.includes('f4'))
    assert.match(r2.summary, /上限/)

    // 5) Third call in same turn -> blocked completely at cap 3!
    const r3 = await viewTool.execute({ ids: ['f4'] }, { which: 'A' })
    assert.equal(r3.ok, false)
    assert.equal(r3.imageBlocks.length, 0)
    assert.match(r3.summary, /上限/)
    assert.equal(fetchCalls.length, 3, 'f4 must never be downloaded once cap is reached')

    // Verify cached under per-session subdir 私聊_10001
    const privFiles = readdirSync(join(dir, 'cache', 'inbound', '私聊_10001'))
    assert.equal(privFiles.length, 3)

    // 6) Backward compatibility: registerCoreTools works with omitted config & getAttachments
    const legacyRegistered = new Map()
    registerCoreTools(
      { get: () => ({ register: (t) => { legacyRegistered.set(t.name, t); return () => {} } }) },
      { manager, sender: {}, schedules: {} },
    )
    assert.equal(legacyRegistered.size, 8)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('tools.js qq_view_image: parallel Promise.all 2+2 calls enforce <=3 cap (no TOCTOU race) and refund failed loads', async () => {
  const dir = makeTempDir()
  try {
    const registered = new Map()
    const ctx = {
      get: (name) =>
        name === 'tools'
          ? {
              register(tool) {
                registered.set(tool.name, tool)
                return () => registered.delete(tool.name)
              },
            }
          : null,
    }

    const record = {
      scope: 'private',
      peerId: '10009',
      label: '私聊 10009',
      turnViewedForwardImages: 0,
      forwardImages: new Map([
        ['f1', { id: 'f1', url: 'https://gchat.qpic.cn/par1.png', fileUnique: 'pfu1', sender: 'A' }],
        ['f2', { id: 'f2', url: 'https://gchat.qpic.cn/par2.png', fileUnique: 'pfu2', sender: 'B' }],
        ['f3', { id: 'f3', url: 'https://gchat.qpic.cn/par3.png', fileUnique: 'pfu3', sender: 'C' }],
        ['f4', { id: 'f4', url: 'https://gchat.qpic.cn/par4.png', fileUnique: 'pfu4', sender: 'D' }],
        ['f_fail', { id: 'f_fail', url: 'https://gchat.qpic.cn/missing404.png', fileUnique: 'pfu_fail', sender: 'E' }],
      ]),
    }
    const manager = { getActiveRecord: () => record }
    const store = {
      async saveImages(inputs) {
        return inputs.map((inp, i) => ({ id: `par-att-${i}`, mediaType: inp.mediaType }))
      },
    }
    const fetchCalls = []
    const delayedFetch = async (url) => {
      const urlStr = String(url)
      fetchCalls.push(urlStr)
      await new Promise((r) => setTimeout(r, 20))
      const map = {
        'https://gchat.qpic.cn/par1.png': makePng(11),
        'https://gchat.qpic.cn/par2.png': makePng(12),
        'https://gchat.qpic.cn/par3.png': makePng(13),
        'https://gchat.qpic.cn/par4.png': makePng(14),
      }
      const buf = map[urlStr]
      if (!buf) {
        return { ok: false, status: 404, headers: { get: () => '0' }, async arrayBuffer() { return Buffer.alloc(0) } }
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => String(buf.length) },
        async arrayBuffer() {
          return buf
        },
      }
    }

    registerCoreTools(ctx, {
      manager,
      sender: {},
      schedules: {},
      config: { imageCacheDir: join(dir, 'cache', 'inbound') },
      getAttachments: () => store,
      fetchImpl: delayedFetch,
      logger: { info() {}, warn() {}, debug() {} },
    })

    const viewTool = registered.get('qq_view_image')

    // 1) Parallel 2+2 calls in the same turn -> total loaded MUST be <= 3, final counter MUST be 3, f4 skipped!
    const [p1, p2] = await Promise.all([
      viewTool.execute({ ids: ['f1', 'f2'] }, {}),
      viewTool.execute({ ids: ['f3', 'f4'] }, {}),
    ])
    assert.equal(p1.ok, true)
    assert.equal(p2.ok, true)
    assert.deepEqual(p1.viewedIds, ['f1', 'f2'])
    assert.deepEqual(p2.viewedIds, ['f3'])
    assert.ok(p2.skipped.includes('f4'))
    assert.equal(p1.imageBlocks.length + p2.imageBlocks.length, 3)
    assert.equal(record.turnViewedForwardImages, 3)
    assert.equal(fetchCalls.length, 3, 'f4 must NOT be fetched under parallel 2+2 calls')

    // 2) Reset turn and test partial failure refunds failed slot (not charged against cap!)
    record.turnViewedForwardImages = 0
    const failRes = await viewTool.execute({ ids: ['f1', 'f_fail'] }, {})
    assert.equal(failRes.ok, true)
    assert.deepEqual(failRes.viewedIds, ['f1'])
    assert.ok(failRes.skipped.includes('f_fail'))
    assert.equal(record.turnViewedForwardImages, 1, 'Failed image load must refund its reserved quota slot')
    assert.equal(failRes.remainingQuota, 2)

    // 3) Store throwing mid-call refunds ALL reserved slots
    const throwingStore = {
      async saveImages() {
        throw new Error('store unavailable')
      },
    }
    const reg2 = new Map()
    registerCoreTools(
      { get: () => ({ register: (t) => { reg2.set(t.name, t); return () => {} } }) },
      {
        manager,
        sender: {},
        schedules: {},
        config: { imageCacheDir: join(dir, 'cache', 'inbound') },
        getAttachments: () => throwingStore,
        fetchImpl: delayedFetch,
        logger: { info() {}, warn() {}, debug() {} },
      },
    )
    record.turnViewedForwardImages = 0
    const storeFailRes = await reg2.get('qq_view_image').execute({ ids: ['f1', 'f2'] }, {})
    assert.equal(storeFailRes.ok, false)
    assert.equal(record.turnViewedForwardImages, 0, 'Store failure must refund all reserved slots')
    assert.equal(storeFailRes.remainingQuota, 3)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('attachments.js: per-session subdirs, L1 LRU skips HTTP & refreshes mtime, L2 SHA-256 dedup, independent LRU pruning', async () => {
  const dir = makeTempDir()
  clearInboundImageL1Cache()
  try {
    const cacheDir = join(dir, 'cache', 'inbound')
    const pngA = makePng(0x10)
    const pngB = makePng(0x20)
    const pngC = makePng(0x30)
    const fetchCalls = []

    assert.equal(
      normalizeQqUrlForCacheKey('https://multimedia.nt.qq.com.cn/download?appid=1406&rkey=OLD_RKEY&spec=0'),
      normalizeQqUrlForCacheKey('https://multimedia.nt.qq.com.cn/download?spec=0&rkey=NEW_RKEY&appid=1406'),
    )

    // 1) First download saves to cache/inbound/私聊_10001/qq-<16hex>.png
    const res1 = await loadInboundImages(
      [{ url: 'https://multimedia.nt.qq.com.cn/download?appid=1406&rkey=AAA', fileUnique: 'fu_A' }],
      {
        cacheDir,
        peerSubdir: '私聊_10001',
        maxCacheFiles: 2,
        fetchImpl: makeFakeFetch(pngA, fetchCalls),
      },
    )
    assert.equal(fetchCalls.length, 1)
    assert.equal(res1.cachedPaths.length, 1)
    const fileA = res1.cachedPaths[0]
    assert.match(fileA, /私聊_10001[\\/]qq-[a-f0-9]{16}\.png$/)

    // Backdate fileA mtime to verify L1 hit refreshes mtime via utimes!
    const oldTime = new Date(Date.now() - 120_000)
    utimesSync(fileA, oldTime, oldTime)
    const mtimeBeforeL1 = statSync(fileA).mtimeMs

    // 2) Second load with rotated rkey + same fileUnique -> L1 hit, ZERO HTTP download, mtime refreshed!
    const res2 = await loadInboundImages(
      [{ url: 'https://multimedia.nt.qq.com.cn/download?appid=1406&rkey=BBB', fileUnique: 'fu_A' }],
      {
        cacheDir,
        peerSubdir: '私聊_10001',
        maxCacheFiles: 2,
        fetchImpl: makeFakeFetch(pngA, fetchCalls),
      },
    )
    assert.equal(fetchCalls.length, 1, 'L1 hit MUST skip QQ CDN HTTP download')
    assert.equal(res2.cachedPaths[0], fileA)
    assert.ok(statSync(fileA).mtimeMs > mtimeBeforeL1, 'L1 hit MUST refresh mtime via utimes')

    // 3) SSRF guard still rejects untrusted URL even when spoofing cached fileUnique!
    const ssrfRes = await loadInboundImages(
      [{ url: 'http://127.0.0.1/evil.png', fileUnique: 'fu_A' }],
      {
        cacheDir,
        peerSubdir: '私聊_10001',
        maxCacheFiles: 2,
        fetchImpl: makeFakeFetch(pngA, fetchCalls),
      },
    )
    assert.equal(ssrfRes.cachedPaths.length, 0)
    assert.match(ssrfRes.errors[0], /SSRF/)

    // 4) Clear L1 cache & re-fetch same bytes via different URL -> L2 SHA-256 disk dedup (no 2nd file, mtime refreshed!)
    clearInboundImageL1Cache()
    utimesSync(fileA, oldTime, oldTime)
    const mtimeBeforeL2 = statSync(fileA).mtimeMs
    const res3 = await loadInboundImages(
      [{ url: 'https://gchat.qpic.cn/different-url-same-bytes.png', fileUnique: 'fu_A_other' }],
      {
        cacheDir,
        peerSubdir: '私聊_10001',
        maxCacheFiles: 2,
        fetchImpl: makeFakeFetch(pngA, fetchCalls),
      },
    )
    assert.equal(fetchCalls.length, 2)
    assert.equal(res3.cachedPaths[0], fileA)
    assert.equal(readdirSync(join(cacheDir, '私聊_10001')).length, 1, 'L2 SHA-256 must not write duplicate file')
    assert.ok(statSync(fileA).mtimeMs > mtimeBeforeL2, 'L2 hit MUST refresh mtime via utimes')

    // 5) Independent per-session LRU pruning:
    // Put pngB into 私聊_10001 (now 2 files: A newer, B older) and pngA into 群_20001
    const resB = await loadInboundImages(['https://gchat.qpic.cn/b.png'], {
      cacheDir,
      peerSubdir: '私聊_10001',
      maxCacheFiles: 2,
      fetchImpl: makeFakeFetch(pngB, fetchCalls),
    })
    const fileB = resB.cachedPaths[0]
    // Make fileB oldest, fileA newer
    const tOldest = new Date(Date.now() - 300_000)
    const tMiddle = new Date(Date.now() - 60_000)
    utimesSync(fileB, tOldest, tOldest)
    utimesSync(fileA, tMiddle, tMiddle)

    // Add an image to 群_20001 (independent dir)
    await loadInboundImages(['https://gchat.qpic.cn/group1.png'], {
      cacheDir,
      peerSubdir: '群_20001',
      maxCacheFiles: 1,
      fetchImpl: makeFakeFetch(pngA, fetchCalls),
    })
    assert.equal(readdirSync(join(cacheDir, '群_20001')).length, 1)

    // Add pngC to 私聊_10001 with maxCacheFiles=2 -> MUST prune oldest (fileB), keeping fileA & fileC, leaving 群_20001 untouched!
    await loadInboundImages(['https://gchat.qpic.cn/c.png'], {
      cacheDir,
      peerSubdir: '私聊_10001',
      maxCacheFiles: 2,
      fetchImpl: makeFakeFetch(pngC, fetchCalls),
    })
    const privAfter = readdirSync(join(cacheDir, '私聊_10001'))
    assert.equal(privAfter.length, 2)
    assert.equal(privAfter.some((f) => fileB.endsWith(f)), false, 'Oldest fileB should be pruned')
    assert.equal(privAfter.some((f) => fileA.endsWith(f)), true, 'Recently touched fileA should survive LRU prune')
    assert.equal(readdirSync(join(cacheDir, '群_20001')).length, 1, 'Other session cache dir must be unaffected')
  } finally {
    clearInboundImageL1Cache()
    rmSync(dir, { recursive: true, force: true })
  }
})
