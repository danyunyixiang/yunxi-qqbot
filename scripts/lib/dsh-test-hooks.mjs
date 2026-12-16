import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SHIM_PREFIX = 'dsh-test-shim:';

const SHIM_SOURCES = new Map([
  [
    '@deepseek-ai/cordis',
    `
export class Service {
  constructor(ctx, name, immediate = false) {
    this.ctx = ctx;
    this.name = name;
    this.immediate = immediate;
    if (ctx && name) {
      if (ctx._services) {
        ctx._services.set(name, this);
        ctx[name] = this;
        if (ctx.root) ctx.root[name] = this;
      }
      const notify = () => {
        if (typeof ctx.provide === 'function') {
          ctx.provide(name, this);
        }
      };
      if (immediate) {
        notify();
      } else {
        queueMicrotask(notify);
      }
    }
  }
}

export class Context {
  constructor(parent = null) {
    this.parent = parent;
    this.root = parent ? parent.root : this;
    this.fiber = { uid: Math.random().toString(36).slice(2) };
    this._services = parent ? parent._services : new Map();
    this._listeners = new Map();
    this._disposers = [];
    this._waiters = parent ? parent._waiters : [];
    this.reflect = {
      get: (name) => this.get(name),
    };
  }

  get(name) {
    return this._services.get(name);
  }

  provide(name, value) {
    this._services.set(name, value);
    this[name] = value;
    this.root[name] = value;
    for (const waiter of [...this._waiters]) {
      waiter();
    }
    return () => {
      if (this._services.get(name) === value) {
        this._services.delete(name);
      }
    };
  }

  set(name, value) {
    return this.provide(name, value);
  }

  on(event, listener) {
    let set = this._listeners.get(event);
    if (!set) {
      set = new Set();
      this._listeners.set(event, set);
    }
    set.add(listener);
    const off = () => set.delete(listener);
    if (event === 'dispose') {
      this._disposers.push(listener);
    }
    return off;
  }

  emit(event, ...args) {
    const set = this._listeners.get(event);
    if (!set) return;
    for (const fn of [...set]) {
      fn(...args);
    }
  }

  effect(fn) {
    const disposer = fn();
    if (typeof disposer === 'function') {
      this._disposers.push(disposer);
      return disposer;
    }
    return () => {};
  }

  inject(deps, callback) {
    const required = Array.isArray(deps)
      ? deps
      : deps && typeof deps === 'object'
        ? Object.keys(deps).filter((k) => deps[k] !== false)
        : [];
    let child = null;
    let disposed = false;

    const tryMount = () => {
      if (disposed || child) return;
      if (!required.every((dep) => this._services.has(dep))) return;
      child = new Context(this);
      for (const dep of required) {
        const svc = this._services.get(dep);
        // Mirror real Cordis v4 Service[symbols.extend]: prototype-delegated object
        // so tests catch JS private fields on Service subclasses!
        child[dep] = svc instanceof Service ? Object.assign(Object.create(svc), { ctx: child }) : svc;
      }
      callback(child);
    };

    this._waiters.push(tryMount);
    tryMount();

    const stop = () => {
      if (disposed) return;
      disposed = true;
      const idx = this._waiters.indexOf(tryMount);
      if (idx >= 0) this._waiters.splice(idx, 1);
      if (child) {
        child.dispose();
        child = null;
      }
    };
    this._disposers.push(stop);
    return stop;
  }

  logger(scope = 'test') {
    return {
      scope,
      info() {},
      warn() {},
      error() {},
      debug() {},
    };
  }

  dispose() {
    const items = this._disposers.splice(0).reverse();
    for (const fn of items) {
      try {
        fn();
      } catch {
        // Ignore cleanup errors in test harness
      }
    }
    this._listeners.clear();
  }
}

export default { Context, Service };
`,
  ],
  [
    '@deepseek-ai/schemastery',
    `
function cloneDefault(value) {
  if (value === null || typeof value !== 'object') return value;
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function makeNode(type, extra = {}) {
  const state = {
    type,
    meta: {},
    hasDefault: false,
    defaultValue: undefined,
    dict: extra.dict,
    inner: extra.inner,
    list: extra.list,
    value: extra.value,
  };

  const apply = (input) => {
    if (input === undefined) {
      if (state.hasDefault) return cloneDefault(state.defaultValue);
      if (state.type === 'object' && state.dict) {
        const out = {};
        for (const [k, child] of Object.entries(state.dict)) {
          const v = typeof child === 'function' ? child(undefined) : undefined;
          if (v !== undefined) out[k] = v;
        }
        return out;
      }
      return undefined;
    }

    if (state.type === 'object' && state.dict && input && typeof input === 'object' && !Array.isArray(input)) {
      const out = { ...input };
      for (const [k, child] of Object.entries(state.dict)) {
        const v = typeof child === 'function' ? child(input[k]) : input[k];
        if (v !== undefined) out[k] = v;
      }
      return out;
    }

    if (state.type === 'array' && Array.isArray(input) && typeof state.inner === 'function') {
      return input.map((item) => state.inner(item));
    }

    return input;
  };

  Object.defineProperties(apply, {
    type: { get: () => state.type, enumerable: true },
    meta: { get: () => state.meta, enumerable: true },
    dict: { get: () => state.dict, enumerable: true },
    inner: { get: () => state.inner, enumerable: true },
    list: { get: () => state.list, enumerable: true },
    value: { get: () => state.value, enumerable: true },
  });

  apply.default = (val) => {
    state.hasDefault = true;
    state.defaultValue = val;
    state.meta.default = val;
    return apply;
  };
  apply.description = (text) => {
    state.meta.description = text;
    return apply;
  };
  apply.role = (role) => {
    state.meta.role = role;
    return apply;
  };
  apply.min = (n) => {
    state.meta.min = n;
    return apply;
  };
  apply.max = (n) => {
    state.meta.max = n;
    return apply;
  };
  apply.step = (n) => {
    state.meta.step = n;
    return apply;
  };
  apply.pattern = (re) => {
    state.meta.pattern = re;
    return apply;
  };
  apply.required = (flag = true) => {
    state.meta.required = flag;
    return apply;
  };
  apply.hidden = (flag = true) => {
    state.meta.hidden = flag;
    return apply;
  };
  apply.experimental = (flag = true) => {
    state.meta.experimental = flag;
    return apply;
  };
  apply.deprecated = (flag = true) => {
    state.meta.deprecated = flag;
    return apply;
  };
  apply.collapse = (flag = true) => {
    state.meta.collapse = flag;
    return apply;
  };
  apply.extra = (k, v) => {
    state.meta[k] = v;
    return apply;
  };

  return apply;
}

const Schema = {
  object: (dict = {}) => makeNode('object', { dict }),
  string: () => makeNode('string'),
  number: () => makeNode('number'),
  natural: () => makeNode('natural'),
  percent: () => makeNode('percent'),
  boolean: () => makeNode('boolean'),
  array: (inner) => makeNode('array', { inner }),
  dict: (inner) => makeNode('dict', { inner }),
  union: (list = []) => makeNode('union', { list }),
  intersect: (list = []) => makeNode('intersect', { list }),
  tuple: (list = []) => makeNode('tuple', { list }),
  const: (value) => makeNode('const', { value }),
  any: () => makeNode('any'),
};

export default Schema;
`,
  ],
  [
    '@deepseek-ai/dsh-llm',
    `
import { randomUUID } from 'node:crypto';

function normalizeContent(content) {
  if (typeof content === 'string') {
    return [{ type: 'text', text: content }];
  }
  if (Array.isArray(content)) {
    return content;
  }
  return [];
}

export function createMessage(input = {}) {
  if (typeof input === 'string') {
    return {
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text: input }],
      timestamp: Date.now(),
    };
  }
  const { role = 'user', content = [], ...rest } = input || {};
  return {
    id: rest.id ?? randomUUID(),
    timestamp: rest.timestamp ?? Date.now(),
    ...rest,
    role,
    content: normalizeContent(content),
  };
}

export function createUserMessage(input = {}) {
  if (typeof input === 'string' || Array.isArray(input)) {
    return createMessage({ role: 'user', content: input });
  }
  return createMessage({ ...(input || {}), role: 'user' });
}

export default { createMessage, createUserMessage };
`,
  ],
  [
    '@deepseek-ai/dsh-tools',
    `
export function defineTool(definition) {
  if (!definition || typeof definition !== 'object') {
    throw new TypeError('defineTool expects a tool definition object');
  }
  if (!definition.name || typeof definition.name !== 'string') {
    throw new TypeError('defineTool requires a non-empty string name');
  }
  return definition;
}

export default { defineTool };
`,
  ],
]);

// Alias unscoped cordis / schemastery to the same shims when absent locally
const ALIASES = new Map([
  ['cordis', '@deepseek-ai/cordis'],
  ['schemastery', '@deepseek-ai/schemastery'],
]);

function tryHostNodeModules(specifier) {
  const hostDir = process.env.DSH_HOST_NODE_MODULES;
  if (!hostDir) return null;
  const candidate = join(hostDir, ...specifier.split('/'), 'package.json');
  if (existsSync(candidate)) {
    return pathToFileURL(candidate).href;
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  const canonical = ALIASES.get(specifier) ?? specifier;
  if (SHIM_SOURCES.has(canonical)) {
    try {
      return await nextResolve(specifier, context);
    } catch {
      const hostPkg = tryHostNodeModules(specifier);
      if (hostPkg) {
        return nextResolve(specifier, { ...context, parentURL: hostPkg });
      }
      return {
        url: `${SHIM_PREFIX}${encodeURIComponent(canonical)}`,
        shortCircuit: true,
      };
    }
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.startsWith(SHIM_PREFIX)) {
    const key = decodeURIComponent(url.slice(SHIM_PREFIX.length));
    const source = SHIM_SOURCES.get(key);
    if (!source) {
      throw new Error(`Unknown DSH test shim: ${key}`);
    }
    return {
      format: 'module',
      source,
      shortCircuit: true,
    };
  }
  return nextLoad(url, context);
}
