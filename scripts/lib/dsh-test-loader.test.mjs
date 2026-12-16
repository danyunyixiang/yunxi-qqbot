import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Context, Service } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import { createMessage, createUserMessage } from '@deepseek-ai/dsh-llm';
import { defineTool } from '@deepseek-ai/dsh-tools';

test('dsh-test-loader resolves Cordis Context and Service shim', async () => {
  const ctx = new Context();
  class DemoService extends Service {
    constructor(c) {
      super(c, 'demoSvc');
      this.value = 42;
    }
  }
  let observed = 0;
  let disposed = false;
  ctx.inject(['demoSvc'], (sub) => {
    observed = sub.demoSvc.value;
    sub.effect(() => () => {
      disposed = true;
    });
  });
  assert.equal(observed, 0);
  new DemoService(ctx);
  await Promise.resolve();
  assert.equal(observed, 42);
  assert.equal(ctx.reflect.get('demoSvc')?.value, 42);
  ctx.dispose();
  assert.equal(disposed, true);
});

test('dsh-test-loader resolves Schemastery defaults and metadata', () => {
  const Config = Schema.object({
    port: Schema.natural().min(1).max(65535).default(3001).description('Port'),
    allow: Schema.array(Schema.string()).default([]),
    mode: Schema.union([Schema.const('allowlist'), Schema.const('disabled')]).default('allowlist'),
  });
  const parsed = Config({});
  assert.equal(parsed.port, 3001);
  assert.deepEqual(parsed.allow, []);
  assert.equal(parsed.mode, 'allowlist');
  parsed.allow.push('item');
  assert.deepEqual(Config({}).allow, []);
});

test('dsh-test-loader resolves dsh-llm and dsh-tools shims', () => {
  const msg = createUserMessage({
    content: [{ type: 'text', text: 'hello' }],
    source: { kind: 'user' },
  });
  assert.equal(msg.role, 'user');
  assert.equal(msg.source.kind, 'user');
  assert.equal(msg.content[0].text, 'hello');

  const notice = createMessage({
    role: 'user',
    content: 'ping',
    source: { kind: 'plugin:yunxi-qq', form: 'notice' },
  });
  assert.equal(notice.content[0].text, 'ping');
  assert.equal(notice.source.form, 'notice');

  const tool = defineTool({
    name: 'qq_send',
    description: 'Send QQ message',
    parameters: {},
    execute: async () => 'ok',
  });
  assert.equal(tool.name, 'qq_send');
});

test('dsh-test-loader mirrors real DSHTavern ESM exports and Cordis v4 Service prototype delegation', async () => {
  const schemasteryNs = await import('@deepseek-ai/schemastery');
  assert.deepEqual(Object.keys(schemasteryNs), ['default']);

  const ctx = new Context();
  class PrivateFieldService extends Service {
    #secret = 'boom';
    constructor(c) {
      super(c, 'privSvc', true);
    }
    readSecret() {
      return this.#secret;
    }
  }
  let injected = null;
  ctx.inject(['privSvc'], (sub) => {
    injected = sub.privSvc;
  });
  new PrivateFieldService(ctx);
  assert.ok(injected);
  assert.throws(() => injected.readSecret(), TypeError);
  ctx.dispose();
});
