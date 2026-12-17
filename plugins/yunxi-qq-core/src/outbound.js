import { stat } from 'node:fs/promises'
import { auditOutbound } from './audit.js'
import { appendChatLog } from './chatlog.js'
import { computeBubbleDelayMs, prepareOutboundBubbles, sleep, splitText } from './chunk.js'
import {
  extractText,
  hasSelfSendingToolUse,
  hasSilentMark,
  hasToolUse,
  looksLikeLeakedToolMarkup,
  sanitizeOutboundText,
  SELF_SENDING_TOOLS,
  stripToolSentDuplicates,
} from './sanitize.js'
import { resolvePeerWorkspace } from './workspace.js'

const AUDIO_EXT_RE = /\.(silk|amr|wav|mp3|ogg|opus|flac|m4a|aac)$/i
const MAX_VOICE_BYTES = 10 * 1024 * 1024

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

function parseToolArgs(data) {
  let args = data?.input ?? data?.arguments ?? data?.args ?? data?.params ?? null
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args)
    } catch {
      return null
    }
  }
  return args && typeof args === 'object' ? args : null
}

/**
 * Shared image rate limiter reused by `qq_send_image` and `ctx.yunxiQq.sendImage()`
 * (called by `yunxi-qq-media`'s `qq_send_sticker`).
 */
export function createImageRateLimiter(config) {
  const groupHistory = [] // timestamps of recent group image sends (within 1 hour)

  function getConfig() {
    return {
      privateUnlimited: config.imageRatePrivateUnlimited !== false,
      groupGapSec: Math.max(0, Number(config.imageRateGroupGapSec ?? 30)),
      groupMaxPerHour: Math.max(0, Number(config.imageRateGroupMaxPerHour ?? 10)),
    }
  }

  function prune(now) {
    const cutoff = now - 3_600_000
    while (groupHistory.length > 0 && groupHistory[0] < cutoff) {
      groupHistory.shift()
    }
  }

  function check(scope = 'group', now = Date.now()) {
    const normalizedScope = scope === 'private' ? 'private' : 'group'
    const cfg = getConfig()
    if (normalizedScope === 'private' && cfg.privateUnlimited) {
      return {
        allowed: true,
        scope: 'private',
        reason: '',
        retryAfterMs: 0,
        remainingInHour: Infinity,
      }
    }

    prune(now)
    const gapMs = cfg.groupGapSec * 1000
    const lastTs = groupHistory.length > 0 ? groupHistory[groupHistory.length - 1] : 0
    if (gapMs > 0 && lastTs > 0 && now - lastTs < gapMs) {
      const retryAfterMs = gapMs - (now - lastTs)
      return {
        allowed: false,
        scope: normalizedScope,
        reason: `发图间隔未到（还需等待 ${Math.ceil(retryAfterMs / 1000)} 秒）`,
        retryAfterMs,
        remainingInHour: Math.max(0, cfg.groupMaxPerHour - groupHistory.length),
      }
    }

    if (cfg.groupMaxPerHour > 0 && groupHistory.length >= cfg.groupMaxPerHour) {
      const oldest = groupHistory[0]
      const retryAfterMs = Math.max(1000, oldest + 3_600_000 - now)
      return {
        allowed: false,
        scope: normalizedScope,
        reason: `已达本小时群发图上限（${cfg.groupMaxPerHour} 张/小时）`,
        retryAfterMs,
        remainingInHour: 0,
      }
    }

    return {
      allowed: true,
      scope: normalizedScope,
      reason: '',
      retryAfterMs: 0,
      remainingInHour:
        cfg.groupMaxPerHour > 0 ? Math.max(0, cfg.groupMaxPerHour - groupHistory.length) : Infinity,
    }
  }

  function mark(scope = 'group', now = Date.now()) {
    if (scope === 'private' && getConfig().privateUnlimited) return
    prune(now)
    groupHistory.push(now)
  }

  return { getConfig, check, mark }
}

/**
 * Unified outbound sender choke point for both final assistant output and AI tools.
 * Enforces sanitization, `[SILENT]`, `auditOutbound()`, 5s dedupe, `maxMessagesPerTurn`,
 * `textChunkLimit`, `splitDelayMs`, and writes daily chat logs.
 */
export function createSender({
  adapter,
  manager,
  config,
  logger = console,
  proactive = null,
  imageRateLimiter = null,
  sleepImpl = sleep,
  randomImpl = Math.random,
}) {
  const limiter = imageRateLimiter || createImageRateLimiter(config)
  const dedupeByPeer = new Map() // `${scope}:${peerId}` -> { text, at, messageId }

  function noteSelfUtterance(target, text) {
    const clean = String(text ?? '').trim()
    if (!clean) return
    const selfName = manager?.selfName || '云汐'
    const myId = manager?.selfId || config.selfId || ''
    const who = myId ? `${selfName}(${myId})` : selfName

    if (target.record) {
      if (!Array.isArray(target.record.recent)) target.record.recent = []
      target.record.recent.push(`${selfName}：${clean}`)
      const keep = Math.max(60, (Number(config.contextMemoryKeep) || 30) * 3)
      if (target.record.recent.length > keep) {
        target.record.recent.splice(0, target.record.recent.length - keep)
      }
    }

    if (config.chatLog !== false) {
      const dir = target.record?.dir || resolvePeerWorkspace(config, target.scope, target.peerId)
      if (dir) {
        appendChatLog(dir, { who, text: clean }, logger).catch(() => {})
      }
    }
  }

  function normalizeTarget(target) {
    if (target?.sessionId && target?.scope && target?.peerId) {
      return {
        scope: target.scope,
        peerId: String(target.peerId),
        label: target.label || (target.scope === 'group' ? `群 ${target.peerId}` : `私聊 ${target.peerId}`),
        record: target,
      }
    }
    if (target?.scope && target?.peerId) {
      const peerId = String(target.peerId)
      const record = manager?.findByPeer?.(target.scope, peerId) ?? null
      return {
        scope: target.scope,
        peerId,
        label: target.label || record?.label || (target.scope === 'group' ? `群 ${peerId}` : `私聊 ${peerId}`),
        record,
      }
    }
    throw new Error('Invalid outbound target')
  }

  async function sendText(targetInput, rawText, opts = {}) {
    const target = normalizeTarget(targetInput)
    const { text: spoken, silent } = sanitizeOutboundText(rawText)

    if (!spoken) {
      if (silent || hasSilentMark(rawText)) {
        logger?.info?.(`[yunxi-qq-core] ${target.label} chose [SILENT]`)
        if (target.record) proactive?.noteSilent?.(target.record)
      }
      return { ok: true, chunks: 0, messageId: 0, target: target.label, skipped: true }
    }

    // Outbound security audit BEFORE sending anything
    if (config.auditOutbound !== false && !opts.skipAudit) {
      const verdict = auditOutbound(spoken, {
        extraPatterns: config.auditExtraPatterns ?? [],
      })
      if (!verdict.ok) {
        logger?.warn?.(
          `[yunxi-qq-core] Blocked outbound message to ${target.label} by auditOutbound (${verdict.kind}): ${verdict.hit}`,
        )
        return {
          ok: false,
          chunks: 0,
          messageId: 0,
          target: target.label,
          blockedByAudit: true,
          reason: `外发审计拦截（${verdict.kind}）：包含疑似本地路径或密钥`,
        }
      }
    }

    // Turn message hard cap
    const maxPerTurn = Math.max(1, Number(config.maxMessagesPerTurn ?? 6))
    if (target.record && !opts.ignoreTurnCap && (Number(target.record.turnSends) || 0) >= maxPerTurn) {
      logger?.warn?.(
        `[yunxi-qq-core] ${target.label} hit maxMessagesPerTurn (${maxPerTurn}), dropping extra message`,
      )
      return {
        ok: false,
        chunks: 0,
        messageId: 0,
        target: target.label,
        reason: `已达单轮发送上限（${maxPerTurn} 条）`,
      }
    }

    // Prepare outbound chunks:
    // - System / slash command messages (`opts.noBubbleSplit === true`) bypass `|||` bubble splitting
    //   and short-chat blank-line folding, going straight to `splitText(spoken, textChunkLimit)`.
    // - Normal chat messages go through lexical-safe `prepareOutboundBubbles(...)`.
    const chunkLimit = config.textChunkLimit ?? 1500
    let chunks
    let normalizedFullText
    if (opts?.noBubbleSplit === true) {
      chunks = splitText(spoken, chunkLimit)
      normalizedFullText = spoken
    } else {
      const isGroup = target.scope === 'group'
      const allowBubble = Boolean(config.bubbleSplitEnabled ?? true) && (!isGroup || Boolean(config.bubbleSplitInGroup))
      chunks = prepareOutboundBubbles(spoken, {
        enableBubbleSplit: allowBubble,
        maxParts: config.bubbleMaxParts ?? 3,
        chunkLimit,
      })
      normalizedFullText = chunks.join('\n')
    }

    if (chunks.length === 0) {
      return { ok: true, chunks: 0, messageId: 0, target: target.label, skipped: true }
    }

    // 5s duplicate text suppression (on normalized full text after `|||` / blank-line normalization)
    const dedupeMs = Math.max(0, Number(config.dedupeWindowMs ?? 5000))
    const peerKey = `${target.scope}:${target.peerId}`
    const now = Date.now()
    const prev = dedupeByPeer.get(peerKey)
    if (!opts.bypassDedupe && dedupeMs > 0 && prev && prev.text === normalizedFullText && now - prev.at < dedupeMs) {
      logger?.info?.(`[yunxi-qq-core] Deduped identical outbound text within ${dedupeMs}ms for ${target.label}`)
      return { ok: true, chunks: 0, messageId: prev.messageId || 0, target: target.label, skipped: true }
    }

    // Guard against silent truncation when remaining turn quota < chunks.length:
    // merge overflow tail bubbles into the last allowed bubble instead of dropping text.
    let sendChunks = chunks
    if (target.record && !opts.ignoreTurnCap) {
      const remaining = maxPerTurn - (Number(target.record.turnSends) || 0)
      if (remaining <= 0) {
        return {
          ok: false,
          chunks: 0,
          messageId: 0,
          target: target.label,
          reason: `已达单轮发送上限（${maxPerTurn} 条）`,
        }
      }
      if (sendChunks.length > remaining) {
        const head = sendChunks.slice(0, remaining - 1)
        const mergedTail = sendChunks.slice(remaining - 1).join('\n')
        sendChunks = [...head, mergedTail]
      }
    }

    let sentCount = 0
    let lastMessageId = 0
    const sentChunks = []
    const splitDelayMs = Math.max(0, Number(config.splitDelayMs ?? 400))

    for (let i = 0; i < sendChunks.length; i += 1) {
      if (target.record && !opts.ignoreTurnCap && (Number(target.record.turnSends) || 0) >= maxPerTurn) {
        break
      }
      try {
        const res = await adapter.sendText({
          scope: target.scope,
          peerId: target.peerId,
          text: sendChunks[i],
          replyMessageId: i === 0 ? Number(opts.replyMessageId || 0) : 0,
        })
        const msgId = Number(res?.messageId ?? 0)
        if (msgId > 0) {
          lastMessageId = msgId
          if (target.record) target.record.lastSentMessageId = msgId
        }
        sentChunks.push(sendChunks[i])
        sentCount += 1
        if (target.record && !opts.ignoreTurnCap) {
          target.record.turnSends = (Number(target.record.turnSends) || 0) + 1
        }
      } catch (err) {
        logger?.warn?.(`[yunxi-qq-core] Send failed to ${target.label}: ${err?.message ?? err}`)
        if (sentCount === 0) {
          return {
            ok: false,
            chunks: 0,
            messageId: 0,
            target: target.label,
            reason: String(err?.message ?? err),
          }
        }
        break
      }

      if (i < sendChunks.length - 1) {
        const delayMs =
          opts?.noBubbleSplit === true
            ? splitDelayMs
            : computeBubbleDelayMs(config.bubbleDelayMinMs ?? 400, config.bubbleDelayMaxMs ?? 1100, randomImpl)
        if (delayMs > 0) {
          await sleepImpl(delayMs)
        }
      }
    }

    if (sentCount > 0) {
      const deliveredText = sentChunks.join('\n')
      const dedupeText = sentChunks.length === sendChunks.length ? normalizedFullText : deliveredText
      dedupeByPeer.set(peerKey, { text: dedupeText, at: Date.now(), messageId: lastMessageId })
      if (target.record) {
        target.record.lastSend = { text: deliveredText, at: Date.now(), messageId: lastMessageId }
        proactive?.noteOutbound?.(target.record)
        proactive?.noteDelivered?.(target.record)
      }
      noteSelfUtterance(target, deliveredText)
      if (target.scope === 'private' && typeof adapter.setInputStatus === 'function') {
        adapter.setInputStatus(target.peerId, false).catch(() => {})
      }
    }

    return { ok: sentCount > 0, chunks: sentCount, messageId: lastMessageId, target: target.label }
  }

  async function sendImage(targetInput, filePath, opts = {}) {
    const target = normalizeTarget(targetInput)
    const file = String(filePath ?? '').trim()
    if (!file) {
      return { ok: false, messageId: 0, target: target.label, reason: '图片路径不能为空' }
    }

    if (!opts.skipRateLimit) {
      const gate = limiter.check(target.scope)
      if (!gate.allowed) {
        return {
          ok: false,
          messageId: 0,
          target: target.label,
          throttled: true,
          reason: gate.reason,
        }
      }
    }

    try {
      const res = await adapter.sendImage({
        scope: target.scope,
        peerId: target.peerId,
        file,
      })
      const msgId = Number(res?.messageId ?? 0)
      if (msgId > 0 && target.record) target.record.lastSentMessageId = msgId
      limiter.mark(target.scope)
      if (target.record) {
        proactive?.noteOutbound?.(target.record)
        proactive?.noteDelivered?.(target.record)
      }
      noteSelfUtterance(target, opts.logLabel || '[图片]')
      return { ok: true, messageId: msgId, target: target.label }
    } catch (err) {
      logger?.warn?.(`[yunxi-qq-core] sendImage failed to ${target.label}: ${err?.message ?? err}`)
      return { ok: false, messageId: 0, target: target.label, reason: String(err?.message ?? err) }
    }
  }

  async function sendVoice(targetInput, filePath, opts = {}) {
    const target = normalizeTarget(targetInput)
    const file = String(filePath ?? '').trim()
    if (!file) {
      return { ok: false, messageId: 0, target: target.label, reason: '音频路径不能为空' }
    }
    if (!AUDIO_EXT_RE.test(file)) {
      return {
        ok: false,
        messageId: 0,
        target: target.label,
        reason: '仅支持音频文件（wav / mp3 / opus / ogg / amr / silk / flac / m4a / aac）',
      }
    }
    if (!opts.skipFileCheck) {
      const info = await stat(file).catch(() => null)
      if (!info?.isFile()) {
        return { ok: false, messageId: 0, target: target.label, reason: '音频文件不存在' }
      }
      if (info.size > MAX_VOICE_BYTES) {
        return { ok: false, messageId: 0, target: target.label, reason: '音频文件超过 10 MB 上限' }
      }
    }

    try {
      const res = await adapter.sendVoice({
        scope: target.scope,
        peerId: target.peerId,
        file,
      })
      const msgId = Number(res?.messageId ?? 0)
      if (msgId > 0 && target.record) target.record.lastSentMessageId = msgId
      if (target.record) {
        proactive?.noteOutbound?.(target.record)
        proactive?.noteDelivered?.(target.record)
      }
      noteSelfUtterance(target, '[语音]')
      return { ok: true, messageId: msgId, target: target.label }
    } catch (err) {
      logger?.warn?.(`[yunxi-qq-core] sendVoice failed to ${target.label}: ${err?.message ?? err}`)
      return { ok: false, messageId: 0, target: target.label, reason: String(err?.message ?? err) }
    }
  }

  return {
    sendText,
    sendImage,
    sendVoice,
    imageRateLimiter: limiter,
  }
}

/**
 * Listens to DSH `session/event` and routes assistant final replies to QQ while
 * preventing `qq_send` / `qq_reply` + final text echo and enforcing `[SILENT]`.
 */
export function createOutbound({ manager, config, logger = console, sender, proactive = null }) {
  const turnToolTexts = new Map() // sessionId -> string[]
  const pendingTexts = new Map() // sessionId -> string[]
  const silentMarked = new Set() // sessionId

  function clearTurn(sessionId) {
    turnToolTexts.delete(sessionId)
    pendingTexts.delete(sessionId)
    silentMarked.delete(sessionId)
  }

  return async function onSessionEvent(...args) {
    const { session, raw } = pickSession(args)
    const sessionId = sessionIdOf(session, raw)
    if (!sessionId) return

    const record = manager.find(sessionId)
    if (!record) return

    const type = raw?.type ?? ''
    const data = raw?.data ?? {}

    if (type === 'tool/call') {
      const name = String(data.name ?? '')
      if (SELF_SENDING_TOOLS.has(name)) {
        const toolArgs = parseToolArgs(data)
        const { text: sentText } = sanitizeOutboundText(String(toolArgs?.text ?? ''))
        if (sentText) {
          const list = turnToolTexts.get(sessionId) ?? []
          list.push(sentText)
          turnToolTexts.set(sessionId, list)
        }
      }
      if (config.showToolResults && name) {
        await sender.sendText(record, `🔧 调用 ${name}`, { bypassDedupe: true, noBubbleSplit: true })
      }
      return
    }

    if (type === 'tool/result') {
      if (config.showToolResults && data.error) {
        await sender.sendText(record, `⚠️ 工具失败: ${data.error.message ?? data.error.code ?? data.error}`, {
          bypassDedupe: true,
          noBubbleSplit: true,
        })
      }
      return
    }

    if (type === 'assistant/message') {
      if (hasSelfSendingToolUse(data.message)) {
        return
      }
      const rawText = extractText(data.message)
      if (!rawText) return
      if (looksLikeLeakedToolMarkup(rawText)) {
        logger?.info?.(`[yunxi-qq-core] Dropped leaked DSML/tool markup in ${record.label}`)
        return
      }
      const { text: cleaned, silent } = sanitizeOutboundText(rawText)
      if (silent && !cleaned) {
        silentMarked.add(sessionId)
        return
      }
      if (!cleaned) return
      if (hasToolUse(data.message)) {
        // Intermediate reasoning/text paired with non-sending tool call: defer until turn/end
        const list = pendingTexts.get(sessionId) ?? []
        list.push(cleaned)
        pendingTexts.set(sessionId, list)
        return
      }
      const list = pendingTexts.get(sessionId) ?? []
      list.push(cleaned)
      pendingTexts.set(sessionId, list)
      return
    }

    if (type === 'turn/end') {
      const sentByTools = turnToolTexts.get(sessionId) ?? []
      const collected = pendingTexts.get(sessionId) ?? []
      const wasSilent = silentMarked.has(sessionId)
      clearTurn(sessionId)

      const reason = data.reason
      if (reason?.kind === 'cancelled') {
        record.turnSends = 0
        record.proactiveTurnAt = 0
        return
      }

      if (reason?.kind === 'error') {
        const errMsg =
          reason.error?.message || reason.failure?.message || reason.failure?.code || '处理消息时出错了'
        logger?.warn?.(`[yunxi-qq-core] Turn ended with error in ${record.label}: ${errMsg}`)
        record.turnSends = 0
        record.proactiveTurnAt = 0
        await sender.sendText(record, `⚠️ ${errMsg}`, { bypassDedupe: true, noBubbleSplit: true })
        return
      }

      const mergedParts = []
      for (const part of collected) {
        const trimmed = String(part ?? '').trim()
        if (!trimmed) continue
        if (mergedParts.includes(trimmed)) continue
        mergedParts.push(trimmed)
      }
      const combined = mergedParts.join('\n').trim()
      if (combined) {
        const deduped = sentByTools.length > 0 ? stripToolSentDuplicates(combined, sentByTools) : combined
        if (deduped) {
          await sender.sendText(record, deduped)
        } else {
          logger?.info?.(`[yunxi-qq-core] Skipped final text echoing qq_send/qq_reply in ${record.label}`)
        }
      } else if (wasSilent && sentByTools.length === 0) {
        proactive?.noteSilent?.(record)
      }

      record.turnSends = 0
      record.proactiveTurnAt = 0
    }
  }
}
