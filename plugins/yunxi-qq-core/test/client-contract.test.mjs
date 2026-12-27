import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIR = resolve(__dirname, '..');
const CLIENT_PATH = join(PLUGIN_DIR, 'client.js');
const PKG_PATH = join(PLUGIN_DIR, 'package.json');
const PATCH_PATH = join(PLUGIN_DIR, 'cordis.patch.yml');

const EXPECTED_ID = 'yunxi-qq-core';

const EXPECTED_CORE_ENDPOINTS = [
  'GET /api/yunxi-qq-core/status',
  'GET /api/yunxi-qq-core/models',
  'POST /api/yunxi-qq-core/reconnect',
  'GET /api/yunxi-qq-core/sessions',
  'POST /api/yunxi-qq-core/sessions/reset',
  'GET /api/yunxi-qq-core/schedules',
  'POST /api/yunxi-qq-core/schedules',
  'DELETE /api/yunxi-qq-core/schedules/',
  'GET /api/yunxi-qq-core/overrides',
  'POST /api/yunxi-qq-core/overrides',
];

function createMockDom() {
  const styles = [];
  const head = {
    appendChild(node) {
      styles.push(node);
      return node;
    },
  };
  const doc = {
    head,
    styles,
    createElement(tag) {
      const attrs = {};
      const el = {
        tagName: String(tag).toUpperCase(),
        textContent: '',
        attrs,
        setAttribute(k, v) {
          attrs[k] = String(v);
        },
        getAttribute(k) {
          return attrs[k];
        },
        remove() {
          const idx = styles.indexOf(el);
          if (idx >= 0) styles.splice(idx, 1);
        },
      };
      return el;
    },
    querySelector(selector) {
      const m = /style\[data-plugin-css="([^"]+)"\]/.exec(selector);
      if (!m) return null;
      return styles.find((s) => s.attrs['data-plugin-css'] === m[1]) || null;
    },
  };
  return doc;
}

function createMockReact() {
  let states = [];
  let stateCursor = 0;
  let callbacks = [];
  let callbackDeps = [];
  let callbackCursor = 0;
  let effects = [];
  let effectDeps = [];
  let effectCleanups = [];
  let effectCursor = 0;
  let pendingEffects = [];
  let rootFn = null;
  let rootProps = {};
  let latestTree = null;

  class Component {
    constructor(props) {
      this.props = props || {};
      this.state = {};
    }
    setState(updater) {
      const patch = typeof updater === 'function' ? updater(this.state, this.props) : updater;
      this.state = Object.assign({}, this.state, patch);
    }
  }

  function createElement(type, props, ...children) {
    const flat = children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false);
    const mergedProps = Object.assign({}, props || {});
    if (flat.length === 1) mergedProps.children = flat[0];
    else if (flat.length > 1) mergedProps.children = flat;
    return { type, props: mergedProps };
  }

  function renderTree(node) {
    if (node == null || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(renderTree);
    if (typeof node.type === 'function') {
      if (node.type.prototype && node.type.prototype.isReactComponent) {
        const inst = new node.type(node.props);
        return renderTree(inst.render());
      }
      if (node.type !== rootFn) {
        return renderTree(node.type(node.props));
      }
    }
    if (node.props && node.props.children !== undefined) {
      return {
        type: node.type,
        props: Object.assign({}, node.props, {
          children: renderTree(node.props.children),
        }),
      };
    }
    return node;
  }

  function rerender() {
    stateCursor = 0;
    callbackCursor = 0;
    effectCursor = 0;
    pendingEffects = [];
    const raw = rootFn(rootProps);
    latestTree = renderTree(raw);
    const toRun = pendingEffects.slice();
    pendingEffects = [];
    for (const item of toRun) {
      if (typeof effectCleanups[item.idx] === 'function') {
        effectCleanups[item.idx]();
      }
      const cleanup = item.fn();
      effectCleanups[item.idx] = typeof cleanup === 'function' ? cleanup : null;
    }
    return latestTree;
  }

  function useState(initial) {
    const idx = stateCursor++;
    if (!(idx in states)) {
      states[idx] = typeof initial === 'function' ? initial() : initial;
    }
    const setter = (next) => {
      states[idx] = typeof next === 'function' ? next(states[idx]) : next;
    };
    return [states[idx], setter];
  }

  function useEffect(fn, deps) {
    const idx = effectCursor++;
    const prev = effectDeps[idx];
    const changed = !prev || !deps || deps.length !== prev.length || deps.some((d, i) => !Object.is(d, prev[i]));
    if (changed) {
      effectDeps[idx] = deps;
      effects[idx] = fn;
      pendingEffects.push({ idx, fn });
    }
  }

  function useCallback(fn, deps) {
    const idx = callbackCursor++;
    const prev = callbackDeps[idx];
    const changed = !prev || !deps || deps.length !== prev.length || deps.some((d, i) => !Object.is(d, prev[i]));
    if (changed) {
      callbackDeps[idx] = deps;
      callbacks[idx] = fn;
    }
    return callbacks[idx];
  }

  Component.prototype.isReactComponent = true;

  const React = {
    Component,
    createElement,
    useState,
    useEffect,
    useCallback,
  };

  function mount(fn, props = {}) {
    states = [];
    callbacks = [];
    callbackDeps = [];
    effects = [];
    effectDeps = [];
    effectCleanups = [];
    rootFn = fn;
    rootProps = props;
    return {
      render: rerender,
      getTree: () => latestTree,
      unmount() {
        for (const c of effectCleanups) {
          if (typeof c === 'function') c();
        }
        effectCleanups = [];
      },
    };
  }

  return { React, mount };
}

function findNodes(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) findNodes(item, predicate, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  if (node.props && node.props.children !== undefined) {
    findNodes(node.props.children, predicate, out);
  }
  return out;
}

function collectText(node) {
  if (node == null || node === false) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(' ');
  if (typeof node === 'object' && node.props && node.props.children !== undefined) {
    return collectText(node.props.children);
  }
  return '';
}

function loadClientBundle({ fetchImpl, documentImpl, consoleImpl } = {}) {
  const source = readFileSync(CLIENT_PATH, 'utf8');
  let registered = null;
  const timers = [];
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(entry) {
          registered = entry;
        },
      },
    },
    document: documentImpl || createMockDom(),
    fetch: fetchImpl || (async () => ({ ok: true, status: 200, headers: new Map([['content-type', 'application/json']]), json: async () => ({ ok: true }) })),
    console: consoleImpl || { error() {}, warn() {}, log() {} },
    setInterval(fn, ms) {
      const id = { fn, ms, cleared: false };
      timers.push(id);
      return id;
    },
    clearInterval(id) {
      if (id) id.cleared = true;
    },
    setTimeout(fn) {
      return { fn };
    },
    clearTimeout() {},
    URL,
    encodeURIComponent,
  };
  vm.runInNewContext(source, sandbox, { filename: CLIENT_PATH });
  return { source, registered, sandbox, timers };
}

async function flushMicrotasks() {
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
}

test('yunxi-qq-core/client.js has valid JS syntax and exact 3-way identity match', () => {
  const source = readFileSync(CLIENT_PATH, 'utf8');
  assert.doesNotThrow(() => new vm.Script(source, { filename: CLIENT_PATH }));

  const pkg = JSON.parse(readFileSync(PKG_PATH, 'utf8'));
  assert.equal(pkg.name, EXPECTED_ID);
  assert.equal(pkg.exports?.['./client'], './client.js');
  assert.ok(Array.isArray(pkg.dsh?.client?.inject));
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings'));
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-slots'));

  const patchYaml = readFileSync(PATCH_PATH, 'utf8');
  assert.match(patchYaml, new RegExp(`\\bname:\\s*['"]?${EXPECTED_ID}['"]?`));

  const { registered } = loadClientBundle();
  assert.ok(registered && typeof registered === 'object');
  assert.equal(registered.id, EXPECTED_ID);
  assert.equal(registered.id, pkg.name);
  assert.equal(typeof registered.factory, 'function');
});

test('yunxi-qq-core/client.js registers settings.section via slots and wraps view in ErrorBoundary', () => {
  const doc = createMockDom();
  const { React } = createMockReact();
  const { registered } = loadClientBundle({ documentImpl: doc });

  const mod = registered.factory((dep) => {
    if (dep === 'react') return React;
    throw new Error('Unexpected dependency: ' + dep);
  });

  assert.equal(mod.name, EXPECTED_ID);
  assert.deepEqual([...mod.inject], ['slots']);
  assert.equal(typeof mod.apply, 'function');

  const slotInjects = [];
  const slotRegs = [];
  const disposers = [];
  const ctx = {
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
      return dispose;
    },
    slots: {
      inject(name, cb) {
        slotInjects.push(name);
        return cb();
      },
      register(meta, render) {
        slotRegs.push({ meta, render });
        return () => {};
      },
    },
  };

  mod.apply(ctx);

  assert.deepEqual(slotInjects, ['settings.section']);
  assert.equal(slotRegs.length, 1);
  assert.equal(slotRegs[0].meta.name, 'settings.section');
  assert.equal(slotRegs[0].meta.id, EXPECTED_ID);
  const label = typeof slotRegs[0].meta.label === 'function'
    ? slotRegs[0].meta.label()
    : slotRegs[0].meta.label;
  assert.equal(label, 'QQ 通道');

  // CSS style injected and cleaned up via ctx.effect disposer
  assert.equal(doc.styles.length, 1);
  assert.equal(doc.styles[0].getAttribute('data-plugin-css'), EXPECTED_ID);
  for (const d of disposers) d();
  assert.equal(doc.styles.length, 0);

  // Root element wrapped in real ErrorBoundary class component
  const rootEl = slotRegs[0].render({});
  const ErrorBoundary = rootEl.type;
  assert.equal(typeof ErrorBoundary, 'function');
  assert.equal(ErrorBoundary.prototype instanceof React.Component, true);
  assert.equal(typeof ErrorBoundary.getDerivedStateFromError, 'function');
  assert.equal(typeof ErrorBoundary.prototype.componentDidCatch, 'function');

  // Verify normal render passes through children
  const eb = new ErrorBoundary({ title: 'QQ 通道', children: 'ok-child' });
  assert.equal(eb.render(), 'ok-child');

  // Verify error capture & graceful fallback + reset button
  const nextState = ErrorBoundary.getDerivedStateFromError(new Error('synthetic crash'));
  assert.equal(nextState.hasError, true);
  assert.equal(nextState.error.message, 'synthetic crash');
  eb.state = nextState;
  assert.doesNotThrow(() => eb.componentDidCatch(nextState.error, { componentStack: '' }));

  const fallback = eb.render();
  assert.equal(fallback.props.role, 'alert');
  assert.match(collectText(fallback), /synthetic crash/);
  const retryBtns = findNodes(fallback, (n) => n.type === 'button');
  assert.equal(retryBtns.length, 1);
  retryBtns[0].props.onClick();
  assert.equal(eb.state.hasError, false);
  assert.equal(eb.state.error, null);
});

test('yunxi-qq-core/client.js wires all same-origin API routes, hard-wall banner, reset, schedule CRUD and hot overrides', async () => {
  const calls = [];
  const mockFetch = async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    const parsedBody = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ url, method, credentials: opts.credentials, body: parsedBody });

    const json = (payload, status = 200) => ({
      ok: status >= 200 && status < 300,
      status,
      headers: new Map([['content-type', 'application/json']]),
      json: async () => payload,
      text: async () => JSON.stringify(payload),
    });

    if (method === 'GET' && url === '/api/yunxi-qq-core/status') {
      return json({
        ok: true,
        connected: true,
        wsUrl: 'ws://127.0.0.1:3001',
        selfId: '10001',
        selfName: 'TestBot',
        connectedSince: '2026-12-16T00:00:00Z',
        lastDisconnectAt: null,
        lastError: '',
        reconnectAttempts: 1,
        activeSessions: 1,
        schedulesCount: 1,
        uptimeMs: 65000,
        whitelistConsistency: {
          consistent: false,
          checked: true,
          expectedWorkspaces: ['私聊_10002', '群_20001'],
          configuredWorkspaces: ['私聊_10002'],
          missingInMneme: ['群_20001'],
          extraInMneme: [],
          needsCaptureDeploy: true,
          hint: '白名单已漂移',
        },
      });
    }
    if (method === 'GET' && url === '/api/yunxi-qq-core/sessions') {
      return json({
        ok: true,
        ledgerPath: 'state/sessions.json',
        sessions: [
          {
            scope: 'private',
            peerId: '10002',
            label: 'Alice',
            dirName: '私聊_10002',
            sessionId: 'sess-abc-123',
            gen: 2,
            turns: 14,
            busy: false,
            lastActive: '2026-12-16T01:00:00Z',
            promptTokens: 12000,
            contextWindow: 128000,
            active: true,
          },
        ],
      });
    }
    if (method === 'GET' && url === '/api/yunxi-qq-core/schedules') {
      return json({
        ok: true,
        limits: { maxPerPeer: 10, maxTotal: 50, misfireGraceMs: 600000 },
        schedules: [
          {
            id: 'sched-1',
            scope: 'private',
            peerId: '10002',
            label: '早安',
            kind: 'daily',
            mode: 'ai',
            prompt: '打个招呼',
            timeOfDay: '08:30',
            status: 'active',
            nextRunAt: '2026-12-17T00:30:00Z',
            lastRunAt: null,
            runCount: 0,
            misfireReason: null,
          },
          {
            id: 'sched-old',
            scope: 'private',
            peerId: '10002',
            label: '已取消旧任务',
            kind: 'once',
            mode: 'text',
            prompt: '测试清理',
            status: 'cancelled',
            nextRunAt: '2026-12-16T00:00:00Z',
            lastRunAt: null,
            runCount: 0,
            misfireReason: null,
          },
        ],
      });
    }
    if (method === 'GET' && url === '/api/yunxi-qq-core/models') {
      return json({
        ok: true,
        providers: [
          {
            id: 'legacy-gw',
            displayName: 'Legacy Gateway',
            models: [
              { id: 'flash-v1', name: 'Flash V1', reasoningEfforts: ['off', 'low', 'high'], defaultReasoningEffort: 'low' },
            ],
          },
          {
            id: 'demo-ai',
            displayName: 'Demo AI',
            models: [
              { id: 'demo-hydrogen', name: 'Demo Hydrogen', reasoningEfforts: ['off', 'low', 'medium', 'high'], defaultReasoningEffort: 'medium' },
              { id: 'demo-tts', name: 'Demo TTS', reasoningEfforts: [], defaultReasoningEffort: '' },
            ],
          },
        ],
        hostDefault: { provider: 'demo-ai', model: 'demo-hydrogen', reasoningEffort: 'medium' },
        current: { provider: 'legacy-gw', model: 'flash-v1', reasoningEffort: 'low' },
        base: { provider: 'legacy-gw', model: 'flash-v1', reasoningEffort: 'low' },
        overrides: { provider: null, model: null, reasoningEffort: null },
        knownReasoningEfforts: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
      });
    }
    if (method === 'GET' && url === '/api/yunxi-qq-core/overrides') {
      return json({
        ok: true,
        file: 'state/qq-core.overrides.json',
        values: {
          provider: 'legacy-gw',
          model: 'flash-v1',
          reasoningEffort: 'low',
          privateMode: 'allowlist',
          privateAllow: ['10002'],
          groupMode: 'allowlist',
          groupAllow: ['20001'],
          ownerIds: ['10002'],
          mergeWindowMs: 5000,
          proactiveEnabled: true,
          contextGuard: true,
          contextSwapRatio: 0.15,
          contextSwapMinTokens: 150000,
        },
        overrides: {},
        allowedKeys: ['provider', 'model', 'reasoningEffort', 'privateAllow', 'groupAllow', 'mergeWindowMs'],
        forbiddenKeys: ['accessToken', 'wsUrl', 'preset'],
        whitelistConsistency: {
          consistent: false,
          checked: true,
          expectedWorkspaces: ['私聊_10002', '群_20001'],
          configuredWorkspaces: ['私聊_10002'],
          missingInMneme: ['群_20001'],
          extraInMneme: [],
          needsCaptureDeploy: true,
          hint: '需要同步硬墙',
        },
      });
    }
    if (method === 'POST' && url === '/api/yunxi-qq-core/sessions/reset') {
      return json({ ok: true, scope: parsedBody.scope, peerId: parsedBody.peerId, gen: 3, nextTitle: '新会话' });
    }
    if (method === 'POST' && url === '/api/yunxi-qq-core/reconnect') {
      return json({ ok: true, connected: true, wsUrl: 'ws://127.0.0.1:3001' });
    }
    if (method === 'DELETE' && url === '/api/yunxi-qq-core/schedules/sched-1') {
      return json({ ok: true, id: 'sched-1', removed: false });
    }
    if (method === 'DELETE' && url === '/api/yunxi-qq-core/schedules/sched-old?purge=1') {
      return json({ ok: true, id: 'sched-old', removed: true });
    }
    if (method === 'POST' && url === '/api/yunxi-qq-core/schedules') {
      return json({ ok: true, schedule: { id: 'sched-2', ...parsedBody, status: 'active' } }, 201);
    }
    if (method === 'POST' && url === '/api/yunxi-qq-core/overrides') {
      const p = parsedBody.patch || {};
      const isModelSave = Object.prototype.hasOwnProperty.call(p, 'provider') || Object.prototype.hasOwnProperty.call(p, 'model');
      return json({
        ok: true,
        values: Object.assign(
          { provider: 'legacy-gw', model: 'flash-v1', reasoningEffort: 'low', privateAllow: ['10002', '10003'], mergeWindowMs: 5000 },
          p.provider === null ? { provider: 'legacy-gw', model: 'flash-v1', reasoningEffort: 'low' } : p,
        ),
        overrides: p.provider === null ? {} : p,
        appliedKeys: Object.keys(p),
        ignoredKeys: [],
        file: 'state/qq-core.overrides.json',
        whitelistChanged: !isModelSave,
        modelChanged: isModelSave,
        whitelistConsistency: {
          consistent: false,
          checked: true,
          missingInMneme: ['私聊_10003'],
          extraInMneme: [],
          needsCaptureDeploy: true,
        },
      });
    }
    return json({ ok: false, error: 'unexpected route: ' + method + ' ' + url }, 404);
  };

  const { React, mount } = createMockReact();
  const { registered } = loadClientBundle({ fetchImpl: mockFetch });
  const mod = registered.factory((dep) => (dep === 'react' ? React : null));

  let registeredRender = null;
  mod.apply({
    effect: (fn) => fn(),
    slots: {
      inject: (_n, cb) => cb(),
      register: (_m, render) => {
        registeredRender = render;
        return () => {};
      },
    },
  });

  const wrappedEl = registeredRender({});
  const PanelFn = wrappedEl.props.children.type;
  const app = mount(PanelFn);
  app.render();
  await flushMicrotasks();
  let tree = app.render();

  // Verify initial parallel GETs all use same-origin credentials
  const initUrls = calls.map((c) => `${c.method} ${c.url}`);
  assert.ok(initUrls.includes('GET /api/yunxi-qq-core/status'));
  assert.ok(initUrls.includes('GET /api/yunxi-qq-core/models'));
  assert.ok(initUrls.includes('GET /api/yunxi-qq-core/sessions'));
  assert.ok(initUrls.includes('GET /api/yunxi-qq-core/schedules'));
  assert.ok(initUrls.includes('GET /api/yunxi-qq-core/overrides'));
  for (const c of calls) {
    assert.equal(c.credentials, 'same-origin');
    assert.ok(c.url.startsWith('/api/yunxi-qq-core/'));
  }

  // Verify topbar & 4 primary tabs rendered
  const topbar = findNodes(tree, (n) => n.props && n.props['data-section'] === 'topbar')[0];
  assert.ok(topbar, 'Compact topbar must render');
  const navTabs = findNodes(tree, (n) => n.type === 'button' && n.props.role === 'tab');
  assert.deepEqual(navTabs.map((t) => t.props['data-tab']), ['overview', 'schedules', 'chat', 'advanced']);

  const switchTab = (tabId) => {
    const btn = findNodes(tree, (n) => n.type === 'button' && n.props.role === 'tab' && n.props['data-tab'] === tabId)[0];
    assert.ok(btn, `Tab button '${tabId}' must exist`);
    btn.props.onClick();
    tree = app.render();
    return tree;
  };

  // Tab 1 (overview): Hard-wall drift banner expanded, Default Model Card, & Active Sessions
  const overviewText = collectText(tree);
  assert.match(overviewText, /默认模型与思考强度/);
  assert.match(overviewText, /legacy-gw \/ flash-v1 · low/);
  const hwDrift = findNodes(tree, (n) => n.props && n.props['data-section'] === 'hardwall-banner')[0];
  assert.ok(hwDrift);
  assert.equal(hwDrift.props['data-hardwall-state'], 'drift');
  assert.match(overviewText, /白名单与 dsh-mneme 硬墙不同步/);
  assert.match(overviewText, /群_20001/);
  assert.match(overviewText, /capture\.ps1/);
  assert.match(overviewText, /deploy\.ps1/);

  // Inline two-step /reset confirmation: click /reset -> cancel (0 calls) -> click /reset -> confirm (1 call)
  const resetTrigger1 = findNodes(tree, (n) => n.type === 'button' && collectText(n).includes('一键 /reset'))[0];
  assert.ok(resetTrigger1, 'Session must render 一键 /reset trigger');
  resetTrigger1.props.onClick();
  tree = app.render();
  assert.equal(
    calls.some((c) => c.method === 'POST' && c.url === '/api/yunxi-qq-core/sessions/reset'),
    false,
    'Clicking 一键 /reset must only expand inline confirm without sending request',
  );
  const confirmRow1 = findNodes(tree, (n) => n.props && n.props['data-reset-confirm'] === 'private:10002')[0];
  assert.ok(confirmRow1, 'Inline confirm row must appear for private:10002');
  const cancelResetBtn = findNodes(confirmRow1, (n) => n.type === 'button' && collectText(n) === '取消')[0];
  assert.ok(cancelResetBtn);
  cancelResetBtn.props.onClick();
  tree = app.render();
  assert.equal(
    findNodes(tree, (n) => n.props && n.props['data-reset-confirm'] === 'private:10002').length,
    0,
    'Clicking 取消 must collapse inline confirm row',
  );
  assert.equal(
    calls.some((c) => c.method === 'POST' && c.url === '/api/yunxi-qq-core/sessions/reset'),
    false,
    'Cancelling /reset must not call backend',
  );

  const resetTrigger2 = findNodes(tree, (n) => n.type === 'button' && collectText(n).includes('一键 /reset'))[0];
  resetTrigger2.props.onClick();
  tree = app.render();
  const confirmRow2 = findNodes(tree, (n) => n.props && n.props['data-reset-confirm'] === 'private:10002')[0];
  const confirmResetBtn = findNodes(confirmRow2, (n) => n.type === 'button' && collectText(n).includes('确认重置'))[0];
  assert.ok(confirmResetBtn);
  await confirmResetBtn.props.onClick();
  await flushMicrotasks();
  tree = app.render();
  const resetCall = calls.find((c) => c.method === 'POST' && c.url === '/api/yunxi-qq-core/sessions/reset');
  assert.ok(resetCall);
  assert.deepEqual(resetCall.body, { scope: 'private', peerId: '10002' });
  assert.ok(findNodes(tree, (n) => n.props && n.props['data-section'] === 'global-feedback').length === 1);

  // Trigger reconnect from topbar
  const reconBtn = findNodes(tree, (n) => n.type === 'button' && collectText(n).includes('重连 WS'))[0];
  assert.ok(reconBtn);
  await reconBtn.props.onClick();
  assert.ok(calls.some((c) => c.method === 'POST' && c.url === '/api/yunxi-qq-core/reconnect'));

  // Switch default provider -> model -> reasoningEffort and save
  const providerSelect = findNodes(tree, (n) => n.type === 'select' && n.props['data-field'] === 'default-provider')[0];
  assert.ok(providerSelect, 'Default provider select must exist');
  providerSelect.props.onChange({ target: { value: 'demo-ai' } });
  tree = app.render();
  const modelSelect = findNodes(tree, (n) => n.type === 'select' && n.props['data-field'] === 'default-model')[0];
  assert.equal(modelSelect.props.value, 'demo-hydrogen'); // auto-selected first model of demo-ai
  const effortSelect = findNodes(tree, (n) => n.type === 'select' && n.props['data-field'] === 'default-reasoning-effort')[0];
  effortSelect.props.onChange({ target: { value: 'medium' } });
  tree = app.render();
  const saveModelBtn = findNodes(tree, (n) => n.type === 'button' && collectText(n).includes('保存默认模型'))[0];
  assert.ok(saveModelBtn);
  assert.equal(Boolean(saveModelBtn.props.disabled), false);
  await saveModelBtn.props.onClick();
  await flushMicrotasks();
  tree = app.render();
  const modelSaveCall = calls.find((c) => c.method === 'POST' && c.url === '/api/yunxi-qq-core/overrides' && c.body?.patch?.provider === 'demo-ai');
  assert.ok(modelSaveCall, 'Saving default model must POST provider/model/reasoningEffort patch');
  assert.deepEqual(modelSaveCall.body, {
    patch: { provider: 'demo-ai', model: 'demo-hydrogen', reasoningEffort: 'medium' },
  });

  // Reset default model override back to cold config
  const resetModelBtn = findNodes(tree, (n) => n.type === 'button' && collectText(n).includes('恢复冷配置默认'))[0];
  assert.ok(resetModelBtn, 'Reset to cold default button must appear when model override is active');
  await resetModelBtn.props.onClick();
  await flushMicrotasks();
  const modelResetCall = calls.find((c) => c.method === 'POST' && c.url === '/api/yunxi-qq-core/overrides' && c.body?.patch?.provider === null);
  assert.ok(modelResetCall);
  assert.deepEqual(modelResetCall.body, {
    patch: { provider: null, model: null, reasoningEffort: null },
  });

  // Tab 2 (schedules): schedule cancel, permanent purge, and create form
  switchTab('schedules');
  const delBtn = findNodes(tree, (n) => n.type === 'button' && collectText(n).includes('取消任务'))[0];
  assert.ok(delBtn);
  await delBtn.props.onClick();
  await flushMicrotasks();
  assert.ok(calls.some((c) => c.method === 'DELETE' && c.url === '/api/yunxi-qq-core/schedules/sched-1'));

  tree = app.render();
  const purgeBtn = findNodes(tree, (n) => n.type === 'button' && collectText(n).includes('彻底清除'))[0];
  assert.ok(purgeBtn, 'Cancelled schedules must show an enabled 彻底清除 button');
  assert.equal(Boolean(purgeBtn.props.disabled), false);
  await purgeBtn.props.onClick();
  await flushMicrotasks();
  assert.ok(calls.some((c) => c.method === 'DELETE' && c.url === '/api/yunxi-qq-core/schedules/sched-old?purge=1'));

  tree = app.render();
  const openCreateBtn = findNodes(tree, (n) => n.type === 'button' && collectText(n).includes('新建定时任务'))[0];
  assert.ok(openCreateBtn);
  openCreateBtn.props.onClick();
  tree = app.render();
  const peerInput = findNodes(tree, (n) => n.type === 'input' && n.props.placeholder?.includes('QQ 号或群号'))[0];
  const promptArea = findNodes(tree, (n) => n.type === 'textarea' && n.props.placeholder?.includes('AI'))[0];
  assert.ok(peerInput && promptArea);
  peerInput.props.onChange({ target: { value: '10002' } });
  promptArea.props.onChange({ target: { value: '记得喝水' } });
  tree = app.render();
  const form = findNodes(tree, (n) => n.type === 'form')[0];
  assert.ok(form);
  await form.props.onSubmit({ preventDefault() {} });
  await flushMicrotasks();
  const createCall = calls.find((c) => c.method === 'POST' && c.url === '/api/yunxi-qq-core/schedules');
  assert.ok(createCall);
  assert.equal(createCall.body.peerId, '10002');
  assert.equal(createCall.body.prompt, '记得喝水');
  assert.equal(createCall.body.mode, 'ai');

  // Tab 3 (chat): permissions, replyToPrivate, merge window, bubble split, & StickySaveBar discard/save
  switchTab('chat');
  const chatText = collectText(tree);
  assert.match(chatText, /启用私聊自动回复 \(replyToPrivate\)/);
  assert.doesNotMatch(chatText, /私聊引用回复/);
  assert.match(chatText, /启用拟人分条发送 \(bubbleSplitEnabled\)/);
  assert.match(chatText, /允许群聊拟人分条 \(bubbleSplitInGroup\)/);
  assert.match(chatText, /单次最大气泡数 \(1~6\)/);
  assert.match(chatText, /气泡随机延迟下限 \(ms\)/);
  assert.match(chatText, /气泡随机延迟上限 \(ms\)/);

  // StickySaveBar hidden when clean
  assert.equal(findNodes(tree, (n) => n.props && n.props['data-section'] === 'sticky-save-bar').length, 0);

  // Edit mergeWindowMs -> StickySaveBar appears -> discard clears draft without POST
  const mergeInput1 = findNodes(tree, (n) => n.type === 'input' && n.props.type === 'number' && n.props.value === '5000')[0];
  assert.ok(mergeInput1);
  mergeInput1.props.onChange({ target: { value: '6500' } });
  tree = app.render();
  const sticky1 = findNodes(tree, (n) => n.props && n.props['data-section'] === 'sticky-save-bar')[0];
  assert.ok(sticky1, 'StickySaveBar must appear when dirtyCount > 0');
  assert.match(collectText(sticky1), /1 项未保存/);
  const discardBtn = findNodes(sticky1, (n) => n.type === 'button' && collectText(n).includes('放弃修改'))[0];
  assert.ok(discardBtn);
  discardBtn.props.onClick();
  tree = app.render();
  assert.equal(findNodes(tree, (n) => n.props && n.props['data-section'] === 'sticky-save-bar').length, 0);

  // Edit again -> save via StickySaveBar
  const mergeInput2 = findNodes(tree, (n) => n.type === 'input' && n.props.type === 'number' && n.props.value === '5000')[0];
  assert.ok(mergeInput2);
  mergeInput2.props.onChange({ target: { value: '6500' } });
  tree = app.render();
  const sticky2 = findNodes(tree, (n) => n.props && n.props['data-section'] === 'sticky-save-bar')[0];
  const saveBtn = findNodes(sticky2, (n) => n.type === 'button' && collectText(n).includes('立即保存'))[0];
  assert.ok(saveBtn);
  await saveBtn.props.onClick();
  await flushMicrotasks();
  tree = app.render();
  const saveCall = calls.find((c) => c.method === 'POST' && c.url === '/api/yunxi-qq-core/overrides' && c.body?.patch?.mergeWindowMs === 6500);
  assert.ok(saveCall);
  assert.deepEqual(saveCall.body, { patch: { mergeWindowMs: 6500 } });
  assert.equal(findNodes(tree, (n) => n.props && n.props['data-section'] === 'sticky-save-bar').length, 0);

  // Tab 4 (advanced): proactive, context guard, image rate & inbound image cache, & collapsed details
  switchTab('advanced');
  const advText = collectText(tree);
  assert.match(advText, /冷场主动开口/);
  assert.match(advText, /上下文守卫与平滑交接/);
  assert.match(advText, /私聊入站图片缓存上限 \(10~2000\)/);
  assert.match(advText, /群聊入站图片缓存上限 \(10~2000\)/);
  const detailsEls = findNodes(tree, (n) => n.type === 'details');
  assert.ok(detailsEls.length >= 3, 'Low-frequency advanced tuning must be grouped in <details>');

  app.unmount();
});

test('yunxi-qq-core/client.js collapses hard-wall banner into compact healthy badge when consistent', async () => {
  const mockFetch = async (url) => {
    const json = (payload) => ({
      ok: true,
      status: 200,
      headers: new Map([['content-type', 'application/json']]),
      json: async () => payload,
      text: async () => JSON.stringify(payload),
    });
    const healthyConsistency = {
      consistent: true,
      checked: true,
      expectedWorkspaces: ['私聊_10002'],
      configuredWorkspaces: ['私聊_10002'],
      missingInMneme: [],
      extraInMneme: [],
      needsCaptureDeploy: false,
    };
    if (url === '/api/yunxi-qq-core/status') {
      return json({ ok: true, connected: true, wsUrl: 'ws://127.0.0.1:3001', whitelistConsistency: healthyConsistency });
    }
    if (url === '/api/yunxi-qq-core/sessions') return json({ ok: true, sessions: [] });
    if (url === '/api/yunxi-qq-core/schedules') return json({ ok: true, schedules: [] });
    if (url === '/api/yunxi-qq-core/models') return json({ ok: true, providers: [], current: {} });
    if (url === '/api/yunxi-qq-core/overrides') {
      return json({ ok: true, values: {}, overrides: {}, whitelistConsistency: healthyConsistency });
    }
    return json({ ok: true });
  };

  const { React, mount } = createMockReact();
  const { registered } = loadClientBundle({ fetchImpl: mockFetch });
  const mod = registered.factory((dep) => (dep === 'react' ? React : null));
  let registeredRender = null;
  mod.apply({
    effect: (fn) => fn(),
    slots: {
      inject: (_n, cb) => cb(),
      register: (_m, render) => {
        registeredRender = render;
        return () => {};
      },
    },
  });

  const app = mount(registeredRender({}).props.children.type);
  app.render();
  await flushMicrotasks();
  const tree = app.render();

  const hw = findNodes(tree, (n) => n.props && n.props['data-section'] === 'hardwall-banner')[0];
  assert.ok(hw, 'Hard-wall status strip must render');
  assert.equal(hw.props['data-hardwall-state'], 'healthy');
  assert.equal(hw.props.className, 'yqc-hardwall-compact');
  const hwText = collectText(hw);
  assert.match(hwText, /白名单与 dsh-mneme 硬墙一致/);
  assert.doesNotMatch(hwText, /capture\.ps1/);

  app.unmount();
});

test('yunxi-qq-core/client.js enforces zero hardcoding, zero secrets, zero extra ports, and backend route alignment', () => {
  const source = readFileSync(CLIENT_PATH, 'utf8');

  // Zero window.confirm or legacy extra ports, CORS wildcards, or legacy 800ms settings.json polling
  assert.doesNotMatch(source, /\bwindow\.confirm\b/);
  assert.doesNotMatch(source, /34569/);
  assert.doesNotMatch(source, /Access-Control-Allow-Origin/i);
  assert.doesNotMatch(source, /dsh-qq\/settings\.json/i);
  assert.doesNotMatch(source, /\bfishApiKey\b/);

  // Zero hardcoded personal paths, user profiles, voice IDs, or personal QQ numbers
  assert.doesNotMatch(source, /(?<![A-Za-z])[A-Z]:[\\/]+Users[\\/]+/i);
  assert.doesNotMatch(source, /(?<![A-Za-z])[A-Z]:[\\/][^\s'"]+/);
  assert.doesNotMatch(source, /\b[0-9a-f]{32}\b/i);
  assert.doesNotMatch(source, /\b\d{8,12}\b/);

  // Same-origin fetch only
  assert.match(source, /API_BASE\s*=\s*['"]\/api\/yunxi-qq-core['"]/);
  assert.match(source, /credentials:\s*['"]same-origin['"]/);

  // Verify every client API call route matches the documented contract
  const routesInClient = [
    ['/status', 'GET /api/yunxi-qq-core/status'],
    ['/models', 'GET /api/yunxi-qq-core/models'],
    ['/reconnect', 'POST /api/yunxi-qq-core/reconnect'],
    ['/sessions', 'GET /api/yunxi-qq-core/sessions'],
    ['/sessions/reset', 'POST /api/yunxi-qq-core/sessions/reset'],
    ['/schedules', 'GET /api/yunxi-qq-core/schedules'],
    ['/schedules/', 'DELETE /api/yunxi-qq-core/schedules/'],
    ['/overrides', 'GET /api/yunxi-qq-core/overrides'],
  ];
  for (const [subpath, label] of routesInClient) {
    assert.ok(source.includes(`'${subpath}'`), `client.js must call ${label}`);
  }
  assert.equal(EXPECTED_CORE_ENDPOINTS.length, 10);

  // Cross-check backend src/ route registrations when web routes module is present
  const srcDir = join(PLUGIN_DIR, 'src');
  if (existsSync(srcDir)) {
    const srcFiles = readdirSync(srcDir, { recursive: true })
      .filter((f) => String(f).endsWith('.js'))
      .map((f) => readFileSync(join(srcDir, String(f)), 'utf8'))
      .join('\n');
    if (srcFiles.includes('/api/yunxi-qq-core')) {
      for (const expectedSub of ['/status', '/models', '/reconnect', '/sessions', '/sessions/reset', '/schedules', '/overrides']) {
        assert.ok(
          srcFiles.includes(expectedSub),
          `Backend src/ must register ${expectedSub} called by client.js`,
        );
      }
    }
  }
});
