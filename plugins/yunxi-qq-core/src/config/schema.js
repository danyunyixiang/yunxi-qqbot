import Schema from '@deepseek-ai/schemastery'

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
