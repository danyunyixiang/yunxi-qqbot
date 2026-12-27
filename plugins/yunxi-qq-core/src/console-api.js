import { readFileSync } from 'node:fs'
import {
  applyOverrides,
  checkWhitelistConsistency,
  CORE_FORBIDDEN_KEYS,
  CORE_OVERRIDE_ALLOWLIST,
  filterOverridePatch,
  KNOWN_REASONING_EFFORTS,
  overridesFilePath,
  parseLlmCatalogFromYaml,
  resolveProfilePatchPath,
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

function extractEffortsFromModelMeta(meta) {
  if (!meta || typeof meta !== 'object') {
    return { efforts: null, defaultEffort: '' }
  }
  const reasoning = meta.reasoning
  if (reasoning && typeof reasoning === 'object') {
    const list = Array.isArray(reasoning.efforts)
      ? reasoning.efforts
          .map((e) => (typeof e === 'string' ? e : e?.id))
          .map((s) => String(s ?? '').trim())
          .filter(Boolean)
      : []
    const unique = [...new Set(list)]
    return {
      efforts: unique,
      defaultEffort: String(reasoning.defaultEffort ?? '').trim(),
    }
  }
  if (Array.isArray(meta.reasoningEfforts)) {
    const unique = [...new Set(meta.reasoningEfforts.map((s) => String(s ?? '').trim()).filter(Boolean))]
    return { efforts: unique, defaultEffort: '' }
  }
  if (meta.reasoningEfforts && typeof meta.reasoningEfforts === 'object') {
    const unique = [...new Set(Object.keys(meta.reasoningEfforts).map((s) => String(s).trim()).filter(Boolean))]
    return { efforts: unique, defaultEffort: '' }
  }
  return { efforts: null, defaultEffort: '' }
}

function readYamlCatalogBestEffort({ config, ctx }) {
  try {
    const patchPath = resolveProfilePatchPath({ config, ctx })
    if (!patchPath) return { providers: [], hostDefault: null }
    return parseLlmCatalogFromYaml(readFileSync(patchPath, 'utf8'))
  } catch {
    return { providers: [], hostDefault: null }
  }
}

export async function collectModelCatalog({ ctx, config, baseConfig, overridesRef }) {
  const yamlCatalog = readYamlCatalogBestEffort({ config, ctx })
  const yamlByProvider = new Map()
  for (const yp of yamlCatalog.providers) {
    const modelMap = new Map()
    for (const ym of yp.models) {
      modelMap.set(ym.id, ym)
    }
    yamlByProvider.set(yp.id, { displayName: yp.displayName, models: modelMap })
  }

  let providers = []

  // 1) Primary: DSH host `llm` service (listProviders + listModels + optional resolveModelInfo)
  const llm = ctx?.reflect?.get?.('llm') ?? ctx?.get?.('llm')
  if (llm && typeof llm.listProviders === 'function' && typeof llm.listModels === 'function') {
    let rawProviders = []
    try {
      rawProviders = (await llm.listProviders()) ?? []
    } catch {
      rawProviders = []
    }
    const rows = await Promise.all(
      (Array.isArray(rawProviders) ? rawProviders : []).map(async (p) => {
        const pid = String(p?.id ?? p ?? '').trim()
        if (!pid) return null
        const yamlProv = yamlByProvider.get(pid)
        const displayName =
          String(p?.displayName ?? p?.name ?? '').trim() || yamlProv?.displayName || pid
        let rawModels = []
        try {
          rawModels = (await llm.listModels(pid)) ?? []
        } catch {
          rawModels = []
        }
        const models = await Promise.all(
          (Array.isArray(rawModels) ? rawModels : []).map(async (m) => {
            const mid = String(m?.id ?? '').trim()
            if (!mid) return null
            const yamlModel = yamlProv?.models?.get(mid)
            let { efforts, defaultEffort } = extractEffortsFromModelMeta(m)
            if (efforts === null && typeof llm.resolveModelInfo === 'function') {
              try {
                const info = await llm.resolveModelInfo(pid, mid)
                const resolved = extractEffortsFromModelMeta(info)
                if (resolved.efforts !== null) {
                  efforts = resolved.efforts
                  defaultEffort = resolved.defaultEffort || defaultEffort
                } else if (info && typeof info === 'object' && Object.prototype.hasOwnProperty.call(info, 'reasoning') && !info.reasoning) {
                  efforts = []
                }
              } catch {
                // Best-effort per model
              }
            }
            if (efforts === null && yamlModel && Array.isArray(yamlModel.reasoningEfforts)) {
              efforts = [...yamlModel.reasoningEfforts]
            }
            return {
              id: mid,
              name: String(m?.name ?? '').trim() || yamlModel?.name || mid,
              reasoningEfforts: efforts,
              defaultReasoningEffort: defaultEffort,
            }
          }),
        )
        return {
          id: pid,
          displayName,
          models: models.filter(Boolean),
        }
      }),
    )
    providers = rows.filter(Boolean)
  }

  // 2) Secondary: DSH `modelCatalog` service if `llm` returned nothing
  if (providers.length === 0) {
    const catalog = ctx?.reflect?.get?.('modelCatalog') ?? ctx?.get?.('modelCatalog')
    if (catalog) {
      let groups = []
      try {
        groups = (await catalog.list?.()) ?? catalog.groups ?? []
      } catch {
        groups = []
      }
      providers = (Array.isArray(groups) ? groups : [])
        .map((g) => {
          const pid = String(g?.id ?? '').trim()
          if (!pid) return null
          const yamlProv = yamlByProvider.get(pid)
          const displayName =
            String(g?.displayName ?? g?.name ?? '').trim() || yamlProv?.displayName || pid
          const models = (Array.isArray(g?.models) ? g.models : [])
            .map((m) => {
              const mid = String(m?.id ?? '').trim()
              if (!mid) return null
              const yamlModel = yamlProv?.models?.get(mid)
              const extracted = extractEffortsFromModelMeta(m)
              const efforts =
                extracted.efforts !== null
                  ? extracted.efforts
                  : yamlModel && Array.isArray(yamlModel.reasoningEfforts)
                    ? [...yamlModel.reasoningEfforts]
                    : null
              return {
                id: mid,
                name: String(m?.name ?? '').trim() || yamlModel?.name || mid,
                reasoningEfforts: efforts,
                defaultReasoningEffort: extracted.defaultEffort,
              }
            })
            .filter(Boolean)
          return { id: pid, displayName, models }
        })
        .filter(Boolean)
    }
  }

  // 3) Tertiary: `cordis.patch.yml` llm-pi-ai providers fallback
  if (providers.length === 0 && yamlCatalog.providers.length > 0) {
    providers = yamlCatalog.providers.map((p) => ({
      id: p.id,
      displayName: p.displayName || p.id,
      models: p.models.map((m) => ({
        id: m.id,
        name: m.name || m.id,
        reasoningEfforts: m.reasoningEfforts,
        defaultReasoningEffort: '',
      })),
    }))
  }

  // Host global default (`agentDefaultModel` service -> YAML fallback)
  let hostDefault = null
  try {
    const adm = ctx?.reflect?.get?.('agentDefaultModel') ?? ctx?.get?.('agentDefaultModel')
    const sel = adm?.currentSelection?.()
    if (sel && (sel.provider || sel.model || sel.reasoningEffort)) {
      hostDefault = {
        provider: String(sel.provider ?? '').trim(),
        model: String(sel.model ?? '').trim(),
        reasoningEffort: String(sel.reasoningEffort ?? '').trim(),
      }
    }
  } catch {
    // Ignore
  }
  if (!hostDefault && yamlCatalog.hostDefault) {
    hostDefault = { ...yamlCatalog.hostDefault }
  }

  const curOv = overridesRef?.current ?? {}
  return {
    ok: true,
    providers,
    hostDefault,
    current: {
      provider: String(config?.provider ?? '').trim(),
      model: String(config?.model ?? '').trim(),
      reasoningEffort: String(config?.reasoningEffort ?? '').trim(),
    },
    base: {
      provider: String(baseConfig?.provider ?? '').trim(),
      model: String(baseConfig?.model ?? '').trim(),
      reasoningEffort: String(baseConfig?.reasoningEffort ?? '').trim(),
    },
    overrides: {
      provider: Object.prototype.hasOwnProperty.call(curOv, 'provider') ? curOv.provider : null,
      model: Object.prototype.hasOwnProperty.call(curOv, 'model') ? curOv.model : null,
      reasoningEffort: Object.prototype.hasOwnProperty.call(curOv, 'reasoningEffort') ? curOv.reasoningEffort : null,
    },
    knownReasoningEfforts: [...KNOWN_REASONING_EFFORTS],
  }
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
