import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { writeJsonAtomic } from '../atomic-fs.js';
import {
  DEFAULT_LOCAL_INSTRUCTIONS,
  ENV_NAME_RE,
  FISH_ENV_ALLOW_RE,
  MEDIA_OVERRIDE_SET,
  MEDIA_OVERRIDE_WHITELIST,
  assertLoopbackProxy,
  assertLoopbackUrl,
  isForbiddenOverrideKey,
  normalizeVoicePresets,
  runtimeConfigOf,
} from './schema.js';

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function coerceOverrideField(key, rawValue) {
  switch (key) {
    case 'ttsBackend': {
      const v = String(rawValue ?? '').trim().toLowerCase();
      if (v !== 'fish' && v !== 'local') {
        throw new Error(`ttsBackend 仅支持 'fish' 或 'local'，收到: ${rawValue}`);
      }
      return v;
    }
    case 'fishApiKeyEnv': {
      const v = String(rawValue ?? '').trim();
      if (!FISH_ENV_ALLOW_RE.test(v)) {
        throw new Error(`fishApiKeyEnv 热覆盖仅允许匹配 ^FISH_[A-Z0-9_]+$，收到: ${v}`);
      }
      return v;
    }
    case 'fishModel': {
      const v = String(rawValue ?? '').trim();
      if (!v) throw new Error('fishModel 不能为空');
      return v;
    }
    case 'fishDefaultVoiceId':
      return String(rawValue ?? '').trim();
    case 'fishVoices': {
      if (!Array.isArray(rawValue)) throw new Error('fishVoices 必须为数组');
      return normalizeVoicePresets(rawValue);
    }
    case 'fishFormat': {
      const v = String(rawValue ?? '').trim().toLowerCase();
      if (!['wav', 'mp3', 'opus'].includes(v)) {
        throw new Error(`fishFormat 仅支持 'wav'、'mp3' 或 'opus'，收到: ${rawValue}`);
      }
      return v;
    }
    case 'autoNormalizeVolume':
    case 'enableReminderDebounce':
    case 'imageRatePrivateUnlimited':
      if (typeof rawValue !== 'boolean') {
        throw new Error(`${key} 必须为布尔值`);
      }
      return rawValue;
    case 'targetLoudnessDb': {
      const n = Number(rawValue);
      if (!Number.isFinite(n)) throw new Error('targetLoudnessDb 必须为数字');
      return clampNum(n, -28, -10, -17);
    }
    case 'fishProxyUrl': {
      const v = String(rawValue ?? '').trim();
      if (v) assertLoopbackProxy(v);
      return v;
    }
    case 'fishTimeoutMs': {
      const n = Number(rawValue);
      if (!Number.isFinite(n)) throw new Error('fishTimeoutMs 必须为数字');
      return Math.round(clampNum(n, 5000, 180000, 45000));
    }
    case 'fishMaxRetries': {
      const n = Number(rawValue);
      if (!Number.isFinite(n)) throw new Error('fishMaxRetries 必须为数字');
      return Math.floor(clampNum(n, 0, 5, 2));
    }
    case 'localTtsDefaultInstructions':
      return String(rawValue ?? '').trim();
    case 'localTtsTimeoutMs': {
      const n = Number(rawValue);
      if (!Number.isFinite(n)) throw new Error('localTtsTimeoutMs 必须为数字');
      return Math.round(clampNum(n, 10000, 600000, 300000));
    }
    case 'reminderCooldownTurns': {
      const n = Number(rawValue);
      if (!Number.isFinite(n)) throw new Error('reminderCooldownTurns 必须为数字');
      return Math.floor(clampNum(n, 0, 20, 3));
    }
    case 'reminderRefreshTurns': {
      const n = Number(rawValue);
      if (!Number.isFinite(n)) throw new Error('reminderRefreshTurns 必须为数字');
      return Math.floor(clampNum(n, 1, 200, 25));
    }
    case 'imageRateGroupGapSec': {
      const n = Number(rawValue);
      if (!Number.isFinite(n)) throw new Error('imageRateGroupGapSec 必须为数字');
      return clampNum(n, 0, 3600, 30);
    }
    case 'imageRateGroupMaxPerHour': {
      const n = Number(rawValue);
      if (!Number.isFinite(n)) throw new Error('imageRateGroupMaxPerHour 必须为数字');
      return Math.floor(clampNum(n, 0, 500, 10));
    }
    case 'maxTtsCacheFiles': {
      const n = Number(rawValue);
      if (!Number.isFinite(n)) throw new Error('maxTtsCacheFiles 必须为数字');
      return Math.floor(clampNum(n, 0, 5000, 80));
    }
    case 'maxGeneratedImages': {
      const n = Number(rawValue);
      if (!Number.isFinite(n)) throw new Error('maxGeneratedImages 必须为数字');
      return Math.floor(clampNum(n, 0, 5000, 100));
    }
    case 'maxPrivateTtsCacheFiles': {
      const n = Number(rawValue);
      if (!Number.isFinite(n)) throw new Error('maxPrivateTtsCacheFiles 必须为数字');
      return Math.floor(clampNum(n, 5, 500, 30));
    }
    case 'maxGroupTtsCacheFiles': {
      const n = Number(rawValue);
      if (!Number.isFinite(n)) throw new Error('maxGroupTtsCacheFiles 必须为数字');
      return Math.floor(clampNum(n, 5, 500, 15));
    }
    case 'maxPrivateGeneratedImages': {
      const n = Number(rawValue);
      if (!Number.isFinite(n)) throw new Error('maxPrivateGeneratedImages 必须为数字');
      return Math.floor(clampNum(n, 5, 500, 30));
    }
    case 'maxGroupGeneratedImages': {
      const n = Number(rawValue);
      if (!Number.isFinite(n)) throw new Error('maxGroupGeneratedImages 必须为数字');
      return Math.floor(clampNum(n, 5, 500, 15));
    }
    default:
      throw new Error(`未在白名单内的字段: ${key}`);
  }
}

/**
 * Filter loaded disk overrides strictly to the 25-key whitelist, dropping any forbidden/unknown key.
 */
export function filterStoredOverrides(rawObj) {
  const clean = {};
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) return clean;
  for (const key of MEDIA_OVERRIDE_WHITELIST) {
    if (!Object.prototype.hasOwnProperty.call(rawObj, key)) continue;
    if (isForbiddenOverrideKey(key)) continue;
    if (rawObj[key] === undefined || rawObj[key] === null) continue;
    try {
      clean[key] = coerceOverrideField(key, rawObj[key]);
    } catch {
      // Skip malformed individual persisted field rather than breaking plugin startup
    }
  }
  return clean;
}

/**
 * Strictly validate an incoming write patch from HTTP Console API.
 * Rejects ANY forbidden key OR non-whitelisted key with a descriptive error.
 */
export function validateOverridePatch(patch, existingOverrides = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    const err = new Error('overrides 请求体必须为 JSON 对象');
    err.statusCode = 400;
    err.rejectedKeys = [];
    throw err;
  }

  const forbiddenHits = [];
  const unknownHits = [];
  for (const key of Object.keys(patch)) {
    if (isForbiddenOverrideKey(key)) {
      forbiddenHits.push(key);
    } else if (!MEDIA_OVERRIDE_SET.has(key)) {
      unknownHits.push(key);
    }
  }

  if (forbiddenHits.length > 0 || unknownHits.length > 0) {
    const rejectedKeys = [...forbiddenHits, ...unknownHits];
    const parts = [];
    if (forbiddenHits.length > 0) {
      parts.push(`禁止写入受保护字段: ${forbiddenHits.join(', ')}`);
    }
    if (unknownHits.length > 0) {
      parts.push(`不在 25 键白名单内的字段: ${unknownHits.join(', ')}`);
    }
    const err = new Error(parts.join('；'));
    err.statusCode = 400;
    err.rejectedKeys = rejectedKeys;
    err.forbiddenKeys = forbiddenHits;
    throw err;
  }

  const merged = { ...filterStoredOverrides(existingOverrides) };
  const savedKeys = [];

  for (const key of Object.keys(patch)) {
    const val = patch[key];
    if (val === null || val === undefined) {
      delete merged[key];
      savedKeys.push(key);
      continue;
    }
    try {
      merged[key] = coerceOverrideField(key, val);
      savedKeys.push(key);
    } catch (validationErr) {
      validationErr.statusCode = 400;
      validationErr.rejectedKeys = [key];
      throw validationErr;
    }
  }

  // Re-order deterministically according to MEDIA_OVERRIDE_WHITELIST
  const ordered = {};
  for (const key of MEDIA_OVERRIDE_WHITELIST) {
    if (Object.prototype.hasOwnProperty.call(merged, key)) {
      ordered[key] = merged[key];
    }
  }

  return { overrides: ordered, savedKeys };
}

export function loadOverridesSync(overridesPath, logger = null) {
  try {
    const text = readFileSync(overridesPath, 'utf8');
    const parsed = JSON.parse(text);
    return filterStoredOverrides(parsed);
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      logger?.warn?.(`[yunxi-qq-media] failed to read overrides ${overridesPath}: ${err?.message ?? err}`);
    }
    return {};
  }
}

export async function loadOverrides(overridesPath, logger = null) {
  try {
    const text = await readFile(overridesPath, 'utf8');
    const parsed = JSON.parse(text);
    return filterStoredOverrides(parsed);
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      logger?.warn?.(`[yunxi-qq-media] failed to read overrides ${overridesPath}: ${err?.message ?? err}`);
    }
    return {};
  }
}

export async function saveOverridesAtomic(overridesPath, overrides) {
  const safe = filterStoredOverrides(overrides);
  await writeJsonAtomic(overridesPath, safe);
  return safe;
}

/**
 * Resolve effective runtime configuration by layering whitelisted hot overrides
 * over cold plugin config with 100% portable defaults (zero hardcoded personal paths).
 */
export function resolveRuntimeConfig(rawConfig, hotOverrides = {}) {
  const base = runtimeConfigOf(rawConfig);
  const safeOverrides = filterStoredOverrides(hotOverrides);
  const merged = { ...base, ...safeOverrides };

  const dshHome = String(merged.dshHome || process.env.DSH_HOME || join(homedir(), '.dsh')).trim();
  const runtimeRoot = String(merged.runtimeRoot || join(dshHome, 'yunxi-qqbot')).trim();
  const stateDir = String(merged.stateDir || join(runtimeRoot, 'state')).trim();
  const overridesPath = join(stateDir, 'qq-media.overrides.json');

  const ttsOutputDir = String(merged.ttsOutputDir || join(runtimeRoot, 'cache', 'tts')).trim();
  const generatedImageDir = String(merged.generatedImageDir || join(runtimeRoot, 'cache', 'generated')).trim();
  const inboundImageCacheDir = String(
    merged.inboundImageCacheDir || join(runtimeRoot, 'cache', 'inbound'),
  ).trim();
  const stickerWorkspaceDir = String(
    merged.stickerWorkspaceDir || join(runtimeRoot, 'workspace'),
  ).trim();
  const tempDir = join(runtimeRoot, 'cache', 'tmp');

  const defaultTaggerRoot = join(dshHome, 'skills', 'anima-tagger');
  const defaultPyRel =
    process.platform === 'win32'
      ? join('.venv-pixai-gpu', 'Scripts', 'python.exe')
      : join('.venv-pixai-gpu', 'bin', 'python');

  const taggerPythonPath = String(
    merged.taggerPythonPath || join(defaultTaggerRoot, defaultPyRel),
  ).trim();
  const taggerScriptPath = String(
    merged.taggerScriptPath || join(defaultTaggerRoot, 'tools', 'pixai_tagger.py'),
  ).trim();
  const validatorScriptPath = String(
    merged.validatorScriptPath || join(defaultTaggerRoot, 'tools', 'anima_validate.py'),
  ).trim();

  const ttsBackend = merged.ttsBackend === 'local' ? 'local' : 'fish';
  const comfyBaseUrl = String(merged.comfyBaseUrl || 'http://127.0.0.1:8188').trim();
  const comfyOrigin = assertLoopbackUrl(comfyBaseUrl, 'yunxi-qq-media(comfy)');

  const localTtsBaseUrl = String(merged.localTtsBaseUrl || 'http://127.0.0.1:7860').trim();
  const localTtsOrigin =
    ttsBackend === 'local'
      ? assertLoopbackUrl(localTtsBaseUrl, 'yunxi-qq-media(localTts)')
      : (() => {
          try {
            return assertLoopbackUrl(localTtsBaseUrl, 'yunxi-qq-media(localTts)');
          } catch {
            return '';
          }
        })();

  const rawColdEnvName = String(base.fishApiKeyEnv || 'FISH_AUDIO_API_KEY').trim();
  const coldFishApiKeyEnv = ENV_NAME_RE.test(rawColdEnvName) ? rawColdEnvName : 'FISH_AUDIO_API_KEY';
  const rawEnvName = String(merged.fishApiKeyEnv || coldFishApiKeyEnv).trim();
  const fishApiKeyEnv =
    rawEnvName === coldFishApiKeyEnv || FISH_ENV_ALLOW_RE.test(rawEnvName)
      ? rawEnvName
      : coldFishApiKeyEnv;
  const fishModel = String(merged.fishModel || 's3-pro-free').trim();
  const fishDefaultVoiceId = String(merged.fishDefaultVoiceId || '').trim();
  const fishVoices = normalizeVoicePresets(merged.fishVoices);
  const fishFormat = ['wav', 'mp3', 'opus'].includes(merged.fishFormat) ? merged.fishFormat : 'wav';
  const autoNormalizeVolume = merged.autoNormalizeVolume !== false;
  const targetLoudnessDb = clampNum(merged.targetLoudnessDb ?? -17, -28, -10, -17);
  const fishProxyUrl = String(merged.fishProxyUrl ?? '').trim();
  const fishProxy = assertLoopbackProxy(fishProxyUrl);
  const fishTimeoutMs = Math.round(clampNum(merged.fishTimeoutMs ?? 45000, 5000, 180000, 45000));
  const fishMaxRetries = Math.floor(clampNum(merged.fishMaxRetries ?? 2, 0, 5, 2));

  const localTtsModel = String(
    merged.localTtsModel || 'Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign',
  ).trim();
  const localTtsDefaultInstructions = String(
    merged.localTtsDefaultInstructions || DEFAULT_LOCAL_INSTRUCTIONS,
  ).trim();
  const localTtsTimeoutMs = Math.round(clampNum(merged.localTtsTimeoutMs ?? 300000, 10000, 600000, 300000));

  const enableReminderDebounce = merged.enableReminderDebounce !== false;
  const reminderCooldownTurns = Math.floor(clampNum(merged.reminderCooldownTurns ?? 3, 0, 20, 3));
  const reminderRefreshTurns = Math.floor(clampNum(merged.reminderRefreshTurns ?? 25, 1, 200, 25));

  const imageRatePrivateUnlimited = merged.imageRatePrivateUnlimited !== false;
  const imageRateGroupGapSec = clampNum(merged.imageRateGroupGapSec ?? 30, 0, 3600, 30);
  const imageRateGroupMaxPerHour = Math.floor(clampNum(merged.imageRateGroupMaxPerHour ?? 10, 0, 500, 10));

  const maxTtsCacheFiles = Math.floor(clampNum(merged.maxTtsCacheFiles ?? 80, 0, 5000, 80));
  const maxGeneratedImages = Math.floor(clampNum(merged.maxGeneratedImages ?? 100, 0, 5000, 100));
  const maxPrivateTtsCacheFiles = Math.floor(clampNum(merged.maxPrivateTtsCacheFiles ?? 30, 5, 500, 30));
  const maxGroupTtsCacheFiles = Math.floor(clampNum(merged.maxGroupTtsCacheFiles ?? 15, 5, 500, 15));
  const maxPrivateGeneratedImages = Math.floor(clampNum(merged.maxPrivateGeneratedImages ?? 30, 5, 500, 30));
  const maxGroupGeneratedImages = Math.floor(clampNum(merged.maxGroupGeneratedImages ?? 15, 5, 500, 15));

  const effectiveToolTimeoutMs =
    ttsBackend === 'fish'
      ? fishTimeoutMs * (fishMaxRetries + 1) + 15000
      : localTtsTimeoutMs + 60000;

  return {
    dshHome,
    runtimeRoot,
    stateDir,
    overridesPath,
    ttsOutputDir,
    generatedImageDir,
    inboundImageCacheDir,
    stickerWorkspaceDir,
    tempDir,
    comfyBaseUrl,
    comfyOrigin,
    localTtsBaseUrl,
    localTtsOrigin,
    localTtsModel,
    taggerPythonPath,
    taggerScriptPath,
    validatorScriptPath,
    ttsBackend,
    coldFishApiKeyEnv,
    fishApiKeyEnv,
    fishModel,
    fishDefaultVoiceId,
    fishVoices,
    fishFormat,
    autoNormalizeVolume,
    targetLoudnessDb,
    fishProxyUrl,
    fishProxy,
    fishTimeoutMs,
    fishMaxRetries,
    localTtsDefaultInstructions,
    localTtsTimeoutMs,
    enableReminderDebounce,
    reminderCooldownTurns,
    reminderRefreshTurns,
    imageRatePrivateUnlimited,
    imageRateGroupGapSec,
    imageRateGroupMaxPerHour,
    maxTtsCacheFiles,
    maxGeneratedImages,
    maxPrivateTtsCacheFiles,
    maxGroupTtsCacheFiles,
    maxPrivateGeneratedImages,
    maxGroupGeneratedImages,
    effectiveToolTimeoutMs,
  };
}

export function extractEffectiveWhitelisted(rt) {
  return {
    ttsBackend: rt.ttsBackend,
    fishApiKeyEnv: rt.fishApiKeyEnv,
    fishModel: rt.fishModel,
    fishDefaultVoiceId: rt.fishDefaultVoiceId,
    fishVoices: rt.fishVoices,
    fishFormat: rt.fishFormat,
    autoNormalizeVolume: rt.autoNormalizeVolume,
    targetLoudnessDb: rt.targetLoudnessDb,
    fishProxyUrl: rt.fishProxyUrl,
    fishTimeoutMs: rt.fishTimeoutMs,
    fishMaxRetries: rt.fishMaxRetries,
    localTtsDefaultInstructions: rt.localTtsDefaultInstructions,
    localTtsTimeoutMs: rt.localTtsTimeoutMs,
    enableReminderDebounce: rt.enableReminderDebounce,
    reminderCooldownTurns: rt.reminderCooldownTurns,
    reminderRefreshTurns: rt.reminderRefreshTurns,
    imageRatePrivateUnlimited: rt.imageRatePrivateUnlimited,
    imageRateGroupGapSec: rt.imageRateGroupGapSec,
    imageRateGroupMaxPerHour: rt.imageRateGroupMaxPerHour,
    maxTtsCacheFiles: rt.maxTtsCacheFiles,
    maxGeneratedImages: rt.maxGeneratedImages,
    maxPrivateTtsCacheFiles: rt.maxPrivateTtsCacheFiles,
    maxGroupTtsCacheFiles: rt.maxGroupTtsCacheFiles,
    maxPrivateGeneratedImages: rt.maxPrivateGeneratedImages,
    maxGroupGeneratedImages: rt.maxGroupGeneratedImages,
  };
}
