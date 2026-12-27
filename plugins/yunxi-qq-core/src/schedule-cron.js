export const MIN_INTERVAL_MS = 60_000

export function parseTimeOfDay(raw) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(String(raw ?? ''))
  if (!m) return null
  const hour = Number(m[1])
  const minute = Number(m[2])
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null
  return { hour, minute, normalized: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` }
}

export function normalizeDaysOfWeek(days) {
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
