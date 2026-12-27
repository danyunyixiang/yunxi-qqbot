import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import Schema from '@deepseek-ai/schemastery'
import { readJsonSafeSync, writeJsonAtomicSync } from './atomic-fs.js'

/**
 * Exact 52-key hot override whitelist synchronized with scripts/capture.ps1
 * and yunxi-qqbot-private/overrides/qq-core.overrides.json.tmpl.
 */
export const CORE_OVERRIDE_ALLOWLIST = Object.freeze([
  'provider',
  'model',
  'reasoningEffort',
  'ownerIds',
  'ownerLabel',
  'requireMention',
  'replyToPrivate',
  'privateMode',
  'privateAllow',
  'groupMode',
  'groupAllow',
  'directPrompt',
  'groupPrompt',
  'mergeWindowMs',
  'groupContextMaxMessages',
  'groupContextMaxAgeMinutes',
  'forwardMaxDepth',
  'forwardMaxMessages',
  'forwardMaxChars',
  'maxTurnMs',
  'textChunkLimit',
  'splitDelayMs',
  'bubbleSplitEnabled',
  'bubbleSplitInGroup',
  'bubbleMaxParts',
  'bubbleDelayMinMs',
  'bubbleDelayMaxMs',
  'maxMessagesPerTurn',
  'dedupeWindowMs',
  'showToolResults',
  'chatLog',
  'contextGuard',
  'contextSwapRatio',
  'contextSwapMinTokens',
  'contextMemoryKeep',
  'proactiveEnabled',
  'proactiveGroupEnabled',
  'proactiveSilentMinMs',
  'proactiveSilentMaxMs',
  'proactiveBackoffFactor',
  'proactiveMaxConsecutiveUnanswered',
  'proactiveMaxPerDay',
  'proactiveQuietHours',
  'scheduleMisfireGraceMs',
  'scheduleMaxPerPeer',
  'scheduleMaxTotal',
  'imageRatePrivateUnlimited',
  'imageRateGroupGapSec',
  'imageRateGroupMaxPerHour',
  'maxPrivateInboundImages',
  'maxGroupInboundImages',
  'debug',
])

const ALLOWLIST_SET = new Set(CORE_OVERRIDE_ALLOWLIST)

/**
 * Cold-layer / secret / path keys strictly forbidden in qq-core.overrides.json.
 */
export const CORE_FORBIDDEN_KEYS = Object.freeze([
  'accessToken',
  'fishApiKey',
  'wsUrl',
  'selfId',
  'runtimeRoot',
  'workspaceRoot',
  'imageCacheDir',
  'stateDir',
  'ttsOutputDir',
  'generatedImageDir',
  'stickerWorkspaceDir',
  'taggerPythonPath',
  'taggerScriptPath',
  'validatorScriptPath',
  'preset',
  'cwd',
  'reconnectMs',
  'isolateByPeer',
])

export const KNOWN_REASONING_EFFORTS = Object.freeze([
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
])

const FORBIDDEN_SET = new Set(CORE_FORBIDDEN_KEYS.map((k) => k.toLowerCase()))

export const DEFAULT_CONFIG = Object.freeze({
  wsUrl: '',
  accessToken: '',
  selfId: '',
  reconnectMs: 5000,

  provider: '',
  model: '',
  reasoningEffort: '',
  preset: '',

  runtimeRoot: '',
  workspaceRoot: '',
  stateDir: '',
  imageCacheDir: '',
  cwd: '',
  isolateByPeer: true,

  ownerIds: [],
  ownerLabel: '主人',
  requireMention: true,
  replyToPrivate: true,
  privateMode: 'allowlist',
  privateAllow: [],
  groupMode: 'allowlist',
  groupAllow: [],
  directPrompt: '',
  groupPrompt: '',

  mergeWindowMs: 5000,
  groupContextMaxMessages: 15,
  groupContextMaxAgeMinutes: 30,
  forwardMaxDepth: 2,
  forwardMaxMessages: 25,
  forwardMaxChars: 4000,

  maxTurnMs: 600000,
  textChunkLimit: 1500,
  splitDelayMs: 400,
  bubbleSplitEnabled: true,
  bubbleSplitInGroup: false,
  bubbleMaxParts: 3,
  bubbleDelayMinMs: 400,
  bubbleDelayMaxMs: 1100,
  maxMessagesPerTurn: 6,
  dedupeWindowMs: 5000,
  showToolResults: false,
  chatLog: true,

  contextGuard: true,
  contextSwapRatio: 0.15,
  contextSwapMinTokens: 150000,
  contextMemoryKeep: 30,

  proactiveEnabled: true,
  proactiveGroupEnabled: false,
  proactiveSilentMinMs: 1800000,
  proactiveSilentMaxMs: 3000000,
  proactiveBackoffFactor: 1.8,
  proactiveMaxConsecutiveUnanswered: 2,
  proactiveMaxPerDay: 5,
  proactiveQuietHours: '23:00-08:00',

  scheduleMisfireGraceMs: 600000,
  scheduleMaxPerPeer: 10,
  scheduleMaxTotal: 50,

  imageRatePrivateUnlimited: true,
  imageRateGroupGapSec: 30,
  imageRateGroupMaxPerHour: 10,
  maxPrivateInboundImages: 200,
  maxGroupInboundImages: 80,

  sessionIdleTimeout: 1800000,
  privateIdleTimeout: 43200000,
  imageMaxMB: 8,
  auditOutbound: true,
  auditExtraPatterns: [],
  debug: false,
})

export const ConfigSchema = Schema.object({
  wsUrl: Schema.string().default('').description('OneBot 11 forward WebSocket URL'),
  accessToken: Schema.string().role('secret').default('').description('OneBot 11 access token'),
  selfId: Schema.string().default('').description('Bot QQ UIN'),
  reconnectMs: Schema.number().default(5000).description('Base reconnect delay in ms'),

  provider: Schema.string().default('').description('Override LLM provider id'),
  model: Schema.string().default('').description('Override LLM model id'),
  reasoningEffort: Schema.string().default('').description('Reasoning effort level'),
  preset: Schema.string().default('').description('DSH agent preset id'),

  runtimeRoot: Schema.string().default('').description('Runtime data root directory'),
  workspaceRoot: Schema.string().default('').description('Per-peer isolated workspaces root'),
  stateDir: Schema.string().default('').description('Persistent state directory (sessions/schedules/overrides)'),
  imageCacheDir: Schema.string().default('').description('Inbound image cache directory'),
  cwd: Schema.string().default('').description('Fallback cwd when isolateByPeer is disabled'),
  isolateByPeer: Schema.boolean().default(true).description('Isolate working directory by peer'),

  ownerIds: Schema.array(Schema.string()).default([]).description('Owner QQ UINs (group admin commands & schedules)'),
  ownerLabel: Schema.string().default('主人').description('Display label for owners'),
  requireMention: Schema.boolean().default(true).description('Require @mention or reply in groups'),
  replyToPrivate: Schema.boolean().default(true).description('Respond to private chats'),
  privateMode: Schema.union([
    Schema.const('allowlist'),
    Schema.const('open'),
    Schema.const('disabled'),
  ]).default('allowlist').description('Private chat access policy'),
  privateAllow: Schema.array(Schema.string()).default([]).description('Allowed private chat QQ UINs'),
  groupMode: Schema.union([
    Schema.const('allowlist'),
    Schema.const('open'),
    Schema.const('disabled'),
  ]).default('allowlist').description('Group chat access policy'),
  groupAllow: Schema.array(Schema.string()).default([]).description('Allowed QQ group IDs'),
  directPrompt: Schema.string().default('').description('Additional direct-chat prompt guidance'),
  groupPrompt: Schema.string().default('').description('Additional group-chat prompt guidance'),

  mergeWindowMs: Schema.number().default(5000).description('Consecutive inbound message coalescing window (ms)'),
  groupContextMaxMessages: Schema.number().default(15).description('In-memory group ring buffer max messages'),
  groupContextMaxAgeMinutes: Schema.number().default(30).description('In-memory group ring buffer max age (minutes)'),
  forwardMaxDepth: Schema.number().default(2).description('Max nesting depth for merged forward expansion'),
  forwardMaxMessages: Schema.number().default(25).description('Max total messages in merged forward expansion'),
  forwardMaxChars: Schema.number().default(4000).description('Max total characters in merged forward expansion'),

  maxTurnMs: Schema.number().default(600000).description('Per-turn queue guard timeout (ms)'),
  textChunkLimit: Schema.number().default(1500).description('Max characters per outbound QQ text message'),
  splitDelayMs: Schema.number().default(400).description('Delay between split outbound messages (ms)'),
  bubbleSplitEnabled: Schema.boolean().default(true).description('Enable explicit `|||` human-like bubble splitting'),
  bubbleSplitInGroup: Schema.boolean().default(false).description('Allow explicit `|||` bubble splitting in group chats'),
  bubbleMaxParts: Schema.number().min(1).max(6).default(3).description('Max bubbles per reply (overflow merged into last bubble)'),
  bubbleDelayMinMs: Schema.number().min(0).max(5000).default(400).description('Minimum random delay between bubbles (ms)'),
  bubbleDelayMaxMs: Schema.number().min(0).max(8000).default(1100).description('Maximum random delay between bubbles (ms)'),
  maxMessagesPerTurn: Schema.number().default(6).description('Hard cap on outbound messages per turn'),
  dedupeWindowMs: Schema.number().default(5000).description('Outbound duplicate text suppression window (ms)'),
  showToolResults: Schema.boolean().default(false).description('Echo tool status messages to QQ'),
  chatLog: Schema.boolean().default(true).description('Write daily markdown chat logs'),

  contextGuard: Schema.boolean().default(true).description('Enable smooth context-threshold session handoff'),
  contextSwapRatio: Schema.number().default(0.15).description('Context window ratio triggering smooth handoff'),
  contextSwapMinTokens: Schema.number().default(150000).description('Token cap triggering smooth handoff'),
  contextMemoryKeep: Schema.number().default(30).description('Recent messages kept in handoff seed'),

  proactiveEnabled: Schema.boolean().default(true).description('Enable adaptive idle proactive outreach'),
  proactiveGroupEnabled: Schema.boolean().default(false).description('Allow proactive outreach in groups'),
  proactiveSilentMinMs: Schema.number().default(1800000).description('Minimum initial idle wait (ms)'),
  proactiveSilentMaxMs: Schema.number().default(3000000).description('Maximum initial idle wait (ms)'),
  proactiveBackoffFactor: Schema.number().default(1.8).description('Backoff multiplier when unanswered'),
  proactiveMaxConsecutiveUnanswered: Schema.number().default(2).description('Auto-pause threshold on consecutive unanswered'),
  proactiveMaxPerDay: Schema.number().default(5).description('Max proactive triggers per peer per day'),
  proactiveQuietHours: Schema.string().default('23:00-08:00').description('Quiet hours range HH:MM-HH:MM'),

  scheduleMisfireGraceMs: Schema.number().default(600000).description('One-shot schedule offline misfire grace window (ms)'),
  scheduleMaxPerPeer: Schema.number().default(10).description('Max active schedules per peer'),
  scheduleMaxTotal: Schema.number().default(50).description('Max active schedules globally'),

  imageRatePrivateUnlimited: Schema.boolean().default(true).description('No image rate limit in private chats'),
  imageRateGroupGapSec: Schema.number().default(30).description('Minimum gap between group image sends (seconds)'),
  imageRateGroupMaxPerHour: Schema.number().default(10).description('Maximum group image sends per hour'),
  maxPrivateInboundImages: Schema.number().min(10).max(2000).default(200).description('Max cached inbound images per private peer directory'),
  maxGroupInboundImages: Schema.number().min(10).max(2000).default(80).description('Max cached inbound images per group directory'),

  sessionIdleTimeout: Schema.number().default(1800000).description('Group session idle reclaim timeout (ms)'),
  privateIdleTimeout: Schema.number().default(43200000).description('Private session idle reclaim timeout (ms)'),
  imageMaxMB: Schema.number().default(8).description('Max single inbound image size (MB)'),
  auditOutbound: Schema.boolean().default(true).description('Block local path / credential leaks in outbound text'),
  auditExtraPatterns: Schema.array(Schema.string()).default([]).description('Additional outbound audit regex patterns'),
  debug: Schema.boolean().default(false).description('Enable verbose debug logging'),
})

export function listOf(value) {
  if (Array.isArray(value)) {
    return value.map((v) => String(v ?? '').trim()).filter(Boolean)
  }
  if (typeof value === 'string') {
    return value
      .split(/[\n,;，；\s]+/)
      .map((v) => v.trim())
      .filter(Boolean)
  }
  return []
}

export function isForbiddenOverrideKey(key) {
  return FORBIDDEN_SET.has(String(key ?? '').trim().toLowerCase())
}

export function isAllowedOverrideKey(key) {
  const k = String(key ?? '').trim()
  return ALLOWLIST_SET.has(k) && !isForbiddenOverrideKey(k)
}

const BOUNDED_INT_RANGES = Object.freeze({
  maxPrivateInboundImages: [10, 2000],
  maxGroupInboundImages: [10, 2000],
  bubbleMaxParts: [1, 6],
  bubbleDelayMinMs: [0, 5000],
  bubbleDelayMaxMs: [0, 8000],
})

function clampInt(value, fallback, min, max) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

export function normalizeConfig(raw = {}) {
  const merged = { ...DEFAULT_CONFIG, ...(raw && typeof raw === 'object' ? raw : {}) }
  merged.provider = String(merged.provider ?? '').trim()
  merged.model = String(merged.model ?? '').trim()
  merged.reasoningEffort = String(merged.reasoningEffort ?? '').trim()
  merged.preset = String(merged.preset ?? '').trim()
  merged.ownerIds = listOf(merged.ownerIds)
  merged.privateAllow = listOf(merged.privateAllow)
  merged.groupAllow = listOf(merged.groupAllow)
  merged.auditExtraPatterns = listOf(merged.auditExtraPatterns)
  merged.bubbleSplitEnabled = Boolean(merged.bubbleSplitEnabled)
  merged.bubbleSplitInGroup = Boolean(merged.bubbleSplitInGroup)
  for (const [key, [min, max]] of Object.entries(BOUNDED_INT_RANGES)) {
    merged[key] = clampInt(merged[key], DEFAULT_CONFIG[key], min, max)
  }
  return merged
}

export function resolveStateDir(config) {
  const explicit = String(config?.stateDir ?? '').trim()
  if (explicit) return explicit
  const runtimeRoot = String(config?.runtimeRoot ?? '').trim()
  if (runtimeRoot) return join(runtimeRoot, 'state')
  const workspaceRoot = String(config?.workspaceRoot ?? '').trim()
  if (workspaceRoot) return join(workspaceRoot, '..', 'state')
  return join(process.cwd(), 'state')
}

export function overridesFilePath(config) {
  return join(resolveStateDir(config), 'qq-core.overrides.json')
}

/**
 * Strictly validates and filters override candidates against the 52-key whitelist.
 * Never allows any forbidden key through.
 */
export function filterOverridePatch(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      clean: {},
      removals: [],
      forbidden: [],
      ignored: [],
    }
  }

  const clean = {}
  const removals = []
  const forbidden = []
  const ignored = []

  for (const [key, value] of Object.entries(input)) {
    if (isForbiddenOverrideKey(key)) {
      forbidden.push(key)
      continue
    }
    if (!ALLOWLIST_SET.has(key)) {
      ignored.push(key)
      continue
    }
    if (value === undefined) continue
    if (value === null) {
      removals.push(key)
      continue
    }
    clean[key] = normalizeOverrideValue(key, value)
  }

  return { clean, removals, forbidden, ignored }
}

const STRING_ARRAY_KEYS = new Set(['ownerIds', 'privateAllow', 'groupAllow'])
const BOOLEAN_KEYS = new Set([
  'requireMention',
  'replyToPrivate',
  'bubbleSplitEnabled',
  'bubbleSplitInGroup',
  'showToolResults',
  'chatLog',
  'contextGuard',
  'proactiveEnabled',
  'proactiveGroupEnabled',
  'imageRatePrivateUnlimited',
  'debug',
])
const NUMBER_KEYS = new Set([
  'mergeWindowMs',
  'groupContextMaxMessages',
  'groupContextMaxAgeMinutes',
  'forwardMaxDepth',
  'forwardMaxMessages',
  'forwardMaxChars',
  'maxTurnMs',
  'textChunkLimit',
  'splitDelayMs',
  'bubbleMaxParts',
  'bubbleDelayMinMs',
  'bubbleDelayMaxMs',
  'maxMessagesPerTurn',
  'dedupeWindowMs',
  'contextSwapRatio',
  'contextSwapMinTokens',
  'contextMemoryKeep',
  'proactiveSilentMinMs',
  'proactiveSilentMaxMs',
  'proactiveBackoffFactor',
  'proactiveMaxConsecutiveUnanswered',
  'proactiveMaxPerDay',
  'scheduleMisfireGraceMs',
  'scheduleMaxPerPeer',
  'scheduleMaxTotal',
  'imageRateGroupGapSec',
  'imageRateGroupMaxPerHour',
  'maxPrivateInboundImages',
  'maxGroupInboundImages',
])

function normalizeOverrideValue(key, value) {
  if (STRING_ARRAY_KEYS.has(key)) {
    return listOf(value)
  }
  if (BOOLEAN_KEYS.has(key)) {
    return Boolean(value)
  }
  if (NUMBER_KEYS.has(key)) {
    const n = Number(value)
    if (!Number.isFinite(n)) {
      throw new Error(`Invalid numeric value for override key "${key}"`)
    }
    const bounds = BOUNDED_INT_RANGES[key]
    if (bounds) {
      const [min, max] = bounds
      return Math.min(max, Math.max(min, Math.round(n)))
    }
    return n
  }
  if (key === 'provider' || key === 'model') {
    const s = String(value ?? '').trim()
    if (/[\r\n]/.test(s)) {
      throw new Error(`Invalid multiline value for "${key}"`)
    }
    return s
  }
  if (key === 'reasoningEffort') {
    const s = String(value ?? '').trim()
    if (s && !/^[a-z0-9_-]{1,32}$/i.test(s)) {
      throw new Error(`Invalid reasoningEffort "${s}"`)
    }
    return s
  }
  if (key === 'privateMode' || key === 'groupMode') {
    const s = String(value).trim()
    if (!['allowlist', 'open', 'disabled'].includes(s)) {
      throw new Error(`Invalid mode "${s}" for "${key}" (expected allowlist|open|disabled)`)
    }
    return s
  }
  return String(value)
}

export function loadOverrides(config, logger) {
  const file = overridesFilePath(config)
  const raw = readJsonSafeSync(file, null)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {}
  }
  const { clean, forbidden, ignored } = filterOverridePatch(raw)
  if (forbidden.length > 0) {
    logger?.warn?.(`[yunxi-qq-core] Ignored forbidden key(s) in overrides file: ${forbidden.join(', ')}`)
  }
  if (ignored.length > 0) {
    logger?.warn?.(`[yunxi-qq-core] Ignored non-whitelisted key(s) in overrides file: ${ignored.join(', ')}`)
  }
  return clean
}

export function saveOverrides(config, nextOverrides) {
  const file = overridesFilePath(config)
  const { clean, forbidden } = filterOverridePatch(nextOverrides)
  if (forbidden.length > 0) {
    throw new Error(`Forbidden override key(s): ${forbidden.join(', ')}`)
  }
  // Deterministic ordering matching CORE_OVERRIDE_ALLOWLIST
  const ordered = {}
  for (const key of CORE_OVERRIDE_ALLOWLIST) {
    if (Object.prototype.hasOwnProperty.call(clean, key)) {
      ordered[key] = clean[key]
    }
  }
  writeJsonAtomicSync(file, ordered)
  return { file, overrides: ordered }
}

export function applyOverrides(targetConfig, baseConfig, overrides) {
  const applied = []
  for (const key of CORE_OVERRIDE_ALLOWLIST) {
    if (Object.prototype.hasOwnProperty.call(overrides, key)) {
      targetConfig[key] = structuredClone(overrides[key])
      applied.push(key)
    } else if (Object.prototype.hasOwnProperty.call(baseConfig, key)) {
      targetConfig[key] = structuredClone(baseConfig[key])
    }
  }
  return applied
}

export function snapshotAllowedConfig(config) {
  const out = {}
  for (const key of CORE_OVERRIDE_ALLOWLIST) {
    if (config[key] !== undefined) {
      out[key] = structuredClone(config[key])
    }
  }
  return out
}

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
