import { createUserMessage } from '@deepseek-ai/dsh-llm'

function pickSession(args) {
  if (args.length >= 2) return { session: args[0], raw: args[1] }
  const raw = args[0]
  return { session: raw?.session, raw }
}

function sessionIdOf(session, raw) {
  const id =
    session?.header?.id ??
    session?.id ??
    raw?.sessionId ??
    raw?.session?.id ??
    raw?.session?.header?.id
  return id === undefined || id === null ? '' : String(id)
}

/**
 * Context Guard:
 * 1) Tracks context window & prompt token usage per QQ session.
 * 2) When promptTokens reaches `min(contextSwapMinTokens, contextWindow * contextSwapRatio)`
 *    (default 150K / 15%), smoothly rotates to a fresh session carrying a recent-message
 *    handoff seed injected with `source: { kind: 'plugin:yunxi-qq', form: 'notice' }`.
 * 3) On host `compaction/end`, injects a lightweight notice reminder with `notice` source.
 */
export function createContextGuard({ manager, config, logger = console }) {
  function isEnabled() {
    return config.contextGuard !== false
  }

  function noteUsage(record, raw) {
    const type = raw?.type ?? ''
    const data = raw?.data ?? {}
    if (type === 'request/context') {
      const win = Number(data.contextWindow ?? 0)
      if (win > 0) record.contextWindow = win
      return
    }
    if (type === 'assistant/message') {
      const usage = data.usage
      if (!usage) return
      const prompt = Number(usage.inputTokens ?? 0) + Number(usage.cacheReadTokens ?? 0)
      if (prompt > 0) {
        record.promptTokens = prompt
        record.promptAt = Date.now()
      }
    }
  }

  function onCompacted(record) {
    record.promptInjected = false
    const ownerLabel = String(config.ownerLabel ?? '').trim() || '主人'
    const text =
      record.scope === 'group'
        ? `[系统提示：长对话刚被压缩成摘要。当前是 QQ 群 ${record.label}，保持自然简短。]`
        : `[系统提示：长对话刚被压缩成摘要。当前对面是 ${ownerLabel}，继续自然聊天。]`
    try {
      record.agent?.inject?.(
        createUserMessage({
          content: [{ type: 'text', text }],
          source: {
            kind: 'plugin:yunxi-qq',
            form: 'notice',
            summary: 'context compacted notice',
          },
        }),
      )
    } catch (err) {
      logger?.debug?.(`[yunxi-qq-core] Inject compaction notice failed: ${err?.message ?? err}`)
    }
  }

  function buildHandoffSeed(record) {
    const keep = Math.max(5, Number(config.contextMemoryKeep ?? 30))
    const recent = Array.isArray(record.recent) ? record.recent.slice(-keep) : []
    return [
      '[系统提示：上一段会话上下文已达到平滑交接阈值，已自动开启新会话继续衔接，无需提及换会话或道歉。]',
      ...(recent.length > 0 ? ['[最近对话摘录]', ...recent, '[摘录结束]'] : []),
    ]
  }

  return {
    onSessionEvent(...args) {
      if (!isEnabled()) return
      const { session, raw } = pickSession(args)
      const sessionId = sessionIdOf(session, raw)
      if (!sessionId) return
      const record = manager.find(sessionId)
      if (!record) return
      noteUsage(record, raw)
      if (raw?.type === 'compaction/end') {
        onCompacted(record)
      }
    },

    shouldSwap(record) {
      if (!isEnabled() || !record || record.busy > 0) return false
      const ratio = Number(config.contextSwapRatio ?? 0.15)
      const minTokens = Number(config.contextSwapMinTokens ?? 150_000)
      if (ratio <= 0 && minTokens <= 0) return false

      const tokens = Number(record.promptTokens ?? 0)
      if (tokens <= 0) return false

      const win = Number(record.contextWindow ?? 0)
      const threshold =
        win > 0 && ratio > 0
          ? Math.min(minTokens > 0 ? minTokens : Infinity, win * ratio)
          : minTokens
      return threshold > 0 && tokens >= threshold
    },

    async maybeSwap(record) {
      if (!this.shouldSwap(record)) return null
      const seed = buildHandoffSeed(record)
      const ratioPct =
        record.contextWindow > 0 ? Math.round((record.promptTokens / record.contextWindow) * 100) : 0
      logger?.info?.(
        `[yunxi-qq-core] Smooth context handoff for ${record.label}: promptTokens=${record.promptTokens}/${record.contextWindow || '?'} (${ratioPct}%)`,
      )
      manager.reset(record, seed)
      return seed
    },
  }
}
