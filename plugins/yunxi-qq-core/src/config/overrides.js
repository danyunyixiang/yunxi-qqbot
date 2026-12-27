import { join } from 'node:path'
import { readJsonSafeSync, writeJsonAtomicSync } from '../atomic-fs.js'
import {
  CORE_FORBIDDEN_KEYS,
  CORE_OVERRIDE_ALLOWLIST,
  DEFAULT_CONFIG,
  listOf,
} from './schema.js'

const ALLOWLIST_SET = new Set(CORE_OVERRIDE_ALLOWLIST)
const FORBIDDEN_SET = new Set(CORE_FORBIDDEN_KEYS.map((k) => k.toLowerCase()))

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
