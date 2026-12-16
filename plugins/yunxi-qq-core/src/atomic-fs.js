import { randomUUID } from 'node:crypto'
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs'
import { mkdir, open, rename, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'

/**
 * Crash-safe atomic file writer: writes to a sibling temporary file, flushes
 * buffers via fsync, closes the descriptor, and atomically replaces the target
 * path via rename. Protects state JSON files against 0-byte truncation when
 * stop scripts terminate processes abruptly.
 */
export function writeTextAtomicSync(filePath, content) {
  const dir = dirname(filePath)
  mkdirSync(dir, { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  let fd = null
  try {
    fd = openSync(tmpPath, 'w', 0o600)
    const buf = Buffer.from(String(content ?? ''), 'utf8')
    let written = 0
    while (written < buf.length) {
      written += writeSync(fd, buf, written, buf.length - written)
    }
    fsyncSync(fd)
    closeSync(fd)
    fd = null
    renameSync(tmpPath, filePath)
  } catch (err) {
    if (fd !== null) {
      try {
        closeSync(fd)
      } catch {
        // Ignore close error on failure path
      }
    }
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath)
    } catch {
      // Ignore cleanup failure
    }
    throw err
  }
}

export function writeJsonAtomicSync(filePath, value) {
  const serialized = `${JSON.stringify(value, null, 2)}\n`
  writeTextAtomicSync(filePath, serialized)
}

export async function writeTextAtomic(filePath, content) {
  const dir = dirname(filePath)
  await mkdir(dir, { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  let handle = null
  try {
    handle = await open(tmpPath, 'w', 0o600)
    const buf = Buffer.from(String(content ?? ''), 'utf8')
    let written = 0
    while (written < buf.length) {
      const res = await handle.write(buf, written, buf.length - written)
      written += res.bytesWritten
    }
    await handle.sync()
    await handle.close()
    handle = null
    await rename(tmpPath, filePath)
  } catch (err) {
    if (handle !== null) {
      try {
        await handle.close()
      } catch {
        // Ignore close error
      }
    }
    try {
      await unlink(tmpPath)
    } catch {
      // Ignore cleanup failure
    }
    throw err
  }
}

export async function writeJsonAtomic(filePath, value) {
  const serialized = `${JSON.stringify(value, null, 2)}\n`
  await writeTextAtomic(filePath, serialized)
}

export function readJsonSafeSync(filePath, fallback = null) {
  if (!filePath || !existsSync(filePath)) return fallback
  try {
    const raw = readFileSync(filePath, 'utf8')
    if (!raw.trim()) return fallback
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}
