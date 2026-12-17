import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { isTrustedQqImageUrl, loadInboundImages } from '../src/attachments.js'
import { expandForwards } from '../src/forward.js'
import { GroupRingBuffer } from '../src/group-ring.js'
import { createInbound, parseSlashCommand } from '../src/inbound.js'
import { createSender } from '../src/outbound.js'
import { SessionManager } from '../src/session.js'

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
)

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'yunxi-qq-core-in-'))
}

test('SSRF guard allows trusted QQ CDNs and blocks private IPs, non-http(s), arbitrary hosts, ports, credentials', () => {
  const allowed = [
    'https://multimedia.nt.qq.com.cn/download?appid=1406',
    'https://gchat.qpic.cn/gchatpic_new/12345/pic.png',
    'https://c2cpicdw.qpic.cn/offpic_new/123/pic.jpg',
    'https://p.qpic.cn/pic.webp',
    'https://qpic.cn/pic.png',
    'https://qlogo.cn/avatar.jpg',
  ]
  for (const url of allowed) {
    assert.equal(isTrustedQqImageUrl(url).ok, true, `Expected allowed: ${url}`)
  }

  const blocked = [
    'http://127.0.0.1/secret.png',
    'http://localhost/secret.png',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/secret.png',
    'http://10.0.0.1/internal.png',
    'http://192.168.1.1/admin.png',
    'file:///C:/Windows/win.ini',
    'ftp://gchat.qpic.cn/a.png',
    'https://evil.example.com/pic.png',
    'https://evilqpic.cn/pic.png',
    'https://gchat.qpic.cn:8443/pic.png',
    'https://user:pass@gchat.qpic.cn/pic.png',
  ]
  for (const url of blocked) {
    assert.equal(isTrustedQqImageUrl(url).ok, false, `Expected blocked: ${url}`)
  }
})

test('GroupRingBuffer enforces maxMessages (15), maxAgeMinutes (30), and returns only unseen background', () => {
  let now = 1_700_000_000_000
  const ring = new GroupRingBuffer({
    getMaxMessages: () => 15,
    getMaxAgeMinutes: () => 30,
  })

  // Old message (> 30 min ago) should expire
  ring.push('20001', 'very-old-msg', now - 31 * 60_000)

  // Push 20 fresh messages -> capped at last 15
  for (let i = 1; i <= 20; i += 1) {
    ring.push('20001', `msg-${i}`, now + i * 1000)
  }

  const firstUnseen = ring.takeUnseen('20001', now + 25_000)
  assert.equal(firstUnseen.length, 15)
  assert.equal(firstUnseen[0], 'msg-6')
  assert.equal(firstUnseen[14], 'msg-20')

  // Immediately taking again yields empty (already delivered)
  assert.deepEqual(ring.takeUnseen('20001', now + 26_000), [])

  // Only new message after last reply is returned
  ring.push('20001', 'msg-21', now + 30_000)
  assert.deepEqual(ring.takeUnseen('20001', now + 31_000), ['msg-21'])
})

test('expandForwards enforces hard caps: max 2 levels depth, 25 messages, 4000 chars, inner images as [图片]', async () => {
  let imageFetchCount = 0
  const mockAdapter = {
    async getForwardMessage(id) {
      if (id === 'root-depth') {
        return {
          messages: [
            { sender: { nickname: 'A' }, message: [{ type: 'image', data: { url: 'https://gchat.qpic.cn/1.png' } }] },
            { sender: { nickname: 'B' }, message: [{ type: 'forward', data: { id: 'level-2' } }] },
          ],
        }
      }
      if (id === 'level-2') {
        return {
          messages: [
            { sender: { nickname: 'C' }, message: [{ type: 'text', data: { text: 'L2 text' } }] },
            { sender: { nickname: 'D' }, message: [{ type: 'forward', data: { id: 'level-3' } }] },
          ],
        }
      }
      if (id === 'level-3') {
        return { messages: [{ sender: { nickname: 'E' }, message: [{ type: 'text', data: { text: 'SHOULD_NOT_APPEAR' } }] }] }
      }
      if (id === 'many-msgs') {
        return {
          messages: Array.from({ length: 40 }, (_, i) => ({
            sender: { nickname: `U${i}` },
            message: [{ type: 'text', data: { text: `line-${i}` } }],
          })),
        }
      }
      if (id === 'huge-chars') {
        return {
          messages: Array.from({ length: 10 }, (_, i) => ({
            sender: { nickname: `U${i}` },
            message: [{ type: 'text', data: { text: '字'.repeat(800) } }],
          })),
        }
      }
      return { messages: [] }
    },
  }

  // 1) Depth cap = 2 and inner images stay lazy placeholder [图片#f1] with zero downloads
  const depthOut = await expandForwards(mockAdapter, [{ id: 'root-depth' }], {
    maxDepth: 2,
    maxMessages: 25,
    maxChars: 4000,
  })
  assert.match(depthOut, /A：\[图片#f1\]/)
  assert.match(depthOut, /L2 text/)
  assert.doesNotMatch(depthOut, /SHOULD_NOT_APPEAR/)
  assert.equal(imageFetchCount, 0)

  // 2) Message cap = 25
  const msgOut = await expandForwards(mockAdapter, [{ id: 'many-msgs' }], {
    maxDepth: 2,
    maxMessages: 25,
    maxChars: 4000,
  })
  assert.match(msgOut, /line-24/)
  assert.doesNotMatch(msgOut, /line-25/)

  // 3) Char cap = 4000
  const charOut = await expandForwards(mockAdapter, [{ id: 'huge-chars' }], {
    maxDepth: 2,
    maxMessages: 25,
    maxChars: 4000,
  })
  assert.ok(charOut.length <= 4200, `Expected truncated char output, got ${charOut.length}`)
  assert.match(charOut, /截断/)
})

test('inbound pipeline: human source={kind:"user"}, notice source={kind:"plugin:yunxi-qq",form:"notice"}, quoted image SSRF & attachments, zero un-triggered downloads', async () => {
  const dir = makeTempDir()
  try {
    const followups = []
    const injects = []
    const savedImageBatches = []
    const fetchCalls = []
    const sentTexts = []

    const fakeAgent = {
      status: 'idle',
      session: { header: { id: 'live-sess-1' } },
      followup(msg) {
        followups.push(msg)
      },
      inject(msg) {
        injects.push(msg)
      },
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
      ownerLabel: '主人',
      requireMention: true,
      replyToPrivate: true,
      privateMode: 'allowlist',
      privateAllow: ['10001'],
      groupMode: 'allowlist',
      groupAllow: ['20001'],
      mergeWindowMs: 0,
      groupContextMaxMessages: 15,
      groupContextMaxAgeMinutes: 30,
      chatLog: true,
      auditOutbound: true,
    }

    const manager = new SessionManager({ agents, selfId: '90001', config })
    const adapter = {
      connected: true,
      async sendText(opts) {
        sentTexts.push(opts)
        return { messageId: 901 }
      },
      async getMessage(id) {
        if (Number(id) === 888) {
          return {
            sender: { user_id: 10002, nickname: '小王' },
            message: [
              { type: 'text', data: { text: '看这张图' } },
              { type: 'image', data: { url: 'https://gchat.qpic.cn/quoted-pic.png' } },
              { type: 'image', data: { url: 'http://127.0.0.1/ssrf-evil.png' } },
            ],
          }
        }
        return null
      },
      async setInputStatus() {},
    }
    const sender = createSender({ adapter, manager, config })
    const groupRing = new GroupRingBuffer()
    const fakeAttachments = {
      imageLimits: { maxImagesPerMessage: 4, maxImageBytes: 4 * 1024 * 1024, maxMessageImageBytes: 8 * 1024 * 1024 },
      async saveImages(inputs) {
        savedImageBatches.push(inputs)
        return inputs.map((inp, idx) => ({ id: `att-${idx}`, mediaType: inp.mediaType }))
      },
      async admitPromptContent(blocks) {
        return blocks
      },
    }

    const fetchImpl = async (url) => {
      fetchCalls.push(String(url))
      return {
        ok: true,
        status: 200,
        headers: { get: () => String(TINY_PNG.length) },
        async arrayBuffer() {
          return TINY_PNG
        },
      }
    }

    const inbound = createInbound({
      config,
      manager,
      adapter,
      sender,
      groupRing,
      getAttachments: () => fakeAttachments,
      fetchImpl,
      logger: { info() {}, warn() {}, debug() {} },
    })

    // 1) Un-triggered group message WITH image -> enters ring buffer, ZERO image downloads!
    await inbound.onEvent({
      post_type: 'message',
      message_type: 'group',
      group_id: 20001,
      user_id: 10002,
      message_id: 101,
      sender: { nickname: '小王', user_id: 10002 },
      message: [
        { type: 'text', data: { text: '路过发张图' } },
        { type: 'image', data: { url: 'https://gchat.qpic.cn/untriggered.png' } },
      ],
    })
    assert.equal(fetchCalls.length, 0, 'Un-triggered group image MUST NOT be downloaded')
    assert.equal(followups.length, 0)

    // 2) Triggered group message quoting msg #888 (which has 1 valid QQ CDN image + 1 SSRF localhost image)
    await inbound.onEvent({
      post_type: 'message',
      message_type: 'group',
      group_id: 20001,
      user_id: 10001,
      message_id: 102,
      sender: { nickname: '主人', user_id: 10001 },
      message: [
        { type: 'reply', data: { id: '888' } },
        { type: 'at', data: { qq: '90001' } },
        { type: 'text', data: { text: ' 帮我看看这张图' } },
      ],
    })

    // Wait one tick for enqueued turn
    await new Promise((r) => setTimeout(r, 30))

    // SSRF localhost URL blocked, trusted QQ CDN URL downloaded and cached in cache/inbound/群_20001
    assert.deepEqual(fetchCalls, ['https://gchat.qpic.cn/quoted-pic.png'])
    assert.equal(savedImageBatches.length, 1)
    assert.equal(savedImageBatches[0].length, 1)
    assert.equal(savedImageBatches[0][0].mediaType, 'image/png')
    const cachedFiles = readdirSync(join(dir, 'cache', 'inbound', '群_20001'))
    assert.equal(cachedFiles.length, 1)
    assert.match(cachedFiles[0], /^qq-[a-f0-9]{16}\.png$/)

    // Group ring buffer background injected with plugin:yunxi-qq notice source!
    assert.equal(injects.length, 1)
    assert.deepEqual(injects[0].source, { kind: 'plugin:yunxi-qq', form: 'notice' })
    assert.match(injects[0].content[0].text, /路过发张图/)

    // Human message delivered with source: { kind: 'user' } and multimodal image block!
    assert.equal(followups.length, 1)
    assert.deepEqual(followups[0].source, { kind: 'user' })
    assert.ok(followups[0].content.some((b) => b.type === 'image' && b.attachment.id === 'att-0'))

    manager.stop()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Slash commands: full-width slash & @bot strip, ALL group commands strictly ownerIds-only, /stop cancels running agent & clears pending merge queue', async () => {
  const dir = makeTempDir()
  try {
    assert.deepEqual(parseSlashCommand('@小云 ／reset 标题一', { selfNames: ['小云'], selfId: '90001' }), {
      cmd: '/reset',
      arg: '标题一',
    })

    const cancelCalls = []
    const followups = []
    const sentTexts = []
    let releaseTurn = null

    const runningAgent = {
      status: 'running',
      session: { header: { id: 'stop-sess-1' } },
      followup(msg) {
        followups.push(msg)
      },
      cancel(reason) {
        cancelCalls.push(reason)
        runningAgent.status = 'idle'
        releaseTurn?.()
      },
      whenIdle() {
        return new Promise((resolve) => {
          releaseTurn = resolve
        })
      },
    }

    const agents = {
      async create() {
        return { agent: runningAgent, dispose() {} }
      },
      async resume() {
        throw new Error('not found')
      },
    }

    const config = {
      selfId: '90001',
      workspaceRoot: join(dir, 'workspace'),
      stateDir: join(dir, 'state'),
      isolateByPeer: true,
      ownerIds: ['10001'],
      requireMention: true,
      replyToPrivate: true,
      privateMode: 'allowlist',
      privateAllow: ['10001'],
      groupMode: 'allowlist',
      groupAllow: ['20001'],
      mergeWindowMs: 120,
      chatLog: false,
      auditOutbound: true,
    }

    const manager = new SessionManager({ agents, selfId: '90001', config })
    const adapter = {
      connected: true,
      async sendText(opts) {
        sentTexts.push(opts)
        return { messageId: 1000 + sentTexts.length }
      },
      async setInputStatus() {},
    }
    const sender = createSender({ adapter, manager, config })
    const inbound = createInbound({ config, manager, adapter, sender, groupRing: new GroupRingBuffer() })

    // 1) In group, non-owner (10002) tries ALL 5 slash commands -> EVERY ONE MUST BE REJECTED!
    const allCmds = ['/reset', '/stop', '/status', '/schedules', '/help']
    let mid = 500
    for (const cmd of allCmds) {
      sentTexts.length = 0
      await inbound.onEvent({
        post_type: 'message',
        message_type: 'group',
        group_id: 20001,
        user_id: 10002,
        message_id: ++mid,
        sender: { nickname: '路人', user_id: 10002 },
        message: [
          { type: 'at', data: { qq: '90001' } },
          { type: 'text', data: { text: ` ${cmd}` } },
        ],
      })
      assert.equal(sentTexts.length, 1, `Non-owner ${cmd} should get rejection`)
      assert.match(sentTexts[0].text, /仅限白名单主人/)
    }

    // 2) In group, owner (10001) runs /help and /status -> ALLOWED!
    sentTexts.length = 0
    await inbound.onEvent({
      post_type: 'message',
      message_type: 'group',
      group_id: 20001,
      user_id: 10001,
      message_id: ++mid,
      sender: { nickname: '主人', user_id: 10001 },
      message: [
        { type: 'at', data: { qq: '90001' } },
        { type: 'text', data: { text: ' ／help' } },
      ],
    })
    assert.equal(sentTexts.length, 1)
    assert.match(sentTexts[0].text, /\/reset/)
    assert.match(sentTexts[0].text, /\/stop/)

    // 3) Private chat: start a running turn, queue a pending coalesced message, then send /stop
    await inbound.onEvent({
      post_type: 'message',
      message_type: 'private',
      user_id: 10001,
      message_id: ++mid,
      sender: { nickname: '主人', user_id: 10001 },
      message: '第一条消息',
    })
    // Wait for mergeWindowMs (120ms) so turn #1 starts running
    await new Promise((r) => setTimeout(r, 170))
    assert.equal(followups.length, 1)

    // Send a second message into the merge queue while turn #1 is still running
    await inbound.onEvent({
      post_type: 'message',
      message_type: 'private',
      user_id: 10001,
      message_id: ++mid,
      sender: { nickname: '主人', user_id: 10001 },
      message: '这条待合并消息应当被 /stop 清空',
    })

    // Immediately send /stop -> must cancel running agent with { kind: 'user' } AND clear pending queue!
    sentTexts.length = 0
    await inbound.onEvent({
      post_type: 'message',
      message_type: 'private',
      user_id: 10001,
      message_id: ++mid,
      sender: { nickname: '主人', user_id: 10001 },
      message: '／stop',
    })

    assert.deepEqual(cancelCalls, [{ kind: 'user' }])
    assert.match(sentTexts[0].text, /已中止当前回复/)
    assert.match(sentTexts[0].text, /清空 1 条待合并消息/)

    // Wait past mergeWindowMs to verify pending message was truly discarded
    await new Promise((r) => setTimeout(r, 180))
    assert.equal(followups.length, 1, 'Pending queued message must not fire after /stop')

    manager.stop()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
