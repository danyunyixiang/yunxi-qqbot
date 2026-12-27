import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { MEDIA_OVERRIDE_WHITELIST } from '../src/config.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIR = resolve(__dirname, '..');
const REPO_ROOT = resolve(PLUGIN_DIR, '..', '..');
const CLIENT_PATH = join(PLUGIN_DIR, 'client.js');
const PKG_PATH = join(PLUGIN_DIR, 'package.json');
const PATCH_PATH = join(PLUGIN_DIR, 'cordis.patch.yml');
const CAPTURE_PS1_PATH = join(REPO_ROOT, 'scripts', 'capture.ps1');
const PROFILE_PATCH_TMPL_PATH = join(REPO_ROOT, 'templates', 'profile', 'cordis.patch.yml.tmpl');
const PRIVATE_OVERRIDES_TMPL_PATH = resolve(REPO_ROOT, '..', 'yunxi-qqbot-private', 'overrides', 'qq-media.overrides.json.tmpl');

const EXPECTED_ID = 'yunxi-qq-media';

const EXPECTED_MEDIA_ENDPOINTS = [
  'GET /api/yunxi-qq-media/overrides',
  'POST /api/yunxi-qq-media/overrides',
  'GET /api/yunxi-qq-media/credential',
  'POST /api/yunxi-qq-media/credential',
  'GET /api/yunxi-qq-media/stickers',
  'POST /api/yunxi-qq-media/stickers/heal',
  'POST /api/yunxi-qq-media/health',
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
  Component.prototype.isReactComponent = true;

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
      pendingEffects.push({ idx, fn });
    }
  }

  function useCallback(fn) {
    return fn;
  }

  const React = {
    Component,
    createElement,
    useState,
    useEffect,
    useCallback,
  };

  function mount(fn, props = {}) {
    states = [];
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
    URL,
    encodeURIComponent,
  };
  vm.runInNewContext(source, sandbox, { filename: CLIENT_PATH });
  return { source, registered, sandbox };
}

async function flushMicrotasks() {
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
}

test('yunxi-qq-media/client.js has valid JS syntax and exact 3-way identity match', () => {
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

test('yunxi-qq-media/client.js registers settings.section via slots and wraps view in ErrorBoundary', () => {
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
  assert.equal(label, 'QQ 富媒体');

  // CSS style injected and removed cleanly on dispose
  assert.equal(doc.styles.length, 1);
  assert.equal(doc.styles[0].getAttribute('data-plugin-css'), EXPECTED_ID);
  for (const d of disposers) d();
  assert.equal(doc.styles.length, 0);

  // Root element wrapped in ErrorBoundary class component
  const rootEl = slotRegs[0].render({});
  const ErrorBoundary = rootEl.type;
  assert.equal(typeof ErrorBoundary, 'function');
  assert.equal(ErrorBoundary.prototype instanceof React.Component, true);
  assert.equal(typeof ErrorBoundary.getDerivedStateFromError, 'function');
  assert.equal(typeof ErrorBoundary.prototype.componentDidCatch, 'function');

  const eb = new ErrorBoundary({ title: 'QQ 富媒体', children: 'ok-media' });
  assert.equal(eb.render(), 'ok-media');

  const errState = ErrorBoundary.getDerivedStateFromError(new Error('media ui boom'));
  assert.equal(errState.hasError, true);
  eb.state = errState;
  assert.doesNotThrow(() => eb.componentDidCatch(errState.error, { componentStack: '' }));

  const fallback = eb.render();
  assert.equal(fallback.props.role, 'alert');
  assert.match(collectText(fallback), /media ui boom/);
  const retryBtn = findNodes(fallback, (n) => n.type === 'button')[0];
  assert.ok(retryBtn);
  retryBtn.props.onClick();
  assert.equal(eb.state.hasError, false);
});

test('yunxi-qq-media/client.js wires 4-Tab navigation, conditional Fish/Local TTS, independent labels, sticker filter/heal hierarchy, StickySaveBar, credential store and health check', async () => {
  const calls = [];
  let stickersHealed = false;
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

    if (method === 'GET' && url === '/api/yunxi-qq-media/overrides') {
      return json({
        ok: true,
        overridesPath: 'state/qq-media.overrides.json',
        whitelist: ['ttsBackend', 'fishVoices'],
        overrides: {},
        effective: {
          ttsBackend: 'fish',
          fishApiKeyEnv: 'FISH_AUDIO_API_KEY',
          fishModel: 's3-pro-free',
          fishDefaultVoiceId: 'voice-ref-demo-1',
          fishVoices: [
            { name: '主声线', referenceId: 'voice-ref-demo-1', style: '自然对话', volumeDb: 0 },
          ],
          fishFormat: 'wav',
          autoNormalizeVolume: true,
          targetLoudnessDb: -17,
          fishProxyUrl: 'http://127.0.0.1:7890',
          fishTimeoutMs: 45000,
          fishMaxRetries: 2,
          localTtsDefaultInstructions: '温柔自然',
          localTtsTimeoutMs: 300000,
          enableReminderDebounce: true,
          reminderCooldownTurns: 3,
          reminderRefreshTurns: 25,
          imageRatePrivateUnlimited: true,
          imageRateGroupGapSec: 30,
          imageRateGroupMaxPerHour: 10,
          maxTtsCacheFiles: 80,
          maxGeneratedImages: 100,
          maxPrivateTtsCacheFiles: 30,
          maxGroupTtsCacheFiles: 15,
          maxPrivateGeneratedImages: 30,
          maxGroupGeneratedImages: 15,
        },
        readonlyInfo: {
          comfyBaseUrl: 'http://127.0.0.1:8188',
          localTtsBaseUrl: 'http://127.0.0.1:7860',
          localTtsModel: 'Qwen/Qwen3-TTS',
          ttsOutputDir: 'cache/tts',
          generatedImageDir: 'cache/generated',
          stickerWorkspaceDir: 'workspace',
          yunxiQqConnected: true,
        },
      });
    }
    if (method === 'GET' && url.startsWith('/api/yunxi-qq-media/credential')) {
      return json({
        ok: true,
        envName: 'FISH_AUDIO_API_KEY',
        configured: true,
        source: 'credentials.yaml',
        writable: true,
        masked: '****abcd',
      });
    }
    if (method === 'POST' && url === '/api/yunxi-qq-media/credential') {
      const cleared = Boolean(parsedBody.clear || !parsedBody.value);
      return json({
        ok: true,
        action: cleared ? 'unset' : 'set',
        envName: parsedBody.envName || 'FISH_AUDIO_API_KEY',
        configured: !cleared,
        source: cleared ? null : 'credentials.yaml',
        writable: true,
        masked: cleared ? null : '****9999',
      });
    }
    if (method === 'GET' && url.startsWith('/api/yunxi-qq-media/stickers')) {
      if (stickersHealed) {
        return json({
          ok: true,
          indexPath: 'workspace/表情包收藏.json',
          facesDir: 'workspace/表情包',
          total: 2,
          existing: 2,
          missing: 0,
          healable: 0,
          stickers: [
            { name: '开心点头', summary: '点头', tags: ['开心'], filename: 'happy.png', path: 'workspace/表情包/happy.png', exists: true, needsHeal: false, at: '2026-12-16T00:00:00Z' },
            { name: '跨盘旧图', summary: '已修复', tags: ['旧'], filename: 'old.gif', path: 'workspace/表情包/old.gif', exists: true, needsHeal: false, at: '2026-12-15T00:00:00Z' },
          ],
        });
      }
      return json({
        ok: true,
        indexPath: 'workspace/表情包收藏.json',
        facesDir: 'workspace/表情包',
        total: 2,
        existing: 1,
        missing: 1,
        healable: 1,
        stickers: [
          { name: '开心点头', summary: '点头', tags: ['开心'], filename: 'happy.png', path: 'workspace/表情包/happy.png', exists: true, needsHeal: false, at: '2026-12-16T00:00:00Z' },
          { name: '跨盘旧图', summary: '待修', tags: ['旧'], filename: 'old.gif', path: '/old/old.gif', exists: false, needsHeal: true, at: '2026-12-15T00:00:00Z' },
        ],
      });
    }
    if (method === 'POST' && url === '/api/yunxi-qq-media/stickers/heal') {
      stickersHealed = true;
      return json({ ok: true, healed: 1, hashHealed: 0, pathRepaired: 1, total: 2, missing: 0 });
    }
    if (method === 'POST' && url === '/api/yunxi-qq-media/health') {
      return json({
        ok: true,
        checkedAt: '2026-12-16T02:00:00Z',
        comfyui: { ok: true, url: 'http://127.0.0.1:8188', status: 200, latencyMs: 12, error: null },
        tagger: { ok: true, pythonExists: true, pythonVersion: '3.12.14', taggerScriptExists: true, validatorScriptExists: true, error: null },
        tts: { ok: true, backend: 'fish', configured: true, detail: 'ready' },
        yunxiQq: { mounted: true, connected: true },
      });
    }
    if (method === 'POST' && url === '/api/yunxi-qq-media/overrides') {
      return json({
        ok: true,
        savedKeys: Object.keys(parsedBody || {}),
        toolsReregistered: true,
        reregisterCount: 2,
        overrides: parsedBody,
        effective: Object.assign({ ttsBackend: 'fish' }, parsedBody),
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

  const clickTab = (tabId) => {
    const btn = findNodes(tree, (n) => n.type === 'button' && n.props['data-tab'] === tabId)[0];
    assert.ok(btn, `Tab button '${tabId}' must exist`);
    btn.props.onClick();
    tree = app.render();
    return tree;
  };

  // Initial GETs strictly same-origin
  const initUrls = calls.map((c) => `${c.method} ${c.url}`);
  assert.ok(initUrls.includes('GET /api/yunxi-qq-media/overrides'));
  assert.ok(initUrls.includes('GET /api/yunxi-qq-media/credential'));
  assert.ok(initUrls.includes('GET /api/yunxi-qq-media/stickers'));
  for (const c of calls) {
    assert.equal(c.credentials, 'same-origin');
    assert.ok(c.url.startsWith('/api/yunxi-qq-media/'));
  }

  // Verify 4 primary tabs rendered & StickySaveBar hidden when dirtyCount === 0
  const navTabs = findNodes(tree, (n) => n.type === 'button' && n.props.role === 'tab');
  assert.deepEqual(navTabs.map((t) => t.props['data-tab']), ['overview', 'tts', 'stickers', 'limits']);
  assert.equal(findNodes(tree, (n) => n.props && n.props['data-section'] === 'sticky-save-bar').length, 0);

  // --- Tab 1: Overview & Health Check (single unified health button, zero duplicates) ---
  const healthBtns = findNodes(tree, (n) => n.type === 'button' && (n.props['data-action'] === 'health-check' || collectText(n).includes('立即检测') || collectText(n).includes('连通性体检')));
  assert.equal(healthBtns.length, 1, 'Duplicate health-check buttons must be merged into a single entry');
  assert.match(collectText(tree), /http:\/\/127\.0\.0\.1:8188/);
  assert.match(collectText(tree), /Qwen\/Qwen3-TTS/);
  await healthBtns[0].props.onClick();
  await flushMicrotasks();
  tree = app.render();
  assert.ok(calls.some((c) => c.method === 'POST' && c.url === '/api/yunxi-qq-media/health'));
  assert.match(collectText(tree), /在线就绪/);
  assert.match(collectText(tree), /3\.12\.14/);

  // --- Tab 2: TTS & Voices (conditional Fish/Local + independent <label> fix + credential store) ---
  clickTab('tts');
  assert.match(collectText(tree), /\*\*\*\*abcd/);
  assert.equal(findNodes(tree, (n) => n.props && n.props['data-tts-section'] === 'fish').length, 1);
  assert.equal(findNodes(tree, (n) => n.props && n.props['data-tts-section'] === 'local').length, 0);

  // Verify fishDefaultVoiceId has its own dedicated <label> with exactly 1 control
  const defaultVoiceLabel = findNodes(tree, (n) => n.type === 'label' && collectText(n).includes('fishDefaultVoiceId'))[0];
  assert.ok(defaultVoiceLabel, 'fishDefaultVoiceId must have its own <label>');
  const controlsInVoiceLabel = findNodes(defaultVoiceLabel, (n) => n.type === 'input' || n.type === 'select' || n.type === 'textarea');
  assert.equal(controlsInVoiceLabel.length, 1, 'fishDefaultVoiceId <label> must wrap strictly one input');
  assert.doesNotMatch(collectText(defaultVoiceLabel), /localTtsTimeoutMs/);

  // Switch ttsBackend -> local: Fish section collapses, Local section expands, localTtsTimeoutMs has its own <label>
  const backendSelect = findNodes(tree, (n) => n.type === 'select' && n.props['data-field'] === 'ttsBackend')[0];
  assert.ok(backendSelect);
  backendSelect.props.onChange({ target: { value: 'local' } });
  tree = app.render();
  assert.equal(findNodes(tree, (n) => n.props && n.props['data-tts-section'] === 'local').length, 1);
  assert.equal(findNodes(tree, (n) => n.props && n.props['data-tts-section'] === 'fish').length, 0);
  const localTimeoutLabel = findNodes(tree, (n) => n.type === 'label' && collectText(n).includes('localTtsTimeoutMs'))[0];
  assert.ok(localTimeoutLabel, 'localTtsTimeoutMs must have its own <label>');
  const controlsInTimeoutLabel = findNodes(localTimeoutLabel, (n) => n.type === 'input' || n.type === 'select' || n.type === 'textarea');
  assert.equal(controlsInTimeoutLabel.length, 1, 'localTtsTimeoutMs <label> must wrap strictly one input (focus bug fixed)');
  assert.doesNotMatch(collectText(localTimeoutLabel), /fishDefaultVoiceId/);
  // StickySaveBar shows 1 项未保存 when ttsBackend switched to local
  let stickyBar = findNodes(tree, (n) => n.props && n.props['data-section'] === 'sticky-save-bar')[0];
  assert.ok(stickyBar);
  assert.match(collectText(stickyBar), /1 项未保存/);

  // Switch back to fish -> dirty count returns to 0 & StickySaveBar hides
  findNodes(tree, (n) => n.type === 'select' && n.props['data-field'] === 'ttsBackend')[0].props.onChange({ target: { value: 'fish' } });
  tree = app.render();
  assert.equal(findNodes(tree, (n) => n.props && n.props['data-section'] === 'sticky-save-bar').length, 0);

  // Secure credential write via /credential (NEVER into /overrides!)
  const pwdInput = findNodes(tree, (n) => n.type === 'input' && n.props.type === 'password')[0];
  assert.ok(pwdInput);
  pwdInput.props.onChange({ target: { value: 'demo-secret-val' } });
  tree = app.render();
  const saveCredBtn = findNodes(tree, (n) => n.type === 'button' && collectText(n).includes('安全写入凭据'))[0];
  assert.ok(saveCredBtn);
  await saveCredBtn.props.onClick();
  await flushMicrotasks();
  const credSetCall = calls.find((c) => c.method === 'POST' && c.url === '/api/yunxi-qq-media/credential');
  assert.ok(credSetCall);
  assert.deepEqual(credSetCall.body, { envName: 'FISH_AUDIO_API_KEY', value: 'demo-secret-val' });

  // Clear credential via credentials.unset
  tree = app.render();
  const clearCredBtn = findNodes(tree, (n) => n.type === 'button' && collectText(n).includes('清除凭据'))[0];
  assert.ok(clearCredBtn);
  await clearCredBtn.props.onClick();
  await flushMicrotasks();
  const credClearCall = calls.filter((c) => c.method === 'POST' && c.url === '/api/yunxi-qq-media/credential')[1];
  assert.ok(credClearCall);
  assert.deepEqual(credClearCall.body, { envName: 'FISH_AUDIO_API_KEY', clear: true });

  // Add voice preset -> StickySaveBar count becomes 1
  tree = app.render();
  const addVoiceBtn = findNodes(tree, (n) => n.type === 'button' && collectText(n).includes('新增音色'))[0];
  assert.ok(addVoiceBtn);
  addVoiceBtn.props.onClick();
  tree = app.render();
  const voiceNameInputs = findNodes(tree, (n) => n.type === 'input' && n.props.placeholder === '例如：主声线');
  assert.equal(voiceNameInputs.length, 2);
  voiceNameInputs[1].props.onChange({ target: { value: '温柔声线' } });
  tree = app.render();
  const voiceRefInputs = findNodes(tree, (n) => n.type === 'input' && n.props.placeholder === '<VOICE_REFERENCE_ID>');
  voiceRefInputs[1].props.onChange({ target: { value: 'voice-ref-demo-2' } });
  tree = app.render();
  stickyBar = findNodes(tree, (n) => n.props && n.props['data-section'] === 'sticky-save-bar')[0];
  assert.ok(stickyBar);
  assert.match(collectText(stickyBar), /1 项未保存/);

  // --- Tab 4: Limits, Cache Quotas (<details> _shared) & Reminder Debounce ---
  clickTab('limits');
  const legacyDetails = findNodes(tree, (n) => n.type === 'details' && n.props['data-section'] === 'legacy-shared-quotas')[0];
  assert.ok(legacyDetails, 'Legacy _shared quotas must be collapsed inside <details>');
  assert.match(collectText(legacyDetails), /maxTtsCacheFiles/);
  assert.match(collectText(legacyDetails), /maxGeneratedImages/);

  const cooldownLabel = findNodes(tree, (n) => n.type === 'label' && collectText(n).includes('reminderCooldownTurns'))[0];
  assert.ok(cooldownLabel, 'client.js must render reminderCooldownTurns control');
  const cooldownInput = findNodes(cooldownLabel, (n) => n.type === 'input' && n.props.type === 'number')[0];
  assert.ok(cooldownInput);
  assert.equal(cooldownInput.props.value, '3');
  cooldownInput.props.onChange({ target: { value: '0' } });
  tree = app.render();

  // StickySaveBar must now show exactly 2 项未保存 (fishVoices + reminderCooldownTurns)
  stickyBar = findNodes(tree, (n) => n.props && n.props['data-section'] === 'sticky-save-bar')[0];
  assert.ok(stickyBar);
  assert.match(collectText(stickyBar), /2 项未保存/);

  // Save via StickySaveBar -> triggers reregisterTools confirmation, sends ZERO fishApiKey, and hides StickySaveBar
  const saveOverridesBtn = findNodes(stickyBar, (n) => n.type === 'button' && collectText(n).includes('保存设置并刷新工具描述'))[0];
  assert.ok(saveOverridesBtn);
  await saveOverridesBtn.props.onClick();
  await flushMicrotasks();
  tree = app.render();
  const ovSaveCall = calls.find((c) => c.method === 'POST' && c.url === '/api/yunxi-qq-media/overrides');
  assert.ok(ovSaveCall);
  assert.equal(Object.prototype.hasOwnProperty.call(ovSaveCall.body, 'fishApiKey'), false);
  assert.equal(ovSaveCall.body.reminderCooldownTurns, 0);
  assert.equal(ovSaveCall.body.fishVoices.length, 2);
  assert.equal(ovSaveCall.body.fishVoices[1].referenceId, 'voice-ref-demo-2');
  assert.match(collectText(tree), /reregisterTools/);
  assert.equal(findNodes(tree, (n) => n.props && n.props['data-section'] === 'sticky-save-bar').length, 0);

  // Verify Discard button in StickySaveBar clears unsaved draft
  const gapLabel = findNodes(tree, (n) => n.type === 'label' && collectText(n).includes('imageRateGroupGapSec'))[0];
  findNodes(gapLabel, (n) => n.type === 'input')[0].props.onChange({ target: { value: '45' } });
  tree = app.render();
  stickyBar = findNodes(tree, (n) => n.props && n.props['data-section'] === 'sticky-save-bar')[0];
  assert.match(collectText(stickyBar), /1 项未保存/);
  const discardBtn = findNodes(stickyBar, (n) => n.type === 'button' && collectText(n).includes('放弃修改'))[0];
  assert.ok(discardBtn);
  discardBtn.props.onClick();
  tree = app.render();
  assert.equal(findNodes(tree, (n) => n.props && n.props['data-section'] === 'sticky-save-bar').length, 0);

  // --- Tab 3: Stickers (filter pills + heal button visual hierarchy before/after heal) ---
  clickTab('stickers');
  assert.match(collectText(tree), /存在缺失\/待修复/);
  let healBtn = findNodes(tree, (n) => n.type === 'button' && n.props['data-action'] === 'stickers-heal')[0];
  assert.ok(healBtn);
  assert.match(healBtn.props.className, /\byqm-btn-primary\b/, 'Heal button must be primary when missing/healable > 0');

  // Filter pills: 全部 (2) vs 仅看异常 (1)
  assert.equal(findNodes(tree, (n) => n.props && n.props['data-sticker-item']).length, 2);
  const abnormalPill = findNodes(tree, (n) => n.type === 'button' && n.props['data-sticker-filter'] === 'abnormal')[0];
  assert.ok(abnormalPill);
  abnormalPill.props.onClick();
  tree = app.render();
  const filteredItems = findNodes(tree, (n) => n.props && n.props['data-sticker-item']);
  assert.equal(filteredItems.length, 1);
  assert.match(collectText(filteredItems[0]), /跨盘旧图/);

  const allPill = findNodes(tree, (n) => n.type === 'button' && n.props['data-sticker-filter'] === 'all')[0];
  allPill.props.onClick();
  tree = app.render();
  assert.equal(findNodes(tree, (n) => n.props && n.props['data-sticker-item']).length, 2);

  // One-click healHashStickers() -> transitions to healthy state & downgrades heal button to secondary
  healBtn = findNodes(tree, (n) => n.type === 'button' && n.props['data-action'] === 'stickers-heal')[0];
  await healBtn.props.onClick();
  await flushMicrotasks();
  tree = app.render();
  assert.ok(calls.some((c) => c.method === 'POST' && c.url === '/api/yunxi-qq-media/stickers/heal'));
  assert.match(collectText(tree), /路径完整/);
  const healedBtn = findNodes(tree, (n) => n.type === 'button' && n.props['data-action'] === 'stickers-heal')[0];
  assert.ok(healedBtn);
  assert.doesNotMatch(healedBtn.props.className, /\byqm-btn-primary\b/, 'Heal button must downgrade to secondary when library is healthy');

  app.unmount();
});

test('yunxi-qq-media/client.js enforces zero hardcoding, zero plaintext fishApiKey, zero extra ports, and route alignment', () => {
  const source = readFileSync(CLIENT_PATH, 'utf8');

  // Zero plaintext fishApiKey field anywhere in client.js (fishApiKeyEnv is fine)
  assert.doesNotMatch(source, /\bfishApiKey\b/);
  assert.doesNotMatch(source, /34569/);
  assert.doesNotMatch(source, /Access-Control-Allow-Origin/i);
  assert.doesNotMatch(source, /dsh-qq\/settings\.json/i);

  // Zero hardcoded personal paths, user profiles, 32-char Fish voice IDs, or personal QQ numbers
  assert.doesNotMatch(source, /(?<![A-Za-z])[A-Z]:[\\/]+Users[\\/]+/i);
  assert.doesNotMatch(source, /(?<![A-Za-z])[A-Z]:[\\/][^\s'"]+/);
  assert.doesNotMatch(source, /\b[0-9a-f]{32}\b/i);
  assert.doesNotMatch(source, /\b\d{8,12}\b/);

  // Same-origin fetch only
  assert.match(source, /API_BASE\s*=\s*['"]\/api\/yunxi-qq-media['"]/);
  assert.match(source, /credentials:\s*['"]same-origin['"]/);

  // Verify every client API route matches contract
  for (const sub of ['/overrides', '/credential', '/stickers', '/stickers/heal', '/health']) {
    assert.ok(source.includes(`'${sub}'`), `client.js must wire ${sub}`);
  }
  assert.equal(EXPECTED_MEDIA_ENDPOINTS.length, 7);

  // Cross-check backend src/ route registrations when web routes module is present
  const srcDir = join(PLUGIN_DIR, 'src');
  if (existsSync(srcDir)) {
    const srcFiles = readdirSync(srcDir, { recursive: true })
      .filter((f) => String(f).endsWith('.js'))
      .map((f) => readFileSync(join(srcDir, String(f)), 'utf8'))
      .join('\n');
    if (srcFiles.includes('/api/yunxi-qq-media')) {
      for (const expectedSub of ['/overrides', '/credential', '/stickers', '/stickers/heal', '/health']) {
        assert.ok(
          srcFiles.includes(expectedSub),
          `Backend src/ must register ${expectedSub} called by client.js`,
        );
      }
    }
  }
});

test('4-way 25-key media override whitelist stays strictly synchronized across config.js, client.js, capture.ps1, and private template', () => {
  const configKeys = [...MEDIA_OVERRIDE_WHITELIST];
  assert.equal(configKeys.length, 25, `expected 25 media override keys, got ${configKeys.length}`);
  assert.ok(configKeys.includes('reminderCooldownTurns'));

  const clientSrc = readFileSync(CLIENT_PATH, 'utf8');
  const clientMatch = /const\s+MEDIA_ALLOWED_KEYS\s*=\s*\[([\s\S]*?)\];/.exec(clientSrc);
  assert.ok(clientMatch, 'MEDIA_ALLOWED_KEYS array must exist in client.js');
  const clientKeys = [...clientMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(clientKeys, configKeys, 'client.js MEDIA_ALLOWED_KEYS must match config.js exact order');

  const captureSrc = readFileSync(CAPTURE_PS1_PATH, 'utf8');
  const captureMatch = /\$MediaAllowedKeys\s*=\s*@\(([\s\S]*?)\)/.exec(captureSrc);
  assert.ok(captureMatch, '$MediaAllowedKeys array must exist in scripts/capture.ps1');
  const captureKeys = [...captureMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(captureKeys, configKeys, 'scripts/capture.ps1 $MediaAllowedKeys must match config.js exact order');

  if (existsSync(PRIVATE_OVERRIDES_TMPL_PATH)) {
    const tmplObj = JSON.parse(readFileSync(PRIVATE_OVERRIDES_TMPL_PATH, 'utf8'));
    const tmplKeys = Object.keys(tmplObj);
    assert.deepEqual(
      tmplKeys,
      configKeys,
      'yunxi-qqbot-private/overrides/qq-media.overrides.json.tmpl keys must match config.js exact order',
    );
    assert.equal(tmplObj.reminderCooldownTurns, 3);
  }

  if (existsSync(PROFILE_PATCH_TMPL_PATH)) {
    const profilePatchSrc = readFileSync(PROFILE_PATCH_TMPL_PATH, 'utf8');
    assert.match(
      profilePatchSrc,
      /pinnedInjectBudget:\s*2[\r\n]+\s+pinnedInSystemSection:\s*true\b/,
      'templates/profile/cordis.patch.yml.tmpl must enable pinnedInSystemSection: true in dsh-mneme config',
    );
  }
});
