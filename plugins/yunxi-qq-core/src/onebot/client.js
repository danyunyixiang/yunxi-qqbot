import { EventEmitter } from 'node:events'
import WebSocket from 'ws'

const WS_OPEN = 1

/**
 * Forward WebSocket client for OneBot 11 (uses `ws` directly, zero reverse server).
 * Handles automatic exponential-backoff reconnect, `echo` correlation & timeouts,
 * and connection telemetry for the Settings Console.
 */
export class OneBotClient extends EventEmitter {
  #ws = null
  #seq = 0
  #pending = new Map()
  #stopped = true
  #retryTimer = null
  #retryDelay = 5000
  #WebSocketImpl = WebSocket

  constructor({ url = '', token = '', reconnectMs = 5000, logger = console, WebSocketImpl = WebSocket } = {}) {
    super()
    this.url = String(url ?? '').trim()
    this.token = String(token ?? '')
    this.reconnectMs = Math.max(500, Number(reconnectMs) || 5000)
    this.logger = logger
    this.#WebSocketImpl = WebSocketImpl || WebSocket
    this.#retryDelay = this.reconnectMs

    this.connectedSince = null
    this.lastDisconnectAt = null
    this.lastError = ''
    this.reconnectAttempts = 0
  }

  get connected() {
    return this.#ws !== null && this.#ws.readyState === WS_OPEN
  }

  start() {
    this.#stopped = false
    if (!this.url) return this
    this.#connect()
    return this
  }

  stop() {
    this.#stopped = true
    if (this.#retryTimer) {
      clearTimeout(this.#retryTimer)
      this.#retryTimer = null
    }
    for (const [, pending] of this.#pending) {
      pending.reject(new Error('OneBot client stopped'))
    }
    this.#pending.clear()
    if (this.#ws) {
      const ws = this.#ws
      this.#ws = null
      try {
        ws.removeAllListeners?.()
        ws.close()
      } catch {
        // Ignore close error during shutdown
      }
    }
    this.connectedSince = null
  }

  reconnect({ url, token } = {}) {
    if (url !== undefined) this.url = String(url ?? '').trim()
    if (token !== undefined) this.token = String(token ?? '')
    this.stop()
    this.#retryDelay = this.reconnectMs
    if (this.url) {
      this.start()
    }
  }

  #connect() {
    if (this.#stopped || !this.url) return
    const headers = this.token ? { Authorization: `Bearer ${this.token}` } : undefined
    let ws
    try {
      ws = new this.#WebSocketImpl(this.url, { headers, handshakeTimeout: 10_000 })
    } catch (err) {
      this.lastError = String(err?.message ?? err)
      this.emit('error', err)
      this.#scheduleReconnect()
      return
    }
    this.#ws = ws

    ws.on('open', () => {
      if (this.#ws !== ws) return
      this.#retryDelay = this.reconnectMs
      this.connectedSince = Date.now()
      this.lastError = ''
      this.reconnectAttempts = 0
      this.emit('open')
    })

    ws.on('message', (raw) => {
      if (this.#ws !== ws) return
      try {
        this.#onMessage(raw)
      } catch (err) {
        this.logger?.warn?.('[yunxi-qq-core] Failed to process OneBot frame:', err)
      }
    })

    ws.on('close', (code, reason) => {
      if (this.#ws !== ws) return
      this.#ws = null
      this.connectedSince = null
      this.lastDisconnectAt = Date.now()
      for (const [, pending] of this.#pending) {
        pending.reject(new Error(`OneBot connection closed (code=${code})`))
      }
      this.#pending.clear()
      this.emit('close', code, String(reason ?? ''))
      this.#scheduleReconnect()
    })

    ws.on('error', (err) => {
      if (this.#ws !== ws) return
      this.lastError = String(err?.message ?? err)
      this.emit('error', err)
    })
  }

  #scheduleReconnect() {
    if (this.#stopped || !this.url) return
    if (this.#retryTimer) clearTimeout(this.#retryTimer)
    const delay = this.#retryDelay
    this.reconnectAttempts += 1
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null
      this.#connect()
    }, delay)
    this.#retryTimer.unref?.()
    this.#retryDelay = Math.min(this.#retryDelay * 2, 60_000)
  }

  #onMessage(raw) {
    let payload
    try {
      payload = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'))
    } catch {
      return
    }
    if (!payload || typeof payload !== 'object') return

    if (payload.echo !== undefined && this.#pending.has(payload.echo)) {
      const entry = this.#pending.get(payload.echo)
      this.#pending.delete(payload.echo)
      if (payload.status === 'ok' || payload.retcode === 0) {
        entry.resolve(payload.data)
      } else {
        const detail = payload.wording || payload.message || `retcode=${payload.retcode}`
        entry.reject(new Error(`${payload.status || 'failed'}: ${detail}`))
      }
      return
    }

    if (payload.post_type) {
      this.emit('event', payload)
    }
  }

  call(action, params = {}, timeoutMs = 30_000) {
    const ws = this.#ws
    if (!ws || ws.readyState !== WS_OPEN) {
      return Promise.reject(new Error(`OneBot not connected (action=${action})`))
    }
    const echo = `yunxi-qq-${++this.#seq}`
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(echo)
        reject(new Error(`OneBot RPC timeout (action=${action}, timeoutMs=${timeoutMs})`))
      }, Math.max(100, Number(timeoutMs) || 30_000))
      timer.unref?.()

      this.#pending.set(echo, {
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (err) => {
          clearTimeout(timer)
          reject(err)
        },
      })

      try {
        ws.send(JSON.stringify({ action, params, echo }))
      } catch (err) {
        clearTimeout(timer)
        this.#pending.delete(echo)
        reject(err)
      }
    })
  }
}
