import { defineTool } from '@deepseek-ai/dsh-tools'

/**
 * Registers the exact 7 streamlined AI tools for `yunxi-qq-core`:
 * 1. `qq_send` (`text`)
 * 2. `qq_reply` (`text`, optional `message_id`)
 * 3. `qq_send_image` (`file`)
 * 4. `qq_send_voice` (`file`)
 * 5. `qq_schedule_create`
 * 6. `qq_schedule_list`
 * 7. `qq_schedule_cancel`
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

export function registerCoreTools(ctx, { manager, sender, schedules, logger = console }) {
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
