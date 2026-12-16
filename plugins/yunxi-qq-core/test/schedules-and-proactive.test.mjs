import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { writeJsonAtomicSync } from '../src/atomic-fs.js'
import { createProactiveOutreach, inQuietHours, parseQuietHours } from '../src/proactive.js'
import { computeNextCronRun, createScheduleEngine } from '../src/schedules.js'

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'yunxi-qq-core-sch-'))
}

test('ScheduleEngine: atomic persistence, misfire expiry vs grace window, recurring recalculation, dual ai/text modes, permission isolation', async () => {
  const dir = makeTempDir()
  try {
    const filePath = join(dir, 'state', 'schedules.json')
    let now = Date.parse('2026-12-16T10:00:00.000Z')

    // Pre-seed schedules.json to test startup offline misfire reconciliation
    writeJsonAtomicSync(filePath, {
      version: 1,
      schedules: [
        {
          id: 'sch_missed_late',
          scope: 'private',
          peerId: '10001',
          label: '过期的一次性任务',
          kind: 'once',
          mode: 'ai',
          prompt: '半夜不要补发',
          runAt: new Date(now - 20 * 60_000).toISOString(),
          status: 'active',
          nextRunAt: now - 20 * 60_000, // missed by 20m > 10m grace -> MUST expire!
          lastRunAt: null,
          runCount: 0,
          createdAt: now - 60 * 60_000,
          createdBy: '10001',
          misfireReason: '',
        },
        {
          id: 'sch_missed_grace',
          scope: 'private',
          peerId: '10001',
          label: '宽限期内的一次性任务',
          kind: 'once',
          mode: 'text',
          prompt: '记得喝水！',
          runAt: new Date(now - 3 * 60_000).toISOString(),
          status: 'active',
          nextRunAt: now - 3 * 60_000, // missed by 3m <= 10m grace -> fires!
          lastRunAt: null,
          runCount: 0,
          createdAt: now - 60 * 60_000,
          createdBy: '10001',
          misfireReason: '',
        },
        {
          id: 'sch_recur_offline',
          scope: 'private',
          peerId: '10001',
          label: '离线错过的周期任务',
          kind: 'interval',
          mode: 'ai',
          prompt: '站起来活动一下',
          intervalMs: 30 * 60_000,
          status: 'active',
          nextRunAt: now - 125 * 60_000, // offline 2h -> MUST recalculate to next future (> now)!
          lastRunAt: null,
          runCount: 0,
          createdAt: now - 200 * 60_000,
          createdBy: '10001',
          misfireReason: '',
        },
      ],
    })

    const aiFollowups = []
    const plainSends = []
    const fakeRecord = {
      sessionId: 'sch-sess-1',
      scope: 'private',
      peerId: '10001',
      label: '私聊 10001',
      queue: Promise.resolve(),
      agent: {
        followup(msg) {
          aiFollowups.push(msg)
        },
        async whenIdle() {},
      },
    }
    const manager = {
      async obtain() {
        return fakeRecord
      },
      async enqueue(_rec, fn) {
        return fn()
      },
    }
    const sender = {
      async sendText(target, text) {
        plainSends.push({ target, text })
        return { ok: true }
      },
    }
    const config = {
      ownerIds: ['10001'],
      scheduleMisfireGraceMs: 10 * 60_000,
      scheduleMaxPerPeer: 5,
      scheduleMaxTotal: 20,
      maxTurnMs: 30_000,
    }

    const engine = createScheduleEngine({
      config,
      manager,
      sender,
      filePath,
      nowFn: () => now,
      logger: { info() {}, warn() {} },
    })

    // 1) Verify startup offline misfire policy
    const afterBoot = engine.list({ includeInactive: true })
    const expiredItem = afterBoot.find((s) => s.id === 'sch_missed_late')
    const graceItem = afterBoot.find((s) => s.id === 'sch_missed_grace')
    const recurItem = afterBoot.find((s) => s.id === 'sch_recur_offline')

    assert.equal(expiredItem.status, 'expired')
    assert.equal(graceItem.status, 'active')
    assert.equal(recurItem.status, 'active')
    assert.ok(recurItem.nextRunAt > now, 'Recurring schedule must recalculate strictly into the future')

    // 2) First tick fires ONLY graceItem (plain-text zero-token mode!), NOT expiredItem and NOT recurItem
    const fired1 = await engine.tick(now)
    assert.equal(fired1, 1)
    assert.equal(plainSends.length, 1)
    assert.equal(plainSends[0].text, '记得喝水！')
    assert.equal(aiFollowups.length, 0)

    // 3) Advance clock past recurItem.nextRunAt -> fires in AI mode with plugin:yunxi-qq notice source!
    now = recurItem.nextRunAt + 1000
    const fired2 = await engine.tick(now)
    assert.equal(fired2, 1)
    assert.equal(aiFollowups.length, 1)
    assert.equal(aiFollowups[0].source.kind, 'plugin:yunxi-qq')
    assert.equal(aiFollowups[0].source.form, 'notice')

    // 4) Permission isolation: cross-peer ban & group ownerIds-only!
    assert.throws(
      () =>
        engine.create(
          { scope: 'private', peerId: '10002', kind: 'once', delayMinutes: 5, prompt: '偷发给别人' },
          { callerScope: 'private', callerPeerId: '10001', callerUserId: '10001', isConsole: false },
        ),
      /严禁跨会话/,
    )
    assert.throws(
      () =>
        engine.create(
          { scope: 'group', peerId: '20001', kind: 'once', delayMinutes: 5, prompt: '群成员尝试建定时' },
          { callerScope: 'group', callerPeerId: '20001', callerUserId: '10002', isConsole: false },
        ),
      /仅限白名单主人/,
    )

    // Group owner CAN create & cancel
    const grpSch = engine.create(
      { scope: 'group', peerId: '20001', kind: 'daily', timeOfDay: '09:30', prompt: '群早报' },
      { callerScope: 'group', callerPeerId: '20001', callerUserId: '10001', isConsole: false },
    )
    assert.equal(grpSch.status, 'active')

    // Non-owner CANNOT cancel group schedule
    assert.throws(
      () =>
        engine.cancel(grpSch.id, {
          callerScope: 'group',
          callerPeerId: '20001',
          callerUserId: '10002',
          isConsole: false,
        }),
      /仅限白名单主人/,
    )

    // Cron next-run calculation works accurately
    const nextCron = computeNextCronRun('30 8 * * 1-5', Date.parse('2026-12-16T00:00:00.000Z'))
    const d = new Date(nextCron)
    assert.equal(d.getMinutes(), 30)
    assert.equal(d.getHours(), 8)
    assert.ok(d.getDay() >= 1 && d.getDay() <= 5)

    // Verify atomic file persisted on disk
    const persisted = JSON.parse(readFileSync(filePath, 'utf8'))
    assert.equal(persisted.version, 1)
    assert.ok(persisted.schedules.some((s) => s.id === grpSch.id))

    // Non-owner CANNOT remove group schedule; owner/console CAN permanently purge from memory & disk
    assert.throws(
      () =>
        engine.remove(grpSch.id, {
          callerScope: 'group',
          callerPeerId: '20001',
          callerUserId: '10002',
          isConsole: false,
        }),
      /仅限白名单主人/,
    )
    const removed = engine.remove(grpSch.id, { isConsole: true })
    assert.equal(removed.id, grpSch.id)
    assert.equal(engine.get(grpSch.id), null)
    assert.equal(engine.list({ includeInactive: true }).some((s) => s.id === grpSch.id), false)
    const persistedAfterRemove = JSON.parse(readFileSync(filePath, 'utf8'))
    assert.equal(persistedAfterRemove.schedules.some((s) => s.id === grpSch.id), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('ProactiveOutreach: quiet hours, private-only default, jitter, 1.8x backoff, auto-pause after 2 unanswered, reset on user reply, notice source', async () => {
  // Quiet hours midnight wrap check
  const range = parseQuietHours('23:00-08:00')
  assert.equal(inQuietHours(range, new Date(2026, 11, 16, 23, 30)), true)
  assert.equal(inQuietHours(range, new Date(2026, 11, 16, 3, 15)), true)
  assert.equal(inQuietHours(range, new Date(2026, 11, 16, 14, 0)), false)

  const followups = []
  let now = new Date(2026, 11, 16, 10, 0, 0).getTime() // 10:00 local (outside quiet hours)

  const privateRec = {
    sessionId: 'p-1',
    scope: 'private',
    peerId: '10001',
    label: '私聊 主人(10001)',
    busy: 0,
    lastActive: now,
    agent: {
      followup(msg) {
        followups.push({ target: 'private', msg })
      },
      async whenIdle() {},
    },
  }
  const groupRec = {
    sessionId: 'g-1',
    scope: 'group',
    peerId: '20001',
    label: '群 20001',
    busy: 0,
    lastActive: now,
    agent: {
      followup(msg) {
        followups.push({ target: 'group', msg })
      },
      async whenIdle() {},
    },
  }

  const manager = {
    list: () => [privateRec, groupRec],
    async enqueue(_rec, fn) {
      return fn()
    },
  }

  const config = {
    proactiveEnabled: true,
    proactiveGroupEnabled: false,
    proactiveSilentMinMs: 1_800_000, // 30m
    proactiveSilentMaxMs: 3_000_000, // 50m
    proactiveBackoffFactor: 1.8,
    proactiveMaxConsecutiveUnanswered: 2,
    proactiveMaxPerDay: 5,
    proactiveQuietHours: '23:00-08:00',
  }

  // Deterministic rng = 0.5 -> initial jitter = 40m (2,400,000ms)
  const proactive = createProactiveOutreach({
    config,
    manager,
    adapter: { connected: true },
    rng: () => 0.5,
    nowFn: () => now,
    logger: { info() {}, warn() {} },
  })

  proactive.noteInbound(privateRec, now)
  proactive.noteInbound(groupRec, now)

  // At +39m: below 40m threshold -> 0 fires
  now += 39 * 60_000
  assert.equal(await proactive.tick(now), 0)

  // At +40m: 1st proactive fires ONLY for private (group skipped!), source is plugin:yunxi-qq notice!
  now += 1 * 60_000
  assert.equal(await proactive.tick(now), 1)
  assert.equal(followups.length, 1)
  assert.equal(followups[0].target, 'private')
  assert.deepEqual(followups[0].msg.source, { kind: 'plugin:yunxi-qq', form: 'notice' })

  // Next backoff interval = 40m * 1.8 = 72m!
  const st1 = proactive.getPeerState(privateRec)
  assert.equal(st1.consecutiveUnanswered, 1)
  assert.equal(st1.paused, false)
  assert.equal(st1.nextThresholdMs, 72 * 60_000)

  // At +60m after 1st fire: still below 72m backoff -> 0 fires
  now += 60 * 60_000
  assert.equal(await proactive.tick(now), 0)

  // At +72m after 1st fire: 2nd proactive fires -> reaches 2 consecutive unanswered -> AUTO-PAUSED!
  now += 12 * 60_000
  assert.equal(await proactive.tick(now), 1)
  assert.equal(followups.length, 2)
  const st2 = proactive.getPeerState(privateRec)
  assert.equal(st2.consecutiveUnanswered, 2)
  assert.equal(st2.paused, true)

  // Even 3 hours later, STILL paused (no 3rd fire)!
  now += 180 * 60_000
  assert.equal(await proactive.tick(now), 0)
  assert.equal(followups.length, 2)

  // User replies -> noteInbound unpauses & resets backoff!
  proactive.noteInbound(privateRec, now)
  const st3 = proactive.getPeerState(privateRec)
  assert.equal(st3.paused, false)
  assert.equal(st3.consecutiveUnanswered, 0)
  assert.equal(st3.nextThresholdMs, 40 * 60_000)

  // Wait 40m -> fires again cleanly!
  now += 40 * 60_000
  assert.equal(await proactive.tick(now), 1)
  assert.equal(followups.length, 3)

  // Track [SILENT] count properly
  proactive.noteSilent(privateRec)
  assert.equal(proactive.getPeerState(privateRec).silentCount, 1)

  // Quiet hours block at 23:15 even when idle long enough
  const quietNow = new Date(2026, 11, 16, 23, 15, 0).getTime()
  assert.equal(await proactive.tick(quietNow), 0)
})
