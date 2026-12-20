import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pruneCacheDir, removeEmptySubdirs } from './atomic-fs.js';
import {
  Config,
  MEDIA_FORBIDDEN_KEYS,
  MEDIA_OVERRIDE_WHITELIST,
  assertLoopbackProxy,
  assertLoopbackUrl,
  isAllowedFishCredentialEnv,
  loadOverrides,
  loadOverridesSync,
  normalizeVoicePresets,
  resolveRuntimeConfig,
  saveOverridesAtomic,
  validateOverridePatch,
} from './config.js';
import { fetchComfyImage, parseComfyImageRequest } from './comfy.js';
import { MAX_BODY_BYTES, checkSameOrigin, mountHttpConsole } from './http-console.js';
import {
  checkTaggerHealth,
  compileMossLayout,
  pickRecommendedSize,
  readImageSize,
  runSandboxedAnimaValidator,
  runSandboxedTagger,
} from './prompt-tools.js';
import {
  createReminderDebounceGate,
  extractMemoryFingerprints,
  normalizeMemoryText,
  parseMemoryBlock,
} from './reminder-debounce.js';
import {
  buildAllowedStickerSources,
  healHashStickers,
  isUnderAllowedRoots,
  listStickers,
  resolveStickerLookup,
  saveSticker,
  sendSticker,
  sniffImageExt,
} from './stickers.js';
import { createMediaToolRegistrar } from './tools.js';
import {
  buildVoiceCatalogHint,
  describeDefaultVoice,
  executeTtsSpeak,
  normalizeWavLoudness,
  resolveFishApiKey,
  resolveFishVoice,
  synthesizeWithFish,
  synthesizeWithLocal,
} from './tts.js';

export const name = 'yunxi-qq-media';
// Strictly NEVER include optional `yunxiQq` here so standalone installs never hang pending!
export const inject = ['tools'];

function disposeHandle(handle) {
  try {
    if (typeof handle === 'function') handle();
    else handle?.dispose?.();
  } catch {}
}

function resolveLogger(ctx) {
  if (typeof ctx?.logger === 'function') {
    try {
      const child = ctx.logger('yunxi-qq-media');
      if (child && typeof child.info === 'function') return child;
    } catch {}
  }
  if (ctx?.logger && typeof ctx.logger.info === 'function') return ctx.logger;
  return { info() {}, warn() {}, error() {}, debug() {} };
}

/**
 * Best-effort startup cleanup for residual files left inside `cache/tmp`
 * after crashes or forced process terminations. Never deletes `tempDir` itself.
 */
async function cleanupTempDir(tempDir, logger = null) {
  if (!tempDir) return 0;
  let entries;
  try {
    entries = await readdir(tempDir, { withFileTypes: true });
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      logger?.debug?.(`[yunxi-qq-media] failed to scan temp dir ${tempDir}: ${err?.message ?? err}`);
    }
    return 0;
  }
  let removed = 0;
  await Promise.all(
    entries.map(async (ent) => {
      const full = join(tempDir, ent.name);
      try {
        await rm(full, { recursive: true, force: true });
        removed += 1;
      } catch {
        // Ignore individual temp cleanup failures
      }
    }),
  );
  if (removed > 0) {
    logger?.info?.(`[yunxi-qq-media] cleaned ${removed} stale temp item(s) from ${tempDir}`);
  }
  return removed;
}

/**
 * Cordis v4 plugin entry point (MUST be arrow function so Cordis never treats it as a class constructor).
 */
export const apply = (ctx, config = {}, deps = {}) => {
  const logger = resolveLogger(ctx);

  // Load persisted hot overrides synchronously from state/qq-media.overrides.json on startup
  const initialRt = resolveRuntimeConfig(config, {});
  let hotOverrides = loadOverridesSync(initialRt.overridesPath, logger);

  // Optional `yunxiQq` service binding (never blocks startup if yunxi-qq-core is absent)
  let boundYunxiQq = null;
  const stopQqInject = ctx.inject(['yunxiQq'], (sub) => {
    const svc = sub.yunxiQq ?? sub.reflect?.get?.('yunxiQq') ?? sub.get?.('yunxiQq') ?? null;
    boundYunxiQq = svc;
    sub.on('dispose', () => {
      if (boundYunxiQq === svc) {
        boundYunxiQq = null;
      }
    });
  });

  // Disable duplicate auto-generated plugin settings form when host `settings` service exists
  const stopSettingsInject = ctx.inject(['settings'], (child) => {
    child.effect(() => {
      const dispose = child.settings?.configure?.({ auto: false }, ctx.fiber);
      return typeof dispose === 'function' ? dispose : () => {};
    });
  });

  const controller = {
    logger,
    deps,
    getOverrides: () => ({ ...hotOverrides }),
    setOverrides: (next) => {
      hotOverrides = { ...(next || {}) };
    },
    getRuntime: () => resolveRuntimeConfig(config, hotOverrides),
    getYunxiQq: () =>
      boundYunxiQq ?? ctx.reflect?.get?.('yunxiQq') ?? ctx.get?.('yunxiQq') ?? null,
    reregisterTools: () => registrar.reregisterTools(),
  };

  const registrar = createMediaToolRegistrar(ctx, controller);

  // Mount HTTP Console API under /api/yunxi-qq-media/* when optional `webServer` service exists
  const httpConsole = mountHttpConsole(ctx, controller);

  // Mount <system-reminder> memory debounce gate (full dynamic snapshot + cooldown throttling)
  const reminderGate = createReminderDebounceGate({
    getEnabled: () => controller.getRuntime().enableReminderDebounce,
    getCooldownTurns: () => controller.getRuntime().reminderCooldownTurns,
    getRefreshTurns: () => controller.getRuntime().reminderRefreshTurns,
  });

  const offAssemble =
    typeof ctx?.on === 'function'
      ? ctx.on('system-prompt/assemble', async (assembly, promptCtx, next) => {
          const result = typeof next === 'function' ? await next() : assembly;
          const target = result ?? assembly;
          try {
            reminderGate.transformAssembly(target, promptCtx);
          } catch (err) {
            logger?.warn?.(`[yunxi-qq-media] reminder debounce error: ${err?.message ?? err}`);
          }
          return target;
        })
      : null;

  const offSessionEvent =
    typeof ctx?.on === 'function'
      ? ctx.on('session/event', (...args) => {
          try {
            reminderGate.handleSessionEvent(...args);
          } catch {}
        })
      : null;

  const offVolatileUpdate =
    typeof ctx?.on === 'function'
      ? ctx.on('loader/volatile-update', () => {
          try {
            registrar.reregisterTools();
          } catch (err) {
            logger?.warn?.(`[yunxi-qq-media] volatile re-register failed: ${err?.message ?? err}`);
          }
        })
      : null;

  // Initial tool registration
  let stopToolsInject = null;
  const tools = ctx.tools ?? ctx.reflect?.get?.('tools') ?? ctx.get?.('tools');
  if (tools) {
    registrar.registerWith(tools);
  } else {
    stopToolsInject = ctx.inject(['tools'], (toolCtx) => {
      registrar.registerWith(toolCtx.tools ?? toolCtx.get?.('tools'));
    });
  }

  // Non-blocking startup sticker auto-heal & stale cache/tmp cleanup
  try {
    const rt = controller.getRuntime();
    void healHashStickers(rt.stickerWorkspaceDir, logger);
    void cleanupTempDir(rt.tempDir, logger);
  } catch {}

  ctx.effect(() => () => {
    disposeHandle(offAssemble);
    disposeHandle(offSessionEvent);
    disposeHandle(offVolatileUpdate);
    disposeHandle(httpConsole);
    disposeHandle(stopToolsInject);
    disposeHandle(stopQqInject);
    disposeHandle(stopSettingsInject);
    registrar.unregisterAll();
  });
};

export {
  Config,
  MAX_BODY_BYTES,
  MEDIA_FORBIDDEN_KEYS,
  MEDIA_OVERRIDE_WHITELIST,
  assertLoopbackProxy,
  assertLoopbackUrl,
  buildAllowedStickerSources,
  buildVoiceCatalogHint,
  checkSameOrigin,
  checkTaggerHealth,
  cleanupTempDir,
  compileMossLayout,
  createReminderDebounceGate,
  describeDefaultVoice,
  executeTtsSpeak,
  extractMemoryFingerprints,
  fetchComfyImage,
  healHashStickers,
  isAllowedFishCredentialEnv,
  isUnderAllowedRoots,
  listStickers,
  loadOverrides,
  loadOverridesSync,
  normalizeMemoryText,
  normalizeVoicePresets,
  normalizeWavLoudness,
  parseComfyImageRequest,
  parseMemoryBlock,
  pickRecommendedSize,
  pruneCacheDir,
  readImageSize,
  removeEmptySubdirs,
  resolveFishApiKey,
  resolveFishVoice,
  resolveRuntimeConfig,
  resolveStickerLookup,
  runSandboxedAnimaValidator,
  runSandboxedTagger,
  saveOverridesAtomic,
  saveSticker,
  sendSticker,
  sniffImageExt,
  synthesizeWithFish,
  synthesizeWithLocal,
  validateOverridePatch,
};
