import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { installApprovalAutoReject } from '../src/approval.js'
import { createContextGuard } from '../src/context-guard.js'
import { apply, Config, inject, name } from '../src/index.js'
import { createSessionState } from '../src/session-state.js'
import { deriveSessionId, SessionManager, sessionKey } from '../src/session.js'
import { peerDirName, resolvePeerWorkspace } from '../src/workspace.js'

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'yunxi-qq-core-sess-'))
}

test('Cordis v4 exports: arrow-function apply, exact name, settings.configure({ auto: false }, ctx.fiber)', () => {
  assert.equal(name, 'yunxi-qq-core')
  assert.deepEqual(inject, ['agents'])
  assert.equal(typeof Config, 'function')
  // Arrow functions have no prototype property
  assert.equal(typeof apply, 'function')
  assert.equal(apply.prototype, undefined)

  const dir = makeTempDir()
  try {
    const ctx = new Context()
    const configured = []
    let disposedSettings = false
    ctx.provide('settings', {
      configure(opts, owner) {
        configured.push({ opts, owner })
        return () => {
          disposedSettings = true
        }
      },
    })
    ctx.provide('agents', {
      async create() {
        return { agent: { followup() {}, whenIdle: async () => {} }, dispose() {} }
      },
    })

    apply(ctx, {
      stateDir: join(dir, 'state'),
      workspaceRoot: join(dir, 'workspace'),
      __skipAutoConnect: true,
    })

    assert.equal(configured.length, 1)
    assert.deepEqual(configured[0].opts, { auto: false })
    assert.equal(configured[0].owner, ctx.fiber)
    assert.ok(ctx.get('yunxiQq'), 'yunxiQq service should be provided on ctx')

    ctx.dispose()
    assert.equal(disposedSettings, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Workspace dir naming iron contract: exact 私聊_<uin> and 群_<gid>', () => {
  assert.equal(peerDirName('private', '10001'), '私聊_10001')
  assert.equal(peerDirName('group', '20002'), '群_20002')

  const root = join(tmpdir(), 'demo-ws')
  assert.equal(resolvePeerWorkspace({ workspaceRoot: root, isolateByPeer: true }, 'private', '10001'), join(root, '私聊_10001'))
  assert.equal(resolvePeerWorkspace({ workspaceRoot: root, isolateByPeer: true }, 'group', '20002'), join(root, '群_20002'))
  assert.equal(resolvePeerWorkspace({ workspaceRoot: root, isolateByPeer: false }, 'private', '10001'), null)
})

test('state/sessions.json v1 schema: resumes migrated Phase 1 ledger and persists /reset gen atomically', async () => {
  const dir = makeTempDir()
  try {
    const ledgerPath = join(dir, 'state', 'sessions.json')
    const baseKey = `${sessionKey('90001', 'private', '10001')}@iso`
    const legacyId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'

    // Write Phase 1 deploy.ps1 migrated v1 schema
    const seedState = createSessionState(ledgerPath, { botUin: '90001' })
    seedState.setSessionId(baseKey, legacyId)
    seedState.setTurns(legacyId, 17)

    // Verify exact v1 file structure on disk
    const onDisk = JSON.parse(readFileSync(ledgerPath, 'utf8'))
    assert.equal(onDisk.version, 1)
    assert.equal(onDisk.botUin, '90001')
    assert.equal(onDisk.sessions[baseKey], legacyId)
    assert.equal(onDisk.turns[legacyId], 17)

    const resumeCalls = []
    const createCalls = []
    const mountCalls = []
    const renameCalls = []

    const presets = {
      async resolve(id) {
        return { id: `resolved:${id}` }
      },
      async mount(agentCtx, presetId) {
        mountCalls.push({ agentCtx, presetId })
      },
    }
    const sessionTitle = {
      rename(session, title) {
        renameCalls.push({ session, title })
      },
    }

    const agents = {
      async resume(opts) {
        resumeCalls.push(opts)
        if (opts.resumeSessionId === legacyId) {
          if (opts.setup) await opts.setup({ kind: 'resume-ctx' })
          return {
            agent: { session: { header: { id: legacyId } }, followup() {}, whenIdle: async () => {} },
            dispose() {},
          }
        }
        throw new Error('session not found')
      },
      async create(opts) {
        createCalls.push(opts)
        if (opts.setup) await opts.setup({ kind: 'create-ctx' })
        return {
          agent: { session: { header: { id: opts.sessionId } }, followup() {}, whenIdle: async () => {} },
          dispose() {},
        }
      },
    }

    const config = {
      selfId: '90001',
      preset: 'qq-chat',
      workspaceRoot: join(dir, 'workspace'),
      stateDir: join(dir, 'state'),
      isolateByPeer: true,
    }

    const manager1 = new SessionManager({
      agents,
      selfId: '90001',
      config,
      ledgerPath,
      getPresets: () => presets,
      getSessionTitle: () => sessionTitle,
    })

    // 1) Resumes migrated sessionId seamlessly and mounts preset via setup!
    const rec1 = await manager1.obtain({ scope: 'private', peerId: '10001', label: '私聊 小明(10001)' })
    assert.equal(rec1.sessionId, legacyId)
    assert.equal(rec1.turns, 17)
    assert.equal(resumeCalls.length, 1)
    assert.equal(typeof resumeCalls[0].setup, 'function')
    assert.deepEqual(mountCalls[0], { agentCtx: { kind: 'resume-ctx' }, presetId: 'resolved:qq-chat' })

    // 2) Reset with custom title increments gen in sessions.json and creates a fresh session
    const resetRes = manager1.reset(rec1, null, '新话题')
    assert.equal(resetRes.ok, true)
    assert.equal(resetRes.gen, 1)
    assert.match(resetRes.nextTitle, /私聊_小明 · 新话题/)

    // 3) Simulate process restart: new SessionManager reads sessions.json and stays at gen=1
    const manager2 = new SessionManager({
      agents,
      selfId: '90001',
      config,
      ledgerPath,
      getPresets: () => presets,
      getSessionTitle: () => sessionTitle,
    })
    const rec2 = await manager2.obtain({ scope: 'private', peerId: '10001', label: '私聊 小明(10001)' })
    assert.notEqual(rec2.sessionId, legacyId)
    assert.equal(rec2.gen, 1)
    assert.equal(createCalls.length, 1)
    // Meta whitelist strict check: ONLY cwd and agentPreset allowed!
    assert.deepEqual(Object.keys(createCalls[0].meta).sort(), ['agentPreset', 'cwd'])
    assert.equal(createCalls[0].meta.agentPreset, 'resolved:qq-chat')
    assert.equal(createCalls[0].meta.cwd, join(dir, 'workspace', '私聊_10001'))
    // Dual setup check: create ALSO mounted preset via setup
    assert.equal(typeof createCalls[0].setup, 'function')
    assert.deepEqual(mountCalls[1], { agentCtx: { kind: 'create-ctx' }, presetId: 'resolved:qq-chat' })
    // Session title renamed via sessionTitle.rename
    assert.equal(renameCalls.length, 1)
    assert.match(renameCalls[0].title, /私聊_小明/)

    manager1.stop()
    manager2.stop()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('approval/request headless auto-reject fallback rejects QQ sessions and passes through others', () => {
  const ctx = new Context()
  const warnings = []
  let registeredListener = null
  ctx.on = (event, listener) => {
    if (event === 'approval/request') registeredListener = listener
    return () => {}
  }

  const qqAgent = { session: { header: { id: 'qq-sess-1' } } }
  const otherAgent = { session: { header: { id: 'web-sess-2' } } }
  const fakeManager = {
    find: (id) => (id === 'qq-sess-1' ? { sessionId: 'qq-sess-1', label: '私聊 测试(10001)', agent: qqAgent } : null),
    findByAgent: (a) => (a === qqAgent ? { sessionId: 'qq-sess-1', label: '私聊 测试(10001)', agent: qqAgent } : null),
  }

  installApprovalAutoReject(ctx, {
    manager: fakeManager,
    logger: { warn: (m) => warnings.push(m) },
  })
  assert.equal(typeof registeredListener, 'function')

  let nextCalled = false
  const qqDecision = registeredListener({ agent: qqAgent, callId: 'call-99' }, () => {
    nextCalled = true
    return 'allowed-once'
  })
  assert.equal(qqDecision, 'rejected')
  assert.equal(nextCalled, false)
  assert.equal(warnings.length, 1)

  const otherDecision = registeredListener({ agent: otherAgent, callId: 'call-100' }, () => {
    nextCalled = true
    return 'allowed-once'
  })
  assert.equal(otherDecision, 'allowed-once')
  assert.equal(nextCalled, true)
})

test('ContextGuard triggers smooth handoff at 150K / 15% and injects compaction notice with plugin:yunxi-qq notice source', async () => {
  const injected = []
  const resetCalls = []
  const record = {
    sessionId: 'sess-cg-1',
    scope: 'private',
    peerId: '10001',
    label: '私聊 测试(10001)',
    busy: 0,
    recent: ['测试：早上好', '云汐：早安呀'],
    promptTokens: 0,
    contextWindow: 0,
    agent: {
      inject(msg) {
        injected.push(msg)
      },
    },
  }
  const manager = {
    find: (id) => (id === 'sess-cg-1' ? record : null),
    reset(rec, seed) {
      resetCalls.push({ rec, seed })
      return { ok: true, gen: 1 }
    },
  }
  const guard = createContextGuard({
    manager,
    config: {
      contextGuard: true,
      contextSwapRatio: 0.15,
      contextSwapMinTokens: 150_000,
      contextMemoryKeep: 30,
      ownerLabel: '主人',
    },
    logger: { info() {}, debug() {} },
  })

  // Window = 1,000,000 -> 15% = 150,000
  guard.onSessionEvent({ header: { id: 'sess-cg-1' } }, { type: 'request/context', data: { contextWindow: 1_000_000 } })
  guard.onSessionEvent(
    { header: { id: 'sess-cg-1' } },
    { type: 'assistant/message', data: { usage: { inputTokens: 100_000, cacheReadTokens: 40_000 } } },
  )
  assert.equal(await guard.maybeSwap(record), null)

  // Cross 150,000 -> smooth handoff
  guard.onSessionEvent(
    { header: { id: 'sess-cg-1' } },
    { type: 'assistant/message', data: { usage: { inputTokens: 120_000, cacheReadTokens: 35_000 } } },
  )
  const seed = await guard.maybeSwap(record)
  assert.ok(Array.isArray(seed) && seed.length >= 2)
  assert.equal(resetCalls.length, 1)

  // Compaction event injects notice with plugin:yunxi-qq + form:notice
  guard.onSessionEvent({ header: { id: 'sess-cg-1' } }, { type: 'compaction/end', data: {} })
  assert.equal(injected.length, 1)
  assert.deepEqual(injected[0].source, {
    kind: 'plugin:yunxi-qq',
    form: 'notice',
    summary: 'context compacted notice',
  })
})

test('deriveSessionId produces deterministic uuid-shaped identifier', () => {
  const id1 = deriveSessionId('qq:90001:private:10001@iso')
  const id2 = deriveSessionId('qq:90001:private:10001@iso')
  assert.equal(id1, id2)
  assert.match(id1, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
})
