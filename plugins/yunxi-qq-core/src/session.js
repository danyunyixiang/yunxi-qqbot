import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { resolveStateDir } from './config.js'
import { createSessionState } from './session-state.js'
import { ensurePeerWorkspace, peerDirName, resolvePeerWorkspace } from './workspace.js'

export function deriveSessionId(key) {
  const hex = createHash('sha256').update(String(key)).digest('hex')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-')
}

export function sessionKey(selfId, scope, peerId) {
  return `qq:${selfId}:${scope}:${peerId}`
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

function shortPeerTitle(scope, peerId, label) {
  if (scope === 'group') return `群_${peerId}`
  const raw = String(label ?? '').trim()
  const escaped = String(peerId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const cleaned = raw
    .replace(/^私聊\s+/, '')
    .replace(new RegExp(`\\(${escaped}\\)$`), '')
    .trim()
  return cleaned ? `私聊_${cleaned}` : `私聊_${peerId}`
}

export function formatSessionTitle({ scope, peerId, label, gen = 0, customTitle = '', now = new Date() }) {
  const peer = shortPeerTitle(scope, peerId, label)
  const custom = String(customTitle ?? '').trim().replace(/\s+/g, ' ').slice(0, 48)
  if (custom) return `${peer} · ${custom}`
  const stamp = `${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`
  return `${peer} · 第${Math.max(1, Number(gen) + 1)}段 (${stamp})`
}

function parseLedgerPeerKey(rawKey) {
  const m = /^qq:([^:]*):(private|group):([^@#]+)(?:@iso)?(?:#(\d+))?$/.exec(String(rawKey ?? ''))
  if (!m) return null
  return {
    botUin: m[1],
    scope: m[2],
    peerId: m[3],
    gen: m[4] ? Number(m[4]) : 0,
  }
}

export class SessionManager {
  #records = new Map() // sessionId -> record
  #byPeer = new Map() // peerKey -> sessionId
  #gens = new Map() // basePeerKey -> gen
  #seedByKey = new Map() // basePeerKey -> string[]
  #titleByKey = new Map() // basePeerKey -> customTitle
  #readyDirs = new Set()
  #sweeper = null
  #turnStorage = new AsyncLocalStorage()
  #activeRecords = new Set()

  constructor({
    agents,
    selfId = '',
    config,
    logger = console,
    ledgerPath = '',
    getPresets = null,
    getSessionTitle = null,
  }) {
    this.agents = agents
    this.selfId = String(selfId ?? '')
    this.selfName = ''
    this.config = config
    this.logger = logger
    this.getPresets = typeof getPresets === 'function' ? getPresets : null
    this.getSessionTitle = typeof getSessionTitle === 'function' ? getSessionTitle : null
    this.closed = false

    const resolvedLedger = ledgerPath || join(resolveStateDir(config), 'sessions.json')
    this.ledgerPath = resolvedLedger
    this.sessionState = createSessionState(resolvedLedger, {
      botUin: this.selfId,
      logger,
    })
  }

  get size() {
    return this.#records.size
  }

  setSelfIdentity({ selfId, selfName } = {}) {
    if (selfId) {
      this.selfId = String(selfId)
      this.sessionState.setBotUin(this.selfId)
    }
    if (selfName) {
      this.selfName = String(selfName)
    }
  }

  start() {
    this.closed = false
    if (this.#sweeper) clearInterval(this.#sweeper)
    this.#sweeper = setInterval(() => this.#sweep(), 60_000)
    this.#sweeper.unref?.()
    return this
  }

  stop() {
    this.closed = true
    if (this.#sweeper) {
      clearInterval(this.#sweeper)
      this.#sweeper = null
    }
    for (const record of this.#records.values()) {
      if (record.owned && typeof record.dispose === 'function') {
        try {
          Promise.resolve(record.dispose()).catch(() => {})
        } catch (err) {
          this.logger?.warn?.('[yunxi-qq-core] Dispose session failed:', err)
        }
      }
    }
    this.#records.clear()
    this.#byPeer.clear()
    this.#activeRecords.clear()
  }

  find(sessionId) {
    if (sessionId === undefined || sessionId === null) return null
    return this.#records.get(String(sessionId)) ?? null
  }

  findByAgent(agent) {
    if (!agent) return null
    for (const record of this.#records.values()) {
      if (record.agent === agent) return record
    }
    return null
  }

  findByExec(exec) {
    const session = exec?.agent?.session
    const id = session?.header?.id ?? session?.id
    if (id !== undefined && id !== null) {
      const hit = this.find(String(id))
      if (hit) return hit
    }
    if (exec?.agent) {
      const byAgent = this.findByAgent(exec.agent)
      if (byAgent) return byAgent
    }
    return null
  }

  getActiveRecord(exec = null) {
    if (exec) {
      const hit = this.findByExec(exec)
      if (hit) return hit
    }
    const fromAls = this.#turnStorage.getStore()
    if (fromAls) return fromAls
    if (this.#activeRecords.size === 1) {
      return [...this.#activeRecords][0]
    }
    return null
  }

  findByPeer(scope, peerId) {
    const baseKey = this.#baseKey(scope, peerId)
    const gen = this.#gens.get(baseKey) ?? this.sessionState.gen(baseKey)
    const key = gen > 0 ? `${baseKey}#${gen}` : baseKey
    const id = this.#byPeer.get(key) ?? this.#byPeer.get(baseKey)
    return id ? (this.#records.get(id) ?? null) : null
  }

  list() {
    return [...this.#records.values()]
  }

  listAllSnapshots() {
    const byPeer = new Map()
    const snap = this.sessionState.snapshot()

    for (const [key, sessionId] of Object.entries(snap.sessions)) {
      const parsed = parseLedgerPeerKey(key)
      if (!parsed) continue
      const peerTag = `${parsed.scope}:${parsed.peerId}`
      const baseKey = this.#baseKey(parsed.scope, parsed.peerId)
      const gen = this.#gens.get(baseKey) ?? this.sessionState.gen(baseKey)
      byPeer.set(peerTag, {
        scope: parsed.scope,
        peerId: parsed.peerId,
        label: parsed.scope === 'group' ? `群 ${parsed.peerId}` : `私聊 ${parsed.peerId}`,
        dirName: peerDirName(parsed.scope, parsed.peerId),
        sessionId,
        gen,
        turns: this.sessionState.turns(sessionId),
        busy: false,
        lastActive: null,
        promptTokens: 0,
        contextWindow: 0,
        provider: '',
        model: '',
        reasoningEffort: '',
        active: false,
      })
    }

    for (const rec of this.#records.values()) {
      const peerTag = `${rec.scope}:${rec.peerId}`
      const baseKey = this.#baseKey(rec.scope, rec.peerId)
      const gen = this.#gens.get(baseKey) ?? this.sessionState.gen(baseKey)
      byPeer.set(peerTag, {
        scope: rec.scope,
        peerId: rec.peerId,
        label: rec.label,
        dirName: peerDirName(rec.scope, rec.peerId),
        sessionId: rec.sessionId,
        gen,
        turns: this.sessionState.turns(rec.sessionId) || Number(rec.turns ?? 0),
        busy: rec.busy > 0,
        lastActive: rec.lastActive ?? null,
        promptTokens: Number(rec.promptTokens ?? 0),
        contextWindow: Number(rec.contextWindow ?? 0),
        provider: String(rec.provider ?? ''),
        model: String(rec.model ?? ''),
        reasoningEffort: String(rec.reasoningEffort ?? ''),
        active: true,
      })
    }

    return [...byPeer.values()].sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0))
  }

  #baseKey(scope, peerId) {
    const key = sessionKey(this.selfId, scope, peerId)
    const isolated = resolvePeerWorkspace(this.config, scope, peerId) !== null
    return isolated ? `${key}@iso` : key
  }

  previewTitle({ scope, peerId, label = '', customTitle = '' }) {
    const baseKey = this.#baseKey(scope, peerId)
    const gen = this.#gens.get(baseKey) ?? this.sessionState.gen(baseKey)
    return formatSessionTitle({ scope, peerId, label, gen, customTitle })
  }

  /**
   * Cancels any currently running turn on the given record using the exact DSH host API.
   * Iron contract (Section 2.5): `if (agent?.status === 'running') agent.cancel({ kind: 'user' })`.
   */
  stopTurn(record) {
    if (!record) return { cancelled: false }
    const agent = record.agent
    if (agent?.status === 'running' && typeof agent.cancel === 'function') {
      agent.cancel({ kind: 'user' })
      this.logger?.info?.(`[yunxi-qq-core] Cancelled running turn for ${record.label}`)
      return { cancelled: true }
    }
    return { cancelled: false }
  }

  reset(recordOrTarget, seed = null, customTitle = '') {
    let current = null
    let scope = ''
    let peerId = ''
    let label = ''

    if (recordOrTarget?.sessionId && this.#records.has(recordOrTarget.sessionId)) {
      current = this.#records.get(recordOrTarget.sessionId)
      scope = current.scope
      peerId = current.peerId
      label = current.label
    } else if (recordOrTarget?.scope && recordOrTarget?.peerId) {
      scope = recordOrTarget.scope
      peerId = String(recordOrTarget.peerId)
      label = recordOrTarget.label || (scope === 'group' ? `群 ${peerId}` : `私聊 ${peerId}`)
      current = this.findByPeer(scope, peerId)
    } else {
      return { ok: false, gen: 0, nextTitle: '' }
    }

    const baseKey = this.#baseKey(scope, peerId)
    if (Array.isArray(seed) && seed.length > 0) {
      this.#seedByKey.set(baseKey, [...seed])
    } else {
      this.#seedByKey.delete(baseKey)
    }

    const cleanedTitle = String(customTitle ?? '').trim()
    if (cleanedTitle) this.#titleByKey.set(baseKey, cleanedTitle)
    else this.#titleByKey.delete(baseKey)

    const prevGen = this.#gens.get(baseKey) ?? this.sessionState.gen(baseKey)
    const prevKey = prevGen > 0 ? `${baseKey}#${prevGen}` : baseKey
    const nextGen = prevGen + 1
    this.#gens.set(baseKey, nextGen)
    this.sessionState.setGen(baseKey, nextGen)

    if (current) {
      this.stopTurn(current)
      if (current.owned && typeof current.dispose === 'function') {
        try {
          Promise.resolve(current.dispose()).catch(() => {})
        } catch {
          // Ignore dispose error
        }
      }
      this.#records.delete(current.sessionId)
      this.#activeRecords.delete(current)
      if (this.#byPeer.get(current.key) === current.sessionId) {
        this.#byPeer.delete(current.key)
      }
      this.sessionState.forgetSession(current.key)
      this.sessionState.forgetTurns(current.sessionId)
    } else {
      const oldId = this.sessionState.sessionId(prevKey)
      this.sessionState.forgetSession(prevKey)
      if (oldId) this.sessionState.forgetTurns(oldId)
    }

    const nextTitle = formatSessionTitle({ scope, peerId, label, gen: nextGen, customTitle: cleanedTitle })
    this.logger?.info?.(`[yunxi-qq-core] Reset session ${label} (gen -> ${nextGen})`)
    return { ok: true, gen: nextGen, nextTitle }
  }

  #applyTitle(agent, title) {
    if (!agent?.session || !title) return
    try {
      const titles = this.getSessionTitle?.()
      if (titles && typeof titles.rename === 'function') {
        titles.rename(agent.session, title)
      }
    } catch (err) {
      this.logger?.debug?.(`[yunxi-qq-core] Rename session failed: ${err?.message ?? err}`)
    }
  }

  async #peerDir(scope, peerId) {
    const dir = resolvePeerWorkspace(this.config, scope, peerId)
    if (!dir) return null
    if (this.#readyDirs.has(dir)) return dir
    try {
      await ensurePeerWorkspace(dir)
      this.#readyDirs.add(dir)
      return dir
    } catch (err) {
      this.logger?.warn?.(`[yunxi-qq-core] Failed to create workspace dir ${dir}: ${err?.message ?? err}`)
      return null
    }
  }

  async obtain({ scope, peerId, label }) {
    if (this.closed) throw new Error('yunxi-qq-core session manager is stopped')
    const safePeerId = String(peerId)
    const displayLabel = label || (scope === 'group' ? `群 ${safePeerId}` : `私聊 ${safePeerId}`)
    const baseKey = this.#baseKey(scope, safePeerId)
    const gen = this.#gens.get(baseKey) ?? this.sessionState.gen(baseKey)
    const key = gen > 0 ? `${baseKey}#${gen}` : baseKey

    const existingId = this.#byPeer.get(key)
    if (existingId) {
      const hit = this.#records.get(existingId)
      if (hit) {
        hit.lastActive = Date.now()
        if (label) hit.label = label
        return hit
      }
      this.#byPeer.delete(key)
    }

    const derived = deriveSessionId(key)
    const recordedId = this.sessionState.sessionId(key)
    const sessionId =
      recordedId ||
      (gen > 0 ? `${derived}-r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}` : derived)

    const cached = this.#records.get(sessionId)
    if (cached) {
      cached.lastActive = Date.now()
      return cached
    }

    const attached = await this.#attach(sessionId, { scope, peerId: safePeerId, label: displayLabel })
    const actualId = attached.sessionId ?? sessionId
    this.sessionState.setSessionId(key, actualId)

    const record = {
      sessionId: actualId,
      key,
      baseKey,
      gen,
      scope,
      peerId: safePeerId,
      label: displayLabel,
      agent: attached.agent,
      dispose: attached.dispose,
      owned: attached.owned,
      dir: attached.cwd ?? null,
      lastActive: Date.now(),
      busy: 0,
      queue: Promise.resolve(),
      recent: [],
      turns: this.sessionState.turns(actualId),
      swapSeed: this.#seedByKey.get(baseKey) ?? null,
      promptInjected: false,
      lastSenderId: null,
      lastSenderName: '',
      turnSenderIds: [],
      lastMessageId: null,
      lastSentMessageId: null,
      lastMessageAt: null,
      promptTokens: 0,
      contextWindow: 0,
      provider: String(attached.agentOptions?.provider ?? ''),
      model: String(attached.agentOptions?.model ?? ''),
      reasoningEffort: String(attached.agentOptions?.reasoningEffort ?? ''),
      turnSends: 0,
      lastSend: null,
      proactiveTurnAt: 0,
    }

    const pendingTitle = this.#titleByKey.get(baseKey) ?? ''
    if (attached.created || pendingTitle) {
      const title = formatSessionTitle({
        scope,
        peerId: safePeerId,
        label: displayLabel,
        gen,
        customTitle: pendingTitle,
      })
      this.#applyTitle(attached.agent, title)
    }
    this.#titleByKey.delete(baseKey)
    this.#seedByKey.delete(baseKey)

    this.#records.set(actualId, record)
    this.#byPeer.set(key, actualId)
    return record
  }

  async #attach(sessionId, info) {
    const agentOptions = {}
    if (String(this.config.provider ?? '').trim()) agentOptions.provider = String(this.config.provider).trim()
    if (String(this.config.model ?? '').trim()) agentOptions.model = String(this.config.model).trim()
    if (String(this.config.preset ?? '').trim()) agentOptions.preset = String(this.config.preset).trim()
    if (String(this.config.reasoningEffort ?? '').trim()) {
      agentOptions.reasoningEffort = String(this.config.reasoningEffort).trim()
    }
    const hasAgentOptions = Object.keys(agentOptions).length > 0
    const cwd = await this.#peerDir(info.scope, info.peerId)

    // Iron contract (Section 2.5): BOTH agents.create() and agents.resume() MUST pass
    // `setup: async (agentCtx) => { await presets.mount(agentCtx, resolvedPresetId) }`
    let resolvedPresetId = ''
    let setup
    const requestedPreset = String(this.config.preset ?? '').trim()
    if (requestedPreset && this.getPresets) {
      try {
        const presets = this.getPresets()
        if (presets && typeof presets.mount === 'function') {
          resolvedPresetId =
            typeof presets.resolve === 'function'
              ? (await presets.resolve(requestedPreset))?.id || requestedPreset
              : requestedPreset
          setup = async (agentCtx) => {
            await presets.mount(agentCtx, resolvedPresetId)
          }
        }
      } catch (err) {
        this.logger?.warn?.(`[yunxi-qq-core] Preset resolve failed for "${requestedPreset}": ${err?.message ?? err}`)
      }
    }

    // 1) Reuse live agent in host if already active
    try {
      const live = this.agents?.get?.(sessionId)
      if (live && typeof live.followup === 'function') {
        return { agent: live, dispose: null, owned: false, cwd, sessionId, created: false, agentOptions }
      }
    } catch {
      // Fall through
    }

    // 2) Resume persisted session (with setup mounting preset)
    if (typeof this.agents?.resume === 'function') {
      try {
        const handle = await this.agents.resume({
          resumeSessionId: sessionId,
          ...(hasAgentOptions ? { agentOptions } : {}),
          ...(cwd ? { meta: { cwd } } : {}),
          ...(setup ? { setup } : {}),
        })
        if (handle?.agent) {
          return {
            agent: handle.agent,
            dispose: () => handle.dispose?.(),
            owned: true,
            cwd,
            sessionId,
            created: false,
            agentOptions,
          }
        }
      } catch (err) {
        this.logger?.debug?.(`[yunxi-qq-core] Resume missed for ${sessionId.slice(0, 8)}: ${err?.message ?? err}`)
        if (cwd) {
          try {
            const handle = await this.agents.resume({
              resumeSessionId: sessionId,
              ...(hasAgentOptions ? { agentOptions } : {}),
              ...(setup ? { setup } : {}),
            })
            if (handle?.agent) {
              return {
                agent: handle.agent,
                dispose: () => handle.dispose?.(),
                owned: true,
                cwd,
                sessionId,
                created: false,
                agentOptions,
              }
            }
          } catch {
            // Fall through to create
          }
        }
      }
    }

    // 3) Create fresh session with STRICT host whitelist meta fields ONLY (`cwd`, `agentPreset`)
    const meta = {}
    const workdir = cwd || String(this.config.cwd ?? '').trim()
    if (workdir) meta.cwd = workdir
    if (resolvedPresetId) meta.agentPreset = resolvedPresetId

    const createOptions = {
      ...(Object.keys(meta).length > 0 ? { meta } : {}),
      ...(hasAgentOptions ? { agentOptions } : {}),
      ...(setup ? { setup } : {}),
    }

    try {
      const handle = await this.agents.create({ sessionId, ...createOptions })
      if (!handle?.agent) throw new Error('agents.create returned no agent')
      return {
        agent: handle.agent,
        dispose: () => handle.dispose?.(),
        owned: true,
        cwd: workdir || null,
        sessionId,
        created: true,
        agentOptions,
      }
    } catch (err) {
      if (typeof this.agents?.resume === 'function') {
        const retryResume = await this.agents
          .resume({
            resumeSessionId: sessionId,
            ...(hasAgentOptions ? { agentOptions } : {}),
            ...(setup ? { setup } : {}),
          })
          .catch(() => null)
        if (retryResume?.agent) {
          return {
            agent: retryResume.agent,
            dispose: () => retryResume.dispose?.(),
            owned: true,
            cwd: cwd ?? null,
            sessionId,
            created: false,
            agentOptions,
          }
        }
      }
      const freshId = `${sessionId}-r${Date.now().toString(36)}`
      this.logger?.warn?.(
        `[yunxi-qq-core] Session ${sessionId.slice(0, 8)} unrecoverable (${err?.message ?? err}), creating ${freshId.slice(0, 16)}`,
      )
      const handle = await this.agents.create({ sessionId: freshId, ...createOptions })
      if (!handle?.agent) throw new Error('agents.create returned no agent on fallback id')
      return {
        agent: handle.agent,
        dispose: () => handle.dispose?.(),
        owned: true,
        cwd: workdir || null,
        sessionId: freshId,
        created: true,
        agentOptions,
      }
    }
  }

  #sweep() {
    const baseTtl = Math.max(60_000, Number(this.config.sessionIdleTimeout) || 1_800_000)
    const privateTtl = Math.max(baseTtl, Number(this.config.privateIdleTimeout) || 12 * 3_600_000)
    const now = Date.now()

    for (const [sessionId, record] of this.#records) {
      if (record.busy > 0) continue
      const ttl = record.scope === 'private' ? privateTtl : baseTtl
      if (now - record.lastActive <= ttl) continue
      if (record.owned && typeof record.dispose === 'function') {
        try {
          Promise.resolve(record.dispose()).catch(() => {})
        } catch {
          // Ignore
        }
      }
      this.#records.delete(sessionId)
      if (this.#byPeer.get(record.key) === sessionId) {
        this.#byPeer.delete(record.key)
      }
      this.logger?.info?.(`[yunxi-qq-core] Reclaimed idle session ${record.label}`)
    }
  }

  enqueue(record, task) {
    const run = record.queue.then(async () => {
      record.busy += 1
      record.lastActive = Date.now()
      this.#activeRecords.add(record)
      try {
        return await this.#turnStorage.run(record, () => task())
      } finally {
        record.busy = Math.max(0, record.busy - 1)
        record.lastActive = Date.now()
        if (record.busy === 0) {
          this.#activeRecords.delete(record)
        }
      }
    })
    record.queue = run.catch(() => {})
    return run
  }
}
