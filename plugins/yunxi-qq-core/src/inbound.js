import { join } from 'node:path'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { joinContent, loadInboundImages } from './attachments.js'
import { appendChatLog } from './chatlog.js'
import { listOf } from './config.js'
import { expandForwardsDetailed } from './forward.js'
import { readMessage } from './onebot/segment.js'
import { peerDirName, resolvePeerWorkspace } from './workspace.js'

const DEDUPE_TTL_MS = 5 * 60_000
const MAX_FORWARD_IMAGES_PER_SESSION = 60
const SUPPORTED_SLASH_COMMANDS = new Set(['/reset', '/new', '/stop', '/status', '/schedules', '/help'])

function makeForwardImageIdAllocator(record) {
  return () => {
    record.forwardImageSeq = (Number(record.forwardImageSeq) || 0) + 1
    return `f${record.forwardImageSeq}`
  }
}

function registerForwardImages(record, items) {
  if (!record || !Array.isArray(items) || items.length === 0) return
  if (!(record.forwardImages instanceof Map)) {
    record.forwardImages = new Map()
  }
  for (const item of items) {
    if (!item?.id || !item?.url) continue
    if (record.forwardImages.has(item.id)) {
      record.forwardImages.delete(item.id)
    }
    record.forwardImages.set(item.id, item)
    while (record.forwardImages.size > MAX_FORWARD_IMAGES_PER_SESSION) {
      const oldestKey = record.forwardImages.keys().next().value
      record.forwardImages.delete(oldestKey)
    }
  }
}

function allowPrivate(config, userId) {
  if (!config.replyToPrivate) return false
  if (config.privateMode === 'disabled') return false
  if (config.privateMode === 'allowlist') {
    return listOf(config.privateAllow).includes(String(userId))
  }
  return true
}

function allowGroup(config, groupId) {
  if (config.groupMode === 'disabled') return false
  if (config.groupMode === 'allowlist') {
    return listOf(config.groupAllow).includes(String(groupId))
  }
  return true
}

function isOwner(config, userId) {
  return listOf(config.ownerIds).includes(String(userId ?? ''))
}

/**
 * Parses slash commands, automatically stripping leading/trailing group `@bot`
 * mentions and normalizing full-width slash `／` to `/`.
 */
export function parseSlashCommand(rawText, { selfNames = [], selfId = '' } = {}) {
  let text = String(rawText ?? '').trim()
  if (!text) return { cmd: '', arg: '' }

  const tokens = new Set(['机器人'])
  for (const name of selfNames) {
    const clean = String(name ?? '').trim()
    if (clean) tokens.add(clean)
  }
  if (String(selfId ?? '').trim()) tokens.add(String(selfId).trim())

  const escaped = [...tokens]
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))

  if (escaped.length > 0) {
    const leadRe = new RegExp(`^(?:@(?:${escaped.join('|')})\\s*)+`, 'i')
    const trailRe = new RegExp(`(?:\\s*@(?:${escaped.join('|')}))+$`, 'i')
    text = text.replace(leadRe, '').replace(trailRe, '').trim()
  }

  const normalized = text.replace(/／/g, '/').trim()
  const m = /^(\/[a-z]+)(?:\s+([\s\S]+))?$/i.exec(normalized)
  if (!m) return { cmd: '', arg: '' }
  return { cmd: m[1].toLowerCase(), arg: (m[2] ?? '').trim() }
}

function formatTimeShort(ts = Date.now()) {
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

function formatGroupLine(sender, text, { owner = false, ownerLabel = '主人', ts = Date.now() } = {}) {
  const name = String(sender?.card || sender?.nickname || sender?.user_id || '群友').trim()
  const uid = String(sender?.user_id ?? '')
  const badge = owner ? ` · ${ownerLabel}` : ''
  return `[${formatTimeShort(ts)} ${name}(${uid})${badge}] ${text}`
}

/**
 * Inbound QQ message processor:
 * - Allowlist gating & message_id dedupe
 * - Pure in-memory group ring buffer (zero un-triggered image downloads)
 * - Quoted reply resolution via `get_msg` including SSRF-checked quoted images
 * - Merged forward expansion (2 levels / 25 msgs / 4000 chars, inner images as `[图片]`)
 * - Strictly NO share card parsing and NO voice ASR
 * - Slash commands (`/reset`, `/stop`, `/status`, `/schedules`, `/help`): strictly `ownerIds`-only in groups
 * - 5s consecutive message coalescing + queued coalescing while busy + `/stop` cancel & queue clear
 * - Iron contract (Section 2.1): human QQ messages ALWAYS use `source: { kind: 'user' }`;
 *   handoff seeds / system notices ALWAYS use `source: { kind: 'plugin:yunxi-qq', form: 'notice' }`!
 */
export function createInbound({
  config,
  manager,
  adapter,
  sender,
  groupRing,
  contextGuard = null,
  proactive = null,
  schedules = null,
  getAttachments = () => null,
  fetchImpl = globalThis.fetch,
  logger = console,
  nowFn = () => Date.now(),
}) {
  const seenMessageIds = new Map() // message_id -> timestamp
  const mergeBatches = new Map() // peerKey -> { bodies, notices, meta, timer }
  const queuedWhileBusy = new Map() // peerKey -> { bodies, notices, meta, draining }

  function resolveCacheDir() {
    const explicit = String(config.imageCacheDir ?? '').trim()
    if (explicit) return explicit
    const runtimeRoot = String(config.runtimeRoot ?? '').trim()
    if (runtimeRoot) return join(runtimeRoot, 'cache', 'inbound')
    return join(process.cwd(), 'cache', 'inbound')
  }

  function clearPendingForPeer(scope, peerId) {
    const key = `${scope}:${peerId}`
    let cleared = 0
    const batch = mergeBatches.get(key)
    if (batch) {
      if (batch.timer) clearTimeout(batch.timer)
      cleared += batch.bodies.length
      mergeBatches.delete(key)
    }
    const queued = queuedWhileBusy.get(key)
    if (queued) {
      cleared += queued.bodies.length
      queuedWhileBusy.delete(key)
    }
    return cleared
  }

  function clearAllPending() {
    for (const batch of mergeBatches.values()) {
      if (batch.timer) clearTimeout(batch.timer)
    }
    mergeBatches.clear()
    queuedWhileBusy.clear()
  }

  async function admitContent(record, contentBlocks) {
    if (!Array.isArray(contentBlocks)) {
      return [{ type: 'text', text: String(contentBlocks ?? '') }]
    }
    if (!contentBlocks.some((b) => b?.type === 'image')) {
      return contentBlocks
    }
    const store = getAttachments?.()
    if (!store || typeof store.admitPromptContent !== 'function') {
      return contentBlocks
    }
    try {
      return await store.admitPromptContent(contentBlocks)
    } catch (err) {
      logger?.warn?.(`[yunxi-qq-core] attachments.admitPromptContent rejected batch for ${record.label}: ${err?.message ?? err}`)
      // Strip rejected image blocks rather than dropping the human text
      return contentBlocks.filter((b) => b?.type !== 'image')
    }
  }

  function dispatchTurn({
    record,
    body,
    noticeBody,
    isGroup,
    peerId,
    senderIds = [],
    lastSenderName = '',
    lastMessageId = null,
  }) {
    const key = `${record.scope}:${record.peerId}`
    const incomingSenders = senderIds.map((s) => String(s ?? '').trim()).filter(Boolean)

    if (record.busy > 0) {
      let bucket = queuedWhileBusy.get(key)
      if (!bucket) {
        bucket = {
          bodies: [],
          notices: [],
          senderIds: [],
          meta: { record, isGroup, peerId, lastSenderName, lastMessageId },
          draining: false,
        }
        queuedWhileBusy.set(key, bucket)
      }
      bucket.bodies.push(body)
      if (noticeBody) bucket.notices.push(noticeBody)
      bucket.senderIds.push(...incomingSenders)
      bucket.meta = {
        record,
        isGroup,
        peerId,
        lastSenderName: lastSenderName || bucket.meta.lastSenderName,
        lastMessageId: lastMessageId || bucket.meta.lastMessageId,
      }
      if (!bucket.draining) {
        bucket.draining = true
        manager.enqueue(record, async () => {
          const pending = queuedWhileBusy.get(key)
          queuedWhileBusy.delete(key)
          if (!pending || pending.bodies.length === 0) return
          await runSingleTurn({
            record: pending.meta.record,
            body: joinContent(pending.bodies, '\n\n'),
            noticeBody: pending.notices.join('\n\n').trim(),
            isGroup: pending.meta.isGroup,
            peerId: pending.meta.peerId,
            senderIds: pending.senderIds,
            lastSenderName: pending.meta.lastSenderName,
            lastMessageId: pending.meta.lastMessageId,
          })
        })
      }
      return
    }

    manager.enqueue(record, async () => {
      await runSingleTurn({
        record,
        body,
        noticeBody,
        isGroup,
        peerId,
        senderIds: incomingSenders,
        lastSenderName,
        lastMessageId,
      })
    })
  }

  async function runSingleTurn({
    record,
    body,
    noticeBody,
    isGroup,
    peerId,
    senderIds = [],
    lastSenderName = '',
    lastMessageId = null,
  }) {
    const maxTurnMs = Math.max(5_000, Number(config.maxTurnMs) || 600_000)
    const startedAt = nowFn()
    let timer = null

    const uniqueSenders = [...new Set(senderIds.map((s) => String(s ?? '').trim()).filter(Boolean))]
    record.turnSenderIds = uniqueSenders
    record.turnViewedForwardImages = 0
    if (uniqueSenders.length > 0) {
      record.lastSenderId = Number(uniqueSenders[uniqueSenders.length - 1]) || record.lastSenderId || null
    }
    if (lastSenderName) record.lastSenderName = lastSenderName
    if (lastMessageId) record.lastMessageId = lastMessageId

    try {
      if (!isGroup && typeof adapter?.setInputStatus === 'function') {
        adapter.setInputStatus(peerId, true).catch(() => {})
      }

      const notice = String(noticeBody ?? '').trim()
      if (notice && typeof record.agent?.inject === 'function') {
        record.agent.inject(
          createUserMessage({
            content: [{ type: 'text', text: notice }],
            source: { kind: 'plugin:yunxi-qq', form: 'notice' },
          }),
        )
      }

      const content = await admitContent(record, body)
      if (!content || content.length === 0) return

      // Iron contract (Section 2.1): normal human QQ messages MUST use source: { kind: 'user' }
      record.agent.followup(
        createUserMessage({
          content,
          source: { kind: 'user' },
        }),
      )

      const nextTurns = (manager.sessionState.turns(record.sessionId) || Number(record.turns) || 0) + 1
      record.turns = nextTurns
      manager.sessionState.setTurns(record.sessionId, nextTurns)

      const outcome = await Promise.race([
        Promise.resolve(record.agent.whenIdle?.()).then(() => 'idle'),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve('timeout'), maxTurnMs)
          timer.unref?.()
        }),
      ])

      if (outcome === 'timeout') {
        const secs = Math.max(1, Math.round((nowFn() - startedAt) / 1000))
        logger?.warn?.(`[yunxi-qq-core] Turn exceeded maxTurnMs (${secs}s) for ${record.label}, releasing queue`)
      }
    } catch (err) {
      logger?.warn?.(`[yunxi-qq-core] Turn execution failed for ${record.label}: ${err?.message ?? err}`)
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  async function handleSlashCommand({ cmd, arg, isGroup, scope, peerId, senderId, label }) {
    const sysOpts = { ignoreTurnCap: true, bypassDedupe: true, noBubbleSplit: true }

    // User-confirmed rule: in allowlisted groups, ALL slash commands are strictly ownerIds-only!
    if (isGroup && !isOwner(config, senderId)) {
      logger?.info?.(`[yunxi-qq-core] Rejected group slash command ${cmd} from non-owner ${senderId} in ${label}`)
      await sender.sendText({ scope, peerId, label }, '群聊管理命令仅限白名单主人使用。', sysOpts)
      return true
    }

    if (cmd === '/stop') {
      const existing = manager.findByPeer(scope, peerId)
      const cancelled = existing ? manager.stopTurn(existing).cancelled : false
      const cleared = clearPendingForPeer(scope, peerId)
      const note = cancelled
        ? `已中止当前回复${cleared > 0 ? `并清空 ${cleared} 条待合并消息` : ''}。`
        : cleared > 0
          ? `当前没有运行中的回复，已清空 ${cleared} 条待合并消息。`
          : '当前没有正在进行的回复。'
      await sender.sendText({ scope, peerId, label }, note, sysOpts)
      return true
    }

    if (cmd === '/reset' || cmd === '/new') {
      clearPendingForPeer(scope, peerId)
      const res = manager.reset({ scope, peerId, label }, null, arg)
      const msg = res.nextTitle
        ? `已重置会话上下文。\n新会话标题：${res.nextTitle}`
        : '已重置会话上下文。'
      await sender.sendText({ scope, peerId, label }, msg, sysOpts)
      return true
    }

    if (cmd === '/status') {
      const existing = manager.findByPeer(scope, peerId)
      const activeSchedules = schedules ? schedules.list({ scope, peerId, includeInactive: false }).length : 0
      const defProvider = String(config.provider ?? '').trim()
      const defModel = String(config.model ?? '').trim()
      const defEffort = String(config.reasoningEffort ?? '').trim()
      const modelLabel =
        defProvider && defModel
          ? `${defProvider}/${defModel}${defEffort ? ` (${defEffort})` : ''}`
          : `跟随 DSH 全局默认${defEffort ? ` (${defEffort})` : ''}`
      const lines = [
        `会话：${label}`,
        `连接：${adapter?.connected ? '在线' : '离线'}`,
        `状态：${existing ? (existing.busy > 0 ? '处理中' : '空闲') : '未激活'}`,
        `默认模型：${modelLabel}`,
        `Session：${existing?.sessionId || '(尚未创建)'}`,
        `本会话定时任务：${activeSchedules} 个`,
      ]
      await sender.sendText({ scope, peerId, label }, lines.join('\n'), sysOpts)
      return true
    }

    if (cmd === '/schedules') {
      const items = schedules ? schedules.list({ scope, peerId, includeInactive: false }) : []
      if (items.length === 0) {
        await sender.sendText({ scope, peerId, label }, '当前会话暂无活跃定时任务。', sysOpts)
        return true
      }
      const lines = ['当前会话活跃定时任务：']
      for (const s of items) {
        const nextStr = s.nextRunAt ? new Date(s.nextRunAt).toLocaleString('zh-CN') : '未知'
        lines.push(`- [${s.id}] (${s.kind}/${s.mode}) ${s.label} · 下次：${nextStr}`)
      }
      await sender.sendText({ scope, peerId, label }, lines.join('\n'), sysOpts)
      return true
    }

    if (cmd === '/help') {
      const lines = [
        '可用命令（群聊仅限白名单主人）：',
        '/reset [标题] - 重置当前会话上下文并开启新会话',
        '/stop - 立即中止当前回复并清空待合并队列',
        '/status - 查看当前会话与连接状态',
        '/schedules - 查看当前会话的活跃定时任务',
        '/help - 显示此帮助',
      ]
      await sender.sendText({ scope, peerId, label }, lines.join('\n'), sysOpts)
      return true
    }

    return false
  }

  async function onEvent(event) {
    if (event?.post_type !== 'message') return

    const selfId = String(event.self_id ?? manager.selfId ?? config.selfId ?? '')
    if (event.user_id !== undefined && selfId && String(event.user_id) === selfId) return

    // Deduplicate protocol-level message replays by message_id
    const msgId = event.message_id ?? event.message_id_v2
    const now = nowFn()
    if (msgId !== undefined && msgId !== null) {
      const key = String(msgId)
      if (seenMessageIds.has(key)) return
      seenMessageIds.set(key, now)
      if (seenMessageIds.size > 500) {
        for (const [k, ts] of seenMessageIds) {
          if (now - ts > DEDUPE_TTL_MS) seenMessageIds.delete(k)
        }
      }
    }

    const isGroup = event.message_type === 'group'
    const scope = isGroup ? 'group' : 'private'
    const peerId = String(isGroup ? event.group_id : event.user_id)
    const senderObj = event.sender ?? {}
    const senderId = String(event.user_id ?? '')
    const senderName = String(senderObj.card || senderObj.nickname || senderId || peerId)
    const label = isGroup ? `群 ${peerId}` : `私聊 ${senderName}(${peerId})`

    const allowed = isGroup ? allowGroup(config, peerId) : allowPrivate(config, peerId)
    if (!allowed) return

    const info = readMessage(event.message, {
      selfId,
      selfName: manager.selfName || event.self_name || '机器人',
    })
    if (
      !info.text &&
      info.images.length === 0 &&
      info.forwards.length === 0 &&
      info.records.length === 0 &&
      info.files.length === 0
    ) {
      return
    }

    function writeDailyChatLog(logText) {
      if (config.chatLog === false) return
      const dir = resolvePeerWorkspace(config, scope, peerId)
      if (!dir) return
      appendChatLog(
        dir,
        { who: `${senderName}(${senderId})`, text: logText || '[图片]', msgId: event.message_id },
        logger,
      ).catch(() => {})
    }

    // Resolve quoted reply metadata (needed to detect reply-to-bot in groups)
    let quoteInfo = null
    if (info.replyId && adapter) {
      try {
        const quoted = await adapter.getMessage(info.replyId)
        const quotedUserId = String(quoted?.sender?.user_id ?? '')
        const quotedName = String(quoted?.sender?.card || quoted?.sender?.nickname || quotedUserId || '某人')
        const quotedDecoded = readMessage(quoted?.message, {
          selfId,
          selfName: manager.selfName || '机器人',
        })
        quoteInfo = {
          ok: true,
          userId: quotedUserId,
          name: quotedName,
          text: (quotedDecoded.text || '[非文字内容]').replace(/\s+/g, ' ').slice(0, 120),
          rawText: quotedDecoded.text || '',
          images: quotedDecoded.images ?? [],
          imageItems: quotedDecoded.imageItems ?? [],
          forwards: quotedDecoded.forwards ?? [],
        }
      } catch (err) {
        logger?.debug?.(`[yunxi-qq-core] get_msg failed for reply ${info.replyId}: ${err?.message ?? err}`)
        quoteInfo = { ok: false, userId: '', name: '', text: '', rawText: '', images: [], imageItems: [], forwards: [] }
      }
    }
    const quotedMe = Boolean(quoteInfo?.ok && selfId && quoteInfo.userId === selfId)

    // Group trigger check (when requireMention is true, only @bot or reply-to-bot triggers)
    if (isGroup && config.requireMention && !info.atMe && !quotedMe) {
      // Pure in-memory ring buffer: ZERO un-triggered image downloads & ZERO un-triggered forward RPCs!
      writeDailyChatLog(info.text || '[图片]')
      const ownerFlag = isOwner(config, senderId)
      const ringLine = formatGroupLine(senderObj, info.text || '[图片]', {
        owner: ownerFlag,
        ownerLabel: config.ownerLabel || '主人',
        ts: now,
      })
      groupRing?.push?.(peerId, ringLine, now)
      return
    }

    // Check slash commands (strip group @bot prefix and full-width ／)
    const parsedCmd = parseSlashCommand(info.text, {
      selfNames: [manager.selfName, event.self_name],
      selfId,
    })
    if (SUPPORTED_SLASH_COMMANDS.has(parsedCmd.cmd)) {
      writeDailyChatLog(info.text || '[图片]')
      await handleSlashCommand({
        cmd: parsedCmd.cmd,
        arg: parsedCmd.arg,
        isGroup,
        scope,
        peerId,
        senderId,
        label,
      })
      return
    }

    let record = await manager.obtain({ scope, peerId, label })
    proactive?.noteInbound?.(record, now)

    const incomingMsgId = Number(event.message_id) || null
    record.lastMessageAt = now
    record.label = label

    // Check smooth context handoff BEFORE expanding forwards & assembling the turn
    if (contextGuard) {
      const seed = await contextGuard.maybeSwap(record)
      if (seed) {
        const prev = record
        record = await manager.obtain({ scope, peerId, label })
        proactive?.forget?.(prev)
        proactive?.noteInbound?.(record, now)
        record.swapSeed = seed
        record.lastSenderId = prev.lastSenderId
        record.lastSenderName = prev.lastSenderName
        record.lastMessageId = prev.lastMessageId
        record.lastMessageAt = prev.lastMessageAt
        if (prev.forwardImages instanceof Map) record.forwardImages = prev.forwardImages
        if (Number(prev.forwardImageSeq) > 0) record.forwardImageSeq = prev.forwardImageSeq
      }
    }

    // Expand merged forwards ONLY after trigger gating (direct & quoted; inner images strictly lazy-loaded!)
    const forwardOpts = {
      maxDepth: config.forwardMaxDepth ?? 2,
      maxMessages: config.forwardMaxMessages ?? 25,
      maxChars: config.forwardMaxChars ?? 4000,
      selfId,
      selfName: manager.selfName || '机器人',
      nextImageId: makeForwardImageIdAllocator(record),
      nowFn,
      logger,
    }

    let totalForwardImages = 0
    let quoteForwardText = ''
    if (quoteInfo?.ok && Array.isArray(quoteInfo.forwards) && quoteInfo.forwards.length > 0) {
      const expandedQuote = await expandForwardsDetailed(adapter, quoteInfo.forwards, forwardOpts)
      if (expandedQuote.text) {
        quoteForwardText = expandedQuote.text
      }
      if (expandedQuote.images.length > 0) {
        registerForwardImages(record, expandedQuote.images)
        totalForwardImages += expandedQuote.images.length
      }
    }

    let messageText = info.text
    if (info.forwards.length > 0) {
      const expandedDirect = await expandForwardsDetailed(adapter, info.forwards, forwardOpts)
      if (expandedDirect.text) {
        const stripped = String(info.text ?? '').replace(/\[合并转发\]/g, '').trim()
        messageText = stripped ? `${stripped}\n${expandedDirect.text}` : expandedDirect.text
      }
      if (expandedDirect.images.length > 0) {
        registerForwardImages(record, expandedDirect.images)
        totalForwardImages += expandedDirect.images.length
      }
    }

    // Write daily chatlog ONCE, including expanded direct/quoted forward contents
    const chatLogParts = []
    if (quoteForwardText) {
      chatLogParts.push(`[引用合并转发]\n${quoteForwardText}`)
    }
    chatLogParts.push(messageText || '[图片]')
    writeDailyChatLog(chatLogParts.join('\n'))

    // Download direct & quoted images ONLY when triggered (SSRF-guarded -> cache/inbound/<peerSubdir>/ + L1/L2 dedup + per-session LRU)
    const store = getAttachments?.()
    const cacheDir = resolveCacheDir()
    const peerSubdir = peerId ? peerDirName(scope, peerId) : ''
    const maxCacheFiles = isGroup
      ? Math.max(1, Number(config.maxGroupInboundImages ?? 80) || 80)
      : Math.max(1, Number(config.maxPrivateInboundImages ?? 200) || 200)
    const maxMB = Number(config.imageMaxMB) || 8

    let directImageBlocks = []
    const directSources = Array.isArray(info.imageItems) && info.imageItems.length > 0 ? info.imageItems : info.images
    if (directSources.length > 0) {
      const res = await loadInboundImages(directSources, {
        store,
        cacheDir,
        peerSubdir,
        maxCacheFiles,
        maxMB,
        fetchImpl,
        logger,
      })
      directImageBlocks = res.blocks
    }

    let quoteImageBlocks = []
    const quoteSources =
      Array.isArray(quoteInfo?.imageItems) && quoteInfo.imageItems.length > 0
        ? quoteInfo.imageItems
        : (quoteInfo?.images ?? [])
    if (quoteInfo?.ok && quoteSources.length > 0) {
      const res = await loadInboundImages(quoteSources, {
        store,
        cacheDir,
        peerSubdir,
        maxCacheFiles,
        maxMB,
        fetchImpl,
        logger,
      })
      quoteImageBlocks = res.blocks
    }

    // Assemble notice parts (ALWAYS injected via `source: { kind: 'plugin:yunxi-qq', form: 'notice' }`)
    const noticeParts = []
    if (Array.isArray(record.swapSeed) && record.swapSeed.length > 0) {
      noticeParts.push(...record.swapSeed)
      record.swapSeed = null
    }
    if (!record.promptInjected) {
      const extraPrompt = isGroup ? String(config.groupPrompt ?? '').trim() : String(config.directPrompt ?? '').trim()
      if (extraPrompt) noticeParts.push(`[会话行为补充提示]\n${extraPrompt}`)
      record.promptInjected = true
    }
    if (isGroup && groupRing) {
      const unseenBg = groupRing.takeUnseen(peerId, now)
      if (unseenBg.length > 0) {
        noticeParts.push('[群聊近期背景（自上次回复后的未读消息）]', ...unseenBg, '[群聊背景结束]')
      }
    }
    const noticeBody = noticeParts.join('\n').trim()

    // Assemble human user content blocks (sent with `source: { kind: 'user' }`)
    const userParts = []
    if (quoteInfo) {
      if (!quoteInfo.ok) {
        userParts.push('[引用了一条消息，但未能获取原文]')
      } else if (quoteForwardText) {
        const quoteAuthor = quoteInfo.userId === selfId ? '我自己' : `${quoteInfo.name}(${quoteInfo.userId})`
        const strippedQuoteText = String(quoteInfo.rawText ?? '').replace(/\[合并转发\]/g, '').trim()
        if (strippedQuoteText) {
          userParts.push(`[引用 ${quoteAuthor}：${quoteInfo.text}]`)
        } else {
          userParts.push(`[引用 ${quoteAuthor} 的合并转发]`)
        }
        userParts.push(quoteForwardText)
      } else if (quoteInfo.userId === selfId) {
        userParts.push(`[引用 我自己：${quoteInfo.text}]`)
      } else {
        userParts.push(`[引用 ${quoteInfo.name}(${quoteInfo.userId})：${quoteInfo.text}]`)
      }
      if (quoteImageBlocks.length > 0) {
        userParts.push('[被引用消息包含的图片：]', quoteImageBlocks)
      }
    }

    const ownerFlag = isOwner(config, senderId)
    const displayBody = isGroup
      ? formatGroupLine(senderObj, messageText || '[图片]', {
          owner: ownerFlag,
          ownerLabel: config.ownerLabel || '主人',
          ts: now,
        })
      : messageText || '[图片]'

    if (directImageBlocks.length > 0) {
      userParts.push(displayBody, directImageBlocks)
    } else {
      userParts.push(displayBody)
    }

    if (totalForwardImages > 0) {
      userParts.push('[提示：合并转发中的图片（[图片#fN]）未自动下载；确需看图再调用 qq_view_image 按编号查看，单轮最多 3 张]')
    }

    const body = joinContent(userParts)

    // Keep short recent rolling history for smooth context handoff seed
    record.recent.push(`${senderName}：${messageText || '[图片]'}`)
    const recentKeep = Math.max(60, (Number(config.contextMemoryKeep) || 30) * 3)
    if (record.recent.length > recentKeep) {
      record.recent.splice(0, record.recent.length - recentKeep)
    }

    // Consecutive message coalescing (`mergeWindowMs`, default 5000ms)
    const mergeMs = Math.max(0, Number(config.mergeWindowMs ?? 5000))
    const msgSenderIds = senderId ? [senderId] : []
    if (mergeMs > 0) {
      const peerKey = `${scope}:${peerId}`
      let batch = mergeBatches.get(peerKey)
      if (!batch) {
        batch = { bodies: [], notices: [], senderIds: [], meta: null, timer: null }
        mergeBatches.set(peerKey, batch)
      }
      batch.bodies.push(body)
      if (noticeBody) batch.notices.push(noticeBody)
      batch.senderIds.push(...msgSenderIds)
      batch.meta = {
        record,
        isGroup,
        peerId,
        lastSenderName: senderName,
        lastMessageId: incomingMsgId,
      }

      if (batch.timer) clearTimeout(batch.timer)
      batch.timer = setTimeout(() => {
        mergeBatches.delete(peerKey)
        dispatchTurn({
          record: batch.meta.record,
          body: joinContent(batch.bodies, '\n\n'),
          noticeBody: batch.notices.join('\n\n').trim(),
          isGroup: batch.meta.isGroup,
          peerId: batch.meta.peerId,
          senderIds: batch.senderIds,
          lastSenderName: batch.meta.lastSenderName,
          lastMessageId: batch.meta.lastMessageId,
        })
      }, mergeMs)
      batch.timer.unref?.()
      return
    }

    dispatchTurn({
      record,
      body,
      noticeBody,
      isGroup,
      peerId,
      senderIds: msgSenderIds,
      lastSenderName: senderName,
      lastMessageId: incomingMsgId,
    })
  }

  return {
    onEvent,
    clearPendingForPeer,
    clearAllPending,
  }
}
