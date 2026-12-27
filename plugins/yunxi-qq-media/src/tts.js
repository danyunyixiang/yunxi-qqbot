import { mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { join } from 'node:path';
import tls from 'node:tls';
import { pruneCacheDir } from './atomic-fs.js';
import {
  compactDateStamp,
  dateStamp,
  resolvePeerCacheTarget,
  safeSlug,
  timeStamp,
} from './media-utils.js';
import {
  buildVoiceCatalogHint,
  describeDefaultVoice,
  resolveFishApiKey,
  resolveFishVoice,
} from './tts-voices.js';
import { normalizeWavLoudness } from './tts-wav.js';

export const FISH_ALLOWED_HOST = 'api.fish.audio';
export const FISH_TTS_URL = `https://${FISH_ALLOWED_HOST}/v1/tts`;
const AUDIO_EXTS = new Set(['.wav', '.mp3', '.opus']);

export {
  buildVoiceCatalogHint,
  compactDateStamp,
  dateStamp,
  describeDefaultVoice,
  normalizeWavLoudness,
  resolveFishApiKey,
  resolveFishVoice,
  resolvePeerCacheTarget,
  safeSlug,
  timeStamp,
};

function defaultSleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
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
