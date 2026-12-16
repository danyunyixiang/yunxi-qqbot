import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, open, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// ───────────────────────────────────────────────────────────────────────────
// 1. Pure JS MOSS Layout Compiler (100% compatible with dsh-comfyui skills)
// ───────────────────────────────────────────────────────────────────────────

function requireCond(condition, message) {
  if (!condition) throw new Error(message);
}

function checkFields(value, allowedList, requiredList, location) {
  requireCond(
    typeof value === 'object' && value !== null && !Array.isArray(value),
    `${location} must be an object`,
  );
  const allowed = new Set(allowedList);
  const keys = Object.keys(value);
  const unknown = keys.filter((k) => !allowed.has(k)).sort();
  const missing = requiredList.filter((k) => !(k in value)).sort();
  requireCond(unknown.length === 0, `${location}: unknown fields [${unknown.join(', ')}]`);
  requireCond(missing.length === 0, `${location}: missing fields [${missing.join(', ')}]`);
}

function checkNonEmptyText(value, location) {
  requireCond(typeof value === 'string' && value.trim().length > 0, `${location} must be nonempty text`);
}

function checkStringArray(value, location) {
  requireCond(Array.isArray(value), `${location} must be an array`);
  for (let i = 0; i < value.length; i += 1) {
    checkNonEmptyText(value[i], `${location}[${i}]`);
  }
}

function round9(n) {
  return Math.round(n * 1e9) / 1e9;
}

function centeredBox(box, width, height, location) {
  requireCond(Array.isArray(box) && box.length === 4, `${location} must be [x1,y1,x2,y2]`);
  for (const v of box) {
    requireCond(typeof v === 'number' && Number.isFinite(v), `${location} must contain four finite numbers`);
  }
  const [x1, y1, x2, y2] = box;
  requireCond(x1 < x2 && y1 < y2, `${location} must have positive width and height`);
  requireCond(
    x1 >= 0 && x2 <= width && y1 >= 0 && y2 <= height,
    `${location} exceeds the ${width}x${height} canvas`,
  );
  const halfW = Math.floor(width / 2);
  const halfH = Math.floor(height / 2);
  const result = [
    Math.floor(round9(y1)) - halfH,
    Math.floor(round9(x1)) - halfW,
    Math.ceil(round9(y2)) - halfH,
    Math.ceil(round9(x2)) - halfW,
  ];
  requireCond(result[0] < result[2] && result[1] < result[3], `${location} is too small at export precision`);
  return result;
}

export function compileMossLayout(draftInput) {
  let draft = draftInput;
  if (typeof draft === 'string') {
    const raw = draft.trim();
    if (!raw) throw new Error('Layout draft JSON string is empty');
    try {
      draft = JSON.parse(raw);
    } catch (err) {
      throw new Error(`Invalid JSON draft: ${err?.message ?? err}`);
    }
  }
  requireCond(
    typeof draft === 'object' && draft !== null && !Array.isArray(draft),
    'Draft must be a JSON object',
  );

  if ('caption' in draft) {
    checkFields(draft, ['caption'], ['caption'], 'Caption draft');
    checkNonEmptyText(draft.caption, 'caption');
    return {
      mode: 'caption',
      prompt: draft.caption,
      width: null,
      height: null,
      itemCount: 0,
    };
  }

  const rootFields = ['width', 'height', 'bbox_coord_space', 'bbox_format', 'summary', 'items'];
  checkFields(draft, rootFields, rootFields, 'Layout draft');

  const { width, height } = draft;
  for (const [label, val] of [
    ['width', width],
    ['height', height],
  ]) {
    requireCond(
      typeof val === 'number' && Number.isInteger(val) && val > 0 && val % 16 === 0,
      `${label} must be a positive integer multiple of 16`,
    );
  }
  requireCond(draft.bbox_coord_space === 'abs', 'Draft bbox_coord_space must be "abs"');
  requireCond(draft.bbox_format === 'xyxy', 'Draft bbox_format must be "xyxy"');

  const summary = draft.summary;
  checkFields(summary, ['caption', 'meta', 'canvas', 'palette'], ['caption'], 'summary');
  checkNonEmptyText(summary.caption, 'summary.caption');
  if ('canvas' in summary) {
    requireCond(
      ['single', 'multi_panel', 'collage'].includes(summary.canvas),
      'summary.canvas must be single, multi_panel or collage',
    );
  }
  for (const key of ['meta', 'palette']) {
    if (key in summary) checkStringArray(summary[key], `summary.${key}`);
  }

  const items = draft.items;
  requireCond(Array.isArray(items) && items.length > 0, 'items must be a nonempty flat array');

  const compiledItems = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const loc = `items[${i}]`;
    checkFields(item, ['label', 'caption', 'bbox', 'text', 'tags', 'palette'], ['label', 'caption', 'bbox'], loc);
    requireCond(
      ['object', 'character', 'text'].includes(item.label),
      `${loc}.label must be object, character or text`,
    );
    checkNonEmptyText(item.caption, `${loc}.caption`);
    if (item.label === 'text') {
      requireCond('text' in item, `${loc}: text items require literal text`);
    }
    if ('text' in item) {
      checkNonEmptyText(item.text, `${loc}.text`);
    }
    for (const key of ['tags', 'palette']) {
      if (key in item) checkStringArray(item[key], `${loc}.${key}`);
    }

    const outItem = {};
    for (const [k, v] of Object.entries(item)) {
      outItem[k] = k === 'bbox' ? centeredBox(v, width, height, `${loc}.bbox`) : v;
    }
    compiledItems.push(outItem);
  }

  const compiled = {
    summary,
    items: compiledItems,
    bbox_coord_space: 'abs_centralized',
    bbox_format: 'yxyx',
  };
  return {
    mode: 'layout',
    prompt: JSON.stringify(compiled),
    width,
    height,
    itemCount: compiledItems.length,
  };
}

// ───────────────────────────────────────────────────────────────────────────
// 2. Zero-dependency image dimension probe & 3-tier aspect recommendation
// ───────────────────────────────────────────────────────────────────────────

export async function readImageSize(filePath) {
  let fh;
  try {
    fh = await open(filePath, 'r');
    const head = Buffer.alloc(32);
    const { bytesRead } = await fh.read(head, 0, 32, 0);
    if (bytesRead < 12) return null;

    // PNG
    if (
      bytesRead >= 24 &&
      head[0] === 0x89 &&
      head[1] === 0x50 &&
      head[2] === 0x4e &&
      head[3] === 0x47 &&
      head[4] === 0x0d &&
      head[5] === 0x0a &&
      head[6] === 0x1a &&
      head[7] === 0x0a
    ) {
      return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
    }

    // BMP
    if (bytesRead >= 26 && head[0] === 0x42 && head[1] === 0x4d) {
      return { width: Math.abs(head.readInt32LE(18)), height: Math.abs(head.readInt32LE(22)) };
    }

    // GIF
    if (bytesRead >= 10 && head.subarray(0, 4).toString('ascii') === 'GIF8') {
      return { width: head.readUInt16LE(6), height: head.readUInt16LE(8) };
    }

    // WEBP
    if (head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'WEBP') {
      const chunk = Buffer.alloc(30);
      const res = await fh.read(chunk, 0, 30, 12);
      const fourcc = chunk.subarray(0, 4).toString('ascii');
      if (fourcc === 'VP8 ' && res.bytesRead >= 18) {
        return { width: chunk.readUInt16LE(14) & 0x3fff, height: chunk.readUInt16LE(16) & 0x3fff };
      }
      if (fourcc === 'VP8L' && res.bytesRead >= 13) {
        const bits = chunk.readUInt32LE(9);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
      if (fourcc === 'VP8X' && res.bytesRead >= 18) {
        const w = (chunk[12] | (chunk[13] << 8) | (chunk[14] << 16)) + 1;
        const h = (chunk[15] | (chunk[16] << 8) | (chunk[17] << 16)) + 1;
        return { width: w, height: h };
      }
    }

    // JPEG
    if (head[0] === 0xff && head[1] === 0xd8) {
      let pos = 2;
      const buf = Buffer.alloc(9);
      for (let guard = 0; guard < 512; guard += 1) {
        const m = await fh.read(buf, 0, 2, pos);
        if (m.bytesRead < 2 || buf[0] !== 0xff) return null;
        pos += 2;
        const code = buf[1];
        if (code === 0xd8 || code === 0xd9 || (code >= 0xd0 && code <= 0xd7)) continue;
        const lenRes = await fh.read(buf, 0, 2, pos);
        if (lenRes.bytesRead < 2) return null;
        const segLen = buf.readUInt16BE(0);
        if (segLen < 2) return null;
        if (code >= 0xc0 && code <= 0xcf && code !== 0xc4 && code !== 0xc8 && code !== 0xcc) {
          const sof = await fh.read(buf, 0, 5, pos + 2);
          if (sof.bytesRead < 5) return null;
          return { width: buf.readUInt16BE(3), height: buf.readUInt16BE(1) };
        }
        pos += segLen;
      }
    }
  } catch {
    return null;
  } finally {
    await fh?.close().catch(() => {});
  }
  return null;
}

export function pickRecommendedSize(width, height) {
  if (!width || !height) {
    return { width: 1024, height: 1024, orientation: 'square' };
  }
  const ratio = height / width;
  if (ratio >= 1.15) return { width: 1024, height: 1536, orientation: 'portrait' };
  if (ratio <= 0.87) return { width: 1536, height: 1024, orientation: 'landscape' };
  return { width: 1024, height: 1024, orientation: 'square' };
}

// ───────────────────────────────────────────────────────────────────────────
// 3. Zero-shell fixed-script execution (execFile with shell: false)
// ───────────────────────────────────────────────────────────────────────────

export function execFileNoShell(executable, args, { timeoutMs = 120000 } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(
      executable,
      args,
      {
        shell: false,
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        env: {
          ...process.env,
          PYTHONIOENCODING: 'utf-8',
          PYTHONUTF8: '1',
        },
      },
      (err, stdout, stderr) => {
        if (err && typeof err.code !== 'number') {
          rejectPromise(err);
          return;
        }
        resolvePromise({
          exitCode: err ? Number(err.code) : 0,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
        });
      },
    );
  });
}

export async function runSandboxedTagger({
  imagePath,
  pythonPath,
  scriptPath,
  general = 0.17,
  character = 0.27,
  top = 0,
  device = 'auto',
  precision = 'bf16',
  timeoutMs = 120000,
  execFn = execFileNoShell,
}) {
  if (!pythonPath || !existsSync(pythonPath)) {
    throw new Error(`找不到 anima-tagger Python 解释器：${pythonPath}`);
  }
  if (!scriptPath || !existsSync(scriptPath)) {
    throw new Error(`找不到 pixai_tagger.py：${scriptPath}`);
  }

  const genVal = Math.max(0.05, Math.min(0.95, Number.isFinite(Number(general)) ? Number(general) : 0.17));
  const charVal = Math.max(0.05, Math.min(0.95, Number.isFinite(Number(character)) ? Number(character) : 0.27));
  const topVal = Math.max(0, Math.min(120, Math.floor(Number(top) || 0)));

  const args = [
    scriptPath,
    resolve(imagePath),
    '--general',
    String(genVal),
    '--character',
    String(charVal),
    '--device',
    String(device || 'auto'),
    '--precision',
    String(precision || 'bf16'),
    '--json',
  ];
  if (topVal > 0) {
    args.push('--top', String(topVal));
  }

  const res = await execFn(pythonPath, args, { timeoutMs });
  if (res.exitCode !== 0) {
    const detail = (res.stderr || res.stdout).trim().slice(-600);
    throw new Error(`GPU 打标失败（退出码 ${res.exitCode}）：${detail}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(res.stdout);
  } catch (err) {
    throw new Error(`打标输出不是合法 JSON：${err?.message ?? err}；前 200 字：${res.stdout.slice(0, 200)}`);
  }
  const record = Array.isArray(parsed) && parsed.length > 0 ? parsed[0] : parsed;
  if (!record || typeof record !== 'object') {
    throw new Error('打标输出结构异常');
  }
  const dims = await readImageSize(imagePath);
  const recommended = pickRecommendedSize(dims?.width, dims?.height);
  return { record, dims, recommended };
}

export async function runSandboxedAnimaValidator({
  tags,
  nl = '',
  noTokenLimit = false,
  pythonPath,
  scriptPath,
  tempDir = join(tmpdir(), 'yunxi-qq-media-tmp'),
  timeoutMs = 30000,
  execFn = execFileNoShell,
}) {
  if (!pythonPath || !existsSync(pythonPath)) {
    throw new Error(`找不到 anima-tagger Python 解释器：${pythonPath}`);
  }
  if (!scriptPath || !existsSync(scriptPath)) {
    throw new Error(`找不到 anima_validate.py：${scriptPath}`);
  }

  const cleanTags = String(tags ?? '').trim();
  const cleanNl = String(nl ?? '').trim();
  if (!cleanTags && !cleanNl) {
    throw new Error('tags 和 nl 不能同时为空');
  }

  const args = [scriptPath, '--tags', cleanTags, '--json'];
  if (noTokenLimit) args.push('--no-token-limit');

  const resolvedTempDir = String(tempDir || '').trim() || join(tmpdir(), 'yunxi-qq-media-tmp');
  let tmpNlPath = '';
  try {
    if (cleanNl) {
      if (cleanNl.includes('\n') || cleanNl.length > 1200) {
        await mkdir(resolvedTempDir, { recursive: true });
        tmpNlPath = join(resolvedTempDir, `nl-${randomBytes(6).toString('hex')}.txt`);
        await writeFile(tmpNlPath, cleanNl, 'utf8');
        args.push('--nl-file', tmpNlPath);
      } else {
        args.push('--nl', cleanNl);
      }
    }

    const res = await execFn(pythonPath, args, { timeoutMs });
    if (res.exitCode !== 0 && res.exitCode !== 1) {
      const detail = (res.stderr || res.stdout).trim().slice(-500);
      throw new Error(`Anima 校验脚本异常（退出码 ${res.exitCode}）：${detail}`);
    }

    let parsed;
    try {
      parsed = JSON.parse(res.stdout);
    } catch (err) {
      throw new Error(`校验器输出无法解析：${err?.message ?? err}；${res.stdout.slice(0, 300)}`);
    }
    return { ok: res.exitCode === 0, result: parsed };
  } finally {
    if (tmpNlPath) {
      await unlink(tmpNlPath).catch(() => {});
    }
  }
}

export async function checkTaggerHealth({
  pythonPath,
  taggerScriptPath,
  validatorScriptPath,
  timeoutMs = 5000,
  execFn = execFileNoShell,
}) {
  const pythonExists = Boolean(pythonPath && existsSync(pythonPath));
  const taggerScriptExists = Boolean(taggerScriptPath && existsSync(taggerScriptPath));
  const validatorScriptExists = Boolean(validatorScriptPath && existsSync(validatorScriptPath));

  let pythonVersion = null;
  let error = null;

  if (pythonExists) {
    try {
      const res = await execFn(pythonPath, ['--version'], { timeoutMs });
      if (res.exitCode === 0) {
        const raw = (res.stdout || res.stderr).trim();
        pythonVersion = raw.replace(/^Python\s+/i, '') || raw;
      } else {
        error = `Python --version exited with code ${res.exitCode}`;
      }
    } catch (err) {
      error = String(err?.message ?? err);
    }
  } else {
    error = 'Python 解释器路径不存在';
  }

  if (!error && !taggerScriptExists) {
    error = 'pixai_tagger.py 不存在';
  } else if (!error && !validatorScriptExists) {
    error = 'anima_validate.py 不存在';
  }

  return {
    ok: pythonExists && taggerScriptExists && validatorScriptExists && !error,
    pythonExists,
    pythonVersion,
    taggerScriptExists,
    validatorScriptExists,
    error,
  };
}
