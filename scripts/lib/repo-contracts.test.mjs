import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { buildClients } from '../build-clients.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..', '..');
const BUILD_SCRIPT = join(REPO_ROOT, 'scripts', 'build-clients.mjs');
const SHARED_PRIMITIVES = join(REPO_ROOT, 'scripts', 'client-shared', 'ui-primitives.js');

const REPO_ROOT_PREFIXES = /^(?:plugins|scripts|docs|templates|assets)\//;
const PLUGIN_LOCAL_PREFIXES = /^(?:src|test|client-src)\//;
const PLUGIN_LOCAL_FILES = new Set(['client.js', 'package.json', 'cordis.patch.yml', 'README.md']);
const RUNTIME_OR_NON_REPO_PREFIXES = /^(?:state|workspace|cache|memes|runtimeRoot|backups|node_modules)\//i;
const SKIP_TOKEN_CHARS = /[*?{}<>$[\]~]|(?:\.\.\.)/;

function cleanCandidatePath(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  // Strip wrapping quotes/brackets/punctuation
  s = s.replace(/^['"`(]+/, '').replace(/['"`),.;:]+$/, '');
  // Strip #anchor and ?query
  s = s.replace(/#.*$/, '').replace(/\?.*$/, '');
  // Strip trailing :line or :line-line references
  s = s.replace(/:\d+(?:-\d+)?$/, '');
  // Normalize leading ./
  s = s.replace(/^\.\//, '');
  // Normalize backslashes only if it looks like a relative repo path
  if (s.includes('\\') && !/^[A-Za-z]:/.test(s)) {
    s = s.replace(/\\/g, '/');
  }
  return s;
}

function shouldCheckCandidate(token, isPluginDoc) {
  if (!token) return null;
  if (token.startsWith('/') || /^[a-z][a-z0-9+.-]*:\/\//i.test(token) || /^[A-Za-z]:[\\/]/.test(token)) {
    return null;
  }
  if (token.startsWith('mailto:')) return null;
  if (SKIP_TOKEN_CHARS.test(token)) return null;
  if (RUNTIME_OR_NON_REPO_PREFIXES.test(token)) return null;

  if (REPO_ROOT_PREFIXES.test(token)) {
    return { scope: 'repo', path: token };
  }
  if (isPluginDoc && (PLUGIN_LOCAL_PREFIXES.test(token) || PLUGIN_LOCAL_FILES.has(token))) {
    return { scope: 'doc', path: token };
  }
  return null;
}

/**
 * Extract verifiable repo-relative (or plugin-local) path references from Markdown text.
 * Scans inline backtick spans, Markdown links, and repo-prefixed command arguments in code blocks.
 */
function extractDocPathRefs(markdown, { isPluginDoc = false } = {}) {
  const refs = [];
  const seen = new Set();
  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
  let inFence = false;

  const pushRef = (candidate, lineNo, scopeOverride) => {
    const cleaned = cleanCandidatePath(candidate);
    const checked = scopeOverride
      ? (cleaned && !SKIP_TOKEN_CHARS.test(cleaned) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(cleaned) && !cleaned.startsWith('/') && !cleaned.startsWith('mailto:')
          ? { scope: scopeOverride, path: cleaned }
          : null)
      : shouldCheckCandidate(cleaned, isPluginDoc);
    if (!checked) return;
    const key = `${checked.scope}:${checked.path}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push({ line: lineNo, scope: checked.scope, ref: checked.path });
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;

    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }

    if (inFence) {
      // Inside fenced code blocks, only validate explicit repo-root path arguments (e.g. scripts/test-plugins.ps1)
      const fenceRe = /(?:^|[\s"'=])((?:plugins|scripts|docs|templates|assets)\/[A-Za-z0-9._/-]+)/g;
      let m;
      while ((m = fenceRe.exec(line)) !== null) {
        pushRef(m[1], lineNo);
      }
      continue;
    }

    // 1. Markdown links: [label](target)
    const linkRe = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let lm;
    while ((lm = linkRe.exec(line)) !== null) {
      const target = cleanCandidatePath(lm[1]);
      if (!target || target.startsWith('#') || target.startsWith('/') || /^[a-z][a-z0-9+.-]*:\/\//i.test(target) || target.startsWith('mailto:')) {
        continue;
      }
      if (SKIP_TOKEN_CHARS.test(target) || RUNTIME_OR_NON_REPO_PREFIXES.test(target)) continue;
      const scope = REPO_ROOT_PREFIXES.test(target) ? 'repo' : 'doc';
      pushRef(target, lineNo, scope);
    }

    // 2. Inline code spans: `...`
    const codeRe = /`([^`]+)`/g;
    let cm;
    while ((cm = codeRe.exec(line)) !== null) {
      const span = cm[1].trim();
      if (!span) continue;
      if (/\s/.test(span)) {
        // Command or snippet with spaces: inspect individual tokens that start with repo root prefixes
        for (const tok of span.split(/\s+/)) {
          const cleaned = cleanCandidatePath(tok);
          if (REPO_ROOT_PREFIXES.test(cleaned)) {
            pushRef(cleaned, lineNo);
          }
        }
      } else {
        pushRef(span, lineNo);
      }
    }
  }

  return refs;
}

function findBrokenDocRefs(docAbsPath, repoRoot = REPO_ROOT) {
  const relDoc = relative(repoRoot, docAbsPath).replace(/\\/g, '/');
  const isPluginDoc = /^plugins\/[^/]+\//.test(relDoc);
  const content = readFileSync(docAbsPath, 'utf8');
  const refs = extractDocPathRefs(content, { isPluginDoc });
  const broken = [];
  const docDir = dirname(docAbsPath);

  for (const item of refs) {
    const resolved = item.scope === 'repo'
      ? resolve(repoRoot, item.ref)
      : resolve(docDir, item.ref);
    if (!existsSync(resolved)) {
      broken.push({ doc: relDoc, line: item.line, ref: item.ref, resolved });
    }
  }
  return { refs, broken };
}

test('build-clients.mjs --check passes byte-level consistency check', () => {
  const out = execFileSync(process.execPath, [BUILD_SCRIPT, '--check'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  assert.match(out, /\[build-clients\]/);
});

test('documentation relative paths in AGENTS.md and plugin READMEs have zero dead links', () => {
  const docTargets = [
    join(REPO_ROOT, 'plugins', 'yunxi-qq-core', 'README.md'),
    join(REPO_ROOT, 'plugins', 'yunxi-qq-media', 'README.md'),
  ];
  const agentsPath = join(REPO_ROOT, 'AGENTS.md');
  if (existsSync(agentsPath)) {
    docTargets.unshift(agentsPath);
  }

  const allBroken = [];
  let checkedCount = 0;

  for (const docPath of docTargets) {
    assert.ok(existsSync(docPath), `Expected doc file to exist: ${docPath}`);
    const { refs, broken } = findBrokenDocRefs(docPath, REPO_ROOT);
    checkedCount += refs.length;
    allBroken.push(...broken);
  }

  assert.ok(checkedCount > 0, 'Dead-link checker must verify at least one real path reference');
  assert.deepEqual(
    allBroken,
    [],
    'Dead relative path(s) found in docs:\n' + allBroken.map((b) => `  ${b.doc}:${b.line} -> ${b.ref}`).join('\n'),
  );
});

test('doc dead-link extractor catches broken links and filters wildcards, placeholders, and URLs', () => {
  const sample = [
    'Valid: `scripts/build-clients.mjs`, `plugins/yunxi-qq-core/client.js:12-20`, [check](docs/UPDATE-CHECKLIST.md#top)',
    'Ignored: `plugins/*/client-src/*.js`, `workspace/<peer>/chat.md`, `runtimeRoot/{cache,memes}`, `https://example.com/a/b`, `/api/yunxi-qq-core/status`',
    'Broken: `scripts/does-not-exist-999.ps1` and [missing](docs/no-such-file.md)',
  ].join('\n');
  const refs = extractDocPathRefs(sample, { isPluginDoc: false });
  const paths = refs.map((r) => r.ref);
  assert.ok(paths.includes('scripts/build-clients.mjs'));
  assert.ok(paths.includes('plugins/yunxi-qq-core/client.js'));
  assert.ok(paths.includes('docs/UPDATE-CHECKLIST.md'));
  assert.ok(paths.includes('scripts/does-not-exist-999.ps1'));
  assert.ok(paths.includes('docs/no-such-file.md'));
  assert.equal(paths.some((p) => p.includes('*') || p.includes('<') || p.includes('{') || p.startsWith('http') || p.startsWith('/api')), false);
});

test('scripts/client-shared/ui-primitives.js meets size, prefix isolation, and Mock React contracts', async () => {
  const src = readFileSync(SHARED_PRIMITIVES, 'utf8');
  const lines = src.replace(/\r\n/g, '\n').trimEnd().split('\n');
  assert.ok(lines.length <= 150, `ui-primitives.js must be <= 150 lines (got ${lines.length})`);
  assert.match(src, /credentials:\s*'same-origin'/);
  assert.doesNotMatch(src, /\b(?:useMemo|useRef|Fragment)\b/);
  assert.doesNotMatch(src, /^\s*(?:import|export)\b/m);

  const calls = [];
  const sandbox = {
    console: { error() {} },
    fetch: async (url, opts) => {
      calls.push({ url, opts });
      return {
        ok: true,
        status: 200,
        headers: new Map([['content-type', 'application/json']]),
        json: async () => ({ ok: true, pong: 1 }),
      };
    },
  };
  vm.runInNewContext(src + '\nthis.createUiPrimitives = createUiPrimitives;', sandbox, { filename: 'ui-primitives.js' });

  class MockComponent {
    constructor(props) { this.props = props || {}; this.state = {}; }
    setState(patch) { this.state = Object.assign({}, this.state, typeof patch === 'function' ? patch(this.state) : patch); }
  }
  const MockReact = {
    Component: MockComponent,
    createElement: (type, props, ...children) => ({
      type,
      props: Object.assign({}, props || {}, { children: children.flat(Infinity).filter((c) => c != null && c !== false) }),
    }),
  };

  const yqc = sandbox.createUiPrimitives({ React: MockReact, prefix: 'yqc', styleId: 'yunxi-qq-core', apiBase: '/api/yunxi-qq-core', defaultTitle: 'QQ 通道' });
  const yqm = sandbox.createUiPrimitives({ React: MockReact, prefix: 'yqm', styleId: 'yunxi-qq-media', apiBase: '/api/yunxi-qq-media', defaultTitle: 'QQ 富媒体' });

  assert.match(yqc.baseCss, /\.yqc-sticky-bar\{/);
  assert.match(yqc.baseCss, /\.yqc-nav\{/);
  assert.doesNotMatch(yqc.baseCss, /yqm-/);
  assert.match(yqm.baseCss, /\.yqm-sticky-bar\{/);
  assert.doesNotMatch(yqm.baseCss, /yqc-/);

  // StickySaveBar hidden when dirtyCount === 0, shown when > 0
  assert.equal(yqc.StickySaveBar({ dirtyCount: 0 }), null);
  const bar = yqc.StickySaveBar({ dirtyCount: 3, onSave: () => {}, onDiscard: () => {} });
  assert.equal(bar.props.className, 'yqc-sticky-bar');
  assert.match(JSON.stringify(bar), /3 项未保存/);

  // SwitchControl toggles when enabled, ignores clicks when disabled
  let toggled = false;
  const sw = yqc.SwitchControl({ checked: false, onChange: (v) => { toggled = v; } });
  sw.props.onClick();
  assert.equal(toggled, true);

  // ErrorBoundary catches & resets
  const eb = new yqc.ErrorBoundary({ title: 'QQ 通道', children: 'ok' });
  assert.equal(eb.render(), 'ok');
  eb.state = yqc.ErrorBoundary.getDerivedStateFromError(new Error('boom'));
  const alertEl = eb.render();
  assert.equal(alertEl.props.role, 'alert');

  // apiGet enforces same-origin credentials
  const res = await yqc.apiGet('/status');
  assert.equal(res.pong, 1);
  assert.equal(calls[0].url, '/api/yunxi-qq-core/status');
  assert.equal(calls[0].opts.credentials, 'same-origin');
});

test('build-clients.mjs builds valid ModuleLoader bundle, detects drift, and rejects forbidden syntax', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'yunxi-build-clients-'));
  try {
    mkdirSync(join(scratch, 'scripts', 'client-shared'), { recursive: true });
    writeFileSync(
      join(scratch, 'scripts', 'client-shared', 'ui-primitives.js'),
      readFileSync(SHARED_PRIMITIVES, 'utf8'),
    );

    const pluginSrcDir = join(scratch, 'plugins', 'demo-plugin', 'client-src');
    mkdirSync(pluginSrcDir, { recursive: true });
    writeFileSync(
      join(pluginSrcDir, 'manifest.json'),
      JSON.stringify({
        id: 'demo-plugin',
        shared: ['ui-primitives.js'],
        fragments: ['entry.js'],
      }, null, 2),
    );
    writeFileSync(
      join(pluginSrcDir, 'entry.js'),
      "const PLUGIN_ID = 'demo-plugin';\nconst inject = ['slots'];\nfunction apply() {}\n",
    );

    // 1. Build & --check pass
    const built = buildClients({ repoRoot: scratch, plugin: 'demo-plugin', check: false });
    assert.equal(built.ok, true);
    assert.equal(built.targets, 1);

    const outPath = join(scratch, 'plugins', 'demo-plugin', 'client.js');
    const outCode = readFileSync(outPath, 'utf8');
    assert.doesNotMatch(outCode, /sourceMappingURL/i);
    assert.doesNotMatch(outCode, /(?<![A-Za-z])[A-Z]:[\\/]/);

    const checkOk = buildClients({ repoRoot: scratch, plugin: 'demo-plugin', check: true });
    assert.equal(checkOk.ok, true);
    assert.equal(checkOk.results[0].status, 'ok');

    // 2. Drift detection catches 1-byte modification
    writeFileSync(outPath, outCode + ' ');
    const checkDrift = buildClients({ repoRoot: scratch, plugin: 'demo-plugin', check: true });
    assert.equal(checkDrift.ok, false);
    assert.equal(checkDrift.results[0].status, 'drift');

    // 3. Rejects import/export in fragment
    writeFileSync(join(pluginSrcDir, 'entry.js'), "import x from 'y';\nconst PLUGIN_ID = 'demo-plugin';\n");
    assert.throws(() => buildClients({ repoRoot: scratch, plugin: 'demo-plugin' }), /forbidden ESM syntax/i);

    // 4. Rejects useMemo / useRef / Fragment
    writeFileSync(join(pluginSrcDir, 'entry.js'), "const r = React.useRef(null);\nconst PLUGIN_ID = 'demo-plugin';\n");
    assert.throws(() => buildClients({ repoRoot: scratch, plugin: 'demo-plugin' }), /forbidden React primitive 'useRef'/i);

    // 5. Rejects syntax errors via vm.Script
    writeFileSync(join(pluginSrcDir, 'entry.js'), 'function broken( {\n');
    assert.throws(() => buildClients({ repoRoot: scratch, plugin: 'demo-plugin' }), /failed syntax validation/i);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
