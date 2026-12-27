import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { listOf } from './schema.js'

/**
 * Extracts `scopeHardWallWorkspaces` list from a profile `cordis.patch.yml` file.
 * Deterministic line-based YAML parser avoiding any external dependency.
 */
export function parseMnemeHardWallFromYaml(yamlText) {
  const lines = String(yamlText ?? '').split(/\r?\n/)
  let inList = false
  let baseIndent = -1
  const found = []

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const indent = rawLine.length - rawLine.trimStart().length

    if (!inList) {
      const m = /^scopeHardWallWorkspaces\s*:\s*(.*)$/.exec(trimmed)
      if (!m) continue
      const inlineVal = m[1].trim()
      if (inlineVal.startsWith('[') && inlineVal.endsWith(']')) {
        const inner = inlineVal.slice(1, -1).trim()
        if (!inner) return []
        return inner
          .split(',')
          .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
          .filter(Boolean)
      }
      inList = true
      baseIndent = indent
      continue
    }

    if (indent <= baseIndent && !trimmed.startsWith('-')) {
      break
    }
    const itemMatch = /^-\s*(.+)$/.exec(trimmed)
    if (itemMatch) {
      const val = itemMatch[1]
        .replace(/\s+#.*$/, '')
        .trim()
        .replace(/^['"]|['"]$/g, '')
      if (val) found.push(val)
    } else if (indent <= baseIndent) {
      break
    }
  }

  return inList ? found : null
}

function normalizePathForCompare(p) {
  return String(p ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase()
}

function normalizeConfiguredWorkspaceEntry(entry, workspaceRoot) {
  const raw = String(entry ?? '').trim().replace(/[\\/]+$/, '')
  if (!raw) return ''
  const sepIdx = Math.max(raw.lastIndexOf('\\'), raw.lastIndexOf('/'))
  if (sepIdx < 0) return raw

  const parent = raw.slice(0, sepIdx)
  const leaf = raw.slice(sepIdx + 1)
  if (!leaf) return raw

  const normRoot = normalizePathForCompare(workspaceRoot)
  if (!normRoot) return leaf
  if (normalizePathForCompare(parent) === normRoot) {
    return leaf
  }
  return raw
}

function unquoteYamlScalar(raw) {
  let s = String(raw ?? '').trim()
  if (!s) return ''
  if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) {
    s = s.slice(1, -1)
  } else {
    s = s.replace(/\s+#.*$/, '').trim()
  }
  return s
}

/**
 * Resolves the active DSH profile `cordis.patch.yml` path if readable on disk.
 */
export function resolveProfilePatchPath({ config = null, ctx = null, profilePatchPath = '' } = {}) {
  const candidates = []
  if (profilePatchPath) candidates.push(profilePatchPath)
  if (config?.profilePatchPath) candidates.push(String(config.profilePatchPath))
  if (process.env.DSH_PROFILE_DIR) {
    candidates.push(join(process.env.DSH_PROFILE_DIR, 'cordis.patch.yml'))
  }
  try {
    const docPath = ctx?.reflect?.get?.('settings')?.documentPath
    if (typeof docPath === 'string' && docPath) candidates.push(docPath)
  } catch {
    // Ignore
  }
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return candidate
    }
  }
  return ''
}

/**
 * Extracts `agent-default-model` and `llm-pi-ai` provider/model/reasoningEfforts definitions
 * from a DSH profile `cordis.patch.yml` file. Deterministic zero-dependency parser used as
 * fallback/enrichment when host `llm` or `modelCatalog` services omit effort metadata.
 */
export function parseLlmCatalogFromYaml(yamlText) {
  const lines = String(yamlText ?? '').split(/\r?\n/)
  const providers = []
  let hostDefault = null

  let section = null
  let inProviders = false
  let providersIndent = -1
  let providerKeyIndent = -1
  let currentProvider = null
  let inModels = false
  let modelsIndent = -1
  let modelItemIndent = -1
  let currentModel = null
  let inEfforts = false
  let effortsIndent = -1

  const resetLlmState = () => {
    inProviders = false
    providersIndent = -1
    providerKeyIndent = -1
    currentProvider = null
    inModels = false
    modelsIndent = -1
    modelItemIndent = -1
    currentModel = null
    inEfforts = false
    effortsIndent = -1
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const indent = rawLine.length - rawLine.trimStart().length

    // Top-level YAML list entry: `- id: ...` or `- insert:`
    if (indent === 0 && trimmed.startsWith('-')) {
      resetLlmState()
      const idMatch = /^-\s+id\s*:\s*(.+)$/.exec(trimmed)
      const blockId = idMatch ? unquoteYamlScalar(idMatch[1]) : ''
      if (blockId === 'agent-default-model') {
        section = 'agent-default-model'
        hostDefault = { provider: '', model: '', reasoningEffort: '' }
      } else if (blockId === 'llm-pi-ai') {
        section = 'llm-pi-ai'
      } else {
        section = null
      }
      continue
    }

    if (section === 'agent-default-model' && hostDefault) {
      const kv = /^(provider|model|reasoningEffort)\s*:\s*(.+)$/.exec(trimmed)
      if (kv) {
        const val = unquoteYamlScalar(kv[2])
        if (val !== 'null' && val !== '~') {
          hostDefault[kv[1]] = val
        }
      }
      continue
    }

    if (section !== 'llm-pi-ai') continue

    if (!inProviders) {
      if (/^providers\s*:\s*$/.test(trimmed)) {
        inProviders = true
        providersIndent = indent
      }
      continue
    }

    if (indent <= providersIndent) {
      resetLlmState()
      continue
    }

    // Check if leaving reasoningEfforts map
    if (inEfforts && indent <= effortsIndent) {
      inEfforts = false
      effortsIndent = -1
    }

    // Check if leaving models list
    if (inModels && indent <= modelsIndent && !trimmed.startsWith('-')) {
      inModels = false
      modelsIndent = -1
      modelItemIndent = -1
      currentModel = null
      inEfforts = false
      effortsIndent = -1
    }

    // Detect provider key directly under `providers:`
    if (!inModels && (providerKeyIndent === -1 || indent === providerKeyIndent)) {
      const provMatch = /^(['"]?[A-Za-z0-9._-]+['"]?)\s*:\s*$/.exec(trimmed)
      if (provMatch) {
        providerKeyIndent = indent
        const pid = unquoteYamlScalar(provMatch[1])
        currentProvider = { id: pid, displayName: pid, models: [] }
        providers.push(currentProvider)
        continue
      }
    }

    if (!currentProvider || indent <= providerKeyIndent) continue

    // Inside a provider, outside `models:`
    if (!inModels) {
      const dispMatch = /^displayName\s*:\s*(.+)$/.exec(trimmed)
      if (dispMatch) {
        const dn = unquoteYamlScalar(dispMatch[1])
        if (dn) currentProvider.displayName = dn
        continue
      }
      if (/^models\s*:\s*$/.test(trimmed)) {
        inModels = true
        modelsIndent = indent
        modelItemIndent = -1
        currentModel = null
        inEfforts = false
        effortsIndent = -1
        continue
      }
      continue
    }

    // Inside `models:` list
    if (trimmed.startsWith('- ') || trimmed === '-') {
      if (modelItemIndent === -1) {
        modelItemIndent = indent
      }
      if (indent === modelItemIndent) {
        inEfforts = false
        effortsIndent = -1
        currentModel = { id: '', name: '', reasoningEfforts: null }
        currentProvider.models.push(currentModel)
        const inlineKv = /^-\s+([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(trimmed)
        if (inlineKv) {
          const k = inlineKv[1]
          const v = unquoteYamlScalar(inlineKv[2])
          if (k === 'id') currentModel.id = v
          else if (k === 'name') currentModel.name = v
        }
      }
      continue
    }

    if (!currentModel || indent <= modelItemIndent) continue

    if (inEfforts) {
      const effMatch = /^(['"]?[A-Za-z0-9_-]+['"]?)\s*:/.exec(trimmed)
      if (effMatch) {
        const effId = unquoteYamlScalar(effMatch[1])
        if (effId && !currentModel.reasoningEfforts.includes(effId)) {
          currentModel.reasoningEfforts.push(effId)
        }
      }
      continue
    }

    if (/^reasoningEfforts\s*:\s*$/.test(trimmed)) {
      inEfforts = true
      effortsIndent = indent
      currentModel.reasoningEfforts = []
      continue
    }

    const fieldMatch = /^(id|name)\s*:\s*(.+)$/.exec(trimmed)
    if (fieldMatch) {
      const val = unquoteYamlScalar(fieldMatch[2])
      if (fieldMatch[1] === 'id') currentModel.id = val
      else if (fieldMatch[1] === 'name') currentModel.name = val
    }
  }

  const cleanProviders = providers
    .map((p) => ({
      id: p.id,
      displayName: p.displayName || p.id,
      models: p.models
        .filter((m) => m.id)
        .map((m) => ({
          id: m.id,
          name: m.name || m.id,
          reasoningEfforts: Array.isArray(m.reasoningEfforts) ? m.reasoningEfforts : null,
        })),
    }))
    .filter((p) => p.id)

  const cleanDefault =
    hostDefault && (hostDefault.provider || hostDefault.model || hostDefault.reasoningEffort)
      ? hostDefault
      : null

  return { providers: cleanProviders, hostDefault: cleanDefault }
}

/**
 * Checks whether current hot privateAllow/groupAllow matches dsh-mneme's
 * cold-layer scopeHardWallWorkspaces so the Settings Console can warn when
 * capture.ps1 + deploy.ps1 is needed to synchronize memory isolation walls.
 */
export function checkWhitelistConsistency({ config, ctx = null, profilePatchPath = '' } = {}) {
  const expectedSet = new Set()
  for (const uid of listOf(config?.privateAllow)) {
    expectedSet.add(`私聊_${uid}`)
  }
  for (const gid of listOf(config?.groupAllow)) {
    expectedSet.add(`群_${gid}`)
  }
  const expectedWorkspaces = [...expectedSet].sort()

  let configuredWorkspaces = null

  // 1) Explicit test/runtime override list if supplied
  if (Array.isArray(config?.mnemeHardWallWorkspaces)) {
    configuredWorkspaces = listOf(config.mnemeHardWallWorkspaces)
  }

  // 2) Live dsh-mneme service config if available on Cordis ctx
  if (configuredWorkspaces === null && ctx) {
    try {
      const mnemeSvc = ctx.reflect?.get?.('mneme') ?? ctx.get?.('mneme')
      const arr = mnemeSvc?.config?.scopeHardWallWorkspaces
      if (Array.isArray(arr)) {
        configuredWorkspaces = listOf(arr)
      }
    } catch {
      // Fall through to cordis.patch.yml inspection
    }
  }

  // 3) Read active profile cordis.patch.yml
  if (configuredWorkspaces === null) {
    const candidate = resolveProfilePatchPath({ config, ctx, profilePatchPath })
    if (candidate) {
      try {
        const parsed = parseMnemeHardWallFromYaml(readFileSync(candidate, 'utf8'))
        if (parsed !== null) {
          configuredWorkspaces = parsed
        }
      } catch {
        // Ignore read error
      }
    }
  }

  if (configuredWorkspaces === null) {
    return {
      consistent: true,
      checked: false,
      expectedWorkspaces,
      configuredWorkspaces: [],
      missingInMneme: [],
      extraInMneme: [],
      needsCaptureDeploy: false,
      hint: '未检测到 dsh-mneme 硬墙配置；如已修改白名单，请运行 capture.ps1 + deploy.ps1 同步隔离配置。',
    }
  }

  const workspaceRoot = String(config?.workspaceRoot ?? '').trim()
  const normalizedConfigured = configuredWorkspaces
    .map((entry) => normalizeConfiguredWorkspaceEntry(entry, workspaceRoot))
    .filter(Boolean)
  const configuredSet = new Set(normalizedConfigured)
  const missingInMneme = expectedWorkspaces.filter((w) => !configuredSet.has(w))
  const extraInMneme = [...configuredSet].filter((w) => !expectedSet.has(w)).sort()
  const consistent = missingInMneme.length === 0 && extraInMneme.length === 0

  return {
    consistent,
    checked: true,
    expectedWorkspaces,
    configuredWorkspaces: [...configuredSet].sort(),
    missingInMneme,
    extraInMneme,
    needsCaptureDeploy: !consistent,
    hint: consistent
      ? '白名单与 dsh-mneme 硬墙隔离一致。'
      : '白名单已与 dsh-mneme 硬墙隔离不一致，请执行 scripts/capture.ps1 + scripts/deploy.ps1 同步冷配置！',
  }
}
