import assert from 'node:assert/strict'
import test from 'node:test'
import { WebSocketServer } from 'ws'
import { OneBot11Adapter } from '../src/onebot/adapter.js'
import { OneBotClient } from '../src/onebot/client.js'
import {
  forwardIdFromData,
  imageSegment,
  parseCQString,
  readMessage,
  recordSegment,
  replySegment,
  sanitizeForwardId,
  textSegments,
} from '../src/onebot/segment.js'

test('segment decoder handles OneBot array segments without share card parsing or ASR', () => {
  const decoded = readMessage(
    [
      { type: 'reply', data: { id: '555' } },
      { type: 'at', data: { qq: '90001' } },
      { type: 'text', data: { text: ' 你好 ' } },
      { type: 'image', data: { url: 'https://gchat.qpic.cn/demo.png' } },
      { type: 'record', data: { file: 'voice.amr', duration: 5 } },
      { type: 'json', data: { data: '{"app":"com.tencent.structmsg","meta":{"news":{"title":"secret"}}}' } },
      { type: 'xml', data: { data: '<msg><title>card</title></msg>' } },
      { type: 'forward', data: { res_id: 'fwd_abc-123' } },
    ],
    { selfId: '90001', selfName: '小云' },
  )

  assert.equal(decoded.replyId, '555')
  assert.equal(decoded.atMe, true)
  assert.deepEqual(decoded.images, ['https://gchat.qpic.cn/demo.png'])
  assert.equal(decoded.records.length, 1)
  assert.deepEqual(decoded.forwards, [{ id: 'fwd_abc-123', resId: 'fwd_abc-123', content: null }])
  assert.match(decoded.text, /@小云 你好 \[图片\]\[语音\]\[卡片消息\]\[卡片消息\]\[合并转发\]/)
  // Share card inner text MUST NOT be parsed
  assert.doesNotMatch(decoded.text, /secret|structmsg/)
})

test('segment decoder supports CQ string fallback and forward id sanitization', () => {
  const segs = parseCQString('hi [CQ:at,qq=90001] [CQ:image,url=https://p.qpic.cn/a.jpg&amp;x=1]')
  assert.equal(segs.length, 4)
  assert.equal(segs[3].data.url, 'https://p.qpic.cn/a.jpg&x=1')

  assert.equal(sanitizeForwardId('fwd_123:abc/456'), 'fwd_123:abc/456')
  assert.equal(sanitizeForwardId('bad id with spaces'), '')
  assert.equal(sanitizeForwardId('a'.repeat(300)), '')
  assert.equal(forwardIdFromData({ forward_id: 'ok-id-99' }), 'ok-id-99')

  assert.deepEqual(textSegments('hello'), [{ type: 'text', data: { text: 'hello' } }])
  assert.deepEqual(imageSegment('/tmp/a.png'), { type: 'image', data: { file: '/tmp/a.png' } })
  assert.deepEqual(recordSegment('/tmp/a.wav'), { type: 'record', data: { file: '/tmp/a.wav' } })
  assert.deepEqual(replySegment(42), { type: 'reply', data: { id: '42' } })
})

test('OneBotClient + OneBot11Adapter: forward WS connect, Bearer token, echo correlation, timeout, events, reconnect', async () => {
  const receivedHeaders = []
  const receivedActions = []
  let connectionCount = 0

  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await new Promise((resolve) => wss.once('listening', resolve))
  const port = wss.address().port

  wss.on('connection', (ws, req) => {
    connectionCount += 1
    receivedHeaders.push(req.headers.authorization || '')
    ws.on('message', (raw) => {
      const frame = JSON.parse(raw.toString('utf8'))
      receivedActions.push(frame)
      if (frame.action === 'get_login_info') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, echo: frame.echo, data: { user_id: 90001, nickname: '测试号' } }))
      } else if (frame.action === 'send_private_msg') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, echo: frame.echo, data: { message_id: 7788 } }))
      } else if (frame.action === 'fail_action') {
        ws.send(JSON.stringify({ status: 'failed', retcode: 100, wording: 'bad params', echo: frame.echo }))
      }
      // 'slow_action' intentionally never replies to test timeout
    })

    if (connectionCount === 1) {
      setTimeout(() => {
        ws.send(JSON.stringify({ post_type: 'message', message_type: 'private', user_id: 10001, message: 'ping' }))
      }, 20)
    }
  })

  const client = new OneBotClient({
    url: `ws://127.0.0.1:${port}`,
    token: 'test-token-abc',
    reconnectMs: 500,
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  })
  const adapter = new OneBot11Adapter({ client })

  try {
    const opened = new Promise((resolve) => adapter.once('open', resolve))
    const eventPromise = new Promise((resolve) => adapter.once('event', resolve))
    adapter.start()
    await opened

    assert.equal(adapter.connected, true)
    assert.equal(receivedHeaders[0], 'Bearer test-token-abc')

    const login = await adapter.getLoginInfo(2000)
    assert.equal(login.user_id, 90001)
    assert.equal(login.nickname, '测试号')

    const sent = await adapter.sendText({ scope: 'private', peerId: '10001', text: 'hello' })
    assert.equal(sent.messageId, 7788)

    await assert.rejects(() => adapter.call('fail_action', {}, 2000), /bad params/)
    await assert.rejects(() => adapter.call('slow_action', {}, 150), /timeout/i)

    const pushed = await eventPromise
    assert.equal(pushed.post_type, 'message')
    assert.equal(pushed.user_id, 10001)

    // Force server-side drop and verify automatic reconnect
    const reopened = new Promise((resolve) => adapter.once('open', resolve))
    for (const sock of wss.clients) sock.close()
    await reopened
    assert.equal(connectionCount, 2)
    assert.equal(adapter.connected, true)
  } finally {
    adapter.stop()
    await new Promise((resolve) => wss.close(resolve))
  }
})
