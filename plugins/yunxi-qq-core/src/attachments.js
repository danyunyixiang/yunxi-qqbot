import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { join } from 'node:path'

/**
 * Strict QQ CDN domain allowlist for inbound & quoted image downloads.
 * Defeats SSRF by rejecting non-http(s) schemes, IP literals (IPv4/IPv6),
 * private/loopback hosts, arbitrary domains, custom ports, userinfo, and redirects.
 */
export const ALLOWED_QQ_CDN_HOSTS = Object.freeze([
  'multimedia.nt.qq.com.cn',
  'gchat.qpic.cn',
  'c2cpicdw.qpic.cn',
  'p.qpic.cn',
  'qpic.cn',
  'qlogo.cn',
  'gchatpic_new.qq.com',
])

const EXACT_ALLOWED_SET = new Set(ALLOWED_QQ_CDN_HOSTS)
const ALLOWED_SUFFIXES = ['.qpic.cn', '.qlogo.cn', '.nt.qq.com.cn']

export function isTrustedQqImageUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return { ok: false, reason: 'Invalid image URL type' }
  const trimmed = rawUrl.trim()
  if (!trimmed) return { ok: false, reason: 'Empty image URL' }

  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, reason: 'Malformed image URL' }
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: `Disallowed protocol: ${parsed.protocol}` }
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'URL credentials are forbidden' }
  }
  if (parsed.port) {
    return { ok: false, reason: 'Custom URL port is forbidden' }
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '')
  if (!host || host === 'localhost' || isIP(host) !== 0 || host.startsWith('[')) {
    return { ok: false, reason: `Disallowed host: ${host || '(empty)'}` }
  }

  const allowed =
    EXACT_ALLOWED_SET.has(host) ||
    ALLOWED_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length)
  if (!allowed) {
    return { ok: false, reason: `Host not in QQ CDN allowlist: ${host}` }
  }

  return { ok: true, url: parsed }
}

export function detectImageFormat(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 12) {
    throw new Error('Image data too small or corrupted')
  }
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png'
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpeg'
  if (/^GIF8[79]a/.test(bytes.subarray(0, 6).toString('ascii'))) return 'gif'
  if (
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp'
  }
  throw new Error('Unsupported or corrupted image format')
}

export function resolveImageLimits(store, maxMB = 8) {
  const hostLimits = store?.imageLimits ?? {}
  const maxImagesPerMessage = Math.max(1, Math.min(4, Number(hostLimits.maxImagesPerMessage) || 4))
  const cfgBytes = Math.max(1, Number(maxMB) || 8) * 1024 * 1024
  const hostSingle = Number(hostLimits.maxImageBytes) || 8 * 1024 * 1024
  const maxImageBytes = Math.min(cfgBytes, hostSingle)
  const maxMessageImageBytes = Math.max(
    maxImageBytes,
    Number(hostLimits.maxMessageImageBytes) || 16 * 1024 * 1024,
  )
  return { maxImagesPerMessage, maxImageBytes, maxMessageImageBytes }
}

export async function fetchTrustedImageBytes(source, maxBytes, { fetchImpl = globalThis.fetch } = {}) {
  if (typeof source !== 'string' || !source.trim()) {
    throw new Error('Invalid image source')
  }
  const trimmed = source.trim()
  if (trimmed.startsWith('base64://')) {
    const encoded = trimmed.slice('base64://'.length).replace(/\s+/g, '')
    if (encoded.length > Math.ceil(maxBytes / 3) * 4 + 4) {
      throw new Error('Base64 image exceeds byte limit')
    }
    const bytes = Buffer.from(encoded, 'base64')
    if (!bytes.length || bytes.length > maxBytes) {
      throw new Error('Base64 image empty or exceeds byte limit')
    }
    return bytes
  }

  const check = isTrustedQqImageUrl(trimmed)
  if (!check.ok) {
    throw new Error(`SSRF guard blocked image URL: ${check.reason}`)
  }

  const controller = new AbortController()
  const timeout = AbortSignal.timeout(20_000)
  try {
    const response = await fetchImpl(check.url, {
      redirect: 'error',
      signal: AbortSignal.any([controller.signal, timeout]),
    })
    if (!response?.ok) {
      throw new Error(`QQ CDN fetch failed (status=${response?.status ?? 'unknown'})`)
    }
    const contentLength = Number(response.headers?.get?.('content-length') ?? 0)
    if (contentLength > maxBytes) {
      throw new Error('Image exceeds maxImageBytes limit')
    }

    if (response.body && typeof response.body[Symbol.asyncIterator] === 'function') {
      const chunks = []
      let total = 0
      for await (const chunk of response.body) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        total += buf.byteLength
        if (total > maxBytes) {
          throw new Error('Image stream exceeds maxImageBytes limit')
        }
        chunks.push(buf)
      }
      return Buffer.concat(chunks, total)
    }

    const buf = Buffer.from(await response.arrayBuffer())
    if (buf.length > maxBytes) {
      throw new Error('Image payload exceeds maxImageBytes limit')
    }
    return buf
  } finally {
    controller.abort()
  }
}

/**
 * Downloads SSRF-validated QQ images, caches copies in `cacheDir` (`cache/inbound/`),
 * and registers them with DSHTavern's optional `attachments.saveImages` store.
 */
export async function loadInboundImages(
  sources,
  { store = null, cacheDir = '', maxMB = 8, fetchImpl = globalThis.fetch, logger = null } = {},
) {
  const list = Array.isArray(sources) ? sources.filter(Boolean) : []
  if (list.length === 0) return { blocks: [], cachedPaths: [], errors: [] }

  const limits = resolveImageLimits(store, maxMB)
  const selected = list.slice(0, limits.maxImagesPerMessage)
  const inputs = []
  const cachedPaths = []
  const errors = []
  let totalBytes = 0

  for (const src of selected) {
    try {
      const data = await fetchTrustedImageBytes(src, limits.maxImageBytes, { fetchImpl })
      const fmt = detectImageFormat(data)
      if (totalBytes + data.length > limits.maxMessageImageBytes) {
        errors.push('Image batch exceeded maxMessageImageBytes')
        break
      }
      totalBytes += data.length
      inputs.push({ data, mediaType: `image/${fmt}`, ext: fmt === 'jpeg' ? 'jpg' : fmt })
    } catch (err) {
      errors.push(String(err?.message ?? err))
      logger?.warn?.(`[yunxi-qq-core] Skipped inbound image: ${err?.message ?? err}`)
    }
  }

  if (inputs.length === 0) {
    return { blocks: [], cachedPaths, errors }
  }

  if (cacheDir) {
    try {
      await mkdir(cacheDir, { recursive: true })
      for (const item of inputs) {
        const filePath = join(cacheDir, `qq-${Date.now()}-${randomUUID().slice(0, 8)}.${item.ext}`)
        await writeFile(filePath, item.data, { flag: 'wx' })
        cachedPaths.push(filePath)
      }
    } catch (err) {
      logger?.warn?.(`[yunxi-qq-core] Failed to cache inbound image: ${err?.message ?? err}`)
    }
  }

  if (!store || typeof store.saveImages !== 'function') {
    return { blocks: [], cachedPaths, errors }
  }

  try {
    const refs = await store.saveImages(inputs.map(({ data, mediaType }) => ({ data, mediaType })))
    const blocks = (Array.isArray(refs) ? refs : []).map((attachment, i) => ({
      type: 'image',
      attachment,
      encodedBytes: inputs[i]?.data?.length ?? 0,
    }))
    return { blocks, cachedPaths, errors }
  } catch (err) {
    errors.push(String(err?.message ?? err))
    logger?.warn?.(`[yunxi-qq-core] attachments.saveImages failed: ${err?.message ?? err}`)
    return { blocks: [], cachedPaths, errors }
  }
}

export function joinContent(parts, separator = '\n') {
  const flat = []
  for (const part of parts) {
    if (part === null || part === undefined) continue
    if (typeof part === 'string') {
      if (part.length > 0) flat.push({ type: 'text', text: part })
    } else if (Array.isArray(part)) {
      for (const block of part) {
        if (block) flat.push(block)
      }
    } else if (typeof part === 'object') {
      flat.push(part)
    }
  }

  const merged = []
  for (const block of flat) {
    const prev = merged.at(-1)
    if (block.type === 'text' && prev?.type === 'text') {
      prev.text += separator + block.text
    } else {
      merged.push({ ...block })
    }
  }
  return merged
}
