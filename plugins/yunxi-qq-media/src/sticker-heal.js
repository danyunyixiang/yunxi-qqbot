import { existsSync } from 'node:fs';
import { mkdir, readFile, rename } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { writeJsonAtomic } from './atomic-fs.js';
import { safeSlug, sniffImageExt } from './media-utils.js';

export const HASH_NAME_RE = /^[a-f0-9]{32,64}$/i;

/**
 * Extract filename across both Windows ('\') and POSIX ('/') separators,
 * critical when repairing cross-drive or cross-OS sticker paths.
 */
export function extractPortableBasename(rawPath) {
  const s = String(rawPath ?? '').trim();
  if (!s) return '';
  const parts = s.split(/[\\/]+/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : '';
}

export function getStickerPaths(workspaceDir) {
  return {
    facesDir: join(workspaceDir, '表情包'),
    indexPath: join(workspaceDir, '表情包收藏.json'),
  };
}

/**
 * Auto-heal sticker library:
 * 1. Repairs stale cross-drive absolute paths in 表情包收藏.json by matching filename inside workspace/表情包/.
 * 2. Fixes legacy extensionless 32-64 char hex hash stickers using binary magic-bytes + readable Chinese slug.
 * 3. Persists updated 表情包收藏.json atomically (tmp + fsync + rename).
 */
export async function healHashStickers(workspaceDir, logger = null) {
  const { facesDir, indexPath } = getStickerPaths(workspaceDir);
  if (!existsSync(indexPath)) {
    return { healed: 0, hashHealed: 0, pathRepaired: 0, total: 0, missing: 0 };
  }

  let raw;
  try {
    raw = JSON.parse(await readFile(indexPath, 'utf8'));
  } catch {
    return { healed: 0, hashHealed: 0, pathRepaired: 0, total: 0, missing: 0 };
  }
  if (!Array.isArray(raw)) {
    return { healed: 0, hashHealed: 0, pathRepaired: 0, total: 0, missing: 0 };
  }

  let hashHealed = 0;
  let pathRepaired = 0;
  let missing = 0;

  for (const entry of raw) {
    if (!entry || entry.kind !== 'image' || !entry.path) continue;

    // Step 1: Cross-drive / moved workspace path repair
    if (!existsSync(entry.path)) {
      const oldBase = extractPortableBasename(entry.path);
      if (oldBase) {
        const repairedPath = join(facesDir, oldBase);
        if (existsSync(repairedPath)) {
          entry.path = repairedPath;
          entry.filename = oldBase;
          if (!entry.name && entry.summary) entry.name = entry.summary;
          pathRepaired += 1;
        }
      }
    }

    if (!existsSync(entry.path)) {
      missing += 1;
      continue;
    }

    // Step 2: Extensionless 32-64 hex hash sticker repair
    const base = basename(entry.path);
    const ext = extname(base);
    if (HASH_NAME_RE.test(base) && !ext) {
      try {
        const buf = await readFile(entry.path);
        if (buf.length >= 32) {
          const realExt = sniffImageExt(buf, '');
          const slug = safeSlug(entry.summary || entry.name || base.slice(0, 8), 24);
          await mkdir(facesDir, { recursive: true });
          let dest = join(facesDir, `${slug}${realExt}`);
          let seq = 2;
          while (existsSync(dest)) {
            dest = join(facesDir, `${slug}_${seq}${realExt}`);
            seq += 1;
          }
          await rename(entry.path, dest);
          entry.path = dest;
          entry.filename = basename(dest);
          if (!entry.name && entry.summary) entry.name = entry.summary;
          hashHealed += 1;
        }
      } catch (err) {
        logger?.warn?.(`[yunxi-qq-media] failed to heal hash sticker ${entry.path}: ${err?.message ?? err}`);
      }
    }
  }

  const healed = hashHealed + pathRepaired;
  if (healed > 0) {
    await writeJsonAtomic(indexPath, raw);
    logger?.info?.(
      `[yunxi-qq-media] auto-healed ${healed} sticker(s) (hashHealed=${hashHealed}, pathRepaired=${pathRepaired})`,
    );
  }

  const total = raw.filter((e) => e && e.kind === 'image').length;
  return { healed, hashHealed, pathRepaired, total, missing };
}
