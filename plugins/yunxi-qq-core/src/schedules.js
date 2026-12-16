import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { readJsonSafeSync, writeJsonAtomicSync } from './atomic-fs.js'
import { listOf, resolveStateDir } from './config.js'

const VALID_KINDS = new Set(['once', 'interval', 'daily', 'weekly', 'cron'])
const VALID_MODES = new Set(['ai', 'text'])
const MIN_INTERVAL_MS = 60_000
const TICK_INTERVAL_MS = 15_000

function parseTimeOfDay(raw) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(String(raw ?? ''))
  if (!m) return null
  const hour = Number(m[1])
  const minute = Number(m[2])
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null
  return { hour, minute, normalized: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` }
}

function normalizeDaysOfWeek(days) {
  if (!Array.isArray(days) || days.length === 0) return []
  const set = new Set()
  for (const d of days) {
    const n = Number(d)
    if (!Number.isInteger(n)) continue
    if (n === 7) set.add(0)
    else if (n >= 0 && n <= 6) set.add(n)
  }
  return [...set].sort((a, b) => a - b)
}

function parseCronField(field, min, max, { mapSevenToZero = false } = {}) {
  const text = String(field ?? '').trim()
  if (!text) return null
  const values = new Set()

  for (const part of text.split(',')) {
    const seg = part.trim()
    if (!seg) return null
    const [rangeStr, stepStr] = seg.split('/')
    const step = stepStr === undefined ? 1 : Number(stepStr)
    if (!Number.isInteger(step) || step <= 0) return null

    let start = min
    let end = max
    if (rangeStr !== '*') {
      if (rangeStr.includes('-')) {
        const [a, b] = rangeStr.split('-').map(Number)
        if (!Number.isInteger(a) || !Number.isInteger(b)) return null
        start = a
        end = b
      } else {
        const single = Number(rangeStr)
        if (!Number.isInteger(single)) return null
        start = single
        end = stepStr === undefined ? single : max
      }
    }

    if (start > end) return null
    for (let v = start; v <= end; v += step) {
      const normalized = mapSevenToZero && v === 7 ? 0 : v
      if (normalized < min || normalized > max) return null
      values.add(normalized)
    }
  }

  return values.size > 0 ? values : null
}

export function parseBasicCron(expr) {
  const parts = String(expr ?? '').trim().split(/\s+/)
  if (parts.length !== 5) return null
  const minutes = parseCronField(parts[0], 0, 59)
  const hours = parseCronField(parts[1], 0, 23)
  const dom = parseCronField(parts[2], 1, 31)
  const months = parseCronField(parts[3], 1, 12)
  const dow = parseCronField(parts[4], 0, 6, { mapSevenToZero: true })
  if (!minutes || !hours || !dom || !months || !dow) return null
  return {
    minutes,
    hours,
    dom,
    months,
    dow,
    domWildcard: parts[2] === '*',
    dowWildcard: parts[4] === '*',
  }
}

export function computeNextCronRun(expr, afterMs) {
  const parsed = parseBasicCron(expr)
  if (!parsed) throw new Error(`Invalid 5-field cron expression: "${expr}"`)

  const cursor = new Date(afterMs)
  cursor.setSeconds(0, 0)
  cursor.setMinutes(cursor.getMinutes() + 1)

  const maxMinutes = 366 * 24 * 60
  for (let i = 0; i < maxMinutes; i += 1) {
    const month = cursor.getMonth() + 1
    if (!parsed.months.has(month)) {
      cursor.setMonth(cursor.getMonth() + 1, 1)
      cursor.setHours(0, 0, 0, 0)
      continue
    }

    const domMatch = parsed.dom.has(cursor.getDate())
    const dowMatch = parsed.dow.has(cursor.getDay())
    const dayOk =
      parsed.domWildcard && parsed.dowWildcard
        ? true
        : parsed.domWildcard
          ? dowMatch
          : parsed.dowWildcard
            ? domMatch
            : domMatch || dowMatch

    if (!dayOk) {
      cursor.setDate(cursor.getDate() + 1)
      cursor.setHours(0, 0, 0, 0)
      continue
    }

    if (!parsed.hours.has(cursor.getHours())) {
      cursor.setHours(cursor.getHours() + 1, 0, 0, 0)
      continue
    }

    if (!parsed.minutes.has(cursor.getMinutes())) {
      cursor.setMinutes(cursor.getMinutes() + 1, 0, 0)
      continue
    }

    if (cursor.getTime() > afterMs) return cursor.getTime()
    cursor.setMinutes(cursor.getMinutes() + 1, 0, 0)
  }

  throw new Error(`Cron expression "${expr}" has no upcoming firing time within 1 year`)
}

export function computeNextRunAt(schedule, afterMs) {
  const kind = schedule.kind
  if (kind === 'once') {
    const ts = typeof schedule.runAt === 'number' ? schedule.runAt : Date.parse(String(schedule.runAt ?? ''))
    if (!Number.isFinite(ts)) throw new Error('One-shot schedule requires a valid runAt timestamp')
    return ts
  }

  if (kind === 'interval') {
    const step = Math.max(MIN_INTERVAL_MS, Number(schedule.intervalMs) || 0)
    if (!Number.isFinite(step) || step < MIN_INTERVAL_MS) {
      throw new Error('Interval schedule requires intervalMs >= 60000')
    }
    const base = Number(schedule.nextRunAt)
    if (Number.isFinite(base) && base > afterMs) return base
    if (Number.isFinite(base) && base > 0) {
      const missedSteps = Math.floor((afterMs - base) / step) + 1
      return base + missedSteps * step
    }
    return afterMs + step
  }

  if (kind === 'daily') {
    const tod = parseTimeOfDay(schedule.timeOfDay)
    if (!tod) throw new Error('Daily schedule requires timeOfDay in HH:MM format')
    const d = new Date(afterMs)
    d.setHours(tod.hour, tod.minute, 0, 0)
    if (d.getTime() <= afterMs) d.setDate(d.getDate() + 1)
    return d.getTime()
  }

  if (kind === 'weekly') {
    const tod = parseTimeOfDay(schedule.timeOfDay)
    if (!tod) throw new Error('Weekly schedule requires timeOfDay in HH:MM format')
    const days = normalizeDaysOfWeek(schedule.daysOfWeek)
    if (days.length === 0) throw new Error('Weekly schedule requires non-empty daysOfWeek (0-6)')
    const daySet = new Set(days)
    const d = new Date(afterMs)
    d.setHours(tod.hour, tod.minute, 0, 0)
    for (let offset = 0; offset <= 7; offset += 1) {
      const candidate = new Date(d.getTime())
      candidate.setDate(d.getDate() + offset)
      if (daySet.has(candidate.getDay()) && candidate.getTime() > afterMs) {
        return candidate.getTime()
      }
    }
    throw new Error('Could not calculate next weekly firing time')
  }

  if (kind === 'cron') {
    return computeNextCronRun(schedule.cron, afterMs)
  }

  throw new Error(`Unsupported schedule kind: ${kind}`)
}

/**
 * Persistent QQ Schedule Engine backed by atomic `state/schedules.json`.
 * - Survives DSH restarts and `/reset`.
 * - Startup Offline Misfire policy:
 *   - One-shot missed beyond `scheduleMisfireGraceMs` (default 10m) -> marked `expired`, never fired late.
 *   - Recurring missed while offline -> recalculates next strictly-future firing time (no burst storm).
 * - Permission isolation:
 *   - Private chats: allowed within per-peer/total caps.
 *   - Groups: strictly `ownerIds`-only for create/cancel from QQ tools.
 *   - Strictly forbids cross-peer sending from AI tools.
 * - Dual trigger mode:
 *   - Default `ai`: wakes peer agent with `source: { kind: 'plugin:yunxi-qq', form: 'notice' }`.
 *   - Optional `text`: sends plain text directly (zero LLM tokens).
 */
export function createScheduleEngine({
  config,
  manager,
  sender,
  logger = console,
  filePath = '',
  nowFn = () => Date.now(),
}) {
  const storePath = filePath || join(resolveStateDir(config), 'schedules.json')
  const state = { version: 1, schedules: [] }
  const inFlight = new Set()
  let timer = null
  let stopped = true

  function load() {
    const loaded = readJsonSafeSync(storePath, null)
    if (loaded && typeof loaded === 'object' && Array.isArray(loaded.schedules)) {
      state.schedules = loaded.schedules.map((s) => ({ ...s }))
    }
  }

  function persist() {
    if (!storePath) return
    try {
      writeJsonAtomicSync(storePath, state)
    } catch (err) {
      logger?.warn?.(`[yunxi-qq-core] Failed to persist schedules.json: ${err?.message ?? err}`)
    }
  }

  function getLimits() {
    return {
      maxPerPeer: Math.max(1, Number(config.scheduleMaxPerPeer ?? 10)),
      maxTotal: Math.max(1, Number(config.scheduleMaxTotal ?? 50)),
      misfireGraceMs: Math.max(0, Number(config.scheduleMisfireGraceMs ?? 600_000)),
    }
  }

  /**
   * Startup Offline Misfire reconciliation.
   */
  function reconcileOnStartup(now = nowFn()) {
    const { misfireGraceMs } = getLimits()
    let changed = false

    for (const sch of state.schedules) {
      if (sch.status !== 'active') continue
      const due = Number(sch.nextRunAt)
      if (!Number.isFinite(due)) {
        sch.status = 'expired'
        sch.misfireReason = 'Invalid nextRunAt'
        changed = true
        continue
      }

      if (sch.kind === 'once') {
        if (due <= now && now - due > misfireGraceMs) {
          sch.status = 'expired'
          sch.misfireReason = `离线错过执行时间超过宽限期（${Math.round((now - due) / 60_000)} 分钟 > ${Math.round(misfireGraceMs / 60_000)} 分钟）`
          changed = true
          logger?.warn?.(
            `[yunxi-qq-core] Schedule ${sch.id} (${sch.label || sch.prompt.slice(0, 20)}) expired due to offline misfire`,
          )
        }
      } else if (due <= now) {
        try {
          const recalculated = computeNextRunAt({ ...sch, nextRunAt: due }, now)
          sch.nextRunAt = recalculated
          sch.misfireReason = `离线期间跳过已过期周期，已重算至 ${new Date(recalculated).toISOString()}`
          changed = true
          logger?.info?.(
            `[yunxi-qq-core] Recurring schedule ${sch.id} recalculated nextRunAt -> ${new Date(recalculated).toISOString()}`,
          )
        } catch (err) {
          sch.status = 'expired'
          sch.misfireReason = `重算失败: ${err?.message ?? err}`
          changed = true
        }
      }
    }

    if (changed) persist()
    return changed
  }

  function assertPermission({
    scope,
    peerId,
    callerScope,
    callerPeerId,
    callerUserId,
    callerUserIds = null,
    isConsole = false,
  }) {
    if (isConsole) return
    if (scope !== callerScope || String(peerId) !== String(callerPeerId)) {
      throw new Error('严禁跨会话创建或取消定时任务（仅允许操作当前会话）')
    }
    if (callerScope === 'group') {
      const owners = new Set(listOf(config.ownerIds))
      const contributors =
        Array.isArray(callerUserIds) && callerUserIds.length > 0
          ? callerUserIds.map((id) => String(id ?? '').trim()).filter(Boolean)
          : callerUserId
            ? [String(callerUserId).trim()]
            : []
      if (contributors.length === 0 || !contributors.every((uid) => owners.has(uid))) {
        throw new Error('群聊定时任务仅限白名单主人创建或取消')
      }
    }
  }

  function create(input, context = {}) {
    const scope = input?.scope === 'group' ? 'group' : 'private'
    const peerId = String(input?.peerId ?? '').trim()
    if (!peerId) throw new Error('peerId is required')

    assertPermission({
      scope,
      peerId,
      callerScope: context.callerScope ?? scope,
      callerPeerId: context.callerPeerId ?? peerId,
      callerUserId: context.callerUserId ?? '',
      callerUserIds: context.callerUserIds ?? null,
      isConsole: Boolean(context.isConsole),
    })

    const kind = String(input?.kind ?? 'once').trim().toLowerCase()
    if (!VALID_KINDS.has(kind)) {
      throw new Error(`Unsupported schedule kind "${kind}" (expected once|interval|daily|weekly|cron)`)
    }

    const mode = String(input?.mode ?? 'ai').trim().toLowerCase()
    if (!VALID_MODES.has(mode)) {
      throw new Error(`Unsupported trigger mode "${mode}" (expected ai|text)`)
    }

    const prompt = String(input?.prompt ?? '').trim()
    if (!prompt) throw new Error('Schedule prompt/message text is required')

    const limits = getLimits()
    const activeAll = state.schedules.filter((s) => s.status === 'active')
    if (activeAll.length >= limits.maxTotal) {
      throw new Error(`全局活跃定时任务已达上限（${limits.maxTotal} 个）`)
    }
    const activePeer = activeAll.filter((s) => s.scope === scope && s.peerId === peerId)
    if (activePeer.length >= limits.maxPerPeer) {
      throw new Error(`当前会话活跃定时任务已达上限（${limits.maxPerPeer} 个）`)
    }

    const now = nowFn()
    let runAtIso = null
    let intervalMs = null
    let timeOfDay = ''
    let daysOfWeek = []
    let cron = ''

    if (kind === 'once') {
      let targetTs = NaN
      if (input.runAt !== undefined && input.runAt !== null && input.runAt !== '') {
        targetTs = typeof input.runAt === 'number' ? input.runAt : Date.parse(String(input.runAt))
      } else if (Number.isFinite(Number(input.delayMinutes)) && Number(input.delayMinutes) > 0) {
        targetTs = now + Number(input.delayMinutes) * 60_000
      } else if (Number.isFinite(Number(input.delaySeconds)) && Number(input.delaySeconds) > 0) {
        targetTs = now + Number(input.delaySeconds) * 1000
      }
      if (!Number.isFinite(targetTs)) {
        throw new Error('One-shot schedule requires runAt (ISO/ms) or delayMinutes > 0')
      }
      if (targetTs <= now - limits.misfireGraceMs) {
        throw new Error('Scheduled time is already too far in the past')
      }
      runAtIso = new Date(targetTs).toISOString()
    } else if (kind === 'interval') {
      const ms =
        Number.isFinite(Number(input.intervalMs)) && Number(input.intervalMs) > 0
          ? Number(input.intervalMs)
          : Number(input.intervalMinutes) * 60_000
      if (!Number.isFinite(ms) || ms < MIN_INTERVAL_MS) {
        throw new Error('Interval schedule requires intervalMinutes >= 1 (or intervalMs >= 60000)')
      }
      intervalMs = Math.floor(ms)
    } else if (kind === 'daily') {
      const tod = parseTimeOfDay(input.timeOfDay)
      if (!tod) throw new Error('Daily schedule requires timeOfDay in HH:MM format')
      timeOfDay = tod.normalized
    } else if (kind === 'weekly') {
      const tod = parseTimeOfDay(input.timeOfDay)
      if (!tod) throw new Error('Weekly schedule requires timeOfDay in HH:MM format')
      timeOfDay = tod.normalized
      daysOfWeek = normalizeDaysOfWeek(input.daysOfWeek)
      if (daysOfWeek.length === 0) throw new Error('Weekly schedule requires daysOfWeek (array of 0-6)')
    } else if (kind === 'cron') {
      cron = String(input.cron ?? '').trim()
      if (!parseBasicCron(cron)) throw new Error(`Invalid 5-field cron expression: "${cron}"`)
    }

    const schedule = {
      id: `sch_${randomUUID().slice(0, 8)}`,
      scope,
      peerId,
      label: String(input?.label ?? '').trim().slice(0, 64) || prompt.slice(0, 24),
      kind,
      mode,
      prompt,
      runAt: runAtIso,
      intervalMs,
      timeOfDay,
      daysOfWeek,
      cron,
      status: 'active',
      nextRunAt: 0,
      lastRunAt: null,
      runCount: 0,
      createdAt: now,
      createdBy: String(context.createdBy ?? (context.isConsole ? 'console' : context.callerUserId || 'agent')),
      misfireReason: '',
    }

    schedule.nextRunAt = computeNextRunAt(schedule, now)
    state.schedules.push(schedule)
    persist()
    logger?.info?.(
      `[yunxi-qq-core] Created schedule ${schedule.id} (${schedule.kind}/${schedule.mode}) for ${scope}:${peerId} -> ${new Date(schedule.nextRunAt).toISOString()}`,
    )
    return { ...schedule }
  }

  function list({ scope = '', peerId = '', includeInactive = true } = {}) {
    return state.schedules
      .filter((s) => {
        if (scope && s.scope !== scope) return false
        if (peerId && s.peerId !== String(peerId)) return false
        if (!includeInactive && s.status !== 'active') return false
        return true
      })
      .map((s) => ({ ...s }))
      .sort((a, b) => (a.nextRunAt || 0) - (b.nextRunAt || 0))
  }

  function get(id) {
    const targetId = String(id ?? '').trim()
    const sch = state.schedules.find((s) => s.id === targetId)
    return sch ? { ...sch } : null
  }

  function cancel(id, context = {}) {
    const targetId = String(id ?? '').trim()
    const sch = state.schedules.find((s) => s.id === targetId)
    if (!sch) return null

    assertPermission({
      scope: sch.scope,
      peerId: sch.peerId,
      callerScope: context.callerScope ?? sch.scope,
      callerPeerId: context.callerPeerId ?? sch.peerId,
      callerUserId: context.callerUserId ?? '',
      callerUserIds: context.callerUserIds ?? null,
      isConsole: Boolean(context.isConsole),
    })

    sch.status = 'cancelled'
    persist()
    logger?.info?.(`[yunxi-qq-core] Cancelled schedule ${sch.id} for ${sch.scope}:${sch.peerId}`)
    return { ...sch }
  }

  function remove(id, context = {}) {
    const targetId = String(id ?? '').trim()
    const idx = state.schedules.findIndex((s) => s.id === targetId)
    if (idx < 0) return null
    const sch = state.schedules[idx]

    assertPermission({
      scope: sch.scope,
      peerId: sch.peerId,
      callerScope: context.callerScope ?? sch.scope,
      callerPeerId: context.callerPeerId ?? sch.peerId,
      callerUserId: context.callerUserId ?? '',
      callerUserIds: context.callerUserIds ?? null,
      isConsole: Boolean(context.isConsole),
    })

    state.schedules.splice(idx, 1)
    persist()
    logger?.info?.(`[yunxi-qq-core] Removed schedule ${sch.id} for ${sch.scope}:${sch.peerId}`)
    return { ...sch }
  }

  async function executeSchedule(sch, now) {
    if (sch.mode === 'text') {
      await sender.sendText(
        { scope: sch.scope, peerId: sch.peerId },
        sch.prompt,
        { ignoreTurnCap: true, bypassDedupe: true },
      )
      return
    }

    // Default AI-wake mode: STRICTLY uses `source: { kind: 'plugin:yunxi-qq', form: 'notice' }`
    const label = sch.scope === 'group' ? `群 ${sch.peerId}` : `私聊 ${sch.peerId}`
    const record = await manager.obtain({ scope: sch.scope, peerId: sch.peerId, label })
    const noticeText = [
      `【定时提醒触发·${sch.label}】`,
      `约定内容：${sch.prompt}`,
      '请按你的角色口吻自然向对方开口传达这条提醒；如果此刻明显不适合打扰，可仅回复 [SILENT]。',
    ].join('\n')

    await manager.enqueue(record, async () => {
      record.agent.followup(
        createUserMessage({
          content: [{ type: 'text', text: noticeText }],
          source: {
            kind: 'plugin:yunxi-qq',
            form: 'notice',
            scheduleId: sch.id,
          },
        }),
      )
      const maxTurnMs = Math.max(5_000, Number(config.maxTurnMs) || 600_000)
      await Promise.race([
        Promise.resolve(record.agent.whenIdle?.()).then(() => 'idle'),
        new Promise((resolve) => {
          const t = setTimeout(() => resolve('timeout'), maxTurnMs)
          t.unref?.()
        }),
      ])
    })
  }

  async function tick(now = nowFn()) {
    const dueList = state.schedules.filter(
      (s) => s.status === 'active' && Number.isFinite(s.nextRunAt) && s.nextRunAt <= now && !inFlight.has(s.id),
    )
    if (dueList.length === 0) return 0

    let fired = 0
    for (const sch of dueList) {
      // Double-check one-shot grace window even during runtime stalls
      const { misfireGraceMs } = getLimits()
      if (sch.kind === 'once' && now - sch.nextRunAt > misfireGraceMs) {
        sch.status = 'expired'
        sch.misfireReason = '超出宽限期，自动标为过期'
        persist()
        continue
      }

      inFlight.add(sch.id)
      // Advance schedule state before execution so crashes/slow turns cannot double-fire
      sch.lastRunAt = now
      sch.runCount = (Number(sch.runCount) || 0) + 1
      if (sch.kind === 'once') {
        sch.status = 'completed'
      } else {
        try {
          sch.nextRunAt = computeNextRunAt(sch, now)
        } catch (err) {
          sch.status = 'expired'
          sch.misfireReason = `下次执行时间计算失败: ${err?.message ?? err}`
        }
      }
      persist()

      try {
        await executeSchedule(sch, now)
        fired += 1
      } catch (err) {
        logger?.warn?.(`[yunxi-qq-core] Schedule ${sch.id} execution failed: ${err?.message ?? err}`)
      } finally {
        inFlight.delete(sch.id)
      }
    }

    return fired
  }

  load()
  reconcileOnStartup(nowFn())

  function start() {
    if (!stopped) return
    stopped = false
    timer = setInterval(() => {
      void tick()
    }, TICK_INTERVAL_MS)
    timer.unref?.()
  }

  function stop() {
    stopped = true
    if (timer) {
      clearInterval(timer)
      timer = null
    }
  }

  return {
    storePath,
    start,
    stop,
    tick,
    reconcileOnStartup,
    create,
    get,
    list,
    cancel,
    remove,
    getLimits,
    activeCount() {
      return state.schedules.filter((s) => s.status === 'active').length
    },
  }
}
