const PLUGIN_ID = 'yunxi-qq-core';
const API_BASE = '/api/yunxi-qq-core';

const CORE_ALLOWED_KEYS = [
  'provider', 'model', 'reasoningEffort',
  'ownerIds', 'ownerLabel', 'requireMention', 'replyToPrivate',
  'privateMode', 'privateAllow', 'groupMode', 'groupAllow',
  'directPrompt', 'groupPrompt',
  'mergeWindowMs', 'groupContextMaxMessages', 'groupContextMaxAgeMinutes',
  'forwardMaxDepth', 'forwardMaxMessages', 'forwardMaxChars',
  'maxTurnMs', 'textChunkLimit', 'splitDelayMs',
  'bubbleSplitEnabled', 'bubbleSplitInGroup', 'bubbleMaxParts', 'bubbleDelayMinMs', 'bubbleDelayMaxMs',
  'maxMessagesPerTurn', 'dedupeWindowMs',
  'showToolResults', 'chatLog',
  'contextGuard', 'contextSwapRatio', 'contextSwapMinTokens', 'contextMemoryKeep',
  'proactiveEnabled', 'proactiveGroupEnabled',
  'proactiveSilentMinMs', 'proactiveSilentMaxMs', 'proactiveBackoffFactor',
  'proactiveMaxConsecutiveUnanswered', 'proactiveMaxPerDay', 'proactiveQuietHours',
  'scheduleMisfireGraceMs', 'scheduleMaxPerPeer', 'scheduleMaxTotal',
  'imageRatePrivateUnlimited', 'imageRateGroupGapSec', 'imageRateGroupMaxPerHour',
  'maxPrivateInboundImages', 'maxGroupInboundImages',
  'debug',
];
const ALLOWED_KEY_SET = new Set(CORE_ALLOWED_KEYS);

const LIST_KEYS = new Set(['privateAllow', 'groupAllow', 'ownerIds']);
const BOOL_KEYS = new Set([
  'requireMention', 'replyToPrivate', 'bubbleSplitEnabled', 'bubbleSplitInGroup',
  'showToolResults', 'chatLog',
  'contextGuard', 'proactiveEnabled', 'proactiveGroupEnabled',
  'imageRatePrivateUnlimited', 'debug',
]);
const NUM_KEYS = new Set([
  'mergeWindowMs', 'groupContextMaxMessages', 'groupContextMaxAgeMinutes',
  'forwardMaxDepth', 'forwardMaxMessages', 'forwardMaxChars',
  'maxTurnMs', 'textChunkLimit', 'splitDelayMs',
  'bubbleMaxParts', 'bubbleDelayMinMs', 'bubbleDelayMaxMs',
  'maxMessagesPerTurn', 'dedupeWindowMs',
  'contextSwapRatio', 'contextSwapMinTokens', 'contextMemoryKeep',
  'proactiveSilentMinMs', 'proactiveSilentMaxMs', 'proactiveBackoffFactor',
  'proactiveMaxConsecutiveUnanswered', 'proactiveMaxPerDay',
  'scheduleMisfireGraceMs', 'scheduleMaxPerPeer', 'scheduleMaxTotal',
  'imageRateGroupGapSec', 'imageRateGroupMaxPerHour',
  'maxPrivateInboundImages', 'maxGroupInboundImages',
]);

const CORE_TABS = [
  { id: 'overview', label: '总览与模型' },
  { id: 'schedules', label: '定时任务' },
  { id: 'chat', label: '权限与聊天' },
  { id: 'advanced', label: '主动与高级' },
];

const KNOWN_REASONING_EFFORTS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const EFFORT_LABELS = {
  '': '跟随默认 / 不指定',
  off: '关闭思考 (off)',
  minimal: '极低 (minimal)',
  low: '低 (low)',
  medium: '中 (medium)',
  high: '高 (high)',
  xhigh: '极高 (xhigh)',
  max: '最高 (max)',
};

const DEFAULT_NEW_SCHEDULE = {
  scope: 'private',
  peerId: '',
  label: '',
  kind: 'once',
  mode: 'ai',
  runAt: '',
  delayMinutes: '30',
  intervalMinutes: '60',
  timeOfDay: '09:00',
  daysOfWeek: [1, 2, 3, 4, 5],
  cron: '0 9 * * *',
  prompt: '',
};

const WEEKDAY_LABELS = [
  { day: 0, label: '周日' },
  { day: 1, label: '周一' },
  { day: 2, label: '周二' },
  { day: 3, label: '周三' },
  { day: 4, label: '周四' },
  { day: 5, label: '周五' },
  { day: 6, label: '周六' },
];

function toIdList(raw) {
  return String(raw == null ? '' : raw)
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function fromIdList(arr) {
  return Array.isArray(arr) ? arr.join(', ') : '';
}

function formatTime(value) {
  if (!value) return '—';
  const d = typeof value === 'number' ? new Date(value) : new Date(String(value));
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString();
}

function formatDuration(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '0s';
  const sec = Math.floor(n / 1000);
  const days = Math.floor(sec / 86400);
  const hrs = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  const parts = [];
  if (days) parts.push(days + 'd');
  if (hrs) parts.push(hrs + 'h');
  if (mins) parts.push(mins + 'm');
  if (!parts.length || rem) parts.push(rem + 's');
  return parts.join(' ');
}

function effortLabel(val) {
  const key = String(val == null ? '' : val).trim();
  return Object.prototype.hasOwnProperty.call(EFFORT_LABELS, key) ? EFFORT_LABELS[key] : key;
}

function formatModelSummary(provider, model, reasoningEffort) {
  const p = String(provider || '').trim();
  const m = String(model || '').trim();
  const e = String(reasoningEffort || '').trim();
  const base = p && m ? (p + ' / ' + m) : '跟随 DSH 全局默认';
  return e ? (base + ' · ' + e) : base;
}

function pickBestEffortForModel(modelObj, currentEffort) {
  const cur = String(currentEffort || '').trim();
  if (!modelObj || !Array.isArray(modelObj.reasoningEfforts)) return cur;
  const supported = modelObj.reasoningEfforts;
  if (supported.length === 0) return '';
  if (!cur || supported.includes(cur)) return cur;
  if (modelObj.defaultReasoningEffort && supported.includes(modelObj.defaultReasoningEffort)) {
    return modelObj.defaultReasoningEffort;
  }
  if (supported.includes('medium')) return 'medium';
  if (supported.includes('low')) return 'low';
  return supported[0] || '';
}

function scopeLabel(scope) {
  return scope === 'group' ? '群聊' : '私聊';
}

function scheduleKindLabel(kind) {
  if (kind === 'once') return '一次性';
  if (kind === 'interval') return '间隔周期';
  if (kind === 'daily') return '每日';
  if (kind === 'weekly') return '每周';
  if (kind === 'cron') return 'Cron';
  return String(kind || 'once');
}

function scheduleStatusBadge(status) {
  if (status === 'active') return { cls: 'yqc-badge yqc-badge-ok', text: '运行中' };
  if (status === 'completed') return { cls: 'yqc-badge yqc-badge-accent', text: '已完成' };
  if (status === 'expired') return { cls: 'yqc-badge yqc-badge-warn', text: '已过期 (Misfire)' };
  if (status === 'cancelled') return { cls: 'yqc-badge', text: '已取消' };
  return { cls: 'yqc-badge', text: String(status || '未知') };
}
