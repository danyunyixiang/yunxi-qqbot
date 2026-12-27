import z from '@deepseek-ai/schemastery';

/**
 * Exact 25-key hot override whitelist matching scripts/capture.ps1 ($MediaAllowedKeys).
 */
export const MEDIA_OVERRIDE_WHITELIST = Object.freeze([
  'ttsBackend',
  'fishApiKeyEnv',
  'fishModel',
  'fishDefaultVoiceId',
  'fishVoices',
  'fishFormat',
  'autoNormalizeVolume',
  'targetLoudnessDb',
  'fishProxyUrl',
  'fishTimeoutMs',
  'fishMaxRetries',
  'localTtsDefaultInstructions',
  'localTtsTimeoutMs',
  'enableReminderDebounce',
  'reminderCooldownTurns',
  'reminderRefreshTurns',
  'imageRatePrivateUnlimited',
  'imageRateGroupGapSec',
  'imageRateGroupMaxPerHour',
  'maxTtsCacheFiles',
  'maxGeneratedImages',
  'maxPrivateTtsCacheFiles',
  'maxGroupTtsCacheFiles',
  'maxPrivateGeneratedImages',
  'maxGroupGeneratedImages',
]);

export const MEDIA_OVERRIDE_SET = new Set(MEDIA_OVERRIDE_WHITELIST);

/**
 * Explicit forbidden keys that MUST NEVER be persisted into overrides.json
 * (matches scripts/capture.ps1 $ForbiddenKeys + cold media paths/endpoints).
 */
export const MEDIA_FORBIDDEN_KEYS = new Set([
  'accessToken',
  'fishApiKey',
  'wsUrl',
  'selfId',
  'runtimeRoot',
  'workspaceRoot',
  'imageCacheDir',
  'inboundImageCacheDir',
  'stateDir',
  'dshHome',
  'ttsOutputDir',
  'generatedImageDir',
  'stickerWorkspaceDir',
  'taggerPythonPath',
  'taggerScriptPath',
  'validatorScriptPath',
  'comfyBaseUrl',
  'localTtsBaseUrl',
  'localTtsModel',
  'provider',
  'model',
  'preset',
  'cwd',
]);

const MEDIA_FORBIDDEN_LOWER = new Set([...MEDIA_FORBIDDEN_KEYS].map((k) => k.toLowerCase()));

export const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const FISH_ENV_ALLOW_RE = /^FISH_[A-Z0-9_]+$/;

export const DEFAULT_LOCAL_INSTRUCTIONS =
  '自然清甜的年轻中国女声，语气温柔亲切，带一点自然的聊天呼吸感';

/**
 * Schemastery Config schema for yunxi-qq-media.
 * - ZERO plaintext fishApiKey field (credentials managed exclusively via DSH ctx.credentials).
 * - ZERO hardcoded personal paths or personal Fish voice IDs.
 * - All cold architecture keys match templates/profile/cordis.patch.yml.tmpl.
 */
export const Config = z.object({
  // Cold architecture paths & endpoints (configured via profile cordis.patch.yml)
  runtimeRoot: z.string().default('').description('运行态根目录（留空默认位于 $DSH_HOME/yunxi-qqbot）'),
  stateDir: z.string().default('').description('状态目录（存放 qq-media.overrides.json）'),
  dshHome: z.string().default('').description('DSH 主目录（留空默认 $DSH_HOME 或 ~/.dsh）'),
  ttsOutputDir: z.string().default('').description('TTS 语音缓存目录'),
  generatedImageDir: z.string().default('').description('ComfyUI 归档图片目录'),
  inboundImageCacheDir: z.string().default('').description('QQ 入站图片缓存目录'),
  stickerWorkspaceDir: z.string().default('').description('工作区根目录（存放 表情包/ 与 表情包收藏.json）'),
  comfyBaseUrl: z.string().default('http://127.0.0.1:8188').description('本机 ComfyUI 地址（仅允许回环）'),
  taggerPythonPath: z.string().default('').description('anima-tagger 虚拟环境 Python 路径'),
  taggerScriptPath: z.string().default('').description('pixai_tagger.py 脚本路径'),
  validatorScriptPath: z.string().default('').description('anima_validate.py 校验脚本路径'),
  localTtsBaseUrl: z.string().default('http://127.0.0.1:7860').description('本机 Qwen3-TTS API 地址（仅允许回环）'),
  localTtsModel: z.string().default('Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign').description('本机 Qwen3-TTS 模型名'),

  // Hot-tunable parameters (25-key whitelist persisted in state/qq-media.overrides.json)
  ttsBackend: z
    .union([
      z.const('fish').description('Fish Audio 云端 API'),
      z.const('local').description('本机 Qwen3-TTS（纯离线回环）'),
    ])
    .default('fish')
    .description('语音合成后端引擎'),
  fishApiKeyEnv: z
    .string()
    .default('FISH_AUDIO_API_KEY')
    .description('DSH 凭据库 / 环境变量名（严禁在此处填写明文密钥）'),
  fishModel: z.string().default('s3-pro-free').description('Fish Audio 模型标识'),
  fishDefaultVoiceId: z.string().default('').description('主默认音色 reference_id（留空使用 Fish 默认声线）'),
  fishVoices: z
    .array(
      z.object({
        name: z.string().description('音色名称'),
        referenceId: z.string().description('Fish Audio 音色 reference_id'),
        style: z.string().default('').description('适用风格/场景简介'),
        volumeDb: z.number().default(0).description('可选响度微调（dB，范围 -12 到 12）'),
      }),
    )
    .default([])
    .description('多音色预设表'),
  fishFormat: z
    .union([z.const('wav'), z.const('mp3'), z.const('opus')])
    .default('wav')
    .description('Fish Audio 输出音频格式'),
  autoNormalizeVolume: z.boolean().default(true).description('自动 WAV 响度归一化'),
  targetLoudnessDb: z.number().min(-28).max(-10).default(-17).description('目标有效人声响度（dBFS）'),
  fishProxyUrl: z.string().default('').description('本机回环 HTTP 代理地址（留空直连）'),
  fishTimeoutMs: z.number().min(5000).max(180000).default(45000).description('Fish Audio 单次请求超时（ms）'),
  fishMaxRetries: z.number().min(0).max(5).default(2).description('Fish Audio 429/5xx 最大自动重试次数'),
  localTtsDefaultInstructions: z
    .string()
    .default(DEFAULT_LOCAL_INSTRUCTIONS)
    .description('本机 Qwen3-TTS 默认声音风格描述'),
  localTtsTimeoutMs: z.number().min(10000).max(600000).default(300000).description('本机 Qwen3-TTS 超时（ms）'),
  enableReminderDebounce: z.boolean().default(true).description('启用 <system-reminder> 记忆防抖'),
  reminderCooldownTurns: z.natural().min(0).max(20).default(3).description('动态记忆刷新冷却轮数（0=每轮有变化即刷新）'),
  reminderRefreshTurns: z.natural().min(1).max(200).default(25).description('记忆防抖强制刷新轮数'),
  imageRatePrivateUnlimited: z.boolean().default(true).description('私聊发图是否不限速'),
  imageRateGroupGapSec: z.number().min(0).max(3600).default(30).description('群聊发图最小间隔秒数'),
  imageRateGroupMaxPerHour: z.number().min(0).max(500).default(10).description('群聊每小时最多发图张数'),
  maxTtsCacheFiles: z.number().min(0).max(5000).default(80).description('TTS _shared 兜底缓存最多保留文件数'),
  maxGeneratedImages: z.number().min(0).max(5000).default(100).description('生图 _shared 兜底缓存最多保留文件数'),
  maxPrivateTtsCacheFiles: z.number().min(5).max(500).default(30).description('单私聊会话 TTS 缓存最多保留文件数'),
  maxGroupTtsCacheFiles: z.number().min(5).max(500).default(15).description('单群聊会话 TTS 缓存最多保留文件数'),
  maxPrivateGeneratedImages: z.number().min(5).max(500).default(30).description('单私聊会话生图缓存最多保留文件数'),
  maxGroupGeneratedImages: z.number().min(5).max(500).default(15).description('单群聊会话生图缓存最多保留文件数'),
});

export function runtimeConfigOf(config) {
  return typeof config?.get === 'function' ? config.get() : (config ?? {});
}

export function assertLoopbackUrl(rawUrl, label = 'service') {
  const trimmed = String(rawUrl ?? '').trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${label}: 无效的服务地址 ${trimmed}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${label}: 仅允许 http/https 协议，已拒绝 ${parsed.protocol}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1' && host !== '[::1]') {
    throw new Error(`${label}: 安全限制仅允许访问本机回环地址，已拒绝 ${host}`);
  }
  return parsed.origin;
}

export function assertLoopbackProxy(rawProxyUrl) {
  const trimmed = String(rawProxyUrl ?? '').trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`fishProxyUrl 无效: ${trimmed}`);
  }
  if (parsed.protocol !== 'http:') {
    throw new Error(`fishProxyUrl 仅支持 http:// 本地代理协议，已拒绝 ${parsed.protocol}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1' && host !== '[::1]') {
    throw new Error(`fishProxyUrl 安全限制仅允许本机回环代理，已拒绝 ${host}`);
  }
  return {
    host: parsed.hostname.replace(/^\[|\]$/g, ''),
    port: Number(parsed.port || 80),
    origin: parsed.origin,
  };
}

export function normalizeVoicePresets(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const vName = String(item.name ?? '').trim();
    const refId = String(item.referenceId ?? item.id ?? '').trim();
    const style = String(item.style ?? item.description ?? '').trim();
    const rawVol = Number(item.volumeDb ?? 0);
    const volumeDb = Number.isFinite(rawVol) ? Math.min(12, Math.max(-12, rawVol)) : 0;
    if (vName && refId) {
      out.push({ name: vName, referenceId: refId, style, volumeDb });
    }
  }
  return out;
}

export function isForbiddenOverrideKey(key) {
  return MEDIA_FORBIDDEN_LOWER.has(String(key ?? '').toLowerCase());
}

export function isAllowedFishCredentialEnv(envName, currentFishApiKeyEnv = 'FISH_AUDIO_API_KEY') {
  const clean = String(envName ?? '').trim();
  if (!clean || !ENV_NAME_RE.test(clean)) return false;
  const current = String(currentFishApiKeyEnv ?? 'FISH_AUDIO_API_KEY').trim();
  if (current && ENV_NAME_RE.test(current) && clean === current) return true;
  return FISH_ENV_ALLOW_RE.test(clean);
}
