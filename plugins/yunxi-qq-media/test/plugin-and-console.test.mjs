import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Context } from '@deepseek-ai/cordis';
import {
  MAX_BODY_BYTES,
  MEDIA_OVERRIDE_WHITELIST,
  apply,
  createReminderDebounceGate,
  inject,
  name,
} from '../src/index.js';

function createMockTools() {
  const registered = new Map();
  let registerOps = 0;
  return {
    registered,
    getRegisterOps: () => registerOps,
    register(toolDef) {
      registerOps += 1;
      registered.set(toolDef.name, toolDef);
      return () => {
        if (registered.get(toolDef.name) === toolDef) {
          registered.delete(toolDef.name);
        }
      };
    },
  };
}

function createMockWebServer() {
  const routes = new Map();
  return {
    routes,
    register(route) {
      routes.set(`${route.kind}:${route.path}`, route);
      return () => {
        routes.delete(`${route.kind}:${route.path}`);
      };
    },
  };
}

async function invokeRoute(webServer, path, { method = 'GET', headers = {}, body = undefined, query = '' } = {}) {
  const route = webServer.routes.get(`exact:${path}`);
  assert.ok(route, `route ${path} must be registered`);

  const rawBuf =
    body === undefined
      ? null
      : Buffer.isBuffer(body)
        ? body
        : typeof body === 'string'
          ? Buffer.from(body, 'utf8')
          : Buffer.from(JSON.stringify(body), 'utf8');

  const req = Readable.from(rawBuf ? [rawBuf] : []);
  req.method = method;
  req.url = query ? `${path}?${query}` : path;
  req.headers = { ...headers };

  let statusCode = 200;
  let responseHeaders = {};
  let responseBody = '';
  const res = {
    writeHead(code, hdrs = {}) {
      statusCode = code;
      responseHeaders = { ...hdrs };
    },
    end(payload = '') {
      responseBody += String(payload ?? '');
    },
  };

  await route.handler(req, res);
  let json = null;
  try {
    json = responseBody ? JSON.parse(responseBody) : null;
  } catch {}
  return { status: statusCode, headers: responseHeaders, body: responseBody, json };
}

const SAME_ORIGIN_HEADERS = {
  host: '127.0.0.1:3091',
  origin: 'http://127.0.0.1:3091',
  'sec-fetch-site': 'same-origin',
};

test('Cordis v4 contracts: arrow apply, top-level inject=[tools] only, standalone boot with 8 tools, settings.configure({auto:false})', async () => {
  assert.equal(name, 'yunxi-qq-media');
  assert.deepEqual(inject, ['tools'], 'yunxiQq MUST NEVER be in top-level inject');
  assert.equal(typeof apply, 'function');
  assert.equal(apply.prototype, undefined, 'apply MUST be an arrow function for Cordis v4 safety');

  const dir = await mkdtemp(join(tmpdir(), 'yunxi-media-cordis-'));
  try {
    const ctx = new Context();
    const tools = createMockTools();
    let settingsConfigured = null;

    ctx.provide('tools', tools);
    ctx.provide('settings', {
      configure(opts, fiber) {
        settingsConfigured = { opts, fiber };
        return () => {};
      },
    });

    // Boot WITHOUT yunxiQq (standalone mode!)
    apply(ctx, { runtimeRoot: dir, dshHome: join(dir, 'dsh') });

    assert.deepEqual(settingsConfigured?.opts, { auto: false });
    assert.equal(settingsConfigured?.fiber, ctx.fiber);

    const expectedTools = [
      'qq_tts_speak',
      'qq_fetch_comfy_image',
      'qq_save_sticker',
      'qq_list_stickers',
      'qq_send_sticker',
      'qq_compile_moss_layout',
      'qq_tag_image',
      'qq_validate_anima_prompt',
    ].sort();
    assert.deepEqual([...tools.registered.keys()].sort(), expectedTools);

    // Ensure legacy ~/.dsh/dsh-qq/settings.json is NEVER created
    assert.equal(existsSync(join(dir, 'dsh', 'dsh-qq', 'settings.json')), false);

    // Verify optional late-mounted yunxiQq works without hanging startup
    ctx.provide('yunxiQq', { isConnected: () => true, sendImage: async () => ({ ok: true }) });
    ctx.dispose();
    assert.equal(tools.registered.size, 0, 'dispose must clean up all 8 tools');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Web console API: requestRejection auth, sameOrigin guard, 1 MiB body limit, zero ACA-Origin:*', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'yunxi-media-http-'));
  try {
    const ctx = new Context();
    const tools = createMockTools();
    const webServer = createMockWebServer();
    let rejectNext = undefined;

    ctx.provide('tools', tools);
    ctx.provide('webServer', webServer);
    ctx.provide('connection', {
      requestRejection() {
        return rejectNext;
      },
    });

    apply(ctx, { runtimeRoot: dir, dshHome: join(dir, 'dsh') });

    // 1. connection.requestRejection enforced on BOTH GET and POST
    rejectNext = 401;
    const unauthGet = await invokeRoute(webServer, '/api/yunxi-qq-media/overrides', { method: 'GET' });
    assert.equal(unauthGet.status, 401);
    assert.equal(unauthGet.headers['access-control-allow-origin'], undefined);

    rejectNext = 403;
    const unauthPost = await invokeRoute(webServer, '/api/yunxi-qq-media/overrides', {
      method: 'POST',
      headers: SAME_ORIGIN_HEADERS,
      body: { maxTtsCacheFiles: 50 },
    });
    assert.equal(unauthPost.status, 403);

    // Allow connection now, test sameOrigin checks on write routes
    rejectNext = undefined;
    const crossOrigin = await invokeRoute(webServer, '/api/yunxi-qq-media/overrides', {
      method: 'POST',
      headers: { host: '127.0.0.1:3091', origin: 'https://evil.example.com', 'sec-fetch-site': 'cross-site' },
      body: { maxTtsCacheFiles: 50 },
    });
    assert.equal(crossOrigin.status, 403);

    const missingOrigin = await invokeRoute(webServer, '/api/yunxi-qq-media/overrides', {
      method: 'POST',
      headers: { host: '127.0.0.1:3091' },
      body: { maxTtsCacheFiles: 50 },
    });
    assert.equal(missingOrigin.status, 403, 'write without Origin/Referer/Sec-Fetch-Site must fail closed');

    // 3. Body limit > 1 MiB rejected via both Content-Length and streamed body
    const overHeader = await invokeRoute(webServer, '/api/yunxi-qq-media/overrides', {
      method: 'POST',
      headers: { ...SAME_ORIGIN_HEADERS, 'content-length': String(MAX_BODY_BYTES + 1) },
      body: '{}',
    });
    assert.equal(overHeader.status, 413);

    const hugeBuf = Buffer.alloc(MAX_BODY_BYTES + 16, 0x61);
    const overStream = await invokeRoute(webServer, '/api/yunxi-qq-media/overrides', {
      method: 'POST',
      headers: SAME_ORIGIN_HEADERS,
      body: hugeBuf,
    });
    assert.equal(overStream.status, 413);

    ctx.dispose();
    assert.equal(webServer.routes.size, 0, 'dispose must unregister all webServer routes');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('POST /overrides rejects forbidden keys, saves atomically, and explicitly calls reregisterTools()', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'yunxi-media-ov-'));
  try {
    const ctx = new Context();
    const tools = createMockTools();
    const webServer = createMockWebServer();

    ctx.provide('tools', tools);
    ctx.provide('webServer', webServer);
    ctx.provide('connection', { requestRejection: () => undefined });

    apply(ctx, { runtimeRoot: dir, dshHome: join(dir, 'dsh') });

    const beforeDesc = tools.registered.get('qq_tts_speak').description;
    assert.doesNotMatch(beforeDesc, /StarlightVoice/);

    // Forbidden keys MUST be rejected with HTTP 400 and never persisted
    for (const badPayload of [
      { fishApiKey: 'blocked' },
      { runtimeRoot: 'C:\\evil' },
      { taggerPythonPath: 'C:\\evil\\python.exe' },
      { accessToken: 'tok' },
      { unknownNonWhitelistKey: 123 },
    ]) {
      const badRes = await invokeRoute(webServer, '/api/yunxi-qq-media/overrides', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: badPayload,
      });
      assert.equal(badRes.status, 400);
      assert.equal(badRes.json.ok, false);
    }

    const overridesFile = join(dir, 'state', 'qq-media.overrides.json');
    assert.equal(existsSync(overridesFile), false, 'rejected writes must not create overrides file');

    // Valid hot save updates overrides atomically AND triggers reregisterTools()
    const okRes = await invokeRoute(webServer, '/api/yunxi-qq-media/overrides', {
      method: 'POST',
      headers: SAME_ORIGIN_HEADERS,
      body: {
        fishDefaultVoiceId: '11111111222222223333333344444444',
        fishVoices: [
          {
            name: 'StarlightVoice',
            referenceId: '11111111222222223333333344444444',
            style: 'Warm conversational test voice',
            volumeDb: 1,
          },
        ],
        maxTtsCacheFiles: 42,
      },
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.json.ok, true);
    assert.equal(okRes.json.toolsReregistered, true);
    assert.equal(okRes.json.reregisterCount, 2);

    // Verify tool description refreshed immediately with new voice list!
    const afterDesc = tools.registered.get('qq_tts_speak').description;
    assert.match(afterDesc, /StarlightVoice/);

    // Verify persisted file matches strict whitelist
    const persisted = JSON.parse(await readFile(overridesFile, 'utf8'));
    assert.equal(persisted.maxTtsCacheFiles, 42);
    assert.equal(persisted.fishVoices[0].name, 'StarlightVoice');
    assert.equal('fishApiKey' in persisted, false);

    // GET /overrides exposes exact 24-key whitelist & effective config
    const getRes = await invokeRoute(webServer, '/api/yunxi-qq-media/overrides', { method: 'GET' });
    assert.equal(getRes.status, 200);
    assert.equal(getRes.json.whitelist.length, 24);
    assert.deepEqual(getRes.json.whitelist, [...MEDIA_OVERRIDE_WHITELIST]);
    assert.equal(getRes.json.effective.maxTtsCacheFiles, 42);
    assert.equal(getRes.json.effective.maxPrivateTtsCacheFiles, 30);
    assert.equal(getRes.json.effective.maxGroupTtsCacheFiles, 15);
    assert.equal(getRes.json.effective.maxPrivateGeneratedImages, 30);
    assert.equal(getRes.json.effective.maxGroupGeneratedImages, 15);

    ctx.dispose();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('GET/POST /credential uses credentials.describe/set/unset, enforces envName allowlist, never leaks plaintext', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'yunxi-media-cred-'));
  try {
    const ctx = new Context();
    const tools = createMockTools();
    const webServer = createMockWebServer();
    const store = new Map();

    ctx.provide('tools', tools);
    ctx.provide('webServer', webServer);
    ctx.provide('connection', { requestRejection: () => undefined });
    ctx.provide('credentials', {
      async describe(envName) {
        const val = store.get(envName);
        if (!val) return { configured: false, writable: true };
        return { configured: true, source: 'file', writable: true, masked: `${val.slice(0, 3)}***${val.slice(-3)}` };
      },
      async set(envName, value) {
        store.set(envName, value);
      },
      async unset(envName) {
        store.delete(envName);
      },
      async resolve(envName) {
        const val = store.get(envName);
        return val ? { value: val, source: 'file' } : undefined;
      },
    });

    apply(ctx, { runtimeRoot: dir, dshHome: join(dir, 'dsh'), fishApiKeyEnv: 'FISH_AUDIO_API_KEY' });

    // Initial GET: unconfigured
    const g0 = await invokeRoute(webServer, '/api/yunxi-qq-media/credential', { method: 'GET' });
    assert.equal(g0.status, 200);
    assert.equal(g0.json.configured, false);
    assert.equal(g0.json.envName, 'FISH_AUDIO_API_KEY');

    // Disallowed envName rejected on BOTH /overrides and /credential (prevents hot-override bypass!)
    const badOvEnv = await invokeRoute(webServer, '/api/yunxi-qq-media/overrides', {
      method: 'POST',
      headers: SAME_ORIGIN_HEADERS,
      body: { fishApiKeyEnv: 'OPENAI_API_KEY' },
    });
    assert.equal(badOvEnv.status, 400, 'hot override MUST reject non-FISH_* fishApiKeyEnv');
    assert.equal(badOvEnv.json.ok, false);

    // Valid FISH_* envName succeeds on /overrides
    const okOvEnv = await invokeRoute(webServer, '/api/yunxi-qq-media/overrides', {
      method: 'POST',
      headers: SAME_ORIGIN_HEADERS,
      body: { fishApiKeyEnv: 'FISH_CUSTOM_KEY' },
    });
    assert.equal(okOvEnv.status, 200);
    assert.equal(okOvEnv.json.effective.fishApiKeyEnv, 'FISH_CUSTOM_KEY');

    const badGet = await invokeRoute(webServer, '/api/yunxi-qq-media/credential', {
      method: 'GET',
      query: 'envName=OPENAI_API_KEY',
    });
    assert.equal(badGet.status, 400);

    const badPost = await invokeRoute(webServer, '/api/yunxi-qq-media/credential', {
      method: 'POST',
      headers: SAME_ORIGIN_HEADERS,
      body: { envName: 'OPENAI_API_KEY', value: 'should-never-write' },
    });
    assert.equal(badPost.status, 400);
    assert.equal(store.has('OPENAI_API_KEY'), false);

    const badPost2 = await invokeRoute(webServer, '/api/yunxi-qq-media/credential', {
      method: 'POST',
      headers: SAME_ORIGIN_HEADERS,
      body: { envName: 'DEEPSEEK_API_KEY', value: 'should-never-write' },
    });
    assert.equal(badPost2.status, 400);
    assert.equal(store.has('DEEPSEEK_API_KEY'), false);

    // Valid POST set -> calls credentials.set, never echoes plaintext!
    const secret = 'fish_secret_plaintext_987654321';
    const setRes = await invokeRoute(webServer, '/api/yunxi-qq-media/credential', {
      method: 'POST',
      headers: SAME_ORIGIN_HEADERS,
      body: { envName: 'FISH_ALT_KEY', value: secret },
    });
    assert.equal(setRes.status, 200);
    assert.equal(setRes.json.action, 'set');
    assert.equal(setRes.json.configured, true);
    assert.equal(setRes.json.source, 'file');
    assert.equal(setRes.json.masked, 'fis***321');
    assert.equal(setRes.body.includes(secret), false, 'response MUST NEVER echo plaintext secret');

    // Valid POST clear -> calls credentials.unset
    const clearRes = await invokeRoute(webServer, '/api/yunxi-qq-media/credential', {
      method: 'POST',
      headers: SAME_ORIGIN_HEADERS,
      body: { envName: 'FISH_ALT_KEY', clear: true },
    });
    assert.equal(clearRes.status, 200);
    assert.equal(clearRes.json.action, 'unset');
    assert.equal(clearRes.json.configured, false);
    assert.equal(store.has('FISH_ALT_KEY'), false);

    ctx.dispose();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Console /stickers, /stickers/heal, and /health endpoints return expected shapes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'yunxi-media-health-'));
  try {
    const ctx = new Context();
    const tools = createMockTools();
    const webServer = createMockWebServer();
    const fakePy = join(dir, 'py.fake');
    const fakeTag = join(dir, 'pixai_tagger.py');
    const fakeVal = join(dir, 'anima_validate.py');
    await writeFile(fakePy, 'stub');
    await writeFile(fakeTag, 'stub');
    await writeFile(fakeVal, 'stub');

    ctx.provide('tools', tools);
    ctx.provide('webServer', webServer);
    ctx.provide('connection', { requestRejection: () => undefined });
    ctx.provide('credentials', {
      async describe() {
        return { configured: true, source: 'file', writable: true, masked: 'fis***999' };
      },
      async set() {},
      async unset() {},
    });

    apply(
      ctx,
      {
        runtimeRoot: dir,
        dshHome: join(dir, 'dsh'),
        taggerPythonPath: fakePy,
        taggerScriptPath: fakeTag,
        validatorScriptPath: fakeVal,
      },
      {
        fetchFn: async () => ({ ok: true, status: 200 }),
        execFn: async () => ({ exitCode: 0, stdout: 'Python 3.11.9\n', stderr: '' }),
      },
    );

    const stRes = await invokeRoute(webServer, '/api/yunxi-qq-media/stickers', { method: 'GET' });
    assert.equal(stRes.status, 200);
    assert.equal(stRes.json.ok, true);
    assert.equal(stRes.json.total, 0);

    const healRes = await invokeRoute(webServer, '/api/yunxi-qq-media/stickers/heal', {
      method: 'POST',
      headers: SAME_ORIGIN_HEADERS,
      body: {},
    });
    assert.equal(healRes.status, 200);
    assert.equal(healRes.json.ok, true);
    assert.equal(healRes.json.healed, 0);

    const healthRes = await invokeRoute(webServer, '/api/yunxi-qq-media/health', {
      method: 'POST',
      headers: SAME_ORIGIN_HEADERS,
      body: {},
    });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.json.ok, true);
    assert.equal(healthRes.json.comfyui.ok, true);
    assert.equal(healthRes.json.tagger.ok, true);
    assert.equal(healthRes.json.tagger.pythonVersion, '3.11.9');
    assert.equal(healthRes.json.tts.ok, true);
    assert.equal(healthRes.json.yunxiQq.mounted, false);

    ctx.dispose();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('createReminderDebounceGate drops policy contexts, debounces relative ages, refreshes on turn threshold & mutations', () => {
  const gate = createReminderDebounceGate({
    getEnabled: () => true,
    getRefreshTurns: () => 2,
  });

  const pCtx = { sessionId: 'sess-1' };

  // Turn 0: initial emit, drops sandbox:policy & approval:policy, renames memory -> memory-debounced
  const a0 = gate.transformAssembly(
    {
      contexts: [
        { name: 'sandbox:policy', text: 'drop me' },
        { name: 'approval:policy', text: 'drop me too' },
        { name: 'memory', text: '用户喜欢喝拿铁（刚刚）' },
        { name: 'other', text: 'keep me' },
      ],
    },
    pCtx,
  );
  assert.deepEqual(
    a0.contexts.map((c) => c.name),
    ['memory-debounced', 'other'],
  );
  assert.equal(a0.contexts[0].text, '用户喜欢喝拿铁（刚刚）');

  // Turn 1: only relative age changed -> debounced keeps previous text verbatim!
  const a1 = gate.transformAssembly({ contexts: [{ name: 'memory', text: '用户喜欢喝拿铁（3 分钟前）' }] }, pCtx);
  assert.equal(a1.contexts[0].text, '用户喜欢喝拿铁（刚刚）');

  // Turn 2: refreshTurns=2 reached -> refreshes to latest text
  const a2 = gate.transformAssembly({ contexts: [{ name: 'memory', text: '用户喜欢喝拿铁（5 分钟前）' }] }, pCtx);
  assert.equal(a2.contexts[0].text, '用户喜欢喝拿铁（5 分钟前）');

  // Mutating tool event resets session state so next turn emits fresh immediately
  gate.handleSessionEvent({ id: 'sess-1' }, { type: 'tool/result', data: { toolName: 'memory_update' } });
  const a3 = gate.transformAssembly({ contexts: [{ name: 'memory', text: '用户改喝美式（刚刚）' }] }, pCtx);
  assert.equal(a3.contexts[0].text, '用户改喝美式（刚刚）');
});

test('createReminderDebounceGate line-level delta injection: rotation=3 silence, no pinned repeat, structural-only guard, 6 mutators, compaction, and multi-session isolation', () => {
  const HEADER = '[记忆库] 来自 dsh-mneme 的跨会话记忆（用户偏好与高优先级项目/决策）：';
  const GRAPH_HEADER = '[检索线索] 以下为实体图搜索的链路信息，仅供定位参考，非事实断言：';
  const makeBlock = (lines) => [HEADER, ...lines].join('\n');

  const gate = createReminderDebounceGate({
    getEnabled: () => true,
    getRefreshTurns: () => 25,
  });

  const privCtx = { sessionId: 'sess-private' };
  const groupCtx = { sessionId: 'sess-group' };

  const p1 = (age) => `- [preference] ${age} 称呼习惯（重要性 5）：叫我小云\n〔情绪记录·单次场合〕小云在「取名」这件事上开心。这是场合性的，不要当作一贯表现。`;
  const p2 = (age) => `- [constraint] ${age} 回复约束（重要性 5）：不要长篇说教`;
  const epi = (idx, age) => `- [history] ${age} 事件${idx}（重要性 3）：关于话题 ${idx} 的详细记录`;

  // Turn 0: initial full emit (P1, P2, E1..E3)
  const raw0 = makeBlock([p1('3 天前'), p2('2 天前'), '〔约束/偏好类另有 1 条未展示〕', epi(1, '1 小时前'), epi(2, '2 小时前'), epi(3, '3 小时前')]);
  const r0 = gate.transformAssembly({ contexts: [{ name: 'memory', text: raw0 }] }, privCtx);
  assert.equal(r0.contexts[0].name, 'memory-debounced');
  assert.equal(r0.contexts[0].text, raw0);

  // Turn 0 duplicate assembly (same turn refreshContext with updated relative age) -> byte-for-byte identical
  const raw0b = makeBlock([p1('3 天前'), p2('2 天前'), '〔约束/偏好类另有 1 条未展示〕', epi(1, '2 小时前'), epi(2, '3 小时前'), epi(3, '4 小时前')]);
  const r0b = gate.transformAssembly({ contexts: [{ name: 'memory', text: raw0b }] }, privCtx);
  assert.equal(r0b.contexts[0].text, raw0);

  // Turn 1 (rotation=3 serves E4..E6 alongside seen P1/P2) -> delta ONLY contains E4..E6, NO P1/P2!
  const raw1 = makeBlock([p1('4 天前'), p2('3 天前'), epi(4, '10 分钟前'), epi(5, '20 分钟前'), epi(6, '30 分钟前')]);
  const r1 = gate.transformAssembly({ contexts: [{ name: 'memory', text: raw1 }] }, privCtx);
  const t1 = r1.contexts[0].text;
  assert.ok(t1.startsWith('[记忆库增量补充]\n'));
  assert.ok(t1.includes('事件4') && t1.includes('事件5') && t1.includes('事件6'));
  assert.equal(t1.includes('称呼习惯'), false, 'delta must NOT repeat already-seen pinned entry P1');
  assert.equal(t1.includes('回复约束'), false, 'delta must NOT repeat already-seen pinned entry P2');

  // Turn 2 (rotation=3 serves E7..E9) -> delta ONLY contains E7..E9
  const raw2 = makeBlock([p1('4 天前'), p2('3 天前'), epi(7, '5 分钟前'), epi(8, '6 分钟前'), epi(9, '7 分钟前')]);
  const r2 = gate.transformAssembly({ contexts: [{ name: 'memory', text: raw2 }] }, privCtx);
  assert.ok(r2.contexts[0].text.startsWith('[记忆库增量补充]\n'));
  assert.ok(r2.contexts[0].text.includes('事件7') && !r2.contexts[0].text.includes('事件4'));

  // Turn 3 (rotation=3 serves E10..E12 + a new graph hint) -> delta contains E10..E12 + graph hint header & line
  const raw3 = makeBlock([
    p1('4 天前'),
    p2('3 天前'),
    epi(10, '1 分钟前'),
    epi(11, '2 分钟前'),
    epi(12, '3 分钟前'),
    GRAPH_HEADER,
    '- [线索/project] 5 天前 关联仓库（重要性 4）：yunxi-qqbot 主仓线索',
  ]);
  const r3 = gate.transformAssembly({ contexts: [{ name: 'memory', text: raw3 }] }, privCtx);
  const t3 = r3.contexts[0].text;
  assert.ok(t3.includes('事件10') && t3.includes(GRAPH_HEADER) && t3.includes('关联仓库'));
  assert.equal(t3.includes('称呼习惯'), false);

  // Turn 4 (5th turn: rotation wraps back to E1..E3 with changed relative ages!) -> 0 new entries -> returns Turn 3's delta verbatim!
  const raw4 = makeBlock([p1('5 天前'), p2('4 天前'), epi(1, '5 小时前'), epi(2, '6 小时前'), epi(3, '7 小时前')]);
  const r4 = gate.transformAssembly({ contexts: [{ name: 'memory', text: raw4 }] }, privCtx);
  assert.equal(r4.contexts[0].text, t3, '5th turn wrap-around must return lastEmittedText byte-for-byte for host skip');

  // Structural-only turn (header/footer/tags with 0 entries) -> must NOT falsely trigger or emit empty delta!
  const structOnly = `<memories>\n${HEADER}\n〔约束/偏好类另有 0 条未展示〕\n</memories>`;
  const rStruct = gate.transformAssembly({ contexts: [{ name: 'memory', text: structOnly }] }, privCtx);
  assert.equal(rStruct.contexts[0].text, t3, 'structural-only turn must keep lastEmittedText');

  // Empty text turn when state exists -> must NOT crash or emit empty diff
  const rEmpty = gate.transformAssembly({ contexts: [{ name: 'memory', text: '   ' }] }, privCtx);
  assert.equal(rEmpty.contexts[0].text, t3);

  // Multi-session isolation: group session is completely independent and emits full block on its Turn 0
  const groupRaw0 = makeBlock([p1('3 天前'), epi(1, '1 小时前')]);
  const gr0 = gate.transformAssembly({ contexts: [{ name: 'memory', text: groupRaw0 }] }, groupCtx);
  assert.equal(gr0.contexts[0].text, groupRaw0, 'group session must start fresh independently of private session');

  // Verify 25-turn periodic full refresh (advance private session until refreshTurns=25)
  let lastOut = t3;
  // Currently turnsSinceEmit for privCtx is 2 (from r4 and rStruct; rEmpty preserved state).
  // Run 22 more silent turns (turnsSinceEmit 3..24), still returning t3
  for (let i = 0; i < 22; i += 1) {
    const r = gate.transformAssembly({ contexts: [{ name: 'memory', text: raw4 }] }, privCtx);
    assert.equal(r.contexts[0].text, t3);
    lastOut = r.contexts[0].text;
  }
  assert.equal(lastOut, t3);
  // 25th silent turn -> full refresh!
  const rRefresh = gate.transformAssembly({ contexts: [{ name: 'memory', text: raw4 }] }, privCtx);
  assert.equal(rRefresh.contexts[0].text, raw4, '25th turn must emit full rawText refresh');

  // Verify compaction/end resets session for full refresh
  gate.handleSessionEvent({ id: 'sess-private' }, { type: 'compaction/end' });
  const rAfterCompact = gate.transformAssembly({ contexts: [{ name: 'memory', text: raw0 }] }, privCtx);
  assert.equal(rAfterCompact.contexts[0].text, raw0, 'compaction/end must trigger full refresh');

  // Verify ALL 6 memory mutating tools trigger full refresh
  const allMutators = [
    'memory_save',
    'memory_pin',
    'memory_update',
    'memory_delete',
    'memory_archive',
    'memory_forget',
  ];
  for (const toolName of allMutators) {
    // Confirm silent before tool call
    const silent = gate.transformAssembly({ contexts: [{ name: 'memory', text: raw0b }] }, privCtx);
    assert.equal(silent.contexts[0].text, raw0);

    gate.handleSessionEvent({ id: 'sess-private' }, { type: 'tool/result', data: { toolName } });
    const afterMut = gate.transformAssembly({ contexts: [{ name: 'memory', text: raw0b }] }, privCtx);
    assert.equal(afterMut.contexts[0].text, raw0b, `${toolName} must reset session and emit full refresh`);

    // Re-baseline back to raw0 for next iteration
    gate.resetSession('sess-private');
    gate.transformAssembly({ contexts: [{ name: 'memory', text: raw0 }] }, privCtx);
  }
});

test('system-prompt/assemble runs reminderGate AFTER await next() so upstream dsh-mneme still sees entry.name==="memory"', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'yunxi-media-order-'));
  try {
    const ctx = new Context();
    const tools = createMockTools();
    ctx.provide('tools', tools);

    // Capture listeners in registration order (simulating Cordis waterfall where yunxi-qq-media registers FIRST)
    const assembleListeners = [];
    const origOn = ctx.on.bind(ctx);
    ctx.on = (event, listener, ...rest) => {
      if (event === 'system-prompt/assemble') {
        assembleListeners.push(listener);
        return () => {
          const idx = assembleListeners.indexOf(listener);
          if (idx >= 0) assembleListeners.splice(idx, 1);
        };
      }
      return origOn(event, listener, ...rest);
    };

    // 1. Mount yunxi-qq-media FIRST
    apply(ctx, { runtimeRoot: dir, dshHome: join(dir, 'dsh') });
    assert.equal(assembleListeners.length, 1);

    // 2. Mount simulated dsh-mneme vector-prefetch recompute listener SECOND
    let mnemeSawMemoryEntry = false;
    const vectorRecomputedText =
      '[记忆库] 来自 dsh-mneme 的跨会话记忆（用户偏好与高优先级项目/决策）：\n- [preference] 刚刚 向量预取命中（重要性 5）：喜欢喝手冲咖啡';
    assembleListeners.push(async (assembly, _promptCtx, next) => {
      await new Promise((r) => setTimeout(r, 10));
      const idx = assembly.contexts.findIndex((e) => e?.name === 'memory');
      if (idx >= 0) {
        mnemeSawMemoryEntry = true;
        assembly.contexts[idx] = { ...assembly.contexts[idx], text: vectorRecomputedText };
      }
      return next();
    });

    // Dispatch waterfall in registration order (yunxi-qq-media -> dsh-mneme -> terminal)
    const runWaterfall = (assembly, promptCtx) => {
      let cursor = 0;
      const dispatch = () => {
        if (cursor >= assembleListeners.length) return Promise.resolve(assembly);
        const fn = assembleListeners[cursor++];
        return Promise.resolve(fn(assembly, promptCtx, dispatch));
      };
      return dispatch();
    };

    const assembly = {
      contexts: [
        { name: 'sandbox:policy', text: 'drop' },
        { name: 'memory', text: '[记忆库] 初始 BM25 文本\n- [history] 刚刚 旧文本（重要性 3）：placeholder' },
      ],
    };

    const finalAssembly = await runWaterfall(assembly, { sessionId: 'order-sess' });
    assert.equal(mnemeSawMemoryEntry, true, 'dsh-mneme listener MUST see entry.name==="memory" before debounce renames it');
    assert.equal(finalAssembly.contexts.length, 1);
    assert.equal(finalAssembly.contexts[0].name, 'memory-debounced');
    assert.equal(
      finalAssembly.contexts[0].text,
      vectorRecomputedText,
      'debounced output MUST reflect vector-recomputed text produced inside next()',
    );

    ctx.dispose();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('End-to-end execution of all 8 registered tools through plugin apply()', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'yunxi-media-e2e-'));
  try {
    const dshHome = join(dir, 'dsh');
    const attachDir = join(dshHome, 'attachments');
    await mkdir(attachDir, { recursive: true });
    const pngBuf = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]),
      Buffer.from([0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0x04, 0x00]),
      Buffer.alloc(64, 0x55),
    ]);
    const attachImg = join(attachDir, 'ref_photo.png');
    await writeFile(attachImg, pngBuf);

    const fakePy = join(dir, 'py.fake');
    const fakeTag = join(dir, 'pixai_tagger.py');
    const fakeVal = join(dir, 'anima_validate.py');
    await writeFile(fakePy, 'stub');
    await writeFile(fakeTag, 'stub');
    await writeFile(fakeVal, 'stub');

    const ctx = new Context();
    const tools = createMockTools();
    ctx.provide('tools', tools);
    ctx.provide('credentials', {
      async resolve() {
        return { value: 'e2e-fish-val', source: 'file' };
      },
    });

    const sent = [];
    ctx.provide('yunxiQq', {
      isConnected: () => true,
      async sendImage(target, filePath, opts) {
        sent.push({ target, filePath, opts });
        return { ok: true, messageId: 88, target: 'user:42' };
      },
    });

    apply(
      ctx,
      {
        runtimeRoot: dir,
        dshHome,
        taggerPythonPath: fakePy,
        taggerScriptPath: fakeTag,
        validatorScriptPath: fakeVal,
        ttsBackend: 'fish',
        fishFormat: 'mp3',
      },
      {
        fishTransport: async () => ({ status: 200, retryAfter: '', body: Buffer.alloc(256, 0xbb) }),
        fetchFn: async () => ({ ok: true, status: 200, arrayBuffer: async () => pngBuf }),
        execFn: async (_exe, args) => {
          if (args[0] === fakeTag) {
            return { exitCode: 0, stdout: JSON.stringify([{ character: {}, general: { solo: 0.9 } }]), stderr: '' };
          }
          return {
            exitCode: 0,
            stdout: JSON.stringify({ tokens: { count: 12, limit: 512, method: 't5' }, conflicts: [], problems: [] }),
            stderr: '',
          };
        },
      },
    );

    const ttsTool = tools.registered.get('qq_tts_speak');
    assert.match(ttsTool.description, /按会话归档/);
    assert.doesNotMatch(ttsTool.description, /按日期归档/);

    const comfyTool = tools.registered.get('qq_fetch_comfy_image');
    assert.match(comfyTool.description, /按会话归档/);
    assert.doesNotMatch(comfyTool.description, /按日期归档/);

    const privExec = { agent: { cwd: join(dir, 'workspace', '私聊_10001') } };
    const ttsOut = await ttsTool.execute({ text: '测试端到端语音' }, privExec);
    assert.match(ttsOut, /语音已就绪/);
    assert.ok(ttsOut.includes('私聊_10001'), 'qq_tts_speak must archive into session peer dir');

    const comfyOut = await comfyTool.execute({ filename: 'out_001.png' }, privExec);
    assert.match(comfyOut, /图片已就绪/);
    assert.ok(comfyOut.includes('私聊_10001'), 'qq_fetch_comfy_image must archive into session peer dir');

    const saveOut = await tools.registered
      .get('qq_save_sticker')
      .execute({ path: attachImg, summary: '端到端贴纸', tags: '测试' });
    assert.match(saveOut, /qq_send_sticker/);

    const listOut = await tools.registered.get('qq_list_stickers').execute({ query: '端到端' });
    assert.match(listOut, /端到端贴纸/);

    const sendOut = await tools.registered.get('qq_send_sticker').execute({ name: '端到端贴纸' }, { turn: 1 });
    assert.match(sendOut, /已发送成功/);
    assert.equal(sent.length, 1);

    const mossOut = await tools.registered
      .get('qq_compile_moss_layout')
      .execute({ draft_json: JSON.stringify({ caption: 'A scenic lake at sunset' }) });
    assert.match(mossOut, /Caption 模式/);

    const tagOut = await tools.registered.get('qq_tag_image').execute({ path: attachImg });
    assert.match(tagOut, /1024x1024/);

    const valOut = await tools.registered
      .get('qq_validate_anima_prompt')
      .execute({ tags: '1girl, solo', nl: 'Warm light.' });
    assert.match(valOut, /校验通过/);

    ctx.dispose();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Cordis v4 ForkScope disposal & tampered disk fishApiKeyEnv defense-in-depth', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'yunxi-media-forkscope-'));
  try {
    // Seed a tampered qq-media.overrides.json with non-FISH_* fishApiKeyEnv
    await mkdir(join(dir, 'state'), { recursive: true });
    await writeFile(
      join(dir, 'state', 'qq-media.overrides.json'),
      JSON.stringify({ fishApiKeyEnv: 'OPENAI_API_KEY', maxTtsCacheFiles: 33 }),
      'utf8',
    );

    const ctx = new Context();
    const tools = createMockTools();
    const webServer = createMockWebServer();
    ctx.provide('tools', tools);
    ctx.provide('webServer', webServer);
    ctx.provide('connection', { requestRejection: () => undefined });
    ctx.provide('credentials', {
      async describe() {
        return { configured: false, writable: true };
      },
      async set() {},
      async unset() {},
    });

    // Simulate real Cordis v4 ctx.inject returning a ForkScope object ({ dispose() }) instead of a function
    const origInject = ctx.inject.bind(ctx);
    let forkDisposeCalls = 0;
    ctx.inject = (deps, cb) => {
      const stopFn = origInject(deps, cb);
      return {
        dispose() {
          forkDisposeCalls += 1;
          stopFn();
        },
      };
    };

    apply(ctx, { runtimeRoot: dir, dshHome: join(dir, 'dsh'), fishApiKeyEnv: 'FISH_AUDIO_API_KEY' });

    // Tampered fishApiKeyEnv on disk MUST be ignored, while valid key (maxTtsCacheFiles) loads
    const ovGet = await invokeRoute(webServer, '/api/yunxi-qq-media/overrides', { method: 'GET' });
    assert.equal(ovGet.status, 200);
    assert.equal(ovGet.json.effective.fishApiKeyEnv, 'FISH_AUDIO_API_KEY');
    assert.equal(ovGet.json.effective.maxTtsCacheFiles, 33);

    // OPENAI_API_KEY MUST still be rejected on /credential
    const badCred = await invokeRoute(webServer, '/api/yunxi-qq-media/credential', {
      method: 'POST',
      headers: SAME_ORIGIN_HEADERS,
      body: { envName: 'OPENAI_API_KEY', value: 'blocked' },
    });
    assert.equal(badCred.status, 400);

    // Disposing ctx must call ForkScope.dispose() cleanly without throwing
    assert.doesNotThrow(() => ctx.dispose());
    assert.ok(forkDisposeCalls >= 3, `expected ForkScope.dispose() calls >= 3, got ${forkDisposeCalls}`);
    assert.equal(webServer.routes.size, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Static hygiene guard: zero hardcoded drive paths, deprecated tools, shell:true, wildcard CORS, and full @deepseek-ai/* peerDependencies coverage', async () => {
  const pkgPath = fileURLToPath(new URL('../package.json', import.meta.url));
  const pkg = JSON.parse(await readFile(pkgPath, 'utf8'));
  const peers = new Set(Object.keys(pkg.peerDependencies ?? {}));
  const deps = new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
  ]);

  const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
  const files = (await readdir(srcDir)).filter((f) => f.endsWith('.js'));
  assert.ok(files.length >= 6);

  const importRe = /from\s+['"](@deepseek-ai\/[^'"]+)['"]/g;
  for (const f of files) {
    const text = await readFile(join(srcDir, f), 'utf8');
    assert.doesNotMatch(
      text,
      /(?<![A-Za-z])[A-Z]:(?:\\|\/(?!\/))[^\s'"]+/,
      `${f} must not contain hardcoded Windows drive paths`,
    );
    assert.doesNotMatch(text, /qq_keep_face|qq_mface/, `${f} must not reference removed legacy sticker tools`);
    assert.doesNotMatch(text, /shell\s*:\s*true/, `${f} must never invoke shell: true`);
    assert.doesNotMatch(text, /Access-Control-Allow-Origin/i, `${f} must never set wildcard CORS header`);
    assert.doesNotMatch(text, /dsh-qq[\\/]settings\.json/, `${f} must not touch legacy dsh-qq/settings.json`);
    assert.doesNotMatch(
      text,
      /import\s*\{[^}]*\b(Schema|z)\b[^}]*\}\s*from\s*['"]@deepseek-ai\/schemastery['"]/,
      `${f} must use default import for @deepseek-ai/schemastery`,
    );
    for (const m of text.matchAll(importRe)) {
      const specifier = m[1];
      assert.ok(
        peers.has(specifier),
        `${f} imports "${specifier}" which MUST be declared in package.json peerDependencies`,
      );
      assert.equal(deps.has(specifier), false, `"${specifier}" must not be in dependencies/devDependencies`);
    }
  }
});
