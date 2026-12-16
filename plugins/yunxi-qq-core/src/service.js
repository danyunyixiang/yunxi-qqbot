import { Service } from '@deepseek-ai/cordis'

/**
 * Cordis v4 Service exposed as `ctx.yunxiQq` for sibling plugins (e.g. `yunxi-qq-media`).
 * Keeps cross-plugin coupling strictly to this clean in-process contract with zero file polling.
 */
export class YunxiQqService extends Service {
  #impl

  constructor(ctx, impl) {
    super(ctx, 'yunxiQq', true)
    this.#impl = impl
  }

  isConnected() {
    return this.#impl.isConnected()
  }

  getStatus() {
    return this.#impl.getStatus()
  }

  getActiveTurnContext(exec = null) {
    return this.#impl.getActiveTurnContext(exec)
  }

  getImageRateConfig() {
    return this.#impl.getImageRateConfig()
  }

  checkImageRateLimit(target = undefined) {
    return this.#impl.checkImageRateLimit(target)
  }

  sendImage(target, filePath, opts = {}) {
    return this.#impl.sendImage(target, filePath, opts)
  }

  sendVoice(target, filePath, opts = {}) {
    return this.#impl.sendVoice(target, filePath, opts)
  }

  sendText(target, text, opts = {}) {
    return this.#impl.sendText(target, text, opts)
  }
}

export function resolveFlexibleTarget(target, { manager, exec = null } = {}) {
  // 1) Explicit object { scope, peerId } or session record
  if (target && typeof target === 'object') {
    if (target.scope && target.peerId) {
      return target
    }
    // 2) Tool execution context object { agent }
    if (target.agent) {
      const rec = manager.getActiveRecord(target)
      if (rec) return rec
    }
  }

  // 3) String target "user:<id>" / "private:<id>" / "group:<id>"
  if (typeof target === 'string' && target.trim()) {
    const m = /^(user|private|group):(\d+)$/i.exec(target.trim())
    if (m) {
      const scope = m[1].toLowerCase() === 'group' ? 'group' : 'private'
      const peerId = m[2]
      return manager.findByPeer(scope, peerId) ?? { scope, peerId }
    }
  }

  // 4) Fallback to exec or AsyncLocalStorage active turn context
  const active = manager.getActiveRecord(exec)
  if (active) return active

  return null
}

export function createYunxiQqServiceImpl({ adapter, manager, sender, schedules, config, startedAt }) {
  function getActiveTurnContext(exec = null) {
    const record = manager.getActiveRecord(exec)
    if (!record) return null
    return {
      sessionId: record.sessionId,
      scope: record.scope,
      peerId: record.peerId,
      label: record.label,
      dir: record.dir ?? null,
      lastSenderId: record.lastSenderId ?? null,
      lastMessageId: record.lastMessageId ?? null,
    }
  }

  function resolveScopeForRate(target) {
    if (target === 'private' || target === 'group') return target
    if (target && typeof target === 'object' && (target.scope === 'private' || target.scope === 'group')) {
      return target.scope
    }
    const resolved = resolveFlexibleTarget(target, { manager })
    if (resolved?.scope) return resolved.scope
    return 'group'
  }

  return {
    isConnected() {
      return Boolean(adapter?.connected)
    },

    getStatus() {
      const t = adapter?.telemetry ?? {}
      return {
        connected: Boolean(t.connected),
        wsUrl: t.wsUrl ?? String(config.wsUrl ?? ''),
        selfId: manager.selfId || String(config.selfId ?? ''),
        selfName: manager.selfName || '',
        connectedSince: t.connectedSince ?? null,
        lastDisconnectAt: t.lastDisconnectAt ?? null,
        lastError: t.lastError ?? '',
        reconnectAttempts: t.reconnectAttempts ?? 0,
        activeSessions: manager.size,
        schedulesCount: schedules?.activeCount?.() ?? 0,
        uptimeMs: Math.max(0, Date.now() - startedAt),
      }
    },

    getActiveTurnContext,

    getImageRateConfig() {
      return sender.imageRateLimiter.getConfig()
    },

    checkImageRateLimit(target = undefined) {
      return sender.imageRateLimiter.check(resolveScopeForRate(target))
    },

    async sendImage(target, filePath, opts = {}) {
      const resolved = resolveFlexibleTarget(target, { manager, exec: opts?.exec ?? null })
      if (!resolved) {
        return {
          ok: false,
          messageId: 0,
          target: '',
          reason: '找不到目标 QQ 会话（当前不在活跃 QQ 轮次且未指定 target）',
        }
      }
      return sender.sendImage(resolved, filePath, opts)
    },

    async sendVoice(target, filePath, opts = {}) {
      const resolved = resolveFlexibleTarget(target, { manager, exec: opts?.exec ?? null })
      if (!resolved) {
        return {
          ok: false,
          messageId: 0,
          target: '',
          reason: '找不到目标 QQ 会话（当前不在活跃 QQ 轮次且未指定 target）',
        }
      }
      return sender.sendVoice(resolved, filePath, opts)
    },

    async sendText(target, text, opts = {}) {
      const resolved = resolveFlexibleTarget(target, { manager, exec: opts?.exec ?? null })
      if (!resolved) {
        return {
          ok: false,
          chunks: 0,
          messageId: 0,
          target: '',
          reason: '找不到目标 QQ 会话（当前不在活跃 QQ 轮次且未指定 target）',
        }
      }
      return sender.sendText(resolved, text, opts)
    },
  }
}
