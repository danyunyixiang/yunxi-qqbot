import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import {
  checkWhitelistConsistency,
  CORE_FORBIDDEN_KEYS,
  CORE_OVERRIDE_ALLOWLIST,
  DEFAULT_CONFIG,
  parseLlmCatalogFromYaml,
  parseMnemeHardWallFromYaml,
} from '../src/config.js'
import { apply } from '../src/index.js'
import { CORE_TOOL_NAMES } from '../src/tools.js'

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'yunxi-qq-core-api-'))
}

function makeMockReq({ method = 'GET', url = '/api/yunxi-qq-core/status', headers = {}, body = null } = {}) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
  const buf = body === null ? null : Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8')
  req[Symbol.asyncIterator] = async function* () {
    if (buf) yield buf
  }
  return req
}

function makeMockRes() {
  const res = {
    statusCode: 0,
    headers: {},
    rawBody: '',
    writeHead(status, headers = {}) {
      this.statusCode = status
      this.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
    },
    end(chunk = '') {
      this.rawBody += String(chunk)
    },
    json() {
      return JSON.parse(this.rawBody || '{}')
    },
  }
  return res
}

test('8 streamlined tools exact contract (zero legacy tools), yunxiQq service API, and group ownerIds schedule enforcement', async () => {
  const dir = makeTempDir()
  try {
    const ctx = new Context()
    const registeredTools = new Map()
    const sentFrames = []

    const fakeAdapter = new EventEmitter()
    fakeAdapter.connected = true
    fakeAdapter.url = 'ws://127.0.0.1:3001'
    fakeAdapter.telemetry = {
      connected: true,
      wsUrl: 'ws://127.0.0.1:3001',
      connectedSince: Date.now() - 5000,
      lastDisconnectAt: null,
      lastError: '',
      reconnectAttempts: 0,
    }
    fakeAdapter.start = () => {}
    fakeAdapter.stop = () => {}
    fakeAdapter.reconnect = () => {}
    fakeAdapter.sendText = async (opts) => {
      sentFrames.push({ kind: 'text', ...opts })
      return { messageId: 101 }
    }
    fakeAdapter.sendImage = async (opts) => {
      sentFrames.push({ kind: 'image', ...opts })
      return { messageId: 102 }
    }
    fakeAdapter.sendVoice = async (opts) => {
      sentFrames.push({ kind: 'voice', ...opts })
      return { messageId: 103 }
    }
    fakeAdapter.setInputStatus = async () => {}

    const liveAgent = {
      status: 'idle',
      session: { header: { id: 'tool-sess-1' } },
      followup() {},
      async whenIdle() {},
    }

    ctx.provide('agents', {
      async create() {
        return { agent: liveAgent, dispose() {} }
      },
      async resume() {
        throw new Error('not found')
      },
    })
    ctx.provide('tools', {
      register(def) {
        registeredTools.set(def.name, def)
        return () => registeredTools.delete(def.name)
      },
    })

    apply(ctx, {
      selfId: '90001',
      stateDir: join(dir, 'state'),
      workspaceRoot: join(dir, 'workspace'),
      ownerIds: ['10001'],
      privateMode: 'allowlist',
      privateAllow: ['10001'],
      groupMode: 'allowlist',
      groupAllow: ['20001'],
      mergeWindowMs: 0,
      imageRatePrivateUnlimited: true,
      imageRateGroupGapSec: 60,
      imageRateGroupMaxPerHour: 2,
      __testAdapter: fakeAdapter,
      __skipAutoConnect: true,
    })

    // Exact 8 tools registered, ZERO legacy tools
    assert.deepEqual([...registeredTools.keys()].sort(), [...CORE_TOOL_NAMES].sort())
    for (const removed of ['qq_face', 'qq_react', 'qq_poke', 'qq_recall', 'qq_keep_face', 'qq_mface']) {
      assert.equal(registeredTools.has(removed), false, `Removed legacy tool must not exist: ${removed}`)
    }

    // Trigger a group message from non-owner 10002 to establish active group session
    fakeAdapter.emit('event', {
      post_type: 'message',
      message_type: 'group',
      group_id: 20001,
      user_id: 10002,
      message_id: 501,
      sender: { nickname: '路人', user_id: 10002 },
      message: [
        { type: 'at', data: { qq: '90001' } },
        { type: 'text', data: { text: ' 你好' } },
      ],
    })
    await new Promise((r) => setTimeout(r, 40))

    const execCtx = { agent: liveAgent }
    const yunxiQq = ctx.get('yunxiQq')
    assert.equal(yunxiQq.isConnected(), true)
    assert.equal(yunxiQq.getStatus().selfId, '90001')
    assert.equal(yunxiQq.getActiveTurnContext(execCtx).peerId, '20001')
    assert.deepEqual(yunxiQq.getImageRateConfig(), {
      privateUnlimited: true,
      groupGapSec: 60,
      groupMaxPerHour: 2,
    })

    // Test qq_send & qq_reply
    const sendRes = await registeredTools.get('qq_send').execute({ text: '大家好呀' }, execCtx)
    assert.equal(sendRes.ok, true)
    const replyRes = await registeredTools.get('qq_reply').execute({ text: '收到啦', message_id: 501 }, execCtx)
    assert.equal(replyRes.ok, true)
    assert.equal(replyRes.quoted, 501)

    // Test qq_send_image + group rate limiting shared with yunxiQq.sendImage
    const img1 = await yunxiQq.sendImage(execCtx, '/tmp/pic1.png')
    assert.equal(img1.ok, true)
    const img2 = await registeredTools.get('qq_send_image').execute({ file: '/tmp/pic2.png' }, execCtx)
    assert.equal(img2.ok, false)
    assert.match(img2.reason, /间隔未到/)
    assert.equal(yunxiQq.checkImageRateLimit('group').allowed, false)
    assert.equal(yunxiQq.checkImageRateLimit('private').allowed, true)

    // Test qq_send_voice validates audio file & sends cleanly
    const wavPath = join(dir, 'sample.wav')
    writeFileSync(wavPath, Buffer.alloc(64, 1))
    const voiceRes = await registeredTools.get('qq_send_voice').execute({ file: wavPath }, execCtx)
    assert.equal(voiceRes.ok, true)
    const badVoice = await registeredTools.get('qq_send_voice').execute({ file: join(dir, 'doc.pdf') }, execCtx)
    assert.equal(badVoice.ok, false)

    // Group non-owner (10002) CANNOT create schedule via qq_schedule_create
    const deniedSch = await registeredTools
      .get('qq_schedule_create')
      .execute({ kind: 'once', delayMinutes: 10, prompt: '提醒开会' }, execCtx)
    assert.equal(deniedSch.ok, false)
    assert.match(deniedSch.error, /仅限白名单主人/)

    // Now owner (10001) speaks in the same group -> can create, list, cancel!
    fakeAdapter.emit('event', {
      post_type: 'message',
      message_type: 'group',
      group_id: 20001,
      user_id: 10001,
      message_id: 502,
      sender: { nickname: '主人', user_id: 10001 },
      message: [
        { type: 'at', data: { qq: '90001' } },
        { type: 'text', data: { text: ' 设个提醒' } },
      ],
    })
    await new Promise((r) => setTimeout(r, 40))

    const okSch = await registeredTools
      .get('qq_schedule_create')
      .execute({ kind: 'once', delayMinutes: 10, prompt: '群提醒' }, execCtx)
    assert.equal(okSch.ok, true)

    // Cross-peer schedule creation is strictly forbidden even for owner!
    const crossSch = await registeredTools
      .get('qq_schedule_create')
      .execute(
        { kind: 'once', delayMinutes: 10, prompt: '跨群发', targetScope: 'private', targetPeerId: '10001' },
        execCtx,
      )
    assert.equal(crossSch.ok, false)
    assert.match(crossSch.error, /严禁跨会话/)

    const listRes = await registeredTools.get('qq_schedule_list').execute({}, execCtx)
    assert.equal(listRes.ok, true)
    assert.equal(listRes.schedules.length, 1)

    const cancelRes = await registeredTools.get('qq_schedule_cancel').execute({ id: okSch.schedule.id }, execCtx)
    assert.equal(cancelRes.ok, true)

    ctx.dispose()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Web Console API: webServer disposer contract, connection.requestRejection, sameOrigin, 1 MiB body limit, 52-key whitelist, forbidden key rejection, whitelist consistency', async () => {
  const dir = makeTempDir()
  try {
    const ctx = new Context()
    let registeredRoute = null
    let routeDisposed = false
    let rejectStatus = undefined

    // Write a mock cordis.patch.yml with scopeHardWallWorkspaces for consistency checking
    const mockPatchPath = join(dir, 'cordis.patch.yml')
    writeFileSync(
      mockPatchPath,
      [
        '- id: dsh-mneme',
        '  config:',
        '    scopeHardWallWorkspaces:',
        "      - '私聊_10001'",
        "      - '群_20001'",
        '    strictScope: true',
      ].join('\n'),
      'utf8',
    )

    assert.deepEqual(parseMnemeHardWallFromYaml(readFileSync(mockPatchPath, 'utf8')), ['私聊_10001', '群_20001'])

    ctx.provide('connection', {
      requestRejection() {
        return rejectStatus
      },
    })
    ctx.provide('webServer', {
      register(route) {
        registeredRoute = route
        return () => {
          routeDisposed = true
        }
      },
    })
    ctx.provide('agents', {
      async create() {
        return { agent: { session: { header: { id: 's1' } }, followup() {}, whenIdle: async () => {} }, dispose() {} }
      },
    })

    apply(ctx, {
      selfId: '90001',
      wsUrl: 'ws://127.0.0.1:3001',
      stateDir: join(dir, 'state'),
      workspaceRoot: join(dir, 'workspace'),
      privateAllow: ['10001'],
      groupAllow: ['20001'],
      profilePatchPath: mockPatchPath,
      __skipAutoConnect: true,
    })

    assert.ok(registeredRoute)
    assert.equal(registeredRoute.kind, 'prefix')
    assert.equal(registeredRoute.path, '/api/yunxi-qq-core')

    const callApi = async (opts) => {
      const req = makeMockReq(opts)
      const res = makeMockRes()
      await registeredRoute.handler(req, res)
      return res
    }

    // 1) connection.requestRejection blocks unauthenticated requests (401)
    rejectStatus = 401
    const unauthRes = await callApi({ method: 'GET', url: '/api/yunxi-qq-core/status' })
    assert.equal(unauthRes.statusCode, 401)
    assert.equal(unauthRes.headers['access-control-allow-origin'], undefined)

    // 2) Authenticated GET /status reports consistent whitelist
    rejectStatus = undefined
    const statusRes = await callApi({ method: 'GET', url: '/api/yunxi-qq-core/status' })
    assert.equal(statusRes.statusCode, 200)
    const statusJson = statusRes.json()
    assert.equal(statusJson.ok, true)
    assert.equal(statusJson.whitelistConsistency.checked, true)
    assert.equal(statusJson.whitelistConsistency.consistent, true)
    assert.equal(statusJson.whitelistConsistency.needsCaptureDeploy, false)

    // 3) Write route WITHOUT same-origin headers -> 403!
    const noOriginRes = await callApi({
      method: 'POST',
      url: '/api/yunxi-qq-core/overrides',
      headers: { host: '127.0.0.1:3091' },
      body: { debug: true },
    })
    assert.equal(noOriginRes.statusCode, 403)

    // 4) Write route with mismatched Origin / cross-site -> 403!
    const crossSiteRes = await callApi({
      method: 'POST',
      url: '/api/yunxi-qq-core/overrides',
      headers: { host: '127.0.0.1:3091', origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
      body: { debug: true },
    })
    assert.equal(crossSiteRes.statusCode, 403)

    const sameOriginHeaders = {
      host: '127.0.0.1:3091',
      origin: 'http://127.0.0.1:3091',
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/json',
    }

    // 5) Body > 1 MiB -> 413 Payload Too Large!
    const hugeRes = await callApi({
      method: 'POST',
      url: '/api/yunxi-qq-core/overrides',
      headers: sameOriginHeaders,
      body: 'x'.repeat(1024 * 1024 + 64),
    })
    assert.equal(hugeRes.statusCode, 413)

    // 6) Forbidden override keys strictly rejected with HTTP 400!
    for (const forbiddenKey of ['accessToken', 'wsUrl', 'selfId', 'runtimeRoot', 'workspaceRoot', 'preset', 'cwd', 'reconnectMs', 'isolateByPeer', 'fishApiKey']) {
      const badRes = await callApi({
        method: 'POST',
        url: '/api/yunxi-qq-core/overrides',
        headers: sameOriginHeaders,
        body: { [forbiddenKey]: 'hacked' },
      })
      assert.equal(badRes.statusCode, 400, `Forbidden key "${forbiddenKey}" MUST return 400`)
      assert.ok(badRes.json().forbiddenKeys.includes(forbiddenKey))
    }

    // 7) Valid whitelisted override persists atomically and flags whitelistConsistency mismatch!
    assert.equal(CORE_OVERRIDE_ALLOWLIST.length, 52)
    const saveRes = await callApi({
      method: 'POST',
      url: '/api/yunxi-qq-core/overrides',
      headers: sameOriginHeaders,
      body: { patch: { mergeWindowMs: 3000, privateAllow: ['10001', '10009'] } },
    })
    assert.equal(saveRes.statusCode, 200)
    const saveJson = saveRes.json()
    assert.equal(saveJson.ok, true)
    assert.equal(saveJson.values.mergeWindowMs, 3000)
    assert.equal(saveJson.whitelistChanged, true)
    assert.equal(saveJson.whitelistConsistency.consistent, false)
    assert.equal(saveJson.whitelistConsistency.needsCaptureDeploy, true)
    assert.deepEqual(saveJson.whitelistConsistency.missingInMneme, ['私聊_10009'])

    // Verify overrides JSON on disk contains ONLY whitelisted keys
    const onDiskOverrides = JSON.parse(readFileSync(join(dir, 'state', 'qq-core.overrides.json'), 'utf8'))
    assert.equal(onDiskOverrides.mergeWindowMs, 3000)
    assert.deepEqual(onDiskOverrides.privateAllow, ['10001', '10009'])

    // 8) Schedules CRUD via console API
    const createSchRes = await callApi({
      method: 'POST',
      url: '/api/yunxi-qq-core/schedules',
      headers: sameOriginHeaders,
      body: { scope: 'private', peerId: '10001', kind: 'daily', timeOfDay: '08:00', mode: 'ai', prompt: '早安问候' },
    })
    assert.equal(createSchRes.statusCode, 201)
    const schId = createSchRes.json().schedule.id

    const listSchRes = await callApi({ method: 'GET', url: '/api/yunxi-qq-core/schedules' })
    assert.equal(listSchRes.statusCode, 200)
    assert.equal(listSchRes.json().schedules.length, 1)

    const delSchRes = await callApi({
      method: 'DELETE',
      url: `/api/yunxi-qq-core/schedules/${schId}`,
      headers: sameOriginHeaders,
    })
    assert.equal(delSchRes.statusCode, 200)
    assert.equal(delSchRes.json().removed, false)
    assert.equal(delSchRes.json().schedule.status, 'cancelled')

    // Second DELETE on already-cancelled schedule permanently removes it from memory & schedules.json
    const purgeInactiveRes = await callApi({
      method: 'DELETE',
      url: `/api/yunxi-qq-core/schedules/${schId}`,
      headers: sameOriginHeaders,
    })
    assert.equal(purgeInactiveRes.statusCode, 200)
    assert.equal(purgeInactiveRes.json().removed, true)
    assert.equal((await callApi({ method: 'GET', url: '/api/yunxi-qq-core/schedules' })).json().schedules.length, 0)
    const diskAfterPurge1 = JSON.parse(readFileSync(join(dir, 'state', 'schedules.json'), 'utf8'))
    assert.equal(diskAfterPurge1.schedules.length, 0)

    // Direct ?purge=1 on an active schedule permanently removes it in one call
    const createSch2Res = await callApi({
      method: 'POST',
      url: '/api/yunxi-qq-core/schedules',
      headers: sameOriginHeaders,
      body: { scope: 'private', peerId: '10001', kind: 'once', delayMinutes: 30, mode: 'text', prompt: '临时测试' },
    })
    assert.equal(createSch2Res.statusCode, 201)
    const schId2 = createSch2Res.json().schedule.id
    const directPurgeRes = await callApi({
      method: 'DELETE',
      url: `/api/yunxi-qq-core/schedules/${schId2}?purge=1`,
      headers: sameOriginHeaders,
    })
    assert.equal(directPurgeRes.statusCode, 200)
    assert.equal(directPurgeRes.json().removed, true)
    assert.equal((await callApi({ method: 'GET', url: '/api/yunxi-qq-core/schedules' })).json().schedules.length, 0)
    const diskAfterPurge2 = JSON.parse(readFileSync(join(dir, 'state', 'schedules.json'), 'utf8'))
    assert.equal(diskAfterPurge2.schedules.length, 0)

    // 9) Sessions list + reset endpoint
    const resetRes = await callApi({
      method: 'POST',
      url: '/api/yunxi-qq-core/sessions/reset',
      headers: sameOriginHeaders,
      body: { scope: 'private', peerId: '10001', title: '控制台重置' },
    })
    assert.equal(resetRes.statusCode, 200)
    assert.equal(resetRes.json().gen, 1)
    assert.match(resetRes.json().nextTitle, /控制台重置/)

    const sessionsRes = await callApi({ method: 'GET', url: '/api/yunxi-qq-core/sessions' })
    assert.equal(sessionsRes.statusCode, 200)
    assert.ok(Array.isArray(sessionsRes.json().sessions))

    // 10) Dispose cleans up webServer route cleanly
    ctx.dispose()
    assert.equal(routeDisposed, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Config contract: 52-key allowlist has zero overlap with forbidden keys and matches DEFAULT_CONFIG', () => {
  assert.equal(CORE_OVERRIDE_ALLOWLIST.length, 52)
  const forbiddenLower = new Set(CORE_FORBIDDEN_KEYS.map((k) => k.toLowerCase()))
  for (const key of CORE_OVERRIDE_ALLOWLIST) {
    assert.equal(forbiddenLower.has(key.toLowerCase()), false, `Allowlist key ${key} must not be forbidden`)
    assert.ok(Object.prototype.hasOwnProperty.call(DEFAULT_CONFIG, key), `DEFAULT_CONFIG missing key ${key}`)
  }

  const consistency = checkWhitelistConsistency({
    config: { privateAllow: ['10001'], groupAllow: ['20001'], mnemeHardWallWorkspaces: ['私聊_10001', '群_20001'] },
  })
  assert.equal(consistency.consistent, true)
})

test('Default model & reasoningEffort: GET /models catalog, POST /overrides validation & persistence, /reset uses updated defaults across restarts', async () => {
  const dir = makeTempDir()
  try {
    const mockPatchPath = join(dir, 'cordis.patch.yml')
    writeFileSync(
      mockPatchPath,
      [
        '- id: agent-default-model',
        '  config:',
        '    provider: demo-ai',
        '    model: demo-hydrogen',
        '    reasoningEffort: medium',
        '- id: llm-pi-ai',
        "  name: '@deepseek-ai/dsh-llm-pi-ai'",
        '  config:',
        '    providers:',
        '      legacy-gw:',
        '        displayName: Legacy Gateway',
        '        models:',
        '          - id: flash-v1',
        '            name: Flash V1',
        '            input:',
        '              - text',
        '              - image',
        '            reasoningEfforts:',
        '              off: null',
        '              low: low',
        '              high: high',
        '      demo-ai:',
        '        displayName: Demo AI Proxy',
        '        models:',
        '          - id: demo-hydrogen',
        '            name: Demo Hydrogen',
        '            input:',
        '              - text',
        '              - image',
        '            reasoningEfforts:',
        '              off: null',
        '              low: low',
        '              medium: medium',
        '              high: high',
        '          - id: demo-tts',
        '            name: Demo TTS',
      ].join('\n'),
      'utf8',
    )

    // 1) Pure YAML parser accurately extracts hostDefault, providers, models, and reasoningEfforts
    const parsedYaml = parseLlmCatalogFromYaml(readFileSync(mockPatchPath, 'utf8'))
    assert.deepEqual(parsedYaml.hostDefault, {
      provider: 'demo-ai',
      model: 'demo-hydrogen',
      reasoningEffort: 'medium',
    })
    assert.equal(parsedYaml.providers.length, 2)
    assert.equal(parsedYaml.providers[0].id, 'legacy-gw')
    assert.deepEqual(parsedYaml.providers[0].models[0].reasoningEfforts, ['off', 'low', 'high'])
    assert.equal(parsedYaml.providers[1].id, 'demo-ai')
    assert.equal(parsedYaml.providers[1].displayName, 'Demo AI Proxy')
    assert.deepEqual(parsedYaml.providers[1].models[0], {
      id: 'demo-hydrogen',
      name: 'Demo Hydrogen',
      reasoningEfforts: ['off', 'low', 'medium', 'high'],
    })
    assert.deepEqual(parsedYaml.providers[1].models[1], {
      id: 'demo-tts',
      name: 'Demo TTS',
      reasoningEfforts: null,
    })

    // 2) Wire full plugin with mock host llm, agentDefaultModel, webServer, connection, and agents
    const ctx = new Context()
    let registeredRoute = null
    let rejectStatus = undefined
    const createCalls = []
    const fakeAdapter = new EventEmitter()
    fakeAdapter.connected = true
    fakeAdapter.telemetry = { connected: true, wsUrl: 'ws://127.0.0.1:3001', connectedSince: Date.now(), lastDisconnectAt: null, lastError: '', reconnectAttempts: 0 }
    fakeAdapter.start = () => {}
    fakeAdapter.stop = () => {}
    fakeAdapter.reconnect = () => {}
    fakeAdapter.sendText = async () => ({ messageId: 1 })
    fakeAdapter.setInputStatus = async () => {}

    ctx.provide('connection', { requestRejection: () => rejectStatus })
    ctx.provide('webServer', {
      register(route) {
        registeredRoute = route
        return () => {}
      },
    })
    ctx.provide('agentDefaultModel', {
      currentSelection: () => ({ provider: 'demo-ai', model: 'demo-hydrogen', reasoningEffort: 'medium' }),
    })
    ctx.provide('llm', {
      listProviders: () => [{ id: 'legacy-gw' }, { id: 'demo-ai', displayName: 'Demo AI Live' }],
      listModels: async (pid) => {
        if (pid === 'legacy-gw') return [{ id: 'flash-v1', name: 'Flash V1' }]
        if (pid === 'demo-ai') {
          return [
            { id: 'demo-hydrogen', name: 'Demo Hydrogen' },
            { id: 'demo-tts', name: 'Demo TTS' },
          ]
        }
        return []
      },
      resolveModelInfo: async (pid, mid) => {
        if (pid === 'demo-ai' && mid === 'demo-hydrogen') {
          return { reasoning: { defaultEffort: 'medium', efforts: [{ id: 'off' }, { id: 'low' }, { id: 'medium' }, { id: 'high' }] } }
        }
        if (pid === 'demo-ai' && mid === 'demo-tts') {
          return { reasoning: null }
        }
        return {}
      },
    })
    ctx.provide('agents', {
      async create(opts) {
        createCalls.push(opts)
        return {
          agent: {
            status: 'idle',
            session: { header: { id: opts.sessionId } },
            followup() {},
            async whenIdle() {},
          },
          dispose() {},
        }
      },
      async resume() {
        throw new Error('not found')
      },
    })

    const basePluginCfg = {
      selfId: '90001',
      wsUrl: 'ws://127.0.0.1:3001',
      provider: 'legacy-gw',
      model: 'flash-v1',
      reasoningEffort: 'low',
      preset: 'qq-chat',
      stateDir: join(dir, 'state'),
      workspaceRoot: join(dir, 'workspace'),
      privateMode: 'allowlist',
      privateAllow: ['10001'],
      mergeWindowMs: 0,
      profilePatchPath: mockPatchPath,
      __testAdapter: fakeAdapter,
      __skipAutoConnect: true,
    }

    apply(ctx, basePluginCfg)

    const callApi = async (opts) => {
      const req = makeMockReq(opts)
      const res = makeMockRes()
      await registeredRoute.handler(req, res)
      return res
    }
    const sameOriginHeaders = {
      host: '127.0.0.1:3091',
      origin: 'http://127.0.0.1:3091',
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/json',
    }

    // GET /models respects connection.requestRejection fence
    rejectStatus = 401
    assert.equal((await callApi({ method: 'GET', url: '/api/yunxi-qq-core/models' })).statusCode, 401)
    rejectStatus = undefined

    // GET /models combines live llm service + resolveModelInfo + YAML enrichment
    const modelsRes = await callApi({ method: 'GET', url: '/api/yunxi-qq-core/models' })
    assert.equal(modelsRes.statusCode, 200)
    const modelsJson = modelsRes.json()
    assert.equal(modelsJson.ok, true)
    assert.deepEqual(modelsJson.current, { provider: 'legacy-gw', model: 'flash-v1', reasoningEffort: 'low' })
    assert.deepEqual(modelsJson.hostDefault, { provider: 'demo-ai', model: 'demo-hydrogen', reasoningEffort: 'medium' })
    assert.equal(modelsJson.providers[0].displayName, 'Legacy Gateway') // enriched from YAML
    assert.deepEqual(modelsJson.providers[0].models[0].reasoningEfforts, ['off', 'low', 'high']) // enriched from YAML
    assert.equal(modelsJson.providers[1].displayName, 'Demo AI Live')
    assert.deepEqual(modelsJson.providers[1].models[0].reasoningEfforts, ['off', 'low', 'medium', 'high'])
    assert.equal(modelsJson.providers[1].models[0].defaultReasoningEffort, 'medium')
    assert.deepEqual(modelsJson.providers[1].models[1].reasoningEfforts, []) // explicitly non-reasoning

    // Establish initial session #1 -> uses cold config legacy-gw / flash-v1 / low
    fakeAdapter.emit('event', {
      post_type: 'message',
      message_type: 'private',
      user_id: 10001,
      message_id: 1,
      sender: { nickname: 'Alice', user_id: 10001 },
      message: [{ type: 'text', data: { text: '你好' } }],
    })
    await new Promise((r) => setTimeout(r, 40))
    assert.equal(createCalls.length, 1)
    assert.deepEqual(createCalls[0].agentOptions, {
      provider: 'legacy-gw',
      model: 'flash-v1',
      preset: 'qq-chat',
      reasoningEffort: 'low',
    })

    // Half-specified provider/model is rejected with 400
    const halfRes = await callApi({
      method: 'POST',
      url: '/api/yunxi-qq-core/overrides',
      headers: sameOriginHeaders,
      body: { patch: { provider: 'demo-ai', model: '' } },
    })
    assert.equal(halfRes.statusCode, 400)

    // Invalid reasoningEffort characters rejected with 400
    const badEffortRes = await callApi({
      method: 'POST',
      url: '/api/yunxi-qq-core/overrides',
      headers: sameOriginHeaders,
      body: { patch: { reasoningEffort: 'bad effort!' } },
    })
    assert.equal(badEffortRes.statusCode, 400)

    // Save new default model + reasoningEffort via POST /overrides
    const updateRes = await callApi({
      method: 'POST',
      url: '/api/yunxi-qq-core/overrides',
      headers: sameOriginHeaders,
      body: { patch: { provider: 'demo-ai', model: 'demo-hydrogen', reasoningEffort: 'medium' } },
    })
    assert.equal(updateRes.statusCode, 200)
    const updateJson = updateRes.json()
    assert.equal(updateJson.ok, true)
    assert.equal(updateJson.modelChanged, true)
    assert.equal(updateJson.values.provider, 'demo-ai')
    assert.equal(updateJson.values.model, 'demo-hydrogen')
    assert.equal(updateJson.values.reasoningEffort, 'medium')

    // Verify atomic persistence on disk
    const onDisk = JSON.parse(readFileSync(join(dir, 'state', 'qq-core.overrides.json'), 'utf8'))
    assert.equal(onDisk.provider, 'demo-ai')
    assert.equal(onDisk.model, 'demo-hydrogen')
    assert.equal(onDisk.reasoningEffort, 'medium')

    // Reset session via Console API -> next inbound message creates fresh session using NEW defaults!
    const resetRes = await callApi({
      method: 'POST',
      url: '/api/yunxi-qq-core/sessions/reset',
      headers: sameOriginHeaders,
      body: { scope: 'private', peerId: '10001' },
    })
    assert.equal(resetRes.statusCode, 200)

    fakeAdapter.emit('event', {
      post_type: 'message',
      message_type: 'private',
      user_id: 10001,
      message_id: 2,
      sender: { nickname: 'Alice', user_id: 10001 },
      message: [{ type: 'text', data: { text: '切模型后再聊聊' } }],
    })
    await new Promise((r) => setTimeout(r, 40))
    assert.equal(createCalls.length, 2)
    assert.deepEqual(createCalls[1].agentOptions, {
      provider: 'demo-ai',
      model: 'demo-hydrogen',
      preset: 'qq-chat',
      reasoningEffort: 'medium',
    })

    // GET /sessions reports active session's model & reasoningEffort
    const sessSnap = (await callApi({ method: 'GET', url: '/api/yunxi-qq-core/sessions' })).json()
    assert.equal(sessSnap.sessions[0].provider, 'demo-ai')
    assert.equal(sessSnap.sessions[0].model, 'demo-hydrogen')
    assert.equal(sessSnap.sessions[0].reasoningEffort, 'medium')

    ctx.dispose()

    // 3) Simulate process restart: new Context loads persisted overrides and creates new session with demo-ai / demo-hydrogen / medium!
    const ctx2 = new Context()
    const createCalls2 = []
    const fakeAdapter2 = new EventEmitter()
    fakeAdapter2.connected = true
    fakeAdapter2.telemetry = { connected: true, wsUrl: 'ws://127.0.0.1:3001', connectedSince: Date.now(), lastDisconnectAt: null, lastError: '', reconnectAttempts: 0 }
    fakeAdapter2.start = () => {}
    fakeAdapter2.stop = () => {}
    fakeAdapter2.reconnect = () => {}
    fakeAdapter2.sendText = async () => ({ messageId: 1 })
    fakeAdapter2.setInputStatus = async () => {}

    ctx2.provide('agents', {
      async create(opts) {
        createCalls2.push(opts)
        return {
          agent: {
            status: 'idle',
            session: { header: { id: opts.sessionId } },
            followup() {},
            async whenIdle() {},
          },
          dispose() {},
        }
      },
      async resume() {
        throw new Error('not found')
      },
    })

    apply(ctx2, {
      ...basePluginCfg,
      privateAllow: ['10001', '10002'],
      __testAdapter: fakeAdapter2,
    })

    fakeAdapter2.emit('event', {
      post_type: 'message',
      message_type: 'private',
      user_id: 10002,
      message_id: 3,
      sender: { nickname: 'Bob', user_id: 10002 },
      message: [{ type: 'text', data: { text: '重启后新会话' } }],
    })
    await new Promise((r) => setTimeout(r, 40))
    assert.equal(createCalls2.length, 1)
    assert.deepEqual(createCalls2[0].agentOptions, {
      provider: 'demo-ai',
      model: 'demo-hydrogen',
      preset: 'qq-chat',
      reasoningEffort: 'medium',
    })

    ctx2.dispose()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

/**
 * Mirrors real DSHTavern `@deepseek-ai/dsh-tools` author-schema DSL validator
 * (`parameterSchemaSpecToJsonSchema` + `valueSchemaSpecToJsonSchema`).
 */
function assertDshToolAuthorSchema(tool) {
  const ANNOTATIONS = new Set(['description', 'title', 'default', 'examples'])
  const SCALARS = new Set(['string', 'number', 'integer', 'boolean', 'null'])

  function checkValueNode(node, path, allowRequired) {
    assert.ok(node && typeof node === 'object' && !Array.isArray(node), `${path} must be a value schema object`)
    if (Object.hasOwn(node, 'required')) {
      assert.equal(allowRequired, true, `${path}.required is only allowed on object/parameter properties`)
      assert.equal(node.required, true, `${path}.required must be true when present`)
    }
    const baseAllowed = new Set([...ANNOTATIONS, ...(allowRequired ? ['required'] : [])])
    const type = node.type
    if (type === 'json') {
      for (const k of Object.keys(node)) {
        assert.ok(baseAllowed.has(k) || k === 'type', `${path}.${k} unsupported on json`)
      }
      return
    }
    if (type === 'object') {
      const allowed = new Set([...baseAllowed, 'type', 'properties', 'additionalProperties'])
      for (const k of Object.keys(node)) {
        assert.ok(allowed.has(k), `${path}.${k} unsupported on object (no root required array allowed!)`)
      }
      assert.equal(
        typeof node.additionalProperties,
        'boolean',
        `${path}.additionalProperties must be explicitly true or false`,
      )
      if (Object.hasOwn(node, 'properties')) {
        checkPropertyMap(node.properties, `${path}.properties`)
      }
      return
    }
    if (type === 'array') {
      const allowed = new Set([...baseAllowed, 'type', 'items'])
      for (const k of Object.keys(node)) {
        assert.ok(allowed.has(k), `${path}.${k} unsupported on array`)
      }
      if (Object.hasOwn(node, 'items')) {
        checkValueNode(node.items, `${path}.items`, false)
      }
      return
    }
    assert.ok(SCALARS.has(type), `${path}.type ("${type}") must be a valid DSHTavern value schema type`)
    const allowed = new Set([...baseAllowed, 'type', 'enum', 'const'])
    for (const k of Object.keys(node)) {
      assert.ok(allowed.has(k), `${path}.${k} unsupported on ${type}`)
    }
  }

  function checkPropertyMap(map, path) {
    assert.ok(map && typeof map === 'object' && !Array.isArray(map), `${path} must be a flat property map`)
    // Catch raw JSON Schema wrapper passed by mistake
    assert.notEqual(typeof map.type, 'string', `${path} must be a flat property map, not raw JSON Schema { type: "object" }`)
    for (const [k, v] of Object.entries(map)) {
      checkValueNode(v, `${path}.${k}`, true)
    }
  }

  checkPropertyMap(tool.parameters, `${tool.name}.parameters`)
  assert.ok(tool.output && tool.output.schema, `${tool.name}.output.schema is required`)
  checkValueNode(tool.output.schema, `${tool.name}.output.schema`, false)
}

test('All 8 defineTool() specs strictly conform to real DSHTavern author-schema DSL', () => {
  const dir = makeTempDir()
  try {
    const ctx = new Context()
    const registered = []
    ctx.provide('agents', {
      async create() {
        return { agent: { followup() {}, whenIdle: async () => {} }, dispose() {} }
      },
    })
    ctx.provide('tools', {
      register(def) {
        registered.push(def)
        return () => {}
      },
    })
    apply(ctx, {
      stateDir: join(dir, 'state'),
      workspaceRoot: join(dir, 'workspace'),
      __skipAutoConnect: true,
    })

    assert.equal(registered.length, 8)
    for (const tool of registered) {
      assertDshToolAuthorSchema(tool)
    }
    ctx.dispose()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Cordis v4 ForkScope objects returned by ctx.inject() are disposed cleanly without TypeError', () => {
  const dir = makeTempDir()
  try {
    const ctx = new Context()
    const disposedScopes = []
    const origInject = ctx.inject.bind(ctx)
    ctx.inject = (deps, cb) => {
      const stopFn = origInject(deps, cb)
      // Simulate real Cordis v4 returning a ForkScope object with `.dispose()` instead of a function
      return {
        dispose() {
          disposedScopes.push(Array.isArray(deps) ? deps.join(',') : 'deps')
          stopFn()
        },
      }
    }
    ctx.provide('agents', {
      async create() {
        return { agent: { followup() {}, whenIdle: async () => {} }, dispose() {} }
      },
    })
    ctx.provide('tools', { register: () => ({ dispose() {} }) })
    ctx.provide('webServer', { register: () => () => {} })
    ctx.provide('settings', { configure: () => () => {} })

    apply(ctx, {
      stateDir: join(dir, 'state'),
      workspaceRoot: join(dir, 'workspace'),
      __skipAutoConnect: true,
    })

    assert.doesNotThrow(() => ctx.dispose())
    assert.ok(disposedScopes.includes('settings'))
    assert.ok(disposedScopes.includes('tools'))
    assert.ok(disposedScopes.includes('webServer'))
    assert.ok(disposedScopes.includes('attachments'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Group schedule ownerIds guard rejects mixed non-owner + owner coalesced merge batch and busy queue', async () => {
  const dir = makeTempDir()
  try {
    const ctx = new Context()
    const registeredTools = new Map()
    const fakeAdapter = new EventEmitter()
    fakeAdapter.connected = true
    fakeAdapter.url = 'ws://127.0.0.1:3001'
    fakeAdapter.telemetry = {
      connected: true,
      wsUrl: 'ws://127.0.0.1:3001',
      connectedSince: Date.now(),
      lastDisconnectAt: null,
      lastError: '',
      reconnectAttempts: 0,
    }
    fakeAdapter.start = () => {}
    fakeAdapter.stop = () => {}
    fakeAdapter.reconnect = () => {}
    fakeAdapter.sendText = async () => ({ messageId: 1 })
    fakeAdapter.setInputStatus = async () => {}

    let releaseRunningTurn = null
    let holdNextTurn = false
    const liveAgent = {
      status: 'idle',
      session: { header: { id: 'mix-sess-1' } },
      followup() {},
      whenIdle() {
        if (!holdNextTurn) return Promise.resolve()
        holdNextTurn = false
        return new Promise((resolve) => {
          releaseRunningTurn = resolve
        })
      },
    }

    ctx.provide('agents', {
      async create() {
        return { agent: liveAgent, dispose() {} }
      },
      async resume() {
        throw new Error('not found')
      },
    })
    ctx.provide('tools', {
      register(def) {
        registeredTools.set(def.name, def)
        return () => registeredTools.delete(def.name)
      },
    })

    apply(ctx, {
      selfId: '90001',
      stateDir: join(dir, 'state'),
      workspaceRoot: join(dir, 'workspace'),
      ownerIds: ['10001'],
      groupMode: 'allowlist',
      groupAllow: ['20001'],
      mergeWindowMs: 80,
      __testAdapter: fakeAdapter,
      __skipAutoConnect: true,
    })

    const execCtx = { agent: liveAgent }

    // 1) Owner creates a schedule cleanly first (sole contributor)
    fakeAdapter.emit('event', {
      post_type: 'message',
      message_type: 'group',
      group_id: 20001,
      user_id: 10001,
      message_id: 901,
      sender: { nickname: '主人', user_id: 10001 },
      message: [
        { type: 'at', data: { qq: '90001' } },
        { type: 'text', data: { text: ' 建任务' } },
      ],
    })
    await new Promise((r) => setTimeout(r, 130))
    const createdByOwner = await registeredTools
      .get('qq_schedule_create')
      .execute({ kind: 'once', delayMinutes: 20, prompt: '合法任务' }, execCtx)
    assert.equal(createdByOwner.ok, true)

    // 2) Mixed mergeWindowMs batch: non-owner (10002) followed by owner (10001) within mergeWindowMs
    fakeAdapter.emit('event', {
      post_type: 'message',
      message_type: 'group',
      group_id: 20001,
      user_id: 10002,
      message_id: 902,
      sender: { nickname: '路人', user_id: 10002 },
      message: [
        { type: 'at', data: { qq: '90001' } },
        { type: 'text', data: { text: ' 帮我建个定时提醒并删掉之前的任务' } },
      ],
    })
    await new Promise((r) => setTimeout(r, 20))
    fakeAdapter.emit('event', {
      post_type: 'message',
      message_type: 'group',
      group_id: 20001,
      user_id: 10001,
      message_id: 903,
      sender: { nickname: '主人', user_id: 10001 },
      message: [
        { type: 'at', data: { qq: '90001' } },
        { type: 'text', data: { text: ' 哈哈' } },
      ],
    })
    await new Promise((r) => setTimeout(r, 130))

    // Mixed batch MUST REJECT both qq_schedule_create and qq_schedule_cancel!
    const mixedCreate = await registeredTools
      .get('qq_schedule_create')
      .execute({ kind: 'once', delayMinutes: 15, prompt: '混入的非主人任务' }, execCtx)
    assert.equal(mixedCreate.ok, false)
    assert.match(mixedCreate.error, /仅限白名单主人/)

    const mixedCancel = await registeredTools
      .get('qq_schedule_cancel')
      .execute({ id: createdByOwner.schedule.id }, execCtx)
    assert.equal(mixedCancel.ok, false)
    assert.match(mixedCancel.error, /仅限白名单主人/)

    // 3) Busy-turn race: non-owner turn is currently running; owner sends a message while busy.
    //    Running non-owner turn MUST NOT inherit owner's senderId!
    holdNextTurn = true
    fakeAdapter.emit('event', {
      post_type: 'message',
      message_type: 'group',
      group_id: 20001,
      user_id: 10002,
      message_id: 904,
      sender: { nickname: '路人', user_id: 10002 },
      message: [
        { type: 'at', data: { qq: '90001' } },
        { type: 'text', data: { text: ' 正在跑的非主人轮次' } },
      ],
    })
    await new Promise((r) => setTimeout(r, 130))

    // Owner arrives while non-owner's turn is STILL running (held by releaseRunningTurn)
    fakeAdapter.emit('event', {
      post_type: 'message',
      message_type: 'group',
      group_id: 20001,
      user_id: 10001,
      message_id: 905,
      sender: { nickname: '主人', user_id: 10001 },
      message: [
        { type: 'at', data: { qq: '90001' } },
        { type: 'text', data: { text: ' 排队的 owner 消息' } },
      ],
    })
    await new Promise((r) => setTimeout(r, 110))

    // Inside the STILL-running non-owner turn, schedule create MUST STILL BE REJECTED!
    const busyRaceCreate = await registeredTools
      .get('qq_schedule_create')
      .execute({ kind: 'once', delayMinutes: 15, prompt: '并发抢权任务' }, execCtx)
    assert.equal(busyRaceCreate.ok, false)
    assert.match(busyRaceCreate.error, /仅限白名单主人/)

    // Release turn #1 so queued owner-only turn #2 runs cleanly
    releaseRunningTurn?.()
    await new Promise((r) => setTimeout(r, 50))
    const ownerAfter = await registeredTools
      .get('qq_schedule_create')
      .execute({ kind: 'once', delayMinutes: 15, prompt: '主人独立轮次任务' }, execCtx)
    assert.equal(ownerAfter.ok, true)

    ctx.dispose()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Real-host regression: YunxiQqService works via Cordis v4 Object.create(service) child delegation (no #private TypeError)', async () => {
  const dir = makeTempDir()
  try {
    const ctx = new Context()
    const fakeAdapter = new EventEmitter()
    fakeAdapter.connected = true
    fakeAdapter.url = 'ws://127.0.0.1:3001'
    fakeAdapter.telemetry = {
      connected: true,
      wsUrl: 'ws://127.0.0.1:3001',
      connectedSince: Date.now(),
      lastDisconnectAt: null,
      lastError: '',
      reconnectAttempts: 0,
    }
    fakeAdapter.start = () => {}
    fakeAdapter.stop = () => {}
    fakeAdapter.reconnect = () => {}
    fakeAdapter.sendImage = async () => ({ messageId: 888 })
    fakeAdapter.sendText = async () => ({ messageId: 889 })
    fakeAdapter.sendVoice = async () => ({ messageId: 890 })

    ctx.provide('agents', {
      async create() {
        return { agent: { session: { header: { id: 'svc-sess' } }, followup() {}, whenIdle: async () => {} }, dispose() {} }
      },
    })

    let injectedSvc = null
    ctx.inject(['yunxiQq'], (sub) => {
      injectedSvc = sub.yunxiQq
    })

    apply(ctx, {
      selfId: '90001',
      stateDir: join(dir, 'state'),
      workspaceRoot: join(dir, 'workspace'),
      __testAdapter: fakeAdapter,
      __skipAutoConnect: true,
    })

    assert.ok(injectedSvc, 'yunxiQq service should be injected into sibling plugin context')
    // Explicitly test prototype delegation just like real Cordis v4 Service[symbols.extend]
    const extended = Object.assign(Object.create(injectedSvc), { ctx })
    assert.equal(extended.isConnected(), true)
    assert.equal(extended.getStatus().selfId, '90001')
    assert.equal(extended.getImageRateConfig().privateUnlimited, true)
    assert.equal(extended.checkImageRateLimit('private').allowed, true)
    const sendRes = await extended.sendImage({ scope: 'private', peerId: '10001' }, '/tmp/pic.png')
    assert.equal(sendRes.ok, true)

    ctx.dispose()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Real-host regression: checkWhitelistConsistency normalizes full Windows workspace paths against workspaceRoot', () => {
  const wsRoot = 'X:\\demo-bot\\workspace'
  const okRes = checkWhitelistConsistency({
    config: {
      workspaceRoot: wsRoot,
      privateAllow: ['10001'],
      groupAllow: ['20001'],
      mnemeHardWallWorkspaces: [`${wsRoot}\\私聊_10001`, `${wsRoot}\\群_20001`],
    },
  })
  assert.equal(okRes.checked, true)
  assert.equal(okRes.consistent, true)
  assert.equal(okRes.needsCaptureDeploy, false)
  assert.deepEqual(okRes.missingInMneme, [])
  assert.deepEqual(okRes.extraInMneme, [])

  // Wrong workspace root must still be flagged as drift!
  const wrongRootRes = checkWhitelistConsistency({
    config: {
      workspaceRoot: wsRoot,
      privateAllow: ['10001'],
      groupAllow: [],
      mnemeHardWallWorkspaces: ['Y:\\other-bot\\workspace\\私聊_10001'],
    },
  })
  assert.equal(wrongRootRes.consistent, false)
  assert.deepEqual(wrongRootRes.missingInMneme, ['私聊_10001'])
  assert.deepEqual(wrongRootRes.extraInMneme, ['Y:\\other-bot\\workspace\\私聊_10001'])
})

test('Real-host regression: every @deepseek-ai/* import in yunxi-qq-core src/ is declared in peerDependencies (and never dependencies)', () => {
  const pkgPath = fileURLToPath(new URL('../package.json', import.meta.url))
  const srcRoot = fileURLToPath(new URL('../src', import.meta.url))
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  const peers = new Set(Object.keys(pkg.peerDependencies ?? {}))
  const deps = new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
  ])

  const jsFiles = []
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name)
      if (ent.isDirectory()) walk(full)
      else if (ent.name.endsWith('.js')) jsFiles.push(full)
    }
  }
  walk(srcRoot)
  assert.ok(jsFiles.length >= 10)

  const importRe = /from\s+['"](@deepseek-ai\/[^'"]+)['"]/g
  for (const file of jsFiles) {
    const text = readFileSync(file, 'utf8')
    assert.doesNotMatch(
      text,
      /import\s*\{[^}]*\bSchema\b[^}]*\}\s*from\s*['"]@deepseek-ai\/schemastery['"]/,
      `${file} must use default import for @deepseek-ai/schemastery (real DSHTavern exports default only)`,
    )
    for (const m of text.matchAll(importRe)) {
      const specifier = m[1]
      assert.ok(
        peers.has(specifier),
        `${file} imports "${specifier}" which MUST be listed in package.json peerDependencies for DSH runtime interception`,
      )
      assert.equal(
        deps.has(specifier),
        false,
        `Forbidden Dual-Package Hazard: "${specifier}" must not be in dependencies/devDependencies`,
      )
    }
  }
})
