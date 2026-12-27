#!/usr/bin/env node
/**
 * Zero-dependency client bundle assembler for DSHTavern `window.__ModuleLoader__` plugins.
 *
 * Usage:
 *   node scripts/build-clients.mjs                   # Build all plugins with client-src/manifest.json
 *   node scripts/build-clients.mjs --plugin <name>   # Build a single plugin
 *   node scripts/build-clients.mjs --check           # Byte-level drift check (no writes)
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
export const DEFAULT_REPO_ROOT = resolve(__dirname, '..');

const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]*$/;
const FORBIDDEN_REACT_RE = /\b(useMemo|useRef|Fragment)\b/;
const FORBIDDEN_ESM_RE = /^\s*(import\b(?:\s|['"*{])|export\b(?:\s|[{*]))/m;
const SOURCE_MAP_RE = /sourceMappingURL\s*=/i;

/**
 * Strip JS line/block comments while preserving string/template literals and newlines,
 * so static guard checks never false-trigger on comments while catching real code.
 */
export function stripJsComments(source) {
  let out = '';
  let i = 0;
  const len = source.length;
  let state = 'code'; // code | single | double | template | line | block
  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];
    if (state === 'code') {
      if (ch === '/' && next === '/') {
        state = 'line';
        i += 2;
        continue;
      }
      if (ch === '/' && next === '*') {
        state = 'block';
        i += 2;
        continue;
      }
      if (ch === "'") state = 'single';
      else if (ch === '"') state = 'double';
      else if (ch === '`') state = 'template';
      out += ch;
      i += 1;
    } else if (state === 'line') {
      if (ch === '\n') {
        state = 'code';
        out += '\n';
      }
      i += 1;
    } else if (state === 'block') {
      if (ch === '*' && next === '/') {
        state = 'code';
        i += 2;
      } else {
        if (ch === '\n') out += '\n';
        i += 1;
      }
    } else if (state === 'single' || state === 'double' || state === 'template') {
      const quote = state === 'single' ? "'" : state === 'double' ? '"' : '`';
      if (ch === '\\' && i + 1 < len) {
        out += ch + next;
        i += 2;
        continue;
      }
      if (ch === quote) state = 'code';
      out += ch;
      i += 1;
    }
  }
  return out;
}

function ensureWithin(baseDir, targetPath, label) {
  const rel = relative(baseDir, targetPath);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`${label} escapes allowed directory: ${targetPath}`);
  }
}

function normalizeLf(text) {
  return String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function indentBlock(text, spaces = '    ') {
  const trimmed = normalizeLf(text).replace(/^\n+/, '').replace(/\n+$/, '');
  if (!trimmed) return '';
  return trimmed
    .split('\n')
    .map((line) => (line.length > 0 ? spaces + line : ''))
    .join('\n');
}

export function validateFragmentSource(code, label) {
  if (SOURCE_MAP_RE.test(code)) {
    throw new Error(`[${label}] forbidden sourceMappingURL directive detected`);
  }
  const stripped = stripJsComments(code);
  const esmMatch = FORBIDDEN_ESM_RE.exec(stripped);
  if (esmMatch) {
    throw new Error(`[${label}] forbidden ESM syntax (${esmMatch[1].trim()}) in client fragment; use pure JS fragments without import/export`);
  }
  const reactMatch = FORBIDDEN_REACT_RE.exec(stripped);
  if (reactMatch) {
    throw new Error(`[${label}] forbidden React primitive '${reactMatch[1]}' (Mock React supports only Component, createElement, useState, useEffect, useCallback)`);
  }
}

export function discoverTargets(repoRoot = DEFAULT_REPO_ROOT, pluginFilter = '') {
  const pluginsDir = join(repoRoot, 'plugins');
  if (pluginFilter) {
    if (!PLUGIN_ID_RE.test(pluginFilter)) {
      throw new Error(`Invalid --plugin name: '${pluginFilter}'`);
    }
    const pluginDir = join(pluginsDir, pluginFilter);
    const manifestPath = join(pluginDir, 'client-src', 'manifest.json');
    if (!existsSync(manifestPath)) {
      throw new Error(`Plugin '${pluginFilter}' has no client-src/manifest.json at ${relative(repoRoot, manifestPath)}`);
    }
    return [{ pluginName: pluginFilter, pluginDir, manifestPath }];
  }

  if (!existsSync(pluginsDir)) return [];
  const entries = readdirSync(pluginsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const targets = [];
  for (const name of entries) {
    const pluginDir = join(pluginsDir, name);
    const manifestPath = join(pluginDir, 'client-src', 'manifest.json');
    if (existsSync(manifestPath)) {
      targets.push({ pluginName: name, pluginDir, manifestPath });
    }
  }
  return targets;
}

export function assembleClient({ repoRoot = DEFAULT_REPO_ROOT, pluginName, pluginDir, manifestPath }) {
  const rawManifest = readFileSync(manifestPath, 'utf8');
  let manifest;
  try {
    manifest = JSON.parse(rawManifest);
  } catch (err) {
    throw new Error(`Invalid JSON in ${pluginName}/client-src/manifest.json: ${err.message}`);
  }

  const id = typeof manifest.id === 'string' ? manifest.id.trim() : '';
  if (!id || !PLUGIN_ID_RE.test(id)) {
    throw new Error(`${pluginName}/client-src/manifest.json: 'id' must be a valid plugin id`);
  }
  if (pluginName && id !== pluginName) {
    throw new Error(`${pluginName}/client-src/manifest.json: 'id' ('${id}') must match plugin directory '${pluginName}'`);
  }

  const clientSrcDir = dirname(manifestPath);
  const sharedDir = join(repoRoot, 'scripts', 'client-shared');
  const outputRel = typeof manifest.output === 'string' && manifest.output.trim() ? manifest.output.trim() : '../client.js';
  const outputPath = resolve(clientSrcDir, outputRel);
  ensureWithin(pluginDir, outputPath, 'manifest.output');

  const sharedList = manifest.shared === undefined ? ['ui-primitives.js'] : manifest.shared;
  if (!Array.isArray(sharedList) || sharedList.some((s) => typeof s !== 'string' || !s.trim())) {
    throw new Error(`${id}/client-src/manifest.json: 'shared' must be an array of relative file names`);
  }

  const fragmentList = manifest.fragments;
  if (!Array.isArray(fragmentList) || fragmentList.length === 0 || fragmentList.some((f) => typeof f !== 'string' || !f.trim())) {
    throw new Error(`${id}/client-src/manifest.json: 'fragments' must be a non-empty array of relative file paths`);
  }

  const exportsCfg = manifest.exports && typeof manifest.exports === 'object' ? manifest.exports : {};
  const expName = typeof exportsCfg.name === 'string' ? exportsCfg.name.trim() : 'PLUGIN_ID';
  const expInject = typeof exportsCfg.inject === 'string' ? exportsCfg.inject.trim() : 'inject';
  const expApply = typeof exportsCfg.apply === 'string' ? exportsCfg.apply.trim() : 'apply';
  for (const [k, v] of [['name', expName], ['inject', expInject], ['apply', expApply]]) {
    if (!IDENTIFIER_RE.test(v)) {
      throw new Error(`${id}/client-src/manifest.json: exports.${k} ('${v}') is not a valid JS identifier`);
    }
  }

  const headerLines = Array.isArray(manifest.header) && manifest.header.length > 0
    ? manifest.header.map((l) => String(l))
    : [
        `${id} — browser settings console (zero-build ModuleLoader bundle).`,
      ];

  const blocks = [];

  for (const sharedFile of sharedList) {
    const abs = resolve(sharedDir, sharedFile);
    ensureWithin(sharedDir, abs, `manifest.shared '${sharedFile}'`);
    if (!existsSync(abs)) {
      throw new Error(`${id}: missing shared file '${sharedFile}' in scripts/client-shared/`);
    }
    const code = readFileSync(abs, 'utf8');
    validateFragmentSource(code, `shared/${sharedFile}`);
    const indented = indentBlock(code);
    if (indented) blocks.push(indented);
  }

  for (const fragFile of fragmentList) {
    const abs = resolve(clientSrcDir, fragFile);
    ensureWithin(clientSrcDir, abs, `manifest.fragments '${fragFile}'`);
    if (!existsSync(abs)) {
      throw new Error(`${id}: missing client fragment '${fragFile}' in client-src/`);
    }
    const code = readFileSync(abs, 'utf8');
    validateFragmentSource(code, `${id}/client-src/${fragFile}`);
    const indented = indentBlock(code);
    if (indented) blocks.push(indented);
  }

  const headerBlock = [
    '/**',
    ...headerLines.map((line) => (line ? ` * ${line}` : ' *')),
    ' */',
  ].join('\n');

  const assembled = [
    headerBlock,
    'window.__ModuleLoader__.load({',
    `  id: '${id}',`,
    '  factory: (require) => {',
    '    const module = { exports: {} };',
    '    const exports = module.exports;',
    "    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });",
    '',
    "    const React = require('react');",
    '    const h = React.createElement;',
    '    const { useState, useEffect, useCallback } = React;',
    '',
    blocks.join('\n\n'),
    '',
    `    exports.name = ${expName};`,
    `    exports.inject = ${expInject};`,
    `    exports.apply = ${expApply};`,
    '    return module.exports;',
    '  },',
    '});',
    '',
  ].join('\n');

  if (SOURCE_MAP_RE.test(assembled)) {
    throw new Error(`${id}: assembled output must not contain sourceMappingURL`);
  }

  // Full V8 syntax validation without executing side effects
  try {
    new vm.Script(assembled, { filename: `${id}/client.js` });
  } catch (err) {
    throw new Error(`${id}: assembled client.js failed syntax validation: ${err.message}`);
  }

  return { id, outputPath, code: assembled };
}

export function buildClients({ repoRoot = DEFAULT_REPO_ROOT, plugin = '', check = false } = {}) {
  const targets = discoverTargets(repoRoot, plugin);
  if (targets.length === 0) {
    return { targets: 0, results: [], ok: true };
  }

  const results = [];
  let allMatch = true;

  for (const target of targets) {
    const built = assembleClient({ repoRoot, ...target });
    const expectedBytes = Buffer.from(built.code, 'utf8');

    if (check) {
      if (!existsSync(built.outputPath)) {
        allMatch = false;
        results.push({ id: built.id, outputPath: built.outputPath, status: 'missing' });
        continue;
      }
      const actualBytes = readFileSync(built.outputPath);
      const matches = Buffer.compare(actualBytes, expectedBytes) === 0;
      if (!matches) allMatch = false;
      results.push({
        id: built.id,
        outputPath: built.outputPath,
        status: matches ? 'ok' : 'drift',
        expectedSize: expectedBytes.length,
        actualSize: actualBytes.length,
      });
    } else {
      writeFileSync(built.outputPath, expectedBytes);
      results.push({
        id: built.id,
        outputPath: built.outputPath,
        status: 'written',
        size: expectedBytes.length,
      });
    }
  }

  return { targets: targets.length, results, ok: allMatch };
}

export function parseCliArgs(argv) {
  let plugin = '';
  let check = false;
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--check') {
      check = true;
    } else if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--plugin') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('--plugin requires a plugin directory name');
      }
      plugin = next;
      i += 1;
    } else if (arg.startsWith('--plugin=')) {
      plugin = arg.slice('--plugin='.length);
      if (!plugin) throw new Error('--plugin= requires a plugin directory name');
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { plugin, check, help };
}

function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node scripts/build-clients.mjs [--plugin <name>] [--check]');
    return 0;
  }

  const summary = buildClients({
    repoRoot: DEFAULT_REPO_ROOT,
    plugin: args.plugin,
    check: args.check,
  });

  if (summary.targets === 0) {
    const mode = args.check ? 'check' : 'build';
    console.log(`[build-clients] 0 targets found (no plugins/*/client-src/manifest.json); ${mode} passed.`);
    return 0;
  }

  for (const r of summary.results) {
    const rel = relative(DEFAULT_REPO_ROOT, r.outputPath).replace(/\\/g, '/');
    if (r.status === 'written') {
      console.log(`[build-clients] BUILT ${r.id} -> ${rel} (${r.size} bytes)`);
    } else if (r.status === 'ok') {
      console.log(`[build-clients] OK ${r.id} (${rel}, ${r.expectedSize} bytes)`);
    } else if (r.status === 'missing') {
      console.error(`[build-clients] MISSING ${r.id}: ${rel} does not exist (run: node scripts/build-clients.mjs --plugin ${r.id})`);
    } else if (r.status === 'drift') {
      console.error(`[build-clients] DRIFT ${r.id}: ${rel} differs from client-src (actual=${r.actualSize}B, expected=${r.expectedSize}B; run: node scripts/build-clients.mjs --plugin ${r.id})`);
    }
  }

  return summary.ok ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  try {
    process.exitCode = main();
  } catch (err) {
    console.error(`[build-clients] ERROR: ${err && err.message ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}
