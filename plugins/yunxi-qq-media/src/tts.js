import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { join } from 'node:path';
import tls from 'node:tls';
import { pruneCacheDir } from './atomic-fs.js';
import { resolveSessionPeerDirName } from './stickers.js';

export const FISH_ALLOWED_HOST = 'api.fish.audio';
export const FISH_TTS_URL = `https://${FISH_ALLOWED_HOST}/v1/tts`;
const AUDIO_EXTS = new Set(['.wav', '.mp3', '.opus']);
const SAFE_PEER_DIR_RE = /^(?:私聊|群)_[^\\/]+$/;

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
  const safePeer = SAFE_PEER_DIR_RE.test(rawPeer) ? rawPeer : '';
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

export function safeSlug(text, maxLen = 18) {
  const cleaned = String(text ?? '')
    .replace(/\[[^\]]{1,24}\]/g, '')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, '')
    .replace(/\s+/g, '_')
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, maxLen);
  return cleaned || randomBytes(3).toString('hex');
}

function defaultSleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Pure Node.js zero-dependency WAV loudness normalization (Gated-RMS + tanh soft limiter).
 * Processes standard 16-bit PCM WAV; non-standard or silent audio safely returned unchanged.
 */
export function normalizeWavLoudness(wavBuf, targetRmsDb = -17) {
  try {
    if (!Buffer.isBuffer(wavBuf) || wavBuf.length < 44) {
      return { buf: wavBuf, applied: false, reason: 'too-small' };
    }
    if (
      wavBuf.subarray(0, 4).toString('ascii') !== 'RIFF' ||
      wavBuf.subarray(8, 12).toString('ascii') !== 'WAVE'
    ) {
      return { buf: wavBuf, applied: false, reason: 'not-wav' };
    }

    let offset = 12;
    let audioFormat = 0;
    let numChannels = 1;
    let sampleRate = 24000;
    let bitsPerSample = 0;
    let dataOffset = -1;
    let dataSize = 0;

    while (offset + 8 <= wavBuf.length) {
      const chunkId = wavBuf.subarray(offset, offset + 4).toString('ascii');
      const chunkSize = wavBuf.readUInt32LE(offset + 4);
      const bodyStart = offset + 8;
      if (chunkId === 'fmt ' && bodyStart + 16 <= wavBuf.length) {
        audioFormat = wavBuf.readUInt16LE(bodyStart);
        numChannels = wavBuf.readUInt16LE(bodyStart + 2);
        sampleRate = wavBuf.readUInt32LE(bodyStart + 4);
        bitsPerSample = wavBuf.readUInt16LE(bodyStart + 14);
      } else if (chunkId === 'data') {
        dataOffset = bodyStart;
        dataSize = Math.min(chunkSize, wavBuf.length - bodyStart);
        if (chunkSize === 0xffffffff || dataSize <= 0) {
          dataSize = wavBuf.length - bodyStart;
        }
        break;
      }
      offset = bodyStart + chunkSize + (chunkSize % 2);
    }

    if (audioFormat !== 1 || bitsPerSample !== 16 || dataOffset < 0 || dataSize < 64) {
      return { buf: wavBuf, applied: false, reason: `unsupported-fmt(${audioFormat}/${bitsPerSample})` };
    }

    const sampleCount = Math.floor(dataSize / 2);
    if (sampleCount < 160) {
      return { buf: wavBuf, applied: false, reason: 'too-short' };
    }

    const winSamples = Math.max(160, Math.floor(sampleRate * numChannels * 0.05));
    const frameEnergies = [];
    let globalSumSq = 0;

    for (let i = 0; i < sampleCount; i += winSamples) {
      const end = Math.min(sampleCount, i + winSamples);
      let sumSq = 0;
      for (let j = i; j < end; j += 1) {
        const s = wavBuf.readInt16LE(dataOffset + j * 2) / 32768;
        sumSq += s * s;
      }
      const meanSq = sumSq / (end - i);
      globalSumSq += sumSq;
      frameEnergies.push(meanSq);
    }

    const globalRms = Math.sqrt(globalSumSq / sampleCount);
    if (globalRms < 1e-5) {
      return { buf: wavBuf, applied: false, reason: 'silent' };
    }

    const absGateSq = Math.pow(10, -48 / 10);
    const relGateSq = (globalSumSq / sampleCount) * Math.pow(10, -18 / 10);
    const gateSq = Math.max(absGateSq, relGateSq);

    let activeSumSq = 0;
    let activeFrames = 0;
    for (const e of frameEnergies) {
      if (e >= gateSq) {
        activeSumSq += e;
        activeFrames += 1;
      }
    }
    const activeRms = activeFrames > 0 ? Math.sqrt(activeSumSq / activeFrames) : globalRms;
    const beforeDb = 20 * Math.log10(Math.max(activeRms, 1e-6));

    const clampedTarget = Math.min(-10, Math.max(-28, Number(targetRmsDb) || -17));
    const rawGainDb = clampedTarget - beforeDb;
    const appliedGainDb = Math.min(18, Math.max(-18, rawGainDb));
    const linearGain = Math.pow(10, appliedGainDb / 20);

    const out = Buffer.from(wavBuf);
    out.writeUInt32LE(Math.max(0, out.length - 8), 4);
    out.writeUInt32LE(dataSize, dataOffset - 4);
    const knee = 0.85;
    const ceiling = 0.96;
    const headroom = ceiling - knee;

    let afterActiveSumSq = 0;
    let peakAfter = 0;
    for (let i = 0; i < sampleCount; i += 1) {
      let x = (wavBuf.readInt16LE(dataOffset + i * 2) / 32768) * linearGain;
      const ax = Math.abs(x);
      if (ax > knee) {
        const compressed = knee + headroom * Math.tanh((ax - knee) / headroom);
        x = x >= 0 ? compressed : -compressed;
      }
      if (Math.abs(x) > peakAfter) peakAfter = Math.abs(x);
      const pcm = Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
      out.writeInt16LE(pcm, dataOffset + i * 2);
    }

    let afterFrames = 0;
    for (let i = 0; i < sampleCount; i += winSamples) {
      const end = Math.min(sampleCount, i + winSamples);
      let sumSq = 0;
      for (let j = i; j < end; j += 1) {
        const s = out.readInt16LE(dataOffset + j * 2) / 32768;
        sumSq += s * s;
      }
      const meanSq = sumSq / (end - i);
      if (meanSq >= absGateSq) {
        afterActiveSumSq += meanSq;
        afterFrames += 1;
      }
    }
    const afterDb =
      afterFrames > 0
        ? 20 * Math.log10(Math.max(Math.sqrt(afterActiveSumSq / afterFrames), 1e-6))
        : clampedTarget;

    return {
      buf: out,
      applied: true,
      beforeDb: Number(beforeDb.toFixed(1)),
      afterDb: Number(afterDb.toFixed(1)),
      gainDb: Number(appliedGainDb.toFixed(1)),
      peakAfter: Number(peakAfter.toFixed(3)),
    };
  } catch (err) {
    return { buf: wavBuf, applied: false, reason: String(err?.message ?? err) };
  }
}

/**
 * Strictly resolve Fish Audio API key from DSH credentials service or process.env[fishApiKeyEnv].
 * NEVER reads plaintext fishApiKey from config or overrides.
 */
export async function resolveFishApiKey(ctx, rt) {
  const envName = String(rt?.fishApiKeyEnv || 'FISH_AUDIO_API_KEY').trim();
  if (!envName) return '';

  const credentials = ctx?.reflect?.get?.('credentials') ?? ctx?.get?.('credentials');
  if (credentials && typeof credentials.resolve === 'function') {
    try {
      const resolved = await credentials.resolve(envName);
      if (resolved?.value) return String(resolved.value).trim();
    } catch {
      // Fall through to process.env
    }
  }
  const fromEnv = String(process.env[envName] ?? '').trim();
  return fromEnv;
}

export function describeDefaultVoice(defaultVoiceId, presets) {
  if (!defaultVoiceId) return 'Fish 默认声线';
  const hit = presets.find((p) => p.referenceId === defaultVoiceId);
  return hit ? hit.name : `主默认音色(${defaultVoiceId.slice(0, 8)})`;
}

export function buildVoiceCatalogHint(defaultVoiceId, presets) {
  const defaultName = describeDefaultVoice(defaultVoiceId, presets);
  if (!Array.isArray(presets) || presets.length === 0) {
    return defaultVoiceId
      ? `当前已配置主默认音色（id:${defaultVoiceId.slice(0, 8)}），未配置额外预设，留空 voice 即可使用。`
      : '当前未配置预设音色，留空 voice 将使用 Fish 默认声线。';
  }
  const items = presets.map((p) => {
    const tag = p.referenceId === defaultVoiceId ? '【主默认】' : '【辅助】';
    return `${p.name}${tag}${p.style ? `：${p.style}` : ''}`;
  });
  return `当前可用音色清单（默认留空走「${defaultName}」）：${items.join('；')}。`;
}

export function resolveFishVoice({ requestedVoice, defaultVoiceId, presets }) {
  const list = Array.isArray(presets) ? presets : [];
  const voiceQuery = String(requestedVoice ?? '').trim();

  if (!voiceQuery) {
    if (defaultVoiceId) {
      const defMatch = list.find((p) => p.referenceId === defaultVoiceId);
      return {
        referenceId: defaultVoiceId,
        label: defMatch ? `${defMatch.name}（主默认）` : '主默认音色',
        isDefault: true,
        volumeDb: defMatch?.volumeDb ?? 0,
      };
    }
    return { referenceId: '', label: 'Fish 默认声线', isDefault: true, volumeDb: 0 };
  }

  const lower = voiceQuery.toLowerCase();

  const exact = list.find((p) => p.name.toLowerCase() === lower);
  if (exact) {
    const isDef = Boolean(defaultVoiceId && exact.referenceId === defaultVoiceId);
    return {
      referenceId: exact.referenceId,
      label: isDef ? `${exact.name}（主默认）` : `${exact.name}（已切换）`,
      isDefault: isDef,
      volumeDb: exact.volumeDb ?? 0,
    };
  }

  const subMatches = list.filter(
    (p) => p.name.toLowerCase().includes(lower) || lower.includes(p.name.toLowerCase()),
  );
  if (subMatches.length === 1) {
    const picked = subMatches[0];
    const isDef = Boolean(defaultVoiceId && picked.referenceId === defaultVoiceId);
    return {
      referenceId: picked.referenceId,
      label: isDef ? `${picked.name}（主默认）` : `${picked.name}（已切换）`,
      isDefault: isDef,
      volumeDb: picked.volumeDb ?? 0,
    };
  }

  if (/^[a-f0-9]{24,64}$/i.test(voiceQuery)) {
    const isDef = Boolean(defaultVoiceId && voiceQuery.toLowerCase() === defaultVoiceId.toLowerCase());
    return {
      referenceId: voiceQuery,
      label: isDef ? `主默认(id:${voiceQuery.slice(0, 8)})` : `自定义音色(id:${voiceQuery.slice(0, 8)})`,
      isDefault: isDef,
      volumeDb: 0,
    };
  }

  const availableNames = list.map((p) => p.name);
  const hint =
    availableNames.length > 0
      ? `当前可用预设音色：${availableNames.join('、')}（或留空 voice 默认使用「${describeDefaultVoice(defaultVoiceId, list)}」）。`
      : `当前未配置命名预设，请留空 voice 以使用默认音色（${describeDefaultVoice(defaultVoiceId, list)}）。`;
  throw new Error(`qq_tts_speak: 未找到名为 "${voiceQuery}" 的音色。${hint}请改用上述准确名称重试。`);
}

/**
 * Locked HTTPS POST to https://api.fish.audio with optional loopback HTTP CONNECT proxy.
 */
export async function postFishApi({ url, headers, bodyBuf, proxy, timeoutMs, fetchFn = fetch }) {
  const target = new URL(url);
  if (target.protocol !== 'https:' || target.hostname.toLowerCase() !== FISH_ALLOWED_HOST) {
    throw new Error(`安全拦截：仅允许访问 https://${FISH_ALLOWED_HOST}`);
  }

  if (!proxy) {
    const res = await fetchFn(url, {
      method: 'POST',
      headers,
      body: bodyBuf,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const retryAfter = res.headers?.get?.('retry-after') || '';
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, retryAfter, body: buf };
  }

  return await new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    let rawSocket = null;
    let tlsSocket = null;
    let connectReq = null;
    let httpsReq = null;

    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { tlsSocket?.destroy(); } catch {}
      try { rawSocket?.destroy(); } catch {}
      if (err) {
        try { httpsReq?.destroy(); } catch {}
        try { connectReq?.destroy(); } catch {}
        rejectPromise(err);
      } else {
        resolvePromise(result);
      }
    };

    const timer = setTimeout(() => {
      finish(new Error(`通过本地代理 ${proxy.origin} 请求 Fish Audio 超时（${Math.round(timeoutMs / 1000)}s）`));
    }, timeoutMs);

    const targetHost = target.hostname;
    const targetPort = Number(target.port || 443);

    connectReq = http.request({
      host: proxy.host,
      port: proxy.port,
      method: 'CONNECT',
      path: `${targetHost}:${targetPort}`,
      headers: {
        Host: `${targetHost}:${targetPort}`,
        'Proxy-Connection': 'keep-alive',
      },
    });

    connectReq.on('connect', (proxyRes, socket, head) => {
      rawSocket = socket;
      if (proxyRes.statusCode !== 200) {
        finish(new Error(`本地代理 ${proxy.origin} CONNECT 失败 (HTTP ${proxyRes.statusCode})`));
        return;
      }

      if (head && head.length > 0) {
        socket.unshift(head);
      }

      tlsSocket = tls.connect({
        socket,
        servername: targetHost,
      });

      tlsSocket.once('error', (err) => {
        finish(new Error(`Fish Audio TLS 握手失败: ${err?.message ?? err}`));
      });

      httpsReq = https.request(
        {
          host: targetHost,
          port: targetPort,
          path: `${target.pathname}${target.search}`,
          method: 'POST',
          agent: false,
          createConnection: () => tlsSocket,
          headers: {
            ...headers,
            Host: targetHost,
            'Content-Length': String(bodyBuf.length),
            Connection: 'close',
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => {
            const retryAfter = String(res.headers['retry-after'] ?? '');
            finish(null, {
              status: res.statusCode ?? 0,
              retryAfter,
              body: Buffer.concat(chunks),
            });
          });
          res.on('error', (err) => finish(err));
        },
      );

      httpsReq.on('error', (err) => {
        finish(new Error(`Fish Audio 请求异常: ${err?.message ?? err}`));
      });

      httpsReq.write(bodyBuf);
      httpsReq.end();
    });

    connectReq.on('error', (err) => {
      finish(new Error(`无法连接本地代理 ${proxy.origin}（请确认代理软件已启动且端口正确）: ${err?.message ?? err}`));
    });

    connectReq.end();
  });
}

export async function synthesizeWithFish(
  ctx,
  rt,
  { text, voice, speed },
  { fishTransport = postFishApi, sleepFn = defaultSleep, fetchFn = fetch, logger = null } = {},
) {
  const fishApiKey = await resolveFishApiKey(ctx, rt);
  if (!fishApiKey) {
    throw new Error(
      `Fish Audio API Key 尚未配置。请打开「设置 → QQ 富媒体」凭据面板配置，或在 DSH 凭据库写入 ${rt.fishApiKeyEnv || 'FISH_AUDIO_API_KEY'}。`,
    );
  }

  const picked = resolveFishVoice({
    requestedVoice: voice,
    defaultVoiceId: rt.fishDefaultVoiceId,
    presets: rt.fishVoices,
  });

  const shouldLocalNorm = rt.autoNormalizeVolume && rt.fishFormat === 'wav';
  const payload = {
    text,
    format: rt.fishFormat,
    prosody: {
      speed,
      volume: shouldLocalNorm ? 0 : picked.volumeDb,
    },
  };
  if (picked.referenceId) {
    payload.reference_id = picked.referenceId;
  }

  const bodyBuf = Buffer.from(JSON.stringify(payload), 'utf8');
  const headers = {
    Authorization: `Bearer ${fishApiKey}`,
    'Content-Type': 'application/json',
    model: rt.fishModel,
    Accept: '*/*',
  };

  let lastErr = null;
  for (let attempt = 0; attempt <= rt.fishMaxRetries; attempt += 1) {
    try {
      const res = await fishTransport({
        url: FISH_TTS_URL,
        headers,
        bodyBuf,
        proxy: rt.fishProxy,
        timeoutMs: rt.fishTimeoutMs,
        fetchFn,
      });

      if (res.status >= 200 && res.status < 300) {
        if (!res.body || res.body.length < 128) {
          throw new Error('Fish Audio 返回的音频数据为空或异常过短');
        }
        let audioBuf = Buffer.isBuffer(res.body) ? res.body : Buffer.from(res.body);
        let normNote = '';
        if (shouldLocalNorm) {
          const targetDb = rt.targetLoudnessDb + (picked.volumeDb || 0);
          const norm = normalizeWavLoudness(audioBuf, targetDb);
          if (norm.applied) {
            audioBuf = norm.buf;
            normNote = `, 响度 ${norm.beforeDb}→${norm.afterDb}dBFS (${norm.gainDb >= 0 ? '+' : ''}${norm.gainDb}dB)`;
          }
        }
        const idTag = picked.referenceId ? `id:${picked.referenceId.slice(0, 8)}, ` : '';
        return {
          audioBuf,
          ext: `.${rt.fishFormat}`,
          voiceSummary: `${picked.label}（${idTag}Fish ${rt.fishModel}${normNote}）`,
          isDefault: picked.isDefault,
        };
      }

      const detail = Buffer.from(res.body || '').toString('utf8').slice(0, 300);

      if (res.status === 401 || res.status === 403) {
        throw new Error(`Fish Audio 认证失败 (HTTP ${res.status})，请检查凭据是否有效：${detail}`);
      }
      if (res.status === 400 || res.status === 404 || res.status === 422) {
        throw new Error(
          `Fish Audio 请求参数无效 (HTTP ${res.status})，请检查 model（${rt.fishModel}）或 reference_id 是否正确：${detail}`,
        );
      }

      const retryable = res.status === 429 || res.status >= 500;
      lastErr = new Error(
        res.status === 429
          ? `Fish Audio 触发限流 (HTTP 429)：${detail}`
          : `Fish Audio 服务暂不可用 (HTTP ${res.status})：${detail}`,
      );
      if (!retryable || attempt >= rt.fishMaxRetries) {
        throw lastErr;
      }

      const retryAfterSec = Number(res.retryAfter);
      const backoffMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0 && retryAfterSec <= 15
          ? retryAfterSec * 1000
          : Math.round((attempt === 0 ? 1500 : 3500) + Math.random() * 600);
      logger?.warn?.(
        `[yunxi-qq-media] Fish Audio HTTP ${res.status}, retrying (${attempt + 1}/${rt.fishMaxRetries}) after ${backoffMs}ms...`,
      );
      await sleepFn(backoffMs);
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message ?? err);
      if (/认证失败|请求参数无效|尚未配置|安全拦截|未找到名为/.test(msg) || attempt >= rt.fishMaxRetries) {
        throw err;
      }
      const backoffMs = Math.round((attempt === 0 ? 1500 : 3500) + Math.random() * 500);
      logger?.warn?.(
        `[yunxi-qq-media] Fish Audio request error (${msg}), retrying (${attempt + 1}/${rt.fishMaxRetries}) after ${backoffMs}ms...`,
      );
      await sleepFn(backoffMs);
    }
  }

  throw lastErr ?? new Error('Fish Audio 语音合成失败');
}

export async function synthesizeWithLocal(rt, { text, instructions, speed }, { fetchFn = fetch } = {}) {
  let inst = String(instructions ?? '').trim() || rt.localTtsDefaultInstructions;
  if (!/女|少女|御姐|萝莉|female|woman|girl/i.test(inst)) {
    inst = `年轻女性声音，${inst}`;
  }

  const endpoint = `${rt.localTtsOrigin}/v1/audio/speech`;
  let res;
  try {
    res = await fetchFn(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: rt.localTtsModel,
        input: text,
        instructions: inst,
        response_format: 'wav',
        stream_format: 'audio',
        speed,
      }),
      signal: AbortSignal.timeout(rt.localTtsTimeoutMs),
    });
  } catch (err) {
    throw new Error(
      `本机 Qwen-TTS 服务（${rt.localTtsOrigin}）请求超时或未就绪（当前超时上限 ${Math.round(rt.localTtsTimeoutMs / 1000)} 秒；错误：${err?.message ?? err}）。请直接用 qq_send 告知用户语音生成超时或本地语音服务未启动。`,
    );
  }

  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`Qwen-TTS 合成失败 (HTTP ${res.status}): ${detail}`);
  }

  let audioBuf = Buffer.from(await res.arrayBuffer());
  if (audioBuf.length < 128) {
    throw new Error('Qwen-TTS 返回音频为空');
  }

  let normNote = '';
  if (rt.autoNormalizeVolume) {
    const norm = normalizeWavLoudness(audioBuf, rt.targetLoudnessDb);
    if (norm.applied) {
      audioBuf = norm.buf;
      normNote = `，响度 ${norm.beforeDb}→${norm.afterDb}dBFS`;
    }
  }

  return {
    audioBuf,
    ext: '.wav',
    voiceSummary: `${inst}（本机 Qwen3-TTS${normNote}）`,
    isDefault: true,
  };
}

export async function executeTtsSpeak(ctx, rt, args, deps = {}) {
  const text = String(args?.text ?? '').trim();
  if (!text) throw new Error('qq_tts_speak: text 不能为空');
  if (text.length > 400) {
    throw new Error('qq_tts_speak: 单条语音文本请控制在 400 字以内');
  }
  const rawSpeed = Number(args?.speed ?? 1.0);
  const speed = Number.isFinite(rawSpeed) ? Math.min(1.4, Math.max(0.7, rawSpeed)) : 1.0;

  const result =
    rt.ttsBackend === 'fish'
      ? await synthesizeWithFish(ctx, rt, { text, voice: args?.voice, speed }, deps)
      : await synthesizeWithLocal(rt, { text, instructions: args?.instructions, speed }, deps);

  const now = deps.now ?? new Date();
  const { targetDir, limit } = resolvePeerCacheTarget(rt.ttsOutputDir, {
    peerDir: deps.peerDir,
    exec: deps.exec,
    yunxiQq: deps.yunxiQq,
    privateLimit: rt.maxPrivateTtsCacheFiles,
    groupLimit: rt.maxGroupTtsCacheFiles,
    fallbackLimit: rt.maxTtsCacheFiles,
  });
  await mkdir(targetDir, { recursive: true });
  const fileName = `${compactDateStamp(now)}-${timeStamp(now)}-${safeSlug(text, 14)}${result.ext}`;
  const filePath = join(targetDir, fileName);
  await writeFile(filePath, result.audioBuf);
  await pruneCacheDir(targetDir, limit, AUDIO_EXTS);

  const switchTag = result.isDefault ? '' : ' [非默认音色，请顺口向对方说明]';
  return `语音已就绪：${filePath}（${result.voiceSummary}）${switchTag}`;
}
