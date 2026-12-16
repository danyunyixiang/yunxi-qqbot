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

const MAX_BODY_BYTES = 1024 * 1024 // 1 MiB strict ceiling
const WRITE_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH'])
const ROUTE_PREFIX = '/api/yunxi-qq-core'

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(body)
}

function getHeader(req, name) {
  const headers = req?.headers ?? {}
  const val = headers[name.toLowerCase()] ?? headers[name]
  return Array.isArray(val) ? String(val[0] ?? '') : String(val ?? '')
}

/**
 * Strict same-origin guard for write endpoints (POST/PUT/DELETE):
 * Compares Origin / Referer / Sec-Fetch-Site against Host header.
 * Fail-closed when cross-site or missing origin verification signals.
 */
export function verifySameOrigin(req) {
  const host = getHeader(req, 'host').trim().toLowerCase()
  if (!host) {
    return { ok: false, reason: 'Missing Host header' }
  }

  const secFetchSite = getHeader(req, 'sec-fetch-site').trim().toLowerCase()
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return { ok: false, reason: `Cross-site Sec-Fetch-Site rejected (${secFetchSite})` }
  }

  const origin = getHeader(req, 'origin').trim()
  if (origin) {
    let parsed
    try {
      parsed = new URL(origin)
    } catch {
      return { ok: false, reason: 'Malformed Origin header' }
    }
    if (parsed.host.toLowerCase() !== host) {
      return { ok: false, reason: `Origin host mismatch (${parsed.host} != ${host})` }
    }
    return { ok: true }
  }

  const referer = getHeader(req, 'referer').trim()
  if (referer) {
    let parsed
    try {
      parsed = new URL(referer)
    } catch {
      return { ok: false, reason: 'Malformed Referer header' }
    }
    if (parsed.host.toLowerCase() !== host) {
      return { ok: false, reason: `Referer host mismatch (${parsed.host} != ${host})` }
    }
    return { ok: true }
  }

  if (secFetchSite === 'same-origin') {
    return { ok: true }
  }

  return { ok: false, reason: 'Missing Origin/Referer/Sec-Fetch-Site same-origin proof' }
}

class PayloadTooLargeError extends Error {
  constructor() {
    super('Request body exceeds 1 MiB limit')
    this.statusCode = 413
  }
}

class BadJsonError extends Error {
  constructor(msg = 'Invalid JSON request body') {
    super(msg)
    this.statusCode = 400
  }
}

async function readJsonBody(req) {
  const contentLen = Number(getHeader(req, 'content-length'))
  if (Number.isFinite(contentLen) && contentLen > MAX_BODY_BYTES) {
    throw new PayloadTooLargeError()
  }

  const chunks = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.byteLength
    if (total > MAX_BODY_BYTES) {
      throw new PayloadTooLargeError()
    }
    chunks.push(buf)
  }

  if (chunks.length === 0) return {}
  const raw = Buffer.concat(chunks, total).toString('utf8').trim()
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw new BadJsonError()
  }
}

function normalizePath(rawUrl) {
  const parsed = new URL(rawUrl || '/', 'http://127.0.0.1')
  const pathname = parsed.pathname
  const fullPath = pathname.startsWith(ROUTE_PREFIX)
    ? pathname
    : `${ROUTE_PREFIX}${pathname.startsWith('/') ? pathname : `/${pathname}`}`
  return { fullPath, searchParams: parsed.searchParams }
}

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
          whitelistConsistency: checkWhitelistConsistency({ config, ctx }),
        })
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

        const saved = saveOverrides(config, nextOverrides)
        if (overridesRef) {
          overridesRef.current = { ...saved.overrides }
        }
        applyOverrides(config, baseConfig, saved.overrides)

        const touchedKeys = [...Object.keys(filtered.clean), ...filtered.removals]
        const whitelistChanged = touchedKeys.some((k) =>
          ['privateAllow', 'groupAllow', 'privateMode', 'groupMode'].includes(k),
        )

        return sendJson(res, 200, {
          ok: true,
          values: snapshotAllowedConfig(config),
          overrides: { ...saved.overrides },
          appliedKeys: touchedKeys,
          ignoredKeys: filtered.ignored,
          file: saved.file,
          whitelistChanged,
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
