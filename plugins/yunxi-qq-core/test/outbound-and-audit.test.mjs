import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { auditOutbound } from '../src/audit.js'
import { CHATLOG_DIR, localDay } from '../src/chatlog.js'
import { createOutbound, createSender } from '../src/outbound.js'
import { sanitizeOutboundText, stripToolSentDuplicates } from '../src/sanitize.js'

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'yunxi-qq-core-out-'))
}

test('sanitizeOutboundText strips <think>, <system-reminder>, DSML/XML tool drafts, and handles [SILENT]', () => {
  const res1 = sanitizeOutboundText(
    '<think>内部思考内容</think><system-reminder>机密提示</system-reminder>你好呀~',
  )
  assert.deepEqual(res1, { text: '你好呀~', silent: false })

  const res2 = sanitizeOutboundText(
    '晚安！<function_calls><invoke name="qq_send"><parameter name="text">draft</parameter></invoke></function_calls>',
  )
  assert.deepEqual(res2, { text: '晚安！', silent: false })

  const res3 = sanitizeOutboundText('</||DSML||parameter></||DSML||invoke>明天见')
  assert.deepEqual(res3, { text: '明天见', silent: false })

  const res4 = sanitizeOutboundText('<think>算了不打扰了</think> [SILENT]')
  assert.deepEqual(res4, { text: '', silent: true })

  // Duplicate suppression against qq_send texts
  assert.equal(stripToolSentDuplicates('好呀，我先去画一张~', ['好呀，我先去画一张~']), '')
  assert.equal(
    stripToolSentDuplicates('好呀，我先去画一张~\n画完啦，快来看看！', ['好呀，我先去画一张~']),
    '画完啦，快来看看！',
  )
})

test('auditOutbound blocks local Windows/Unix paths and secret keys/tokens while allowing normal chat', () => {
  assert.equal(auditOutbound('今天天气真好，出去散散步吧！').ok, true)
  assert.equal(auditOutbound('我们约在下午 3:30 见面').ok, true)

  const pathLeaks = [
    '文件在 C:\\Users\\example\\secret.txt 里',
    '路径 D:/data/config.json',
    '看 /home/user/.ssh/id_rsa',
    '打开 file:///etc/passwd',
  ]
  for (const text of pathLeaks) {
    const v = auditOutbound(text)
    assert.equal(v.ok, false, `Expected path block: ${text}`)
    assert.equal(v.kind, 'path')
  }

  const fakeSk = ['sk', 'abcdefghijklmnopqrstuvwxyz1234'].join('-')
  const fakeGhp = ['ghp', '1234567890abcdefghij123456'].join('_')
  const fakeDshqq = ['dshqq', '0123456789abcdef012345'].join('_')
  const secretLeaks = [
    `我的 key 是 ${fakeSk}`,
    `token: ${fakeGhp}`,
    'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
    'api_key=supersecretvalue999',
    fakeDshqq,
  ]
  for (const text of secretLeaks) {
    const v = auditOutbound(text)
    assert.equal(v.ok, false, `Expected credential block: ${text}`)
    assert.equal(v.kind, 'credential')
  }
})

test('outbound pipeline: dedupe, maxMessagesPerTurn, audit block, qq_send echo prevention, and daily chatlog writing', async () => {
  const dir = makeTempDir()
  try {
    const sent = []
    const peerDir = join(dir, 'workspace', '私聊_10001')
    const record = {
      sessionId: 'sess-out-1',
      scope: 'private',
      peerId: '10001',
      label: '私聊 小明(10001)',
      dir: peerDir,
      turnSends: 0,
      recent: [],
    }
    const manager = {
      selfId: '90001',
      selfName: '云汐',
      find: (id) => (id === 'sess-out-1' ? record : null),
      findByPeer: () => record,
    }
    const adapter = {
      async sendText(opts) {
        sent.push(opts)
        return { messageId: 300 + sent.length }
      },
      async setInputStatus() {},
    }
    const config = {
      selfId: '90001',
      workspaceRoot: join(dir, 'workspace'),
      auditOutbound: true,
      dedupeWindowMs: 5000,
      maxMessagesPerTurn: 2,
      textChunkLimit: 1500,
      splitDelayMs: 0,
      chatLog: true,
    }

    const silentCalls = []
    const proactive = {
      noteOutbound() {},
      noteDelivered() {},
      noteSilent(rec) {
        silentCalls.push(rec.sessionId)
      },
    }

    const sender = createSender({ adapter, manager, config, proactive, sleepImpl: async () => {} })
    const onSessionEvent = createOutbound({ manager, config, sender, proactive })

    // 1) Audit blocks secret leak
    const fakeKey = ['sk', '1234567890abcdefghij'].join('-')
    const blocked = await sender.sendText(record, `密钥 ${fakeKey}`)
    assert.equal(blocked.ok, false)
    assert.equal(blocked.blockedByAudit, true)
    assert.equal(sent.length, 0)

    // 2) qq_send followed by identical assistant/message final text -> NO echo!
    await sender.sendText(record, '先去给你画图啦~')
    await onSessionEvent(
      { header: { id: 'sess-out-1' } },
      { type: 'tool/call', data: { name: 'qq_send', arguments: JSON.stringify({ text: '先去给你画图啦~' }) } },
    )
    await onSessionEvent(
      { header: { id: 'sess-out-1' } },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '<think>done</think>先去给你画图啦~' }] } } },
    )
    await onSessionEvent({ header: { id: 'sess-out-1' } }, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
    assert.equal(sent.length, 1)
    assert.equal(sent[0].text, '先去给你画图啦~')

    // 3) 5s identical dedupe
    const dup = await sender.sendText(record, '先去给你画图啦~')
    assert.equal(dup.skipped, true)
    assert.equal(sent.length, 1)

    // 4) maxMessagesPerTurn = 2 cap enforced
    await sender.sendText(record, '第一条新消息')
    await sender.sendText(record, '第二条新消息')
    const capped = await sender.sendText(record, '第三条应被拦截')
    assert.equal(capped.ok, false)
    assert.match(capped.reason, /单轮发送上限/)

    // 5) [SILENT] triggers proactive.noteSilent without sending
    await onSessionEvent(
      { header: { id: 'sess-out-1' } },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '[SILENT]' }] } } },
    )
    await onSessionEvent({ header: { id: 'sess-out-1' } }, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
    assert.deepEqual(silentCalls, ['sess-out-1'])

    // 6) Verify chatlog persisted utterances to workspace/<peer>/聊天记录/YYYY-MM-DD.md
    await new Promise((r) => setTimeout(r, 30))
    const logFile = join(peerDir, CHATLOG_DIR, `${localDay()}.md`)
    const logContent = readFileSync(logFile, 'utf8')
    assert.match(logContent, /先去给你画图啦~/)
    assert.match(logContent, /第一条新消息/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
