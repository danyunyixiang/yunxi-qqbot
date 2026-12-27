import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

export const STICKER_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp']);
const PEER_SUBDIR_RE = /^(?:私聊|群)_[^\\/]+$/;

export function dateStamp(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function compactDateStamp(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
}

export function timeStamp(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

export function safeSlug(text, maxLen = 18) {
  const cleaned = String(text ?? '')
    .replace(/\[[^\]]{1,24}\]/g, '')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, '')
    .replace(/\s+/g, '_')
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, maxLen);
  return cleaned || randomBytes(3).toString('hex');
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

/**
 * Resolve per-session cache subdirectory (`私聊_<uin>` / `群_<gid>`, falling back to `_shared`)
 * and its independent retention limit.
 */
export function resolvePeerCacheTarget(
  baseDir,
  { peerDir = undefined, exec = undefined, yunxiQq = null, privateLimit, groupLimit, fallbackLimit } = {},
) {
  const rawPeer =
    peerDir !== undefined && peerDir !== null
      ? String(peerDir).trim()
      : resolveSessionPeerDirName({ exec, yunxiQq });
  const safePeer = PEER_SUBDIR_RE.test(rawPeer) ? rawPeer : '';
  const subdir = safePeer || '_shared';
  const limit = safePeer.startsWith('私聊_')
    ? privateLimit
    : safePeer.startsWith('群_')
      ? groupLimit
      : fallbackLimit;
  return {
    peerDir: safePeer,
    subdir,
    targetDir: join(baseDir, subdir),
    limit,
  };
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
