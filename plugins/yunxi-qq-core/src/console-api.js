import {
  applyOverrides,
  checkWhitelistConsistency,
  CORE_FORBIDDEN_KEYS,
  CORE_OVERRIDE_ALLOWLIST,
  filterOverridePatch,
  overridesFilePath,
  saveOverrides,
  snapshotAllowedConfig,
} from './config.js'
import {
  BadJsonError,
  normalizePath,
  PayloadTooLargeError,
  readJsonBody,
  ROUTE_PREFIX,
  sendJson,
  verifySameOrigin,
  WRITE_METHODS,
} from './console/http-guard.js'
import { collectModelCatalog } from './console/model-catalog.js'

export { verifySameOrigin } from './console/http-guard.js'
export { collectModelCatalog } from './console/model-catalog.js'

/**
 * Builds the HTTP request handler for `/api/yunxi-qq-core/*`.
 * Exported separately so unit tests can invoke it directly or through a mock `webServer`.
 */
export function createConsoleApiHandler({
  ctx,
  config,
  baseConfig,
  overridesRef,
  adapter,
  manager,
  schedules,
  inbound,
  startedAt = Date.now(),
  logger = console,
}) {
  return async function handleConsoleRequest(req, res) {
    // 1) Iron contract (Section 2.6): ALWAYS check DSH connection.requestRejection(req) first!
    const connection = ctx?.reflect?.get?.('connection') ?? ctx?.get?.('connection')
    if (connection && typeof connection.requestRejection === 'function') {
      const rejection = connection.requestRejection(req)
      if (rejection !== undefined && rejection !== null && rejection !== false) {
        const status = Number.isInteger(rejection) ? rejection : 403
        return sendJson(res, status, {
          ok: false,
          error: status === 401 ? 'Authentication required' : 'Request rejected by host fence',
        })
      }
    }

    const method = String(req.method || 'GET').toUpperCase()
    const { fullPath, searchParams } = normalizePath(req.url)

    // 2) Iron contract (Section 2.6): ALL write routes enforce strict sameOrigin check!
    if (WRITE_METHODS.has(method)) {
      const originCheck = verifySameOrigin(req)
      if (!originCheck.ok) {
        return sendJson(res, 403, { ok: false, error: `Same-origin check failed: ${originCheck.reason}` })
      }
    }

    try {
      // GET /api/yunxi-qq-core/status
      if (method === 'GET' && fullPath === `${ROUTE_PREFIX}/status`) {
        const telemetry = adapter?.telemetry ?? {
          connected: false,
          wsUrl: String(config.wsUrl ?? ''),
          connectedSince: null,
          lastDisconnectAt: null,
          lastError: '',
          reconnectAttempts: 0,
        }
        return sendJson(res, 200, {
          ok: true,
          connected: Boolean(telemetry.connected),
          wsUrl: telemetry.wsUrl,
          selfId: manager?.selfId || String(config.selfId ?? ''),
          selfName: manager?.selfName || '',
          connectedSince: telemetry.connectedSince,
          lastDisconnectAt: telemetry.lastDisconnectAt,
          lastError: telemetry.lastError,
          reconnectAttempts: telemetry.reconnectAttempts,
          activeSessions: manager?.size ?? 0,
          schedulesCount: schedules?.activeCount?.() ?? 0,
          uptimeMs: Math.max(0, Date.now() - startedAt),
          defaultModel: {
            provider: String(config.provider ?? '').trim(),
            model: String(config.model ?? '').trim(),
            reasoningEffort: String(config.reasoningEffort ?? '').trim(),
          },
          whitelistConsistency: checkWhitelistConsistency({ config, ctx }),
        })
      }

      // GET /api/yunxi-qq-core/models
      if (method === 'GET' && fullPath === `${ROUTE_PREFIX}/models`) {
        const catalog = await collectModelCatalog({ ctx, config, baseConfig, overridesRef })
        return sendJson(res, 200, catalog)
      }

      // POST /api/yunxi-qq-core/reconnect
      if (method === 'POST' && fullPath === `${ROUTE_PREFIX}/reconnect`) {
        await readJsonBody(req)
        adapter?.reconnect?.({ url: config.wsUrl, token: config.accessToken })
        return sendJson(res, 200, {
          ok: true,
          connected: Boolean(adapter?.connected),
          wsUrl: String(config.wsUrl ?? ''),
        })
      }

      // GET /api/yunxi-qq-core/sessions
      if (method === 'GET' && fullPath === `${ROUTE_PREFIX}/sessions`) {
        return sendJson(res, 200, {
          ok: true,
          sessions: manager?.listAllSnapshots?.() ?? [],
          ledgerPath: manager?.ledgerPath ?? '',
        })
      }

      // POST /api/yunxi-qq-core/sessions/reset
      if (method === 'POST' && fullPath === `${ROUTE_PREFIX}/sessions/reset`) {
        const body = await readJsonBody(req)
        const scope = body?.scope === 'group' ? 'group' : body?.scope === 'private' ? 'private' : ''
        const peerId = String(body?.peerId ?? '').trim()
        const title = String(body?.title ?? '').trim()
        if (!scope || !peerId) {
          return sendJson(res, 400, { ok: false, error: 'scope ("private"|"group") and peerId are required' })
        }
        inbound?.clearPendingForPeer?.(scope, peerId)
        const result = manager.reset({ scope, peerId }, null, title)
        return sendJson(res, 200, {
          ok: Boolean(result.ok),
          scope,
          peerId,
          gen: result.gen,
          nextTitle: result.nextTitle,
        })
      }

      // GET /api/yunxi-qq-core/schedules
      if (method === 'GET' && fullPath === `${ROUTE_PREFIX}/schedules`) {
        return sendJson(res, 200, {
          ok: true,
          schedules: schedules?.list?.({ includeInactive: true }) ?? [],
          limits: schedules?.getLimits?.() ?? { maxPerPeer: 10, maxTotal: 50, misfireGraceMs: 600000 },
        })
      }

      // POST /api/yunxi-qq-core/schedules
      if (method === 'POST' && fullPath === `${ROUTE_PREFIX}/schedules`) {
        const body = await readJsonBody(req)
        try {
          const schedule = schedules.create(body, { isConsole: true, createdBy: 'console' })
          return sendJson(res, 201, { ok: true, schedule })
        } catch (err) {
          return sendJson(res, 400, { ok: false, error: String(err?.message ?? err) })
        }
      }

      // DELETE /api/yunxi-qq-core/schedules/:id  (or ?id=... or body { id }; ?purge=1|true or inactive -> permanent remove)
      if (
        method === 'DELETE' &&
        (fullPath === `${ROUTE_PREFIX}/schedules` || fullPath.startsWith(`${ROUTE_PREFIX}/schedules/`))
      ) {
        const pathId = fullPath.startsWith(`${ROUTE_PREFIX}/schedules/`)
          ? decodeURIComponent(fullPath.slice(`${ROUTE_PREFIX}/schedules/`.length))
          : ''
        const queryId = searchParams.get('id') || ''
        const body = await readJsonBody(req)
        const targetId = String(pathId || queryId || body?.id || '').trim()
        if (!targetId) {
          return sendJson(res, 400, { ok: false, error: 'Schedule id is required' })
        }
        const purgeRaw = String(searchParams.get('purge') ?? '').trim().toLowerCase()
        const wantsPurge = purgeRaw === '1' || purgeRaw === 'true' || body?.purge === true
        const existing =
          schedules?.get?.(targetId) ??
          schedules?.list?.({ includeInactive: true })?.find((s) => s.id === targetId) ??
          null
        if (!existing) {
          return sendJson(res, 404, { ok: false, error: `Schedule not found: ${targetId}` })
        }
        if (wantsPurge || existing.status !== 'active') {
          const removed = schedules.remove(targetId, { isConsole: true })
          if (!removed) {
            return sendJson(res, 404, { ok: false, error: `Schedule not found: ${targetId}` })
          }
          return sendJson(res, 200, { ok: true, id: targetId, removed: true, schedule: removed })
        }
        const cancelled = schedules.cancel(targetId, { isConsole: true })
        if (!cancelled) {
          return sendJson(res, 404, { ok: false, error: `Schedule not found: ${targetId}` })
        }
        return sendJson(res, 200, { ok: true, id: targetId, removed: false, schedule: cancelled })
      }

      // GET /api/yunxi-qq-core/overrides
      if (method === 'GET' && fullPath === `${ROUTE_PREFIX}/overrides`) {
        return sendJson(res, 200, {
          ok: true,
          values: snapshotAllowedConfig(config),
          overrides: { ...(overridesRef?.current ?? {}) },
          allowedKeys: [...CORE_OVERRIDE_ALLOWLIST],
          forbiddenKeys: [...CORE_FORBIDDEN_KEYS],
          file: overridesFilePath(config),
          whitelistConsistency: checkWhitelistConsistency({ config, ctx }),
        })
      }

      // POST /api/yunxi-qq-core/overrides
      if (method === 'POST' && fullPath === `${ROUTE_PREFIX}/overrides`) {
        const body = await readJsonBody(req)
        const patch = body?.patch && typeof body.patch === 'object' && !Array.isArray(body.patch) ? body.patch : body
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
          return sendJson(res, 400, { ok: false, error: 'Override payload must be a JSON object' })
        }

        let filtered
        try {
          filtered = filterOverridePatch(patch)
        } catch (err) {
          return sendJson(res, 400, { ok: false, error: String(err?.message ?? err) })
        }

        if (filtered.forbidden.length > 0) {
          return sendJson(res, 400, {
            ok: false,
            error: `Forbidden override key(s): ${filtered.forbidden.join(', ')}`,
            forbiddenKeys: filtered.forbidden,
          })
        }

        const nextOverrides = { ...(overridesRef?.current ?? {}) }
        for (const remKey of filtered.removals) {
          delete nextOverrides[remKey]
        }
        for (const [k, v] of Object.entries(filtered.clean)) {
          nextOverrides[k] = v
        }

        const effectiveProvider = Object.prototype.hasOwnProperty.call(nextOverrides, 'provider')
          ? String(nextOverrides.provider ?? '').trim()
          : String(baseConfig?.provider ?? '').trim()
        const effectiveModel = Object.prototype.hasOwnProperty.call(nextOverrides, 'model')
          ? String(nextOverrides.model ?? '').trim()
          : String(baseConfig?.model ?? '').trim()
        if ((effectiveProvider && !effectiveModel) || (!effectiveProvider && effectiveModel)) {
          return sendJson(res, 400, {
            ok: false,
            error: 'provider and model must either both be set or both be empty (follow DSH default)',
          })
        }

        const saved = saveOverrides(config, nextOverrides)
        if (overridesRef) {
          overridesRef.current = { ...saved.overrides }
        }
        applyOverrides(config, baseConfig, saved.overrides)

        const touchedKeys = [...Object.keys(filtered.clean), ...filtered.removals]
        const whitelistChanged = touchedKeys.some((k) =>
          ['privateAllow', 'groupAllow', 'privateMode', 'groupMode'].includes(k),
        )
        const modelChanged = touchedKeys.some((k) =>
          ['provider', 'model', 'reasoningEffort'].includes(k),
        )

        return sendJson(res, 200, {
          ok: true,
          values: snapshotAllowedConfig(config),
          overrides: { ...saved.overrides },
          appliedKeys: touchedKeys,
          ignoredKeys: filtered.ignored,
          file: saved.file,
          whitelistChanged,
          modelChanged,
          whitelistConsistency: checkWhitelistConsistency({ config, ctx }),
        })
      }

      return sendJson(res, 404, { ok: false, error: `Unknown route: ${method} ${fullPath}` })
    } catch (err) {
      if (err instanceof PayloadTooLargeError || err?.statusCode === 413) {
        return sendJson(res, 413, { ok: false, error: err.message })
      }
      if (err instanceof BadJsonError || err?.statusCode === 400) {
        return sendJson(res, 400, { ok: false, error: err.message })
      }
      logger?.warn?.(`[yunxi-qq-core] Console API error (${method} ${fullPath}): ${err?.message ?? err}`)
      return sendJson(res, 500, { ok: false, error: String(err?.message ?? err) })
    }
  }
}

/**
 * Mounts console routes onto DSH official `webServer` ONLY (no extra port, no ACAO:*).
 * Strictly returns ONLY the disposer function inside `webCtx.effect(...)`.
 */
export function mountConsoleApi(ctx, deps) {
  if (!ctx || typeof ctx.inject !== 'function') return () => {}
  const handler = createConsoleApiHandler({ ctx, ...deps })

  return ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => {
      const dispose = webCtx.webServer.register({
        kind: 'prefix',
        path: ROUTE_PREFIX,
        handler,
      })
      return dispose
    })
  })
}
