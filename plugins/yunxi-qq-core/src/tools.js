import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { loadInboundImages } from './attachments.js'
import { peerDirName } from './workspace.js'

const MAX_FORWARD_IMAGES_PER_TURN = 3

/**
 * Registers the exact 8 streamlined AI tools for `yunxi-qq-core`:
 * 1. `qq_send` (`text`)
 * 2. `qq_reply` (`text`, optional `message_id`)
 * 3. `qq_send_image` (`file`)
 * 4. `qq_send_voice` (`file`)
 * 5. `qq_schedule_create`
 * 6. `qq_schedule_list`
 * 7. `qq_schedule_cancel`
 * 8. `qq_view_image` (`ids`)
 *
 * Strictly adheres to DSHTavern `defineTool()` author-schema DSL:
 * - `parameters`: flat property map (per-property `required: true`, NO wrapper `{ type: 'object', properties }`)
 * - `output.schema`: value schema with per-property `required: true` (NO root `required: [...]` array),
 *   and explicit `additionalProperties: true | false` on EVERY `{ type: 'object' }` node.
 *
 * Explicitly ZERO legacy removed tools (`qq_face`, `qq_react`, `qq_poke`, `qq_recall`, etc.).
 */
export const CORE_TOOL_NAMES = Object.freeze([
  'qq_send',
  'qq_reply',
  'qq_send_image',
  'qq_send_voice',
  'qq_schedule_create',
  'qq_schedule_list',
  'qq_schedule_cancel',
  'qq_view_image',
])

function requireRecord(manager, exec) {
  const record = manager.getActiveRecord(exec)
  if (!record) {
    throw new Error('该工具只能在活跃的 QQ 会话中使用（找不到对应的 QQ 会话记录）')
  }
  return record
}

function resolveCallerSenders(record) {
  if (Array.isArray(record?.turnSenderIds) && record.turnSenderIds.length > 0) {
    return record.turnSenderIds.map(String)
  }
  if (record?.lastSenderId) {
    return [String(record.lastSenderId)]
  }
  return []
}

function resolveInboundCacheDir(config) {
  const explicit = String(config?.imageCacheDir ?? '').trim()
  if (explicit) return explicit
  const runtimeRoot = String(config?.runtimeRoot ?? '').trim()
  if (runtimeRoot) return join(runtimeRoot, 'cache', 'inbound')
  return join(process.cwd(), 'cache', 'inbound')
}

export function registerCoreTools(
  ctx,
  {
    manager,
    sender,
    schedules,
    config = {},
    getAttachments = () => null,
    fetchImpl = globalThis.fetch,
    logger = console,
  },
) {
  const rawTools = ctx?.reflect?.get?.('tools') ?? ctx?.get?.('tools')
  if (!rawTools || typeof rawTools.register !== 'function') {
    logger?.info?.('[yunxi-qq-core] tools service unavailable; skipping QQ tool registration')
    return () => {}
  }

  const disposers = []
  const register = (spec) => {
    const tool = defineTool(spec)
    const dispose = rawTools.register(tool)
    if (typeof dispose === 'function') disposers.push(dispose)
    else if (dispose && typeof dispose.dispose === 'function') disposers.push(() => dispose.dispose())
  }

  // 1. qq_send
  register({
    name: 'qq_send',
    description:
      '向当前 QQ 会话发送一条普通文字消息。准备调用耗时工具（画图、语音合成）前，可先用此工具给对方一句自然简短的提示。发完后本轮正文不要重复相同内容。',
    parameters: {
      text: { type: 'string', required: true, description: '要发送的纯文本内容' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          messageId: { type: 'integer' },
          target: { type: 'string' },
          skipped: { type: 'boolean' },
          reason: { type: 'string' },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: value.ok
            ? value.skipped
              ? '消息已跳过（静默或重复）'
              : `已发送至 ${value.target}`
            : `发送失败：${value.reason || '未知原因'}`,
        },
      ],
    },
    async execute(args, exec) {
      const record = requireRecord(manager, exec)
      const text = String(args?.text ?? '')
      if (!text.trim()) throw new Error('qq_send: text 不能为空')
      const res = await sender.sendText(record, text)
      if (res.blockedByAudit) {
        throw new Error(res.reason || '内容触发外发安全审计，已拦截')
      }
      return {
        ok: Boolean(res.ok),
        messageId: Number(res.messageId ?? 0),
        target: res.target || record.label,
        ...(res.skipped ? { skipped: true } : {}),
        ...(res.reason ? { reason: res.reason } : {}),
      }
    },
  })

  // 2. qq_reply
  register({
    name: 'qq_reply',
    description: '引用某条消息向当前 QQ 会话发送文字回复（气泡带原文引用）。不填 message_id 默认引用最新一条消息。',
    parameters: {
      text: { type: 'string', required: true, description: '要发送的回复文本内容' },
      message_id: { type: 'integer', description: '可选：要引用的消息 ID，不填默认最新消息' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          messageId: { type: 'integer' },
          quoted: { type: 'integer' },
          reason: { type: 'string' },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: value.ok
            ? `已回复（引用 ${value.quoted || '无'}）`
            : `回复失败：${value.reason || '未知原因'}`,
        },
      ],
    },
    async execute(args, exec) {
      const record = requireRecord(manager, exec)
      const text = String(args?.text ?? '')
      if (!text.trim()) throw new Error('qq_reply: text 不能为空')
      const quoted = Number(args?.message_id ?? record.lastMessageId ?? 0) || 0
      const res = await sender.sendText(record, text, { replyMessageId: quoted })
      if (res.blockedByAudit) {
        throw new Error(res.reason || '内容触发外发安全审计，已拦截')
      }
      return {
        ok: Boolean(res.ok),
        messageId: Number(res.messageId ?? 0),
        quoted,
        ...(res.reason ? { reason: res.reason } : {}),
      }
    },
  })

  // 3. qq_send_image
  register({
    name: 'qq_send_image',
    description: '把一张本地图片发送到当前 QQ 会话（受发图限流保护）。file 传本地图片绝对路径。',
    parameters: {
      file: { type: 'string', required: true, description: '本地图片文件绝对路径' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          messageId: { type: 'integer' },
          target: { type: 'string', required: true },
          reason: { type: 'string' },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: value.ok
            ? `图片已发送至 ${value.target}`
            : `图片未发出${value.reason ? `：${value.reason}` : ''}`,
        },
      ],
    },
    async execute(args, exec) {
      const record = requireRecord(manager, exec)
      const file = String(args?.file ?? '').trim()
      if (!file) throw new Error('qq_send_image: file 不能为空')
      const res = await sender.sendImage(record, file)
      return {
        ok: Boolean(res.ok),
        messageId: Number(res.messageId ?? 0),
        target: res.target || record.label,
        ...(res.reason ? { reason: res.reason } : {}),
      }
    },
  })

  // 4. qq_send_voice
  register({
    name: 'qq_send_voice',
    description: '把本地音频文件（wav / mp3 / opus / ogg / amr / silk 等）作为语音条发送到当前 QQ 会话。',
    parameters: {
      file: { type: 'string', required: true, description: '本地音频文件绝对路径' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          messageId: { type: 'integer' },
          target: { type: 'string', required: true },
          reason: { type: 'string' },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: value.ok
            ? `语音已发送至 ${value.target}`
            : `语音未发出${value.reason ? `：${value.reason}` : ''}`,
        },
      ],
    },
    async execute(args, exec) {
      const record = requireRecord(manager, exec)
      const file = String(args?.file ?? '').trim()
      if (!file) throw new Error('qq_send_voice: file 不能为空')
      const res = await sender.sendVoice(record, file)
      return {
        ok: Boolean(res.ok),
        messageId: Number(res.messageId ?? 0),
        target: res.target || record.label,
        ...(res.reason ? { reason: res.reason } : {}),
      }
    },
  })

  // 5. qq_schedule_create
  register({
    name: 'qq_schedule_create',
    description:
      '为当前 QQ 会话创建持久化定时任务（重启和 /reset 均保留）。支持一次性（once）与周期（interval / daily / weekly / cron）；默认唤醒 AI 按人设自然开口（mode="ai"），也可设为纯文本零 Token 提醒（mode="text"）。群聊仅白名单主人可创建，严禁跨会话发送。',
    parameters: {
      label: { type: 'string', description: '简短任务标题' },
      kind: {
        type: 'string',
        required: true,
        enum: ['once', 'interval', 'daily', 'weekly', 'cron'],
        description: '定时类型：once / interval / daily / weekly / cron',
      },
      mode: {
        type: 'string',
        enum: ['ai', 'text'],
        description: '触发模式：ai=唤醒AI自然开口（默认）；text=纯文本零Token直发',
      },
      prompt: { type: 'string', required: true, description: '到点提醒的内容或纯文本消息' },
      runAt: { type: 'string', description: 'once 类型：ISO 8601 时间字符串（如 2026-12-17T08:00:00+08:00）' },
      delayMinutes: { type: 'number', description: 'once 类型：从现在起延迟多少分钟后触发' },
      intervalMinutes: { type: 'number', description: 'interval 类型：周期间隔分钟数（最小 1）' },
      timeOfDay: { type: 'string', description: 'daily / weekly 类型：本地触发时刻 HH:MM（如 08:30）' },
      daysOfWeek: {
        type: 'array',
        items: { type: 'integer' },
        description: 'weekly 类型：星期几数组（0=周日, 1=周一 ... 6=周六）',
      },
      cron: { type: 'string', description: 'cron 类型：5 段 cron 表达式（分 时 日 月 周）' },
      targetScope: { type: 'string', description: '禁止跨会话指定目标（保留用于防越权校验）' },
      targetPeerId: { type: 'string', description: '禁止跨会话指定目标（保留用于防越权校验）' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          schedule: { type: 'object', additionalProperties: true },
          error: { type: 'string' },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: value.ok
            ? `已创建定时任务 [${value.schedule?.id}]：${value.schedule?.label}（下次触发：${new Date(value.schedule?.nextRunAt).toLocaleString('zh-CN')}）`
            : `创建定时任务失败：${value.error}`,
        },
      ],
    },
    async execute(args, exec) {
      const record = requireRecord(manager, exec)
      const requestedScope = args?.targetScope ? String(args.targetScope).trim() : record.scope
      const requestedPeerId = args?.targetPeerId ? String(args.targetPeerId).trim() : record.peerId
      const callerUserIds = resolveCallerSenders(record)
      try {
        const created = schedules.create(
          {
            scope: requestedScope,
            peerId: requestedPeerId,
            label: args?.label,
            kind: args?.kind,
            mode: args?.mode ?? 'ai',
            prompt: args?.prompt,
            runAt: args?.runAt,
            delayMinutes: args?.delayMinutes,
            intervalMinutes: args?.intervalMinutes,
            timeOfDay: args?.timeOfDay,
            daysOfWeek: args?.daysOfWeek,
            cron: args?.cron,
          },
          {
            callerScope: record.scope,
            callerPeerId: record.peerId,
            callerUserId: callerUserIds[0] || '',
            callerUserIds,
            isConsole: false,
          },
        )
        return { ok: true, schedule: created }
      } catch (err) {
        return { ok: false, error: String(err?.message ?? err) }
      }
    },
  })

  // 6. qq_schedule_list
  register({
    name: 'qq_schedule_list',
    description: '列出当前 QQ 会话下的持久化定时任务。',
    parameters: {
      includeInactive: { type: 'boolean', description: '是否包含已完成/过期/取消的任务（默认 false）' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          schedules: {
            type: 'array',
            required: true,
            items: { type: 'object', additionalProperties: true },
          },
        },
      },
      render: (_args, value) => {
        const list = value.schedules ?? []
        if (list.length === 0) return [{ type: 'text', text: '当前会话暂无定时任务。' }]
        const lines = list.map(
          (s) =>
            `- [${s.id}] (${s.status}/${s.kind}/${s.mode}) ${s.label} · 下次：${s.nextRunAt ? new Date(s.nextRunAt).toLocaleString('zh-CN') : '-'}`,
        )
        return [{ type: 'text', text: `当前会话定时任务（${list.length} 个）：\n${lines.join('\n')}` }]
      },
    },
    async execute(args, exec) {
      const record = requireRecord(manager, exec)
      const list = schedules.list({
        scope: record.scope,
        peerId: record.peerId,
        includeInactive: Boolean(args?.includeInactive),
      })
      return { ok: true, schedules: list }
    },
  })

  // 7. qq_schedule_cancel
  register({
    name: 'qq_schedule_cancel',
    description: '取消当前 QQ 会话下的指定定时任务（群聊仅白名单主人可取消，严禁跨会话操作）。',
    parameters: {
      id: { type: 'string', required: true, description: '要取消的定时任务 ID（如 sch_xxxxxxxx）' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          id: { type: 'string', required: true },
          error: { type: 'string' },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: value.ok ? `已取消定时任务 ${value.id}` : `取消定时任务失败：${value.error || '未找到任务'}`,
        },
      ],
    },
    async execute(args, exec) {
      const record = requireRecord(manager, exec)
      const id = String(args?.id ?? '').trim()
      if (!id) throw new Error('qq_schedule_cancel: id 不能为空')
      const callerUserIds = resolveCallerSenders(record)
      try {
        const cancelled = schedules.cancel(id, {
          callerScope: record.scope,
          callerPeerId: record.peerId,
          callerUserId: callerUserIds[0] || '',
          callerUserIds,
          isConsole: false,
        })
        if (!cancelled) {
          return { ok: false, id, error: `未找到定时任务 ${id}` }
        }
        return { ok: true, id }
      } catch (err) {
        return { ok: false, id, error: String(err?.message ?? err) }
      }
    },
  })

  // 8. qq_view_image
  register({
    name: 'qq_view_image',
    description:
      '按需懒加载查看当前会话合并转发中带编号的图片（如 [图片#f1]）。仅在确实需要看图才能回答时调用，单轮最多查看 3 张；严禁传入任意 URL、本地路径或其他会话的图片编号。',
    parameters: {
      ids: {
        type: 'array',
        required: true,
        items: { type: 'string' },
        description: '要查看的合并转发图片编号数组（例如 ["f1"] 或 ["f1", "f2"]），单轮最多 3 张',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          viewedIds: {
            type: 'array',
            required: true,
            items: { type: 'string' },
          },
          summary: { type: 'string', required: true },
          imageBlocks: {
            type: 'array',
            required: true,
            items: { type: 'object', additionalProperties: true },
          },
          remainingQuota: { type: 'integer' },
          skipped: {
            type: 'array',
            items: { type: 'string' },
          },
        },
      },
      render: (_args, value) => {
        const blocks = [{ type: 'text', text: String(value?.summary || '') }]
        if (Array.isArray(value?.imageBlocks) && value.imageBlocks.length > 0) {
          blocks.push(...value.imageBlocks)
        }
        return blocks
      },
    },
    async execute(args, exec) {
      const record = requireRecord(manager, exec)
      const rawIds = Array.isArray(args?.ids) ? args.ids : []
      const requestedIds = []
      const seen = new Set()
      for (const raw of rawIds) {
        const clean = String(raw ?? '').trim()
        if (!clean || seen.has(clean)) continue
        seen.add(clean)
        requestedIds.push(clean)
      }

      const alreadyViewed = Math.max(0, Number(record.turnViewedForwardImages) || 0)
      const remaining = Math.max(0, MAX_FORWARD_IMAGES_PER_TURN - alreadyViewed)

      if (requestedIds.length === 0) {
        return {
          ok: false,
          viewedIds: [],
          summary: 'qq_view_image: ids 不能为空（请传入当前会话合并转发中的图片编号，例如 ["f1"]）。',
          imageBlocks: [],
          remainingQuota: remaining,
          skipped: [],
        }
      }

      if (remaining <= 0) {
        return {
          ok: false,
          viewedIds: [],
          summary: `已达本轮查看合并转发图片上限（单轮最多 ${MAX_FORWARD_IMAGES_PER_TURN} 张），本轮无法继续加载更多图片。`,
          imageBlocks: [],
          remainingQuota: 0,
          skipped: requestedIds,
        }
      }

      const registry = record.forwardImages instanceof Map ? record.forwardImages : new Map()
      const validEntries = []
      const invalidIds = []
      for (const id of requestedIds) {
        const entry = registry.get(id)
        if (entry && entry.url) {
          validEntries.push(entry)
        } else {
          invalidIds.push(id)
        }
      }

      const allowedEntries = validEntries.slice(0, remaining)
      const overCapIds = validEntries.slice(remaining).map((e) => e.id)

      if (allowedEntries.length === 0) {
        return {
          ok: false,
          viewedIds: [],
          summary: `未在当前会话的合并转发记录中找到图片编号：${invalidIds.join(', ')}（仅允许查看当前会话近期合并转发中带 #fN 编号的图片）。`,
          imageBlocks: [],
          remainingQuota: remaining,
          skipped: invalidIds,
        }
      }

      const isGroup = record.scope === 'group'
      const peerSubdir = record.peerId ? peerDirName(record.scope, record.peerId) : ''
      const cacheDir = resolveInboundCacheDir(config)
      const maxCacheFiles = isGroup
        ? Math.max(1, Number(config?.maxGroupInboundImages ?? 80) || 80)
        : Math.max(1, Number(config?.maxPrivateInboundImages ?? 200) || 200)
      const maxMB = Number(config?.imageMaxMB) || 8
      const store = typeof getAttachments === 'function' ? getAttachments() : null

      // Synchronously reserve quota BEFORE awaiting I/O to eliminate parallel tool-call TOCTOU races
      const reservedCount = allowedEntries.length
      record.turnViewedForwardImages = alreadyViewed + reservedCount

      let loadRes = null
      let blocks = []
      const loadedEntries = []
      const failedIds = []
      let viewedCount = 0

      try {
        loadRes = await loadInboundImages(
          allowedEntries.map((e) => ({ url: e.url, fileUnique: e.fileUnique || '' })),
          {
            store,
            cacheDir,
            peerSubdir,
            maxCacheFiles,
            maxMB,
            fetchImpl,
            logger,
          },
        )
        blocks = Array.isArray(loadRes.blocks) ? loadRes.blocks : []
        const loadedSet = new Set(Array.isArray(loadRes.loadedIndices) ? loadRes.loadedIndices : [])
        for (let i = 0; i < allowedEntries.length; i += 1) {
          if (loadedSet.has(i) && loadedEntries.length < blocks.length) {
            loadedEntries.push(allowedEntries[i])
          } else {
            failedIds.push(allowedEntries[i].id)
          }
        }
        viewedCount = loadedEntries.length
      } finally {
        const refund = Math.max(0, reservedCount - viewedCount)
        if (refund > 0) {
          record.turnViewedForwardImages = Math.max(0, (Number(record.turnViewedForwardImages) || 0) - refund)
        }
      }

      const nextRemaining = Math.max(0, MAX_FORWARD_IMAGES_PER_TURN - (Number(record.turnViewedForwardImages) || 0))

      const notes = []
      if (loadedEntries.length > 0) {
        const desc = loadedEntries
          .map((e) => (e.sender ? `${e.id}（${e.sender}）` : e.id))
          .join('、')
        notes.push(`已加载合并转发图片：${desc}（本轮剩余额度 ${nextRemaining}/${MAX_FORWARD_IMAGES_PER_TURN}）`)
      } else {
        notes.push(
          store && typeof store.saveImages === 'function'
            ? '未能加载所选合并转发图片'
            : '未能加载图片（宿主附件服务 attachments 不可用）',
        )
      }
      if (overCapIds.length > 0) {
        notes.push(`已达本轮看图上限（${MAX_FORWARD_IMAGES_PER_TURN} 张），已跳过：${overCapIds.join(', ')}`)
      }
      if (invalidIds.length > 0) {
        notes.push(`以下编号在当前会话不存在或已过期：${invalidIds.join(', ')}`)
      }
      if (failedIds.length > 0 && loadRes.errors.length > 0) {
        notes.push(`加载失败（${failedIds.join(', ')}）：${loadRes.errors.join('；')}`)
      }

      return {
        ok: loadedEntries.length > 0 && blocks.length > 0,
        viewedIds: loadedEntries.map((e) => e.id),
        summary: notes.join('；'),
        imageBlocks: blocks,
        remainingQuota: nextRemaining,
        skipped: [...overCapIds, ...invalidIds, ...failedIds],
      }
    },
  })

  return () => {
    for (const dispose of disposers.splice(0)) {
      try {
        dispose()
      } catch {
        // Ignore tool dispose error
      }
    }
  }
}
