import { mkdir, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { pruneCacheDir } from './atomic-fs.js';
import { assertLoopbackUrl } from './config.js';
import { sniffImageExt } from './stickers.js';
import { compactDateStamp, resolvePeerCacheTarget, safeSlug, timeStamp } from './tts.js';

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);
const ALLOWED_COMFY_TYPES = new Set(['output', 'temp', 'input']);

function assertSafeComfySegment(value, label, { allowSubdir = false } = {}) {
  const s = String(value ?? '').trim();
  if (!s) return '';
  if (s.includes('\0')) {
    throw new Error(`qq_fetch_comfy_image: ${label} 包含非法空字节`);
  }
  if (/^[a-zA-Z]:/.test(s) || s.startsWith('/') || s.startsWith('\\')) {
    throw new Error(`qq_fetch_comfy_image: ${label} 禁止绝对路径或盘符前缀`);
  }
  const parts = s.split(/[\\/]+/);
  if (!allowSubdir && parts.length > 1) {
    throw new Error(`qq_fetch_comfy_image: ${label} 禁止包含路径分隔符`);
  }
  for (const part of parts) {
    if (part === '..' || part === '.') {
      throw new Error(`qq_fetch_comfy_image: ${label} 检测到路径穿越 (${s})`);
    }
  }
  return allowSubdir ? parts.filter(Boolean).join('/') : parts[0];
}

/**
 * Parse ComfyUI media reference (either plain filename or loopback URL / relative /comfyui/media?...)
 * with strict loopback SSRF guard and path traversal check.
 */
export function parseComfyImageRequest(args, defaultComfyOrigin) {
  let filename = String(args?.filename ?? '').trim();
  let subfolder = String(args?.subfolder ?? '').trim();
  let type = 'output';
  let targetOrigin = assertLoopbackUrl(defaultComfyOrigin, 'qq_fetch_comfy_image');

  if (!filename) {
    throw new Error('qq_fetch_comfy_image: filename 不能为空');
  }

  const looksLikeUrl = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(filename);
  const looksLikeRelUrl = filename.startsWith('/') && !filename.startsWith('//') && filename.includes('?');
  if (filename.startsWith('//')) {
    throw new Error(`qq_fetch_comfy_image: 安全限制禁止协议相对 URL (${filename})`);
  }

  if (looksLikeUrl || looksLikeRelUrl) {
    if (looksLikeUrl) {
      targetOrigin = assertLoopbackUrl(filename, 'qq_fetch_comfy_image');
    }
    let u;
    try {
      u = new URL(filename, targetOrigin);
    } catch {
      throw new Error(`qq_fetch_comfy_image: 无效的 URL (${filename})`);
    }
    const qFile = u.searchParams.get('file') || u.searchParams.get('filename') || '';
    const qSub = u.searchParams.get('subfolder') || '';
    const qType = u.searchParams.get('type') || '';
    if (!qFile) {
      throw new Error('qq_fetch_comfy_image: URL 中缺少 filename/file 参数');
    }
    filename = qFile;
    if (qSub && !subfolder) subfolder = qSub;
    if (qType) type = qType;
  }

  const safeFilename = assertSafeComfySegment(filename, 'filename', { allowSubdir: false });
  if (!safeFilename) {
    throw new Error('qq_fetch_comfy_image: filename 不能为空');
  }
  const safeSubfolder = assertSafeComfySegment(subfolder, 'subfolder', { allowSubdir: true });
  const safeType = String(type || 'output').trim().toLowerCase();
  if (!ALLOWED_COMFY_TYPES.has(safeType)) {
    throw new Error(`qq_fetch_comfy_image: 不支持的 ComfyUI type (${safeType})`);
  }

  const params = new URLSearchParams({ filename: safeFilename, type: safeType });
  if (safeSubfolder) params.set('subfolder', safeSubfolder);

  return {
    origin: targetOrigin,
    filename: safeFilename,
    subfolder: safeSubfolder,
    type: safeType,
    viewUrl: `${targetOrigin}/view?${params.toString()}`,
  };
}

export async function fetchComfyImage(
  rt,
  args,
  { fetchFn = fetch, now = new Date(), exec = undefined, yunxiQq = null, peerDir = undefined } = {},
) {
  const req = parseComfyImageRequest(args, rt.comfyOrigin);

  const res = await fetchFn(req.viewUrl, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) {
    throw new Error(`从本机 ComfyUI 拉图失败 (HTTP ${res.status}): ${req.viewUrl}`);
  }
  const imgBuf = Buffer.from(await res.arrayBuffer());
  if (imgBuf.length < 32) {
    throw new Error('ComfyUI 返回的图片内容为空或异常过短');
  }

  const { targetDir, limit } = resolvePeerCacheTarget(rt.generatedImageDir, {
    peerDir,
    exec,
    yunxiQq,
    privateLimit: rt.maxPrivateGeneratedImages,
    groupLimit: rt.maxGroupGeneratedImages,
    fallbackLimit: rt.maxGeneratedImages,
  });
  await mkdir(targetDir, { recursive: true });
  const ext = sniffImageExt(imgBuf, extname(req.filename));
  const tag = safeSlug(args?.label || req.subfolder || basename(req.filename, extname(req.filename)), 20);
  const outName = `${compactDateStamp(now)}-${timeStamp(now)}-${tag}${ext}`;
  const outPath = join(targetDir, outName);
  await writeFile(outPath, imgBuf);
  await pruneCacheDir(targetDir, limit, IMAGE_EXTS);

  return {
    outPath,
    filename: outName,
    ext,
    text: `图片已就绪：${outPath}`,
  };
}
