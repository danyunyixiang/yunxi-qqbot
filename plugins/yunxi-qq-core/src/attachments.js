import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, stat, unlink, utimes, writeFile } from 'node:fs/promises'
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

const L1_CACHE_MAX_ENTRIES = 200
// Bounded in-memory LRU cache: cacheKey -> { filePath, sha256, mediaType, ext }
const l1ImageCache = new Map()

export function clearInboundImageL1Cache() {
  l1ImageCache.clear()
}

export function normalizeQqUrlForCacheKey(rawUrl) {
  if (typeof rawUrl !== 'string') return ''
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.startsWith('base64://')) return ''
  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    return ''
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return ''
  const params = []
  for (const [k, v] of parsed.searchParams.entries()) {
    const kl = k.toLowerCase()
    if (kl === 'rkey' || kl === 'rkey_time') continue
    params.push([k, v])
  }
  params.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])))
  const qs = params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
  return `${parsed.origin}${parsed.pathname}${qs ? `?${qs}` : ''}`
}

function l1Get(key) {
  if (!key || !l1ImageCache.has(key)) return null
  const val = l1ImageCache.get(key)
  l1ImageCache.delete(key)
  l1ImageCache.set(key, val)
  return val
}

function l1Set(key, value) {
  if (!key) return
  if (l1ImageCache.has(key)) l1ImageCache.delete(key)
  l1ImageCache.set(key, value)
  while (l1ImageCache.size > L1_CACHE_MAX_ENTRIES) {
    const oldestKey = l1ImageCache.keys().next().value
    l1ImageCache.delete(oldestKey)
  }
}

function l1Delete(key) {
  if (key) l1ImageCache.delete(key)
}

function normalizeImageSource(src) {
  if (typeof src === 'string') {
    return { url: src.trim(), fileUnique: '' }
  }
  if (src && typeof src === 'object') {
    const url = String(src.url ?? src.src ?? src.file ?? '').trim()
    const fileUnique = String(src.fileUnique ?? src.file_unique ?? src.file_id ?? '').trim()
    return { url, fileUnique }
  }
  return { url: '', fileUnique: '' }
}

function buildL1Keys(scopeKey, { url, fileUnique }) {
  const keys = []
  if (fileUnique) {
    keys.push(`${scopeKey}::fu::${fileUnique}`)
  }
  const normUrl = normalizeQqUrlForCacheKey(url)
  if (normUrl) {
    keys.push(`${scopeKey}::url::${normUrl}`)
  }
  return keys
}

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

async function pruneSessionCacheDir(targetDir, maxCacheFiles, logger = null) {
  const limit = Math.floor(Number(maxCacheFiles) || 0)
  if (!targetDir || limit <= 0) return 0
  try {
    const entries = await readdir(targetDir, { withFileTypes: true })
    const files = []
    for (const ent of entries) {
      if (!ent.isFile()) continue
      const full = join(targetDir, ent.name)
      const st = await stat(full).catch(() => null)
      if (!st) continue
      files.push({ full, name: ent.name, mtimeMs: st.mtimeMs })
    }
    if (files.length <= limit) return 0
    files.sort((a, b) => (a.mtimeMs !== b.mtimeMs ? a.mtimeMs - b.mtimeMs : a.name.localeCompare(b.name)))
    const toDelete = files.slice(0, files.length - limit)
    let removed = 0
    await Promise.all(
      toDelete.map(async (item) => {
        try {
          await unlink(item.full)
          removed += 1
        } catch {
          // Ignore individual unlink failures
        }
      }),
    )
    return removed
  } catch (err) {
    logger?.debug?.(`[yunxi-qq-core] Prune inbound cache dir failed (${targetDir}): ${err?.message ?? err}`)
    return 0
  }
}

/**
 * Downloads SSRF-validated QQ images with two-layer deduplication:
 * - L1 in-memory bounded LRU cache (`peerSubdir::fileUnique` or rkey-stripped URL) -> reads disk & refreshes mtime without HTTP download.
 * - L2 disk SHA-256 content-addressed storage (`qq-<sha256[0..16]>.<ext>`) under `join(cacheDir, peerSubdir)` -> refreshes mtime on hit.
 * - Independent per-session LRU pruning by mtime when `maxCacheFiles > 0`.
 * Registers images with DSHTavern's optional `attachments.saveImages` store.
 */
export async function loadInboundImages(
  sources,
  {
    store = null,
    cacheDir = '',
    peerSubdir = '',
    maxCacheFiles = 0,
    maxMB = 8,
    fetchImpl = globalThis.fetch,
    logger = null,
  } = {},
) {
  const list = Array.isArray(sources) ? sources.filter(Boolean) : []
  if (list.length === 0) return { blocks: [], cachedPaths: [], errors: [], loadedIndices: [] }

  const limits = resolveImageLimits(store, maxMB)
  const selected = list.slice(0, limits.maxImagesPerMessage)
  const targetDir = cacheDir ? (peerSubdir ? join(cacheDir, peerSubdir) : cacheDir) : ''
  const inputs = []
  const cachedPaths = []
  const errors = []
  const loadedIndices = []
  let totalBytes = 0
  let dirReady = false

  async function ensureTargetDir() {
    if (!targetDir || dirReady) return
    await mkdir(targetDir, { recursive: true })
    dirReady = true
  }

  for (let idx = 0; idx < selected.length; idx += 1) {
    const item = normalizeImageSource(selected[idx])
    if (!item.url) {
      errors.push('Invalid image source')
      continue
    }

    try {
      // ALWAYS validate SSRF allowlist BEFORE consulting L1 cache
      if (!item.url.startsWith('base64://')) {
        const check = isTrustedQqImageUrl(item.url)
        if (!check.ok) {
          throw new Error(`SSRF guard blocked image URL: ${check.reason}`)
        }
      }

      const l1Keys = targetDir ? buildL1Keys(targetDir, item) : []
      let hitData = null
      let hitMeta = null

      // L1 lookup: skip QQ CDN HTTP download if cached locally and file still exists
      for (const k of l1Keys) {
        const cached = l1Get(k)
        if (!cached) continue
        try {
          const diskBytes = await readFile(cached.filePath)
          if (diskBytes.length > 0 && diskBytes.length <= limits.maxImageBytes) {
            const fmt = detectImageFormat(diskBytes)
            const nowDate = new Date()
            await utimes(cached.filePath, nowDate, nowDate).catch(() => {})
            hitData = diskBytes
            hitMeta = {
              filePath: cached.filePath,
              sha256: cached.sha256,
              mediaType: `image/${fmt}`,
              ext: fmt === 'jpeg' ? 'jpg' : fmt,
            }
            break
          }
          l1Delete(k)
        } catch {
          l1Delete(k)
        }
      }

      let data
      let mediaType
      let ext
      let cachedFilePath = ''

      if (hitData && hitMeta) {
        data = hitData
        mediaType = hitMeta.mediaType
        ext = hitMeta.ext
        cachedFilePath = hitMeta.filePath
        for (const k of l1Keys) l1Set(k, hitMeta)
      } else {
        data = await fetchTrustedImageBytes(item.url, limits.maxImageBytes, { fetchImpl })
        const fmt = detectImageFormat(data)
        mediaType = `image/${fmt}`
        ext = fmt === 'jpeg' ? 'jpg' : fmt
      }

      if (totalBytes + data.length > limits.maxMessageImageBytes) {
        errors.push('Image batch exceeded maxMessageImageBytes')
        break
      }
      totalBytes += data.length

      if (targetDir && !cachedFilePath) {
        try {
          await ensureTargetDir()
          const sha256 = createHash('sha256').update(data).digest('hex')
          const filePath = join(targetDir, `qq-${sha256.slice(0, 16)}.${ext}`)
          const nowDate = new Date()
          try {
            await writeFile(filePath, data, { flag: 'wx' })
          } catch (writeErr) {
            if (writeErr?.code === 'EEXIST') {
              await utimes(filePath, nowDate, nowDate).catch(() => {})
            } else {
              throw writeErr
            }
          }
          cachedFilePath = filePath
          const meta = { filePath, sha256, mediaType, ext }
          for (const k of l1Keys) l1Set(k, meta)
        } catch (cacheErr) {
          logger?.warn?.(`[yunxi-qq-core] Failed to cache inbound image: ${cacheErr?.message ?? cacheErr}`)
        }
      }

      if (cachedFilePath) {
        cachedPaths.push(cachedFilePath)
      }
      inputs.push({ data, mediaType, ext })
      loadedIndices.push(idx)
    } catch (err) {
      errors.push(String(err?.message ?? err))
      logger?.warn?.(`[yunxi-qq-core] Skipped inbound image: ${err?.message ?? err}`)
    }
  }

  if (targetDir && cachedPaths.length > 0 && Number(maxCacheFiles) > 0) {
    await pruneSessionCacheDir(targetDir, maxCacheFiles, logger)
  }

  if (inputs.length === 0) {
    return { blocks: [], cachedPaths, errors, loadedIndices }
  }

  if (!store || typeof store.saveImages !== 'function') {
    return { blocks: [], cachedPaths, errors, loadedIndices }
  }

  try {
    const refs = await store.saveImages(inputs.map(({ data, mediaType }) => ({ data, mediaType })))
    const blocks = (Array.isArray(refs) ? refs : []).map((attachment, i) => ({
      type: 'image',
      attachment,
      encodedBytes: inputs[i]?.data?.length ?? 0,
    }))
    return { blocks, cachedPaths, errors, loadedIndices }
  } catch (err) {
    errors.push(String(err?.message ?? err))
    logger?.warn?.(`[yunxi-qq-core] attachments.saveImages failed: ${err?.message ?? err}`)
    return { blocks: [], cachedPaths, errors, loadedIndices: [] }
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
