import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { listFilesRecursive, writeJsonAtomic } from './atomic-fs.js';
import { safeSlug, timeStamp } from './tts.js';

export const STICKER_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp']);
const HASH_NAME_RE = /^[a-f0-9]{32,64}$/i;
const PEER_SUBDIR_RE = /^(?:私聊|群)_[^\\/]+$/;

/**
 * Extract the current QQ session's peer subdirectory name (`私聊_<uin>` or `群_<gid>`)
 * from either the live `yunxiQq` service turn context or workspace path on `exec`.
 */
export function resolveSessionPeerDirName({ exec = null, yunxiQq = null } = {}) {
  try {
    const active = typeof yunxiQq?.getActiveTurnContext === 'function' ? yunxiQq.getActiveTurnContext(exec) : null;
    if (active) {
      if (active.scope && active.peerId) {
        const prefix = active.scope === 'group' ? '群' : '私聊';
        const safeId = String(active.peerId).replace(/[\\/:*?"<>|]/g, '_').trim();
        if (safeId) return `${prefix}_${safeId}`;
      }
      if (active.dir) {
        const seg = extractPeerDirFromPath(active.dir);
        if (seg) return seg;
      }
    }
  } catch {
    // Ignore optional service lookup failures
  }

  const pathCandidates = [
    exec?.agent?.cwd,
    exec?.agent?.session?.header?.cwd,
    exec?.agent?.session?.meta?.cwd,
    exec?.cwd,
    exec?.workspace,
  ];
  for (const candidate of pathCandidates) {
    const seg = extractPeerDirFromPath(candidate);
    if (seg) return seg;
  }
  return '';
}

function extractPeerDirFromPath(rawPath) {
  const s = String(rawPath ?? '').trim();
  if (!s) return '';
  const parts = s.split(/[\\/]+/).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    if (PEER_SUBDIR_RE.test(parts[i])) {
      return parts[i];
    }
  }
  return '';
}

/**
 * Locate the most recent inbound image file (by mtime) when `path` is omitted.
 * Prefers the current session's `join(inboundImageCacheDir, peerDir)` to prevent
 * cross-session image mix-ups; falls back to scanning the full inbound cache + attachments.
 */
export async function findLatestInboundImage(
  rt,
  { exec = null, yunxiQq = null, includeLegacyCacheImages = false } = {},
) {
  const peerDir = resolveSessionPeerDirName({ exec, yunxiQq });
  if (peerDir && rt?.inboundImageCacheDir) {
    const scopedDir = join(rt.inboundImageCacheDir, peerDir);
    const scopedCandidates = await listFilesRecursive(scopedDir, STICKER_IMAGE_EXTS);
    if (scopedCandidates.length > 0) {
      scopedCandidates.sort((a, b) => b.mtime - a.mtime);
      return scopedCandidates[0].full;
    }
  }

  const searchDirs = [
    rt?.inboundImageCacheDir,
    includeLegacyCacheImages && rt?.runtimeRoot ? join(rt.runtimeRoot, 'cache', 'images') : '',
    rt?.dshHome ? join(rt.dshHome, 'attachments') : '',
  ].filter(Boolean);
  const candidates = [];
  for (const dir of searchDirs) {
    candidates.push(...(await listFilesRecursive(dir, STICKER_IMAGE_EXTS)));
  }
  candidates.sort((a, b) => b.mtime - a.mtime);
  return candidates.length > 0 ? candidates[0].full : '';
}

/**
 * Detect actual image extension from binary magic bytes, fixing missing or wrong extensions.
 */
export function sniffImageExt(buf, fallbackExt = '') {
  if (Buffer.isBuffer(buf)) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    ) {
      return '.png';
    }
    // JPEG: FF D8 FF
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return '.jpg';
    }
    // GIF: GIF87a / GIF89a
    if (buf.length >= 6 && buf.subarray(0, 6).toString('ascii').startsWith('GIF8')) {
      return '.gif';
    }
    // WEBP: RIFF....WEBP
    if (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return '.webp';
    }
    // BMP: 42 4D
    if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) {
      return '.bmp';
    }
  }
  const ext = String(fallbackExt || '').toLowerCase();
  if (STICKER_IMAGE_EXTS.has(ext)) return ext === '.jpeg' ? '.jpg' : ext;
  return '.png';
}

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

/**
 * Build strict allowed source directories for sticker saving & image tagging:
 * runtimeRoot/{cache,workspace,memes} + configured inbound/generated/workspace dirs
 * PLUS join(dshHome, "attachments").
 */
export function buildAllowedStickerSources(rt) {
  const candidates = [
    rt.runtimeRoot ? join(rt.runtimeRoot, 'cache') : '',
    rt.runtimeRoot ? join(rt.runtimeRoot, 'workspace') : '',
    rt.runtimeRoot ? join(rt.runtimeRoot, 'memes') : '',
    rt.inboundImageCacheDir,
    rt.generatedImageDir,
    rt.stickerWorkspaceDir,
    rt.dshHome ? join(rt.dshHome, 'attachments') : '',
  ].filter(Boolean);

  const unique = [];
  const seen = new Set();
  for (const dir of candidates) {
    const abs = resolve(dir);
    const key = process.platform === 'win32' ? abs.toLowerCase() : abs;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(abs);
    }
  }
  return unique;
}

function isPathInsideRoot(candidatePath, rootPath) {
  const absTarget = resolve(candidatePath);
  const absRoot = resolve(rootPath);
  const normTarget = process.platform === 'win32' ? absTarget.toLowerCase() : absTarget;
  const normRoot = process.platform === 'win32' ? absRoot.toLowerCase() : absRoot;
  const rel = relative(normRoot, normTarget);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

export function isUnderAllowedRoots(targetPath, allowedRoots) {
  const raw = String(targetPath ?? '').trim();
  if (!raw || raw.includes('\0')) return false;
  const directOk = allowedRoots.some((root) => isPathInsideRoot(raw, root));
  if (!directOk) return false;

  // Also check canonical realpath when file exists to prevent symlink escape
  if (existsSync(raw)) {
    try {
      const realTarget = realpathSync(raw);
      return allowedRoots.some((root) => {
        const realRoot = existsSync(root) ? realpathSync(root) : resolve(root);
        return isPathInsideRoot(realTarget, realRoot);
      });
    } catch {
      return false;
    }
  }
  return true;
}

export function getStickerPaths(workspaceDir) {
  return {
    facesDir: join(workspaceDir, '表情包'),
    indexPath: join(workspaceDir, '表情包收藏.json'),
  };
}

function normalizeTags(rawTags) {
  if (Array.isArray(rawTags)) {
    return [...new Set(rawTags.map((t) => String(t ?? '').trim()).filter(Boolean))];
  }
  if (typeof rawTags === 'string' && rawTags.trim()) {
    return [
      ...new Set(
        rawTags
          .split(/[,，、;\s]+/)
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    ];
  }
  return [];
}

function normalizeStickerRecord(entry, facesDir) {
  const summary = String(entry?.summary ?? entry?.name ?? '').trim();
  const name = String(entry?.name ?? entry?.summary ?? '').trim();
  const rawPath = String(entry?.path ?? '').trim();
  const filename = String(entry?.filename ?? extractPortableBasename(rawPath)).trim();
  const tags = normalizeTags(entry?.tags);
  const directExists = Boolean(rawPath && existsSync(rawPath));
  const fallbackCandidate = filename ? join(facesDir, filename) : '';
  const pathRepairable = Boolean(!directExists && fallbackCandidate && existsSync(fallbackCandidate));
  const effectivePath = directExists ? rawPath : pathRepairable ? fallbackCandidate : rawPath;
  const ext = extname(filename);
  const isHashExtensionless = Boolean(HASH_NAME_RE.test(filename) && !ext && effectivePath && existsSync(effectivePath));

  return {
    kind: entry?.kind || 'image',
    name,
    summary: summary || name,
    tags,
    filename,
    path: rawPath,
    resolvedPath: effectivePath,
    exists: directExists,
    canHealPath: pathRepairable,
    isHashExtensionless,
    needsHeal: pathRepairable || isHashExtensionless,
    at: entry?.at || null,
  };
}

export async function readStickerIndex(workspaceDir) {
  const { indexPath } = getStickerPaths(workspaceDir);
  try {
    const raw = JSON.parse(await readFile(indexPath, 'utf8'));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

/**
 * Save an image from allowed source dirs into workspace/表情包/ with magic-bytes extension fix
 * and atomic metadata persistence in workspace/表情包收藏.json.
 */
export async function saveSticker(rt, args, { now = new Date(), exec = undefined, yunxiQq = null } = {}) {
  const displayName = String(args?.summary ?? args?.name ?? '').trim();
  if (!displayName) {
    throw new Error('qq_save_sticker: summary（表情包中文名称）不能为空');
  }
  const tags = normalizeTags(args?.tags);
  const allowedSources = buildAllowedStickerSources(rt);

  let srcPath = String(args?.path ?? '').trim();
  if (srcPath) {
    if (!isUnderAllowedRoots(srcPath, allowedSources)) {
      throw new Error(
        `qq_save_sticker: 安全拦截——来源路径不在允许目录内（仅限 runtimeRoot/{cache,workspace,memes}、入站/生成图缓存或 dshHome/attachments）`,
      );
    }
    if (!existsSync(srcPath)) {
      throw new Error(`qq_save_sticker: 找不到图片文件 ${srcPath}`);
    }
  } else {
    // Auto-select latest inbound image (current session subdir first, fallback to full inbound cache/attachments)
    srcPath = await findLatestInboundImage(rt, { exec, yunxiQq, includeLegacyCacheImages: true });
    if (!srcPath) {
      throw new Error('qq_save_sticker: 未传入 path，且入站缓存/附件目录中暂无可收藏的图片');
    }
  }

  const buf = await readFile(srcPath);
  if (buf.length < 32) {
    throw new Error('qq_save_sticker: 图片文件过小或损坏');
  }

  const ext = sniffImageExt(buf, extname(srcPath));
  const { facesDir, indexPath } = getStickerPaths(rt.stickerWorkspaceDir);
  await mkdir(facesDir, { recursive: true });

  const safeName = `${safeSlug(displayName, 24)}_${timeStamp(now)}${ext}`;
  const destPath = join(facesDir, safeName);
  await writeFile(destPath, buf);

  let list = await readStickerIndex(rt.stickerWorkspaceDir);
  const entry = {
    kind: 'image',
    name: displayName,
    summary: displayName,
    tags,
    filename: safeName,
    path: destPath,
    at: now.toISOString(),
  };

  const lowerName = displayName.toLowerCase();
  const idx = list.findIndex(
    (x) =>
      x?.kind === 'image' &&
      String(x?.name ?? x?.summary ?? '')
        .trim()
        .toLowerCase() === lowerName,
  );
  if (idx >= 0) list[idx] = entry;
  else list.push(entry);

  if (list.length > 500) list = list.slice(-500);
  await writeJsonAtomic(indexPath, list);

  const tagNote = tags.length > 0 ? `\n标签：${tags.join('、')}` : '';
  return {
    entry,
    total: list.length,
    text:
      `表情包已收藏成功！\n名称：${displayName}${tagNote}\n保存路径：${destPath}\n` +
      `当前收藏总数：${list.length} 张（之后可直接用 qq_send_sticker(name="${displayName}") 发送）。`,
  };
}

/**
 * List stickers with optional keyword or tag filter.
 */
export async function listStickers(workspaceDir, { query = '', tag = '' } = {}) {
  const { facesDir, indexPath } = getStickerPaths(workspaceDir);
  const raw = await readStickerIndex(workspaceDir);
  const q = String(query ?? '').trim().toLowerCase();
  const t = String(tag ?? '').trim().toLowerCase();

  const all = raw
    .filter((entry) => entry && entry.kind === 'image')
    .map((entry) => normalizeStickerRecord(entry, facesDir));

  const filtered = all.filter((item) => {
    if (t && !item.tags.some((x) => x.toLowerCase().includes(t))) {
      return false;
    }
    if (q) {
      const hitName = item.name.toLowerCase().includes(q) || item.summary.toLowerCase().includes(q);
      const hitTag = item.tags.some((x) => x.toLowerCase().includes(q));
      const hitFile = item.filename.toLowerCase().includes(q);
      if (!hitName && !hitTag && !hitFile) return false;
    }
    return true;
  });

  const existing = filtered.filter((s) => s.exists).length;
  const missing = filtered.filter((s) => !s.exists).length;
  const healable = filtered.filter((s) => s.needsHeal).length;

  return {
    indexPath,
    facesDir,
    total: filtered.length,
    existing,
    missing,
    healable,
    stickers: filtered.map((s) => ({
      name: s.name,
      summary: s.summary,
      tags: s.tags,
      filename: s.filename,
      path: s.path,
      exists: s.exists,
      needsHeal: s.needsHeal,
      at: s.at,
    })),
  };
}

/**
 * Lookup strategy for qq_send_sticker (user-confirmed exact order):
 * 1. Exact name match (case-insensitive trimmed).
 * 2. Unique substring / tag match.
 * 3. Multiple matches -> return candidate list asking AI to pick one (NEVER blind send).
 * 4. 0 matches -> clear error suggesting qq_list_stickers.
 */
export function resolveStickerLookup(records, rawQuery) {
  const query = String(rawQuery ?? '').trim();
  if (!query) {
    return { status: 'empty', match: null, candidates: [] };
  }
  const lower = query.toLowerCase();

  // 1. Exact name/summary match
  const exactMatches = records.filter((r) => {
    const n = String(r.name || '').trim().toLowerCase();
    const s = String(r.summary || '').trim().toLowerCase();
    return n === lower || s === lower;
  });
  if (exactMatches.length === 1) {
    return { status: 'exact', match: exactMatches[0], candidates: exactMatches };
  }
  if (exactMatches.length > 1) {
    return { status: 'ambiguous', match: null, candidates: exactMatches };
  }

  // 2. Substring on name/summary OR tag match
  const fuzzyMatches = records.filter((r) => {
    const n = String(r.name || '').trim().toLowerCase();
    const s = String(r.summary || '').trim().toLowerCase();
    const nameMatch = Boolean(
      (n && (n.includes(lower) || lower.includes(n))) ||
      (s && (s.includes(lower) || lower.includes(s))),
    );
    const tagMatch = Array.isArray(r.tags) && r.tags.some((tag) => {
      const tl = String(tag).trim().toLowerCase();
      return Boolean(tl && (tl === lower || tl.includes(lower) || lower.includes(tl)));
    });
    return nameMatch || tagMatch;
  });

  if (fuzzyMatches.length === 1) {
    return { status: 'unique_fuzzy', match: fuzzyMatches[0], candidates: fuzzyMatches };
  }
  if (fuzzyMatches.length > 1) {
    return { status: 'ambiguous', match: null, candidates: fuzzyMatches };
  }

  return { status: 'not_found', match: null, candidates: [] };
}

/**
 * Send a collected sticker by name/keyword via optional yunxiQq.sendImage().
 * Reuses yunxiQq rate limiting; gracefully reports local path in standalone/disconnected mode.
 */
export async function sendSticker(rt, args, { yunxiQq = null, exec = undefined } = {}) {
  const query = String(args?.name ?? args?.summary ?? '').trim();
  if (!query) {
    throw new Error('qq_send_sticker: name（表情包名称）不能为空，可先调用 qq_list_stickers 查看已收藏清单');
  }

  const { facesDir, indexPath } = getStickerPaths(rt.stickerWorkspaceDir);
  const raw = await readStickerIndex(rt.stickerWorkspaceDir);
  const records = raw
    .filter((e) => e && e.kind === 'image')
    .map((e) => normalizeStickerRecord(e, facesDir));

  if (records.length === 0) {
    return {
      status: 'not_found',
      sent: false,
      text: '当前表情包库为空，还没有收藏任何表情包。可先用 qq_save_sticker 收藏表情包，或用 qq_list_stickers 确认。',
    };
  }

  const lookup = resolveStickerLookup(records, query);

  if (lookup.status === 'not_found') {
    return {
      status: 'not_found',
      sent: false,
      text: `未找到名为「${query}」的表情包。请先调用 qq_list_stickers 查看当前已收藏的表情包名称与标签后再重试。`,
    };
  }

  if (lookup.status === 'ambiguous') {
    const candidates = lookup.candidates.map((c) => ({
      name: c.name || c.summary,
      tags: c.tags,
      filename: c.filename,
    }));
    const lines = candidates.map((c, idx) => {
      const tagStr = c.tags.length > 0 ? `（标签：${c.tags.join('、')}）` : '';
      return `${idx + 1}. ${c.name}${tagStr}`;
    });
    return {
      status: 'ambiguous',
      sent: false,
      candidates,
      text:
        `匹配到多个与「${query}」相关的候选表情包，为避免发错图已暂停发送，请明确选择其中一个精确名称后重新调用 qq_send_sticker：\n` +
        lines.join('\n'),
    };
  }

  const match = lookup.match;
  let resolvedPath = match.path;

  // Auto-heal stale/cross-drive path on send if file exists inside workspace/表情包/
  if (!resolvedPath || !existsSync(resolvedPath)) {
    const candidate = match.filename ? join(facesDir, match.filename) : '';
    if (candidate && existsSync(candidate)) {
      resolvedPath = candidate;
      // Persist healed path atomically
      const rawIdx = raw.findIndex(
        (x) =>
          x?.kind === 'image' &&
          String(x?.name ?? x?.summary ?? '').trim() === (match.name || match.summary),
      );
      if (rawIdx >= 0) {
        raw[rawIdx] = { ...raw[rawIdx], path: resolvedPath, filename: basename(resolvedPath) };
        await writeJsonAtomic(indexPath, raw);
      }
    } else {
      return {
        status: 'missing_file',
        sent: false,
        sticker: match,
        text: `已找到表情包记录「${match.name || match.summary}」，但本地文件不存在：${match.path}。可在控制台点击「表情包自愈」或重新收藏。`,
      };
    }
  }

  // Standalone mode (yunxiQq service not mounted)
  if (!yunxiQq || typeof yunxiQq.sendImage !== 'function') {
    return {
      status: 'standalone',
      sent: false,
      sticker: { name: match.name || match.summary, tags: match.tags },
      path: resolvedPath,
      text:
        `已定位表情包「${match.name || match.summary}」，但当前处于独立运行模式（未挂载 yunxiQq 通道服务），无法直接发送到 QQ。\n` +
        `本地文件路径：${resolvedPath}`,
    };
  }

  // Mounted but disconnected
  if (typeof yunxiQq.isConnected === 'function' && !yunxiQq.isConnected()) {
    return {
      status: 'disconnected',
      sent: false,
      sticker: { name: match.name || match.summary, tags: match.tags },
      path: resolvedPath,
      text:
        `已定位表情包「${match.name || match.summary}」，但 QQ 通道当前未连接，暂无法发送。\n` +
        `本地文件路径：${resolvedPath}`,
    };
  }

  const target = args?.target || null;
  const sendRes = await yunxiQq.sendImage(target, resolvedPath, {
    exec,
    logLabel: `表情包:${match.name || match.summary}`,
  });

  if (sendRes?.ok) {
    return {
      status: 'sent',
      sent: true,
      sticker: { name: match.name || match.summary, tags: match.tags },
      path: resolvedPath,
      result: sendRes,
      text: `表情包「${match.name || match.summary}」已发送成功${sendRes.target ? `（目标：${sendRes.target}）` : ''}。`,
    };
  }

  if (sendRes?.throttled) {
    return {
      status: 'throttled',
      sent: false,
      sticker: { name: match.name || match.summary, tags: match.tags },
      path: resolvedPath,
      result: sendRes,
      text: `表情包「${match.name || match.summary}」触发发图限流，未发送：${sendRes.reason || '请稍后再试'}。`,
    };
  }

  return {
    status: 'failed',
    sent: false,
    sticker: { name: match.name || match.summary, tags: match.tags },
    path: resolvedPath,
    result: sendRes,
    text: `表情包「${match.name || match.summary}」发送失败：${sendRes?.reason || '未知错误'}（本地路径：${resolvedPath}）。`,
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
