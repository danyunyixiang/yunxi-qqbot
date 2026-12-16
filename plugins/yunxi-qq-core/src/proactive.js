import { createUserMessage } from '@deepseek-ai/dsh-llm'

const TICK_MS = 60_000
const FIRE_TIMEOUT_MS = 300_000

function localDayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function parseQuietHours(text) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*[-~～—]\s*(\d{1,2}):(\d{2})\s*$/.exec(String(text ?? ''))
  if (!m) return null
  const from = Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2]))
  const to = Math.min(23, Number(m[3])) * 60 + Math.min(59, Number(m[4]))
  return { from, to }
}

export function inQuietHours(range, date = new Date()) {
  if (!range) return false
  const cur = date.getHours() * 60 + date.getMinutes()
  return range.from <= range.to
    ? cur >= range.from && cur < range.to
    : cur >= range.from || cur < range.to
}

/**
 * Adaptive Idle Proactive Outreach (private chats by default):
 * - Respects quiet hours (`proactiveQuietHours`) & daily cap (`proactiveMaxPerDay`, counting `[SILENT]`).
 * - Rolls initial idle threshold with random jitter in `[proactiveSilentMinMs, proactiveSilentMaxMs]` (30~50m).
 * - Multiplies next required interval by `proactiveBackoffFactor` (1.8x) when unanswered.
 * - Auto-pauses after `proactiveMaxConsecutiveUnanswered` (default 2) consecutive unanswered
 *   attempts until the user speaks again (`noteInbound`).
 * - Always wakes agent with `source: { kind: 'plugin:yunxi-qq', form: 'notice' }`.
 */
export function createProactiveOutreach({
  config,
  manager,
  adapter = null,
  logger = console,
  rng = Math.random,
  nowFn = () => Date.now(),
}) {
  const peerStates = new Map() // `${scope}:${peerId}` -> state
  let timer = null
  let stopped = true
  let ticking = false

  function peerKeyOf(record) {
    return `${record.scope}:${record.peerId}`
  }

  function rollInitialWaitMs() {
    const minMs = Math.max(1_000, Number(config.proactiveSilentMinMs ?? 1_800_000))
    const maxMs = Math.max(minMs, Number(config.proactiveSilentMaxMs ?? 3_000_000))
    const r = Math.min(1, Math.max(0, Number(rng())))
    return Math.round(minMs + r * (maxMs - minMs))
  }

  function backoffFactor() {
    return Math.max(1, Number(config.proactiveBackoffFactor ?? 1.8))
  }

  function maxConsecutiveUnanswered() {
    return Math.max(1, Number(config.proactiveMaxConsecutiveUnanswered ?? 2))
  }

  function maxPerDay() {
    const raw = Number(config.proactiveMaxPerDay ?? 5)
    if (Number.isFinite(raw) && raw < 0) return Infinity
    return Math.max(0, raw)
  }

  function stateOf(record, now = nowFn()) {
    const key = peerKeyOf(record)
    let st = peerStates.get(key)
    if (!st) {
      const initialWait = rollInitialWaitMs()
      st = {
        lastActivityAt: Number(record.lastActive) || now,
        lastProactiveAt: 0,
        baseThresholdMs: initialWait,
        nextThresholdMs: initialWait,
        consecutiveUnanswered: 0,
        paused: false,
        dayKey: localDayKey(new Date(now)),
        count: 0,
        silentCount: 0,
        deliveredCount: 0,
        pending: false,
      }
      peerStates.set(key, st)
    }
    return st
  }

  function noteInbound(record, now = nowFn()) {
    if (!record?.peerId) return
    const st = stateOf(record, now)
    const freshWait = rollInitialWaitMs()
    st.lastActivityAt = now
    st.consecutiveUnanswered = 0
    st.paused = false
    st.baseThresholdMs = freshWait
    st.nextThresholdMs = freshWait
    st.pending = false
  }

  function noteOutbound(record, now = nowFn()) {
    if (!record?.peerId) return
    const st = stateOf(record, now)
    st.lastActivityAt = now
  }

  function noteDelivered(record) {
    if (!record?.peerId) return
    const st = peerStates.get(peerKeyOf(record))
    if (st && st.pending) {
      st.pending = false
      st.deliveredCount += 1
    }
  }

  function noteSilent(record) {
    if (!record?.peerId) return
    const st = peerStates.get(peerKeyOf(record))
    if (st) {
      st.pending = false
      st.silentCount += 1
    }
  }

  function forget(record) {
    if (!record?.peerId) return
    peerStates.delete(peerKeyOf(record))
  }

  function getPeerState(record) {
    if (!record?.peerId) return null
    const st = peerStates.get(peerKeyOf(record))
    return st ? { ...st } : null
  }

  async function fire(record, st, idleMin, now) {
    const dk = localDayKey(new Date(now))
    if (st.dayKey !== dk) {
      st.dayKey = dk
      st.count = 0
      st.silentCount = 0
      st.deliveredCount = 0
    }

    // Count every proactive attempt (including [SILENT]) toward daily cap
    st.count += 1
    st.lastProactiveAt = now
    st.lastActivityAt = now
    st.pending = true
    st.consecutiveUnanswered += 1

    const pauseLimit = maxConsecutiveUnanswered()
    if (st.consecutiveUnanswered >= pauseLimit) {
      st.paused = true
      logger?.info?.(
        `[yunxi-qq-core] ${record.label} reached ${st.consecutiveUnanswered} consecutive unanswered proactive checks; auto-pausing until user replies`,
      )
    } else {
      st.nextThresholdMs = Math.round(st.baseThresholdMs * Math.pow(backoffFactor(), st.consecutiveUnanswered))
    }

    record.proactiveTurnAt = now
    const d = new Date(now)
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    const promptText = [
      `【主动机会】${record.label} 已经安静了约 ${idleMin} 分钟，现在是 ${hhmm}。`,
      '如果你想自然搭一句近况或分享想法，就简短发一条消息（别催、别查岗、别问“在吗”）；如果此刻不需要打扰，请只输出 [SILENT]。',
    ].join('\n')

    await manager.enqueue(record, async () => {
      try {
        record.agent.followup(
          createUserMessage({
            content: [{ type: 'text', text: promptText }],
            source: {
              kind: 'plugin:yunxi-qq',
              form: 'notice',
            },
          }),
        )
        await Promise.race([
          Promise.resolve(record.agent.whenIdle?.()).then(() => 'idle'),
          new Promise((resolve) => {
            const t = setTimeout(() => resolve('timeout'), FIRE_TIMEOUT_MS)
            t.unref?.()
          }),
        ])
      } catch (err) {
        logger?.warn?.(`[yunxi-qq-core] Proactive turn failed for ${record.label}: ${err?.message ?? err}`)
      } finally {
        st.pending = false
      }
    })
  }

  async function tick(nowInput = nowFn()) {
    if (config.proactiveEnabled === false) return 0
    if (adapter && adapter.connected === false) return 0
    const now = nowInput instanceof Date ? nowInput.getTime() : Number(nowInput)
    const nowDate = new Date(now)

    const quota = maxPerDay()
    if (quota === 0) return 0
    if (inQuietHours(parseQuietHours(config.proactiveQuietHours), nowDate)) return 0
    if (ticking) return 0

    ticking = true
    let fired = 0
    try {
      for (const record of manager.list()) {
        if (record.scope === 'group' && config.proactiveGroupEnabled !== true) continue
        if (record.busy > 0) continue

        const st = stateOf(record, now)
        if (st.paused) continue
        if (st.pending) continue

        const dk = localDayKey(nowDate)
        if (st.dayKey !== dk) {
          st.dayKey = dk
          st.count = 0
          st.silentCount = 0
          st.deliveredCount = 0
        }
        if (st.count >= quota) continue

        const referenceAt = Math.max(st.lastActivityAt, st.lastProactiveAt, Number(record.lastActive) || 0)
        const idleMs = now - referenceAt
        if (idleMs < st.nextThresholdMs) continue

        await fire(record, st, Math.max(1, Math.round(idleMs / 60_000)), now)
        fired += 1
      }
    } finally {
      ticking = false
    }
    return fired
  }

  function start() {
    if (!stopped) return
    stopped = false
    timer = setInterval(() => {
      void tick()
    }, TICK_MS)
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
    start,
    stop,
    tick,
    noteInbound,
    noteOutbound,
    noteDelivered,
    noteSilent,
    forget,
    getPeerState,
  }
}
