export const MAX_BODY_BYTES = 1024 * 1024 // 1 MiB strict ceiling
export const WRITE_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH'])
export const ROUTE_PREFIX = '/api/yunxi-qq-core'

export function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(body)
}

export function getHeader(req, name) {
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

export class PayloadTooLargeError extends Error {
  constructor() {
    super('Request body exceeds 1 MiB limit')
    this.statusCode = 413
  }
}

export class BadJsonError extends Error {
  constructor(msg = 'Invalid JSON request body') {
    super(msg)
    this.statusCode = 400
  }
}

export async function readJsonBody(req) {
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

export function normalizePath(rawUrl, prefix = ROUTE_PREFIX) {
  const parsed = new URL(rawUrl || '/', 'http://127.0.0.1')
  const pathname = parsed.pathname
  const fullPath = pathname.startsWith(prefix)
    ? pathname
    : `${prefix}${pathname.startsWith('/') ? pathname : `/${pathname}`}`
  return { fullPath, searchParams: parsed.searchParams }
}
