import { installApprovalAutoReject } from './approval.js'
import {
  applyOverrides,
  ConfigSchema,
  loadOverrides,
  normalizeConfig,
} from './config.js'
import { mountConsoleApi } from './console-api.js'
import { createContextGuard } from './context-guard.js'
import { GroupRingBuffer } from './group-ring.js'
import { createInbound } from './inbound.js'
import { OneBot11Adapter } from './onebot/adapter.js'
import { createImageRateLimiter, createOutbound, createSender } from './outbound.js'
import { createProactiveOutreach } from './proactive.js'
import { createScheduleEngine } from './schedules.js'
import { createYunxiQqServiceImpl, YunxiQqService } from './service.js'
import { SessionManager } from './session.js'
import { registerCoreTools } from './tools.js'

export const name = 'yunxi-qq-core'
export const inject = ['agents']
export const Config = ConfigSchema

function makeLogger(ctx, config) {
  const raw = typeof ctx?.logger === 'function' ? ctx.logger('yunxi-qq-core') : ctx?.logger ?? console
  const noop = () => {}
  return {
    info: (...args) => raw?.info?.(...args),
    warn: (...args) => raw?.warn?.(...args),
    error: (...args) => raw?.error?.(...args),
    debug: (...args) => {
      if (config.debug) (raw?.debug ?? raw?.info ?? noop)(...args)
    },
  }
}

/**
 * Cordis v4 plugin entry — STRICTLY an arrow function (NEVER plain `function`)
 * so Cordis 4 does not instantiate it with `new` and drop disposers.
 */
export const apply = (ctx, rawConfig = {}) => {
  const startedAt = Date.now()
  const baseConfig = normalizeConfig(rawConfig)
  const config = normalizeConfig(rawConfig)
  const logger = makeLogger(ctx, config)

  // Disable duplicate auto-generated settings form when custom Settings Console is present
  let disposeSettingsConfig = null
  if (typeof ctx.inject === 'function') {
    disposeSettingsConfig = ctx.inject(['settings'], (settingsCtx) => {
      settingsCtx.effect(() => {
        try {
          return settingsCtx.settings?.configure?.({ auto: false }, ctx.fiber)
        } catch (err) {
          logger.debug?.(`[yunxi-qq-core] settings.configure skipped: ${err?.message ?? err}`)
          return undefined
        }
      })
    })
  } else {
    const directSettings = ctx?.reflect?.get?.('settings') ?? ctx?.get?.('settings')
    if (directSettings && typeof directSettings.configure === 'function') {
      try {
        disposeSettingsConfig = directSettings.configure({ auto: false }, ctx.fiber)
      } catch {
        // Ignore if already configured
      }
    }
  }

  // Load hot overrides from state/qq-core.overrides.json (49-key strict whitelist)
  const savedOverrides = loadOverrides(config, logger)
  const overridesRef = { current: { ...savedOverrides } }
  const appliedKeys = applyOverrides(config, baseConfig, savedOverrides)
  if (appliedKeys.length > 0) {
    logger.info?.(`[yunxi-qq-core] Applied hot overrides: ${appliedKeys.join(', ')}`)
  }

  const agents = ctx?.agents ?? ctx?.reflect?.get?.('agents') ?? ctx?.get?.('agents')
  if (!agents) {
    logger.warn?.('[yunxi-qq-core] Host agents service unavailable; yunxi-qq-core inactive')
    return
  }

  const adapter =
    rawConfig?.__testAdapter ||
    new OneBot11Adapter({
      url: config.wsUrl,
      token: config.accessToken,
      reconnectMs: config.reconnectMs,
      logger,
    })

  const manager = new SessionManager({
    agents,
    selfId: String(config.selfId ?? ''),
    config,
    logger,
    getPresets: () => ctx?.reflect?.get?.('agentPresets') ?? ctx?.get?.('agentPresets'),
    getSessionTitle: () => ctx?.reflect?.get?.('sessionTitle') ?? ctx?.get?.('sessionTitle'),
  })
  manager.start()

  // Optional attachments service via runtime ctx.inject
  let attachmentsStore = null
  let disposeAttachments = null
  if (typeof ctx.inject === 'function') {
    disposeAttachments = ctx.inject(['attachments'], (attCtx) => {
      attachmentsStore = attCtx.attachments
      attCtx.on('dispose', () => {
        attachmentsStore = null
      })
    })
  }
  const getAttachments = () => attachmentsStore ?? ctx?.reflect?.get?.('attachments') ?? ctx?.get?.('attachments') ?? null

  const groupRing = new GroupRingBuffer({
    getMaxMessages: () => config.groupContextMaxMessages ?? 15,
    getMaxAgeMinutes: () => config.groupContextMaxAgeMinutes ?? 30,
  })

  const proactive = createProactiveOutreach({
    config,
    manager,
    adapter,
    logger,
  })

  const imageRateLimiter = createImageRateLimiter(config)
  const sender = createSender({
    adapter,
    manager,
    config,
    logger,
    proactive,
    imageRateLimiter,
  })

  const schedules = createScheduleEngine({
    config,
    manager,
    sender,
    logger,
  })

  const contextGuard = createContextGuard({
    manager,
    config,
    logger,
  })

  const outbound = createOutbound({
    manager,
    config,
    logger,
    sender,
    proactive,
  })

  const inbound = createInbound({
    config,
    manager,
    adapter,
    sender,
    groupRing,
    contextGuard,
    proactive,
    schedules,
    getAttachments,
    logger,
  })

  // Headless approval auto-reject fallback (Section 2.4)
  const offApproval = installApprovalAutoReject(ctx, { manager, logger })

  // Host session event subscriptions
  const offOutboundEvent = ctx.on('session/event', outbound)
  const offContextEvent = ctx.on('session/event', contextGuard.onSessionEvent)

  // Protocol events
  const onProtocolEvent = (evt) => {
    inbound.onEvent(evt).catch((err) => {
      logger.warn?.(`[yunxi-qq-core] Inbound event error: ${err?.message ?? err}`)
    })
  }
  const onProtocolOpen = async () => {
    logger.info?.(`[yunxi-qq-core] Connected to OneBot WS: ${config.wsUrl}`)
    try {
      const info = await adapter.getLoginInfo(10_000)
      if (info?.user_id || info?.nickname) {
        manager.setSelfIdentity({
          selfId: manager.selfId || (info.user_id ? String(info.user_id) : ''),
          selfName: info.nickname ? String(info.nickname) : '',
        })
      }
    } catch (err) {
      logger.warn?.(`[yunxi-qq-core] get_login_info failed: ${err?.message ?? err}`)
    }
  }
  const onProtocolClose = (code) => {
    logger.warn?.(`[yunxi-qq-core] OneBot WS disconnected (code=${code})`)
  }
  const onProtocolError = (err) => {
    logger.warn?.(`[yunxi-qq-core] OneBot WS error: ${err?.message ?? err}`)
  }

  adapter.on('event', onProtocolEvent)
  adapter.on('open', onProtocolOpen)
  adapter.on('close', onProtocolClose)
  adapter.on('error', onProtocolError)

  if (String(config.wsUrl ?? '').trim() && !rawConfig?.__skipAutoConnect) {
    adapter.start()
  }

  schedules.start()
  proactive.start()

  // Register streamlined AI tools (optional runtime injection if tools mounts after core)
  let disposeTools = null
  if (typeof ctx.inject === 'function') {
    disposeTools = ctx.inject(['tools'], (toolCtx) => {
      const unregister = registerCoreTools(toolCtx, {
        manager,
        sender,
        schedules,
        config,
        getAttachments,
        logger,
      })
      toolCtx.effect(() => unregister)
    })
  } else {
    disposeTools = registerCoreTools(ctx, {
      manager,
      sender,
      schedules,
      config,
      getAttachments,
      logger,
    })
  }

  // Mount DSH Settings Console API routes (/api/yunxi-qq-core/*)
  const disposeConsoleApi = mountConsoleApi(ctx, {
    config,
    baseConfig,
    overridesRef,
    adapter,
    manager,
    schedules,
    inbound,
    startedAt,
    logger,
  })

  // Provide Cordis v4 `ctx.yunxiQq` service for yunxi-qq-media & sibling plugins
  const serviceImpl = createYunxiQqServiceImpl({
    adapter,
    manager,
    sender,
    schedules,
    config,
    startedAt,
  })
  new YunxiQqService(ctx, serviceImpl)

function disposeHandle(handle) {
  try {
    if (typeof handle === 'function') {
      handle()
    } else if (handle && typeof handle.dispose === 'function') {
      handle.dispose()
    }
  } catch {
    // Ignore individual cleanup error so remaining resources still dispose
  }
}

  ctx.on('dispose', () => {
    disposeHandle(offOutboundEvent)
    disposeHandle(offContextEvent)
    disposeHandle(offApproval)
    disposeHandle(disposeTools)
    disposeHandle(disposeConsoleApi)
    disposeHandle(disposeAttachments)
    disposeHandle(disposeSettingsConfig)
    adapter.off?.('event', onProtocolEvent)
    adapter.off?.('open', onProtocolOpen)
    adapter.off?.('close', onProtocolClose)
    adapter.off?.('error', onProtocolError)
    inbound.clearAllPending()
    adapter.stop()
    schedules.stop()
    proactive.stop()
    manager.stop()
  })
}
