import { EventEmitter } from 'node:events'
import { OneBotClient } from './client.js'
import { imageSegment, recordSegment, replySegment, textSegments } from './segment.js'

/**
 * Thin protocol adapter over OneBot 11 WS client.
 * Isolates business logic from transport/dialect details so a future switch
 * (e.g. NapCat -> LLBot / Milky) only swaps or extends this adapter.
 */
export class OneBot11Adapter extends EventEmitter {
  constructor(options = {}) {
    super()
    this.protocol = 'onebot11'
    this.client = options.client || new OneBotClient(options)

    this.client.on('open', () => this.emit('open'))
    this.client.on('close', (code, reason) => this.emit('close', code, reason))
    this.client.on('error', (err) => this.emit('error', err))
    this.client.on('event', (evt) => this.emit('event', evt))
  }

  get connected() {
    return Boolean(this.client.connected)
  }

  get url() {
    return this.client.url
  }

  get telemetry() {
    return {
      connected: this.connected,
      wsUrl: this.client.url,
      connectedSince: this.client.connectedSince ?? null,
      lastDisconnectAt: this.client.lastDisconnectAt ?? null,
      lastError: this.client.lastError ?? '',
      reconnectAttempts: this.client.reconnectAttempts ?? 0,
    }
  }

  start() {
    this.client.start()
    return this
  }

  stop() {
    this.client.stop()
  }

  reconnect(opts = {}) {
    this.client.reconnect(opts)
  }

  call(action, params = {}, timeoutMs = 30_000) {
    return this.client.call(action, params, timeoutMs)
  }

  getLoginInfo(timeoutMs = 10_000) {
    return this.call('get_login_info', {}, timeoutMs)
  }

  getMessage(messageId, timeoutMs = 8_000) {
    return this.call('get_msg', { message_id: Number(messageId) }, timeoutMs)
  }

  getForwardMessage(forwardId, timeoutMs = 15_000) {
    return this.call('get_forward_msg', { message_id: forwardId, id: forwardId }, timeoutMs)
  }

  setInputStatus(userId, typing, timeoutMs = 5_000) {
    return this.call('set_input_status', { user_id: Number(userId), event_type: typing ? 1 : 0 }, timeoutMs)
  }

  async sendSegments({ scope, peerId, segments, timeoutMs = 30_000 }) {
    const isGroup = scope === 'group'
    const action = isGroup ? 'send_group_msg' : 'send_private_msg'
    const target = isGroup ? { group_id: Number(peerId) } : { user_id: Number(peerId) }
    const result = await this.call(action, { ...target, message: segments }, timeoutMs)
    const messageId = Number(result?.message_id ?? result?.data?.message_id ?? 0)
    return { messageId, raw: result }
  }

  sendText({ scope, peerId, text, replyMessageId = 0, timeoutMs = 30_000 }) {
    const segments = []
    if (Number(replyMessageId) > 0) segments.push(replySegment(replyMessageId))
    segments.push(...textSegments(text))
    return this.sendSegments({ scope, peerId, segments, timeoutMs })
  }

  sendImage({ scope, peerId, file, timeoutMs = 30_000 }) {
    return this.sendSegments({ scope, peerId, segments: [imageSegment(file)], timeoutMs })
  }

  sendVoice({ scope, peerId, file, timeoutMs = 30_000 }) {
    return this.sendSegments({ scope, peerId, segments: [recordSegment(file)], timeoutMs })
  }
}
