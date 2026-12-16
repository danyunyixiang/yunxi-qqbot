import {
  MEDIA_OVERRIDE_WHITELIST,
  extractEffectiveWhitelisted,
  isAllowedFishCredentialEnv,
  saveOverridesAtomic,
  validateOverridePatch,
} from './config.js';
import { checkTaggerHealth } from './prompt-tools.js';
import { healHashStickers, listStickers } from './stickers.js';

export const MAX_BODY_BYTES = 1024 * 1024; // 1 MiB strict write body limit

const WRITE_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);

export function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(payload);
}

/**
 * Strict same-origin check for all write routes (POST/PUT/DELETE/PATCH).
 * Enforces Origin vs Host and Sec-Fetch-Site === 'same-origin'; fail-closed when
 * no origin proof (Origin / Referer / Sec-Fetch-Site) is provided on write requests.
 */
export function checkSameOrigin(req) {
  const headers = req?.headers ?? {};
  const host = typeof headers.host === 'string' ? headers.host.trim().toLowerCase() : '';
  const origin = typeof headers.origin === 'string' ? headers.origin.trim() : '';
  const referer = typeof headers.referer === 'string' ? headers.referer.trim() : '';
  const secFetchSite =
    typeof headers['sec-fetch-site'] === 'string' ? headers['sec-fetch-site'].trim().toLowerCase() : '';

  if (secFetchSite && secFetchSite !== 'same-origin') {
    return false;
  }

  if (!host) {
    return false;
  }

  if (origin) {
    const lowOrigin = origin.toLowerCase();
    return lowOrigin === `http://${host}` || lowOrigin === `https://${host}`;
  }

  if (referer) {
    try {
      const refUrl = new URL(referer);
      if (refUrl.protocol !== 'http:' && refUrl.protocol !== 'https:') return false;
      return refUrl.host.toLowerCase() === host;
    } catch {
      return false;
    }
  }

  if (secFetchSite === 'same-origin') {
    return true;
  }

  // Fail-closed when write request supplies neither Origin, Referer, nor Sec-Fetch-Site
  return false;
}

/**
 * Read and parse JSON request body while strictly enforcing maxBytes (default 1 MiB).
 */
export async function readJsonBodyLimited(req, maxBytes = MAX_BODY_BYTES) {
  const declared = req?.headers?.['content-length'];
  if (declared !== undefined && declared !== '') {
    const declaredNum = Number(declared);
    if (Number.isFinite(declaredNum) && declaredNum > maxBytes) {
      const err = new Error(`请求体超过上限（最大 ${maxBytes} 字节）`);
      err.statusCode = 413;
      throw err;
    }
  }

  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) {
      const err = new Error(`请求体超过上限（最大 ${maxBytes} 字节）`);
      err.statusCode = 413;
      throw err;
    }
    chunks.push(buf);
  }

  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error('请求体不是合法 JSON');
    err.statusCode = 400;
    throw err;
  }
}

export function maskSecretFallback(secret) {
  const s = String(secret ?? '');
  if (!s) return null;
  if (s.length <= 6) return '••••••';
  return `${s.slice(0, 3)}••••${s.slice(-4)}`;
}

async function describeFishCredential(ctx, envName) {
  const credentials = ctx?.reflect?.get?.('credentials') ?? ctx?.get?.('credentials');
  if (credentials && typeof credentials.describe === 'function') {
    const desc = await credentials.describe(envName);
    return {
      envName,
      configured: Boolean(desc?.configured),
      source: desc?.source ?? null,
      writable: desc?.writable !== false,
      masked: desc?.masked ?? null,
    };
  }
  const envVal = String(process.env[envName] ?? '').trim();
  return {
    envName,
    configured: Boolean(envVal),
    source: envVal ? 'env' : null,
    writable: false,
    masked: envVal ? maskSecretFallback(envVal) : null,
  };
}

/**
 * Unwrap POST /overrides payload:
 * - Accepts flat object `{ ttsBackend: 'fish', ... }`
 * - Or `{ overrides: { ... } }` ONLY when `overrides` is the sole key (so sibling forbidden keys are never hidden)
 */
function extractOverridesPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return body;
  }
  const keys = Object.keys(body);
  if (
    keys.length === 1 &&
    keys[0] === 'overrides' &&
    body.overrides &&
    typeof body.overrides === 'object' &&
    !Array.isArray(body.overrides)
  ) {
    return body.overrides;
  }
  return body;
}

/**
 * Mount all /api/yunxi-qq-media/* routes onto DSH official webServer service.
 * - Uses ctx.inject(['webServer'], (webCtx) => { webCtx.effect(() => { ... return dispose; }); })
 * - Effect callback returns ONLY disposer function, NEVER boolean.
 * - NO extra port, NO wildcard CORS headers.
 */
export function mountHttpConsole(ctx, controller) {
  const fetchFn = controller.deps?.fetchFn ?? fetch;
  const execFn = controller.deps?.execFn;

  function guardRequest(req, res, allowedMethods) {
    // 1. Always enforce DSH connection fence (cookie + Host/Origin admission) FIRST on every route
    const conn = ctx?.reflect?.get?.('connection') ?? ctx?.get?.('connection');
    const rejection = conn?.requestRejection?.(req);
    if (rejection !== undefined && rejection !== null && rejection !== false) {
      const status = typeof rejection === 'number' ? rejection : Number(rejection?.status) || 403;
      sendJson(res, status, {
        ok: false,
        error: status === 401 ? 'unauthorized' : 'forbidden',
      });
      return false;
    }

    // 2. Method allowlist
    const method = String(req?.method ?? 'GET').toUpperCase();
    if (!allowedMethods.includes(method)) {
      sendJson(res, 405, { ok: false, error: `method not allowed: ${method}` });
      return false;
    }

    // 3. Strict same-origin guard on EVERY write route
    if (WRITE_METHODS.has(method) && !checkSameOrigin(req)) {
      sendJson(res, 403, { ok: false, error: 'cross-origin write request rejected' });
      return false;
    }

    return true;
  }

  async function parseWriteBody(req, res) {
    try {
      return await readJsonBodyLimited(req, MAX_BODY_BYTES);
    } catch (err) {
      const status = err?.statusCode === 413 ? 413 : 400;
      sendJson(res, status, { ok: false, error: err?.message ?? 'invalid request body' });
      return null;
    }
  }

  const routes = [
    // 1. GET/POST /api/yunxi-qq-media/overrides
    {
      kind: 'exact',
      path: '/api/yunxi-qq-media/overrides',
      handler: async (req, res) => {
        if (!guardRequest(req, res, ['GET', 'POST'])) return;
        const method = String(req.method || 'GET').toUpperCase();

        if (method === 'GET') {
          const rt = controller.getRuntime();
          const qq = controller.getYunxiQq();
          sendJson(res, 200, {
            ok: true,
            overridesPath: rt.overridesPath,
            whitelist: [...MEDIA_OVERRIDE_WHITELIST],
            overrides: controller.getOverrides(),
            effective: extractEffectiveWhitelisted(rt),
            readonlyInfo: {
              comfyBaseUrl: rt.comfyBaseUrl,
              localTtsBaseUrl: rt.localTtsBaseUrl,
              localTtsModel: rt.localTtsModel,
              ttsOutputDir: rt.ttsOutputDir,
              generatedImageDir: rt.generatedImageDir,
              stickerWorkspaceDir: rt.stickerWorkspaceDir,
              yunxiQqConnected: Boolean(qq && (typeof qq.isConnected !== 'function' || qq.isConnected())),
            },
          });
          return;
        }

        const rawBody = await parseWriteBody(req, res);
        if (rawBody === null) return;

        const patch = extractOverridesPayload(rawBody);
        let validated;
        try {
          validated = validateOverridePatch(patch, controller.getOverrides());
        } catch (err) {
          sendJson(res, err?.statusCode || 400, {
            ok: false,
            error: err?.message ?? 'invalid overrides',
            rejectedKeys: err?.rejectedKeys ?? [],
            forbiddenKeys: err?.forbiddenKeys ?? [],
          });
          return;
        }

        try {
          const rtBefore = controller.getRuntime();
          const persisted = await saveOverridesAtomic(rtBefore.overridesPath, validated.overrides);
          controller.setOverrides(persisted);
          // Explicitly call reregisterTools() so voice catalog / backend refreshes immediately in AI tool descriptions
          const reregisterCount = controller.reregisterTools();
          const rtAfter = controller.getRuntime();

          sendJson(res, 200, {
            ok: true,
            savedKeys: validated.savedKeys,
            toolsReregistered: true,
            reregisterCount,
            overrides: persisted,
            effective: extractEffectiveWhitelisted(rtAfter),
          });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err?.message ?? String(err) });
        }
      },
    },

    // 2. GET/POST /api/yunxi-qq-media/credential
    {
      kind: 'exact',
      path: '/api/yunxi-qq-media/credential',
      handler: async (req, res) => {
        if (!guardRequest(req, res, ['GET', 'POST'])) return;
        const method = String(req.method || 'GET').toUpperCase();
        const rt = controller.getRuntime();

        if (method === 'GET') {
          const url = new URL(req.url ?? '/api/yunxi-qq-media/credential', 'http://127.0.0.1');
          const requestedEnv = String(url.searchParams.get('envName') ?? '').trim() || rt.fishApiKeyEnv;
          if (!isAllowedFishCredentialEnv(requestedEnv, rt.coldFishApiKeyEnv)) {
            sendJson(res, 400, {
              ok: false,
              error: `不允许访问凭据名 "${requestedEnv}"（仅允许冷配置 fishApiKeyEnv 或匹配 ^FISH_[A-Z0-9_]+$）`,
            });
            return;
          }
          try {
            const desc = await describeFishCredential(ctx, requestedEnv);
            sendJson(res, 200, { ok: true, ...desc });
          } catch (err) {
            sendJson(res, 500, { ok: false, error: err?.message ?? String(err) });
          }
          return;
        }

        const body = await parseWriteBody(req, res);
        if (body === null) return;

        const envName = String(body?.envName ?? '').trim() || rt.fishApiKeyEnv;
        if (!isAllowedFishCredentialEnv(envName, rt.coldFishApiKeyEnv)) {
          sendJson(res, 400, {
            ok: false,
            error: `不允许修改凭据名 "${envName}"（仅允许冷配置 fishApiKeyEnv 或匹配 ^FISH_[A-Z0-9_]+$）`,
          });
          return;
        }

        const credentials = ctx?.reflect?.get?.('credentials') ?? ctx?.get?.('credentials');
        if (!credentials || typeof credentials.set !== 'function' || typeof credentials.unset !== 'function') {
          sendJson(res, 503, { ok: false, error: 'DSH credentials 服务不可用，无法写入凭据库' });
          return;
        }

        const wantsClear =
          body?.clear === true ||
          body?.value === '' ||
          body?.value === null;

        try {
          let action;
          if (wantsClear) {
            await credentials.unset(envName);
            action = 'unset';
          } else {
            const secretVal = typeof body?.value === 'string' ? body.value.trim() : '';
            if (!secretVal) {
              sendJson(res, 400, { ok: false, error: '请提供非空 value，或传 clear: true 以清除凭据' });
              return;
            }
            await credentials.set(envName, secretVal);
            action = 'set';
          }
          const desc = await describeFishCredential(ctx, envName);
          sendJson(res, 200, { ok: true, action, ...desc });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err?.message ?? String(err) });
        }
      },
    },

    // 3. GET /api/yunxi-qq-media/stickers
    {
      kind: 'exact',
      path: '/api/yunxi-qq-media/stickers',
      handler: async (req, res) => {
        if (!guardRequest(req, res, ['GET'])) return;
        const rt = controller.getRuntime();
        const url = new URL(req.url ?? '/api/yunxi-qq-media/stickers', 'http://127.0.0.1');
        const query = url.searchParams.get('q') ?? '';
        const tag = url.searchParams.get('tag') ?? '';
        try {
          const data = await listStickers(rt.stickerWorkspaceDir, { query, tag });
          sendJson(res, 200, { ok: true, ...data });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err?.message ?? String(err) });
        }
      },
    },

    // 4. POST /api/yunxi-qq-media/stickers/heal
    {
      kind: 'exact',
      path: '/api/yunxi-qq-media/stickers/heal',
      handler: async (req, res) => {
        if (!guardRequest(req, res, ['POST'])) return;
        const body = await parseWriteBody(req, res);
        if (body === null) return;
        const rt = controller.getRuntime();
        try {
          const result = await healHashStickers(rt.stickerWorkspaceDir, controller.logger);
          sendJson(res, 200, { ok: true, ...result });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err?.message ?? String(err) });
        }
      },
    },

    // 5. POST /api/yunxi-qq-media/health
    {
      kind: 'exact',
      path: '/api/yunxi-qq-media/health',
      handler: async (req, res) => {
        if (!guardRequest(req, res, ['POST'])) return;
        const body = await parseWriteBody(req, res);
        if (body === null) return;

        const rt = controller.getRuntime();
        const startedComfy = Date.now();
        let comfyHealth;
        try {
          const comfyRes = await fetchFn(`${rt.comfyOrigin}/system_stats`, {
            method: 'GET',
            signal: AbortSignal.timeout(5000),
          });
          comfyHealth = {
            ok: comfyRes.ok,
            url: rt.comfyOrigin,
            status: comfyRes.status,
            latencyMs: Date.now() - startedComfy,
            error: comfyRes.ok ? null : `HTTP ${comfyRes.status}`,
          };
        } catch (err) {
          comfyHealth = {
            ok: false,
            url: rt.comfyOrigin,
            status: 0,
            latencyMs: Date.now() - startedComfy,
            error: err?.message ?? String(err),
          };
        }

        const taggerHealth = await checkTaggerHealth({
          pythonPath: rt.taggerPythonPath,
          taggerScriptPath: rt.taggerScriptPath,
          validatorScriptPath: rt.validatorScriptPath,
          timeoutMs: 5000,
          ...(execFn ? { execFn } : {}),
        });

        let ttsHealth;
        if (rt.ttsBackend === 'fish') {
          try {
            const desc = await describeFishCredential(ctx, rt.fishApiKeyEnv);
            ttsHealth = {
              ok: desc.configured,
              backend: 'fish',
              configured: desc.configured,
              detail: desc.configured
                ? `Fish Audio 凭据已配置（${desc.source || 'credential'}），模型 ${rt.fishModel}`
                : `Fish Audio 凭据 ${rt.fishApiKeyEnv} 未配置`,
            };
          } catch (err) {
            ttsHealth = {
              ok: false,
              backend: 'fish',
              configured: false,
              detail: err?.message ?? String(err),
            };
          }
        } else {
          try {
            const localRes = await fetchFn(`${rt.localTtsOrigin}/`, {
              method: 'GET',
              signal: AbortSignal.timeout(5000),
            });
            ttsHealth = {
              ok: localRes.status > 0 && localRes.status < 500,
              backend: 'local',
              configured: true,
              detail: `本机 Qwen3-TTS (${rt.localTtsOrigin}) HTTP ${localRes.status}`,
            };
          } catch (err) {
            ttsHealth = {
              ok: false,
              backend: 'local',
              configured: false,
              detail: `本机 Qwen3-TTS (${rt.localTtsOrigin}) 不可达: ${err?.message ?? err}`,
            };
          }
        }

        const qq = controller.getYunxiQq();
        const yunxiQqHealth = {
          mounted: Boolean(qq),
          connected: Boolean(qq && (typeof qq.isConnected !== 'function' || qq.isConnected())),
        };

        sendJson(res, 200, {
          ok: true,
          checkedAt: new Date().toISOString(),
          comfyui: comfyHealth,
          tagger: taggerHealth,
          tts: ttsHealth,
          yunxiQq: yunxiQqHealth,
        });
      },
    },
  ];

  const stopInject = ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => {
      const disposers = [];
      for (const route of routes) {
        const dispose = webCtx.webServer.register(route);
        if (typeof dispose === 'function') {
          disposers.push(dispose);
        }
      }
      return () => {
        for (const d of disposers) {
          try { d(); } catch {}
        }
      };
    });
  });

  return {
    routes,
    dispose: () => {
      try {
        if (typeof stopInject === 'function') stopInject();
        else stopInject?.dispose?.();
      } catch {}
    },
  };
}
