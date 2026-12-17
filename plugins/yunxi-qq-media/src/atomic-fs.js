import { randomBytes } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { mkdir, open, readdir, rename, rmdir, stat, unlink } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';

/**
 * Crash-safe atomic text write (tmp + fsync + rename).
 * Safe against force-kill (Stop-Process -Force): destination holds either
 * the complete previous file or the complete new file, never 0-byte truncation.
 */
export async function writeFileAtomic(filePath, data, encoding = 'utf8') {
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true });
  const suffix = `${process.pid}-${Date.now()}-${randomBytes(4).toString('hex')}`;
  const tmpPath = `${filePath}.tmp-${suffix}`;
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), encoding);

  let fh = null;
  try {
    fh = await open(tmpPath, 'w', 0o600);
    await fh.writeFile(buf);
    await fh.sync();
    await fh.close();
    fh = null;
    await rename(tmpPath, filePath);
  } catch (err) {
    if (fh) {
      await fh.close().catch(() => {});
    }
    await unlink(tmpPath).catch(() => {});
    throw err;
  }

  // Best-effort parent directory fsync (some filesystems on Windows do not allow dir fsync)
  try {
    const dirHandle = await open(dir, 'r');
    try {
      await dirHandle.sync();
    } finally {
      await dirHandle.close();
    }
  } catch {
    // Ignore on platforms/filesystems that reject directory fsync
  }
}

/**
 * Synchronous crash-safe atomic text write (tmp + fsync + rename).
 */
export function writeFileAtomicSync(filePath, data, encoding = 'utf8') {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const suffix = `${process.pid}-${Date.now()}-${randomBytes(4).toString('hex')}`;
  const tmpPath = `${filePath}.tmp-${suffix}`;
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), encoding);

  let fd = null;
  try {
    fd = openSync(tmpPath, 'w', 0o600);
    writeSync(fd, buf, 0, buf.length, 0);
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameSync(tmpPath, filePath);
  } catch (err) {
    if (fd !== null) {
      try { closeSync(fd); } catch {}
    }
    try { unlinkSync(tmpPath); } catch {}
    throw err;
  }

  try {
    const dirFd = openSync(dir, 'r');
    try {
      fsyncSync(dirFd);
    } finally {
      closeSync(dirFd);
    }
  } catch {
    // Best-effort directory fsync
  }
}

export async function writeJsonAtomic(filePath, value) {
  const serialized = `${JSON.stringify(value, null, 2)}\n`;
  await writeFileAtomic(filePath, serialized, 'utf8');
}

export function writeJsonAtomicSync(filePath, value) {
  const serialized = `${JSON.stringify(value, null, 2)}\n`;
  writeFileAtomicSync(filePath, serialized, 'utf8');
}

/**
 * Recursively list regular files under rootDir, optionally filtered by lowercase extension set.
 */
export async function listFilesRecursive(rootDir, extSet = null) {
  const results = [];
  async function walk(dir) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        await walk(full);
      } else if (ent.isFile()) {
        const ext = extname(ent.name).toLowerCase();
        if (!extSet || extSet.has(ext)) {
          const st = await stat(full).catch(() => null);
          results.push({ full, mtime: st?.mtimeMs ?? 0 });
        }
      }
    }
  }
  await walk(rootDir);
  return results;
}

/**
 * Recursively remove empty subdirectories bottom-up under `rootDir`,
 * strictly NEVER deleting `rootDir` itself.
 */
export async function removeEmptySubdirs(rootDir) {
  if (!rootDir) return 0;
  const absRoot = resolve(rootDir);
  let removedDirs = 0;

  async function walk(dir, isRoot) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.isDirectory()) {
        await walk(join(dir, ent.name), false);
      }
    }
    if (isRoot || resolve(dir) === absRoot) return;
    try {
      const remaining = await readdir(dir);
      if (remaining.length === 0) {
        await rmdir(dir);
        removedDirs += 1;
      }
    } catch {
      // Ignore non-empty or concurrent race
    }
  }

  await walk(rootDir, true);
  return removedDirs;
}

/**
 * Keep at most `maxFiles` newest files under rootDir matching extSet; prune oldest files
 * and clean up any subdirectories that become empty (never deleting rootDir itself).
 */
export async function pruneCacheDir(rootDir, maxFiles, extSet = null) {
  const limit = Number(maxFiles);
  if (!Number.isFinite(limit) || limit <= 0) return 0;
  try {
    const files = await listFilesRecursive(rootDir, extSet);
    let removed = 0;
    if (files.length > limit) {
      files.sort((a, b) => a.mtime - b.mtime);
      const toDelete = files.slice(0, Math.max(0, files.length - limit));
      await Promise.all(
        toDelete.map(async (item) => {
          try {
            await unlink(item.full);
            removed += 1;
          } catch {
            // Ignore individual unlink failures
          }
        }),
      );
    }
    await removeEmptySubdirs(rootDir);
    return removed;
  } catch {
    return 0;
  }
}
