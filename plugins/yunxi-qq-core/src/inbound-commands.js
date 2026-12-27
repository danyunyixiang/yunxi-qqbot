import { listOf } from './config.js'

export const SUPPORTED_SLASH_COMMANDS = new Set(['/reset', '/new', '/stop', '/status', '/schedules', '/help'])

export function isOwner(config, userId) {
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

/**
 * Creates the slash command executor with strict group ownerIds enforcement.
 */
export function createSlashCommandHandler({
  config,
  manager,
  adapter,
  sender,
  schedules = null,
  clearPendingForPeer,
  logger = console,
}) {
  return async function handleSlashCommand({ cmd, arg, isGroup, scope, peerId, senderId, label }) {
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
}
