const PLUGIN_ID = 'yunxi-qq-media';
const API_BASE = '/api/yunxi-qq-media';

const MEDIA_ALLOWED_KEYS = [
  'ttsBackend', 'fishApiKeyEnv', 'fishModel', 'fishDefaultVoiceId', 'fishVoices',
  'fishFormat', 'autoNormalizeVolume', 'targetLoudnessDb', 'fishProxyUrl',
  'fishTimeoutMs', 'fishMaxRetries',
  'localTtsDefaultInstructions', 'localTtsTimeoutMs',
  'enableReminderDebounce', 'reminderCooldownTurns', 'reminderRefreshTurns',
  'imageRatePrivateUnlimited', 'imageRateGroupGapSec', 'imageRateGroupMaxPerHour',
  'maxTtsCacheFiles', 'maxGeneratedImages',
  'maxPrivateTtsCacheFiles', 'maxGroupTtsCacheFiles',
  'maxPrivateGeneratedImages', 'maxGroupGeneratedImages',
];
const ALLOWED_KEY_SET = new Set(MEDIA_ALLOWED_KEYS);
const ENV_NAME_RE = /^FISH_[A-Z0-9_]+$/;

const BOOL_KEYS = new Set([
  'autoNormalizeVolume',
  'enableReminderDebounce',
  'imageRatePrivateUnlimited',
]);

const NUM_KEYS = new Set([
  'targetLoudnessDb',
  'fishTimeoutMs',
  'fishMaxRetries',
  'localTtsTimeoutMs',
  'reminderCooldownTurns',
  'reminderRefreshTurns',
  'imageRateGroupGapSec',
  'imageRateGroupMaxPerHour',
  'maxTtsCacheFiles',
  'maxGeneratedImages',
  'maxPrivateTtsCacheFiles',
  'maxGroupTtsCacheFiles',
  'maxPrivateGeneratedImages',
  'maxGroupGeneratedImages',
]);

const MEDIA_TABS = [
  { id: 'overview', label: '总览与体检' },
  { id: 'tts', label: '语音与音色' },
  { id: 'stickers', label: '表情包库' },
  { id: 'limits', label: '限流与缓存' },
];

const UI = createUiPrimitives({
  React,
  prefix: 'yqm',
  styleId: PLUGIN_ID,
  pluginId: PLUGIN_ID,
  apiBase: API_BASE,
  defaultTitle: 'QQ 富媒体',
});
const {
  injectStyle,
  apiGet,
  apiPost,
  ErrorBoundary,
  SwitchControl,
  StickySaveBar,
} = UI;

function normalizeVoices(list) {
  if (!Array.isArray(list)) return [];
  return list.map((v) => {
    const item = v && typeof v === 'object' ? v : {};
    const vol = Number(item.volumeDb);
    return {
      name: String(item.name || ''),
      referenceId: String(item.referenceId || item.id || ''),
      style: String(item.style || item.description || ''),
      volumeDb: Number.isFinite(vol) ? vol : 0,
    };
  });
}

function formatTime(value) {
  if (!value) return '—';
  const d = typeof value === 'number' ? new Date(value) : new Date(String(value));
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString();
}

function computeDirtyState(draft, effective, voicesDraft) {
  const eff = effective && typeof effective === 'object' ? effective : {};
  const scalarKeys = [];
  const rawKeys = Object.keys(draft || {});
  for (let i = 0; i < rawKeys.length; i += 1) {
    const k = rawKeys[i];
    if (!ALLOWED_KEY_SET.has(k) || k === 'fishVoices') continue;
    const raw = draft[k];
    const base = eff[k];
    if (BOOL_KEYS.has(k)) {
      if (Boolean(raw) !== Boolean(base)) scalarKeys.push(k);
    } else if (NUM_KEYS.has(k)) {
      const nextStr = String(raw == null ? '' : raw).trim();
      const baseStr = String(base == null ? '' : base).trim();
      if (nextStr !== baseStr) scalarKeys.push(k);
    } else {
      const nextStr = String(raw == null ? '' : raw);
      const baseStr = String(base == null ? '' : base);
      if (nextStr !== baseStr) scalarKeys.push(k);
    }
  }
  let voicesDirty = false;
  if (voicesDraft !== null) {
    const baseNorm = JSON.stringify(normalizeVoices(eff.fishVoices));
    const nextNorm = JSON.stringify(normalizeVoices(voicesDraft));
    voicesDirty = nextNorm !== baseNorm;
  }
  return {
    scalarKeys,
    voicesDirty,
    dirtyCount: scalarKeys.length + (voicesDirty ? 1 : 0),
  };
}
