import { readJsonSafeSync, writeJsonAtomicSync } from './atomic-fs.js'

/**
 * Persistent crash-safe session ledger (`state/sessions.json`).
 * Exact schema v1 contract compatible with Phase 1 scripts/deploy.ps1 legacy migration:
 * {
 *   version: 1,
 *   botUin: "<uin>",
 *   migratedFrom: null | "<path>",
 *   migratedAt: null | "<iso>",
 *   gens: { "<baseKey>": <number> },
 *   sessions: { "<key>": "<sessionId>" },
 *   turns: { "<sessionId>": <number> }
 * }
 */
export function createSessionState(filePath, { botUin = '', logger = null } = {}) {
  const state = {
    version: 1,
    botUin: String(botUin ?? ''),
    migratedFrom: null,
    migratedAt: null,
    gens: {},
    sessions: {},
    turns: {},
  }

  const loaded = readJsonSafeSync(filePath, null)
  if (loaded && typeof loaded === 'object' && !Array.isArray(loaded)) {
    if (loaded.botUin) state.botUin = String(loaded.botUin)
    if (loaded.migratedFrom !== undefined) state.migratedFrom = loaded.migratedFrom
    if (loaded.migratedAt !== undefined) state.migratedAt = loaded.migratedAt
    if (loaded.gens && typeof loaded.gens === 'object' && !Array.isArray(loaded.gens)) {
      state.gens = { ...loaded.gens }
    }
    if (loaded.sessions && typeof loaded.sessions === 'object' && !Array.isArray(loaded.sessions)) {
      state.sessions = { ...loaded.sessions }
    }
    if (loaded.turns && typeof loaded.turns === 'object' && !Array.isArray(loaded.turns)) {
      state.turns = { ...loaded.turns }
    }
  }

  const save = () => {
    if (!filePath) return
    try {
      writeJsonAtomicSync(filePath, state)
    } catch (err) {
      logger?.warn?.(`[yunxi-qq-core] Failed to persist sessions ledger: ${err?.message ?? err}`)
    }
  }

  return {
    filePath,
    setBotUin(uin) {
      const next = String(uin ?? '').trim()
      if (!next || state.botUin === next) return
      state.botUin = next
      save()
    },
    gen(baseKey) {
      const n = Number(state.gens[baseKey])
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
    },
    setGen(baseKey, gen) {
      if (!baseKey) return
      const n = Number(gen)
      if (!Number.isFinite(n) || n <= 0) delete state.gens[baseKey]
      else state.gens[baseKey] = Math.floor(n)
      save()
    },
    sessionId(key) {
      const v = state.sessions[key]
      return v ? String(v) : ''
    },
    setSessionId(key, sessionId) {
      if (!key || !sessionId) return
      const s = String(sessionId)
      if (state.sessions[key] === s) return
      state.sessions[key] = s
      save()
    },
    forgetSession(key) {
      if (!key || !(key in state.sessions)) return
      delete state.sessions[key]
      save()
    },
    turns(sessionId) {
      const n = Number(state.turns[String(sessionId)])
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
    },
    setTurns(sessionId, turns) {
      if (!sessionId) return
      const key = String(sessionId)
      const n = Number(turns)
      if (!Number.isFinite(n) || n <= 0) delete state.turns[key]
      else state.turns[key] = Math.floor(n)
      save()
    },
    forgetTurns(sessionId) {
      if (!sessionId) return
      const key = String(sessionId)
      if (!(key in state.turns)) return
      delete state.turns[key]
      save()
    },
    snapshot() {
      return {
        version: state.version,
        botUin: state.botUin,
        migratedFrom: state.migratedFrom,
        migratedAt: state.migratedAt,
        gens: { ...state.gens },
        sessions: { ...state.sessions },
        turns: { ...state.turns },
      }
    },
  }
}
