import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import {
  Config,
  assertLoopbackProxy,
  assertLoopbackUrl,
  executeTtsSpeak,
  fetchComfyImage,
  normalizeWavLoudness,
  parseComfyImageRequest,
  resolveFishApiKey,
  resolveFishVoice,
  resolveRuntimeConfig,
  synthesizeWithFish,
} from '../src/index.js';

function makePcmWav({ sampleRate = 24000, durationSec = 0.25, amplitude = 0.08, streamingHeader = false } = {}) {
  const sampleCount = Math.floor(sampleRate * durationSec);
  const dataSize = sampleCount * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(streamingHeader ? 0xffffffff : 36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(streamingHeader ? 0xffffffff : dataSize, 40);

  for (let i = 0; i < sampleCount; i += 1) {
    const val = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * amplitude;
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(val * 32767))), 44 + i * 2);
  }
  return buf;
}

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]),
  Buffer.from([0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0x06, 0x00]), // 1024x1536
  Buffer.alloc(64, 0x42),
]);

test('Config schema contains ZERO plaintext fishApiKey field and zero personal defaults', () => {
  assert.equal('fishApiKey' in Config.dict, false, 'fishApiKey MUST NOT exist in Config schema');
  const defaults = Config(undefined);
  assert.equal(defaults.ttsBackend, 'fish');
  assert.equal(defaults.fishApiKeyEnv, 'FISH_AUDIO_API_KEY');
  assert.deepEqual(defaults.fishVoices, []);
  assert.equal(defaults.fishDefaultVoiceId, '');
  assert.equal(defaults.runtimeRoot, '');
  assert.equal(defaults.maxPrivateTtsCacheFiles, 30);
  assert.equal(defaults.maxGroupTtsCacheFiles, 15);
  assert.equal(defaults.maxPrivateGeneratedImages, 30);
  assert.equal(defaults.maxGroupGeneratedImages, 15);
});

test('normalizeWavLoudness amplifies quiet WAV toward target dBFS and repairs streaming headers', () => {
  const quietWav = makePcmWav({ amplitude: 0.04, streamingHeader: true });
  const res = normalizeWavLoudness(quietWav, -17);
  assert.equal(res.applied, true);
  assert.ok(res.gainDb > 3, `expected positive gain, got ${res.gainDb}`);
  assert.ok(Math.abs(res.afterDb - -17) < 2.5, `expected afterDb near -17, got ${res.afterDb}`);
  assert.ok(res.peakAfter <= 0.96, `peak must stay under soft-limiter ceiling, got ${res.peakAfter}`);
  // Streaming header 0xFFFFFFFF should be fixed to exact byte counts
  assert.equal(res.buf.readUInt32LE(4), res.buf.length - 8);
  assert.equal(res.buf.readUInt32LE(40), res.buf.length - 44);
});

test('normalizeWavLoudness applies soft limiter to hot WAV and returns non-WAV unchanged', () => {
  const loudWav = makePcmWav({ amplitude: 0.95 });
  const res = normalizeWavLoudness(loudWav, -10);
  assert.equal(res.applied, true);
  assert.ok(res.peakAfter <= 0.96);

  const mp3Stub = Buffer.from('ID3-fake-mp3-data-'.repeat(16));
  const nonWav = normalizeWavLoudness(mp3Stub, -17);
  assert.equal(nonWav.applied, false);
  assert.equal(nonWav.reason, 'not-wav');
  assert.equal(nonWav.buf, mp3Stub);
});

test('resolveFishApiKey reads from DSH credentials service first and falls back to process.env', async () => {
  const ctx = new Context();
  const rt = resolveRuntimeConfig({ fishApiKeyEnv: 'FISH_TEST_UNIT_KEY' });

  ctx.provide('credentials', {
    async resolve(envName) {
      if (envName === 'FISH_TEST_UNIT_KEY') return { value: 'cred-secret-val', source: 'file' };
      return undefined;
    },
  });
  assert.equal(await resolveFishApiKey(ctx, rt), 'cred-secret-val');

  // Without credentials service, fallback to process.env
  const ctxNoCreds = new Context();
  process.env.FISH_TEST_UNIT_KEY = 'env-secret-val';
  try {
    assert.equal(await resolveFishApiKey(ctxNoCreds, rt), 'env-secret-val');
  } finally {
    delete process.env.FISH_TEST_UNIT_KEY;
  }
});

test('resolveFishVoice supports default, exact, unique substring, hex refId, and rejects unknown names', () => {
  const presets = [
    { name: 'AlphaVoice', referenceId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', style: 'default', volumeDb: 2 },
    { name: 'BetaCalm', referenceId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', style: 'calm', volumeDb: -3 },
  ];
  const def = resolveFishVoice({ requestedVoice: '', defaultVoiceId: presets[0].referenceId, presets });
  assert.equal(def.referenceId, presets[0].referenceId);
  assert.equal(def.isDefault, true);
  assert.equal(def.volumeDb, 2);

  const exact = resolveFishVoice({ requestedVoice: 'BetaCalm', defaultVoiceId: presets[0].referenceId, presets });
  assert.equal(exact.referenceId, presets[1].referenceId);
  assert.equal(exact.isDefault, false);
  assert.equal(exact.volumeDb, -3);

  const sub = resolveFishVoice({ requestedVoice: 'Calm', defaultVoiceId: presets[0].referenceId, presets });
  assert.equal(sub.referenceId, presets[1].referenceId);

  const hexId = '1234567890abcdef1234567890abcdef';
  const raw = resolveFishVoice({ requestedVoice: hexId, defaultVoiceId: presets[0].referenceId, presets });
  assert.equal(raw.referenceId, hexId);

  assert.throws(
    () => resolveFishVoice({ requestedVoice: 'NonExistentVoice', defaultVoiceId: presets[0].referenceId, presets }),
    /未找到名为/,
  );
});

test('synthesizeWithFish passes volumeDb for mp3/opus and normalizes WAV locally with 429 retry', async () => {
  const ctx = new Context();
  ctx.provide('credentials', {
    async resolve() {
      return { value: 'unit-fish-token', source: 'file' };
    },
  });

  // Case 1: mp3 passthrough volumeDb + 429 retry
  const rtMp3 = resolveRuntimeConfig({
    ttsBackend: 'fish',
    fishFormat: 'mp3',
    autoNormalizeVolume: true,
    fishMaxRetries: 2,
    fishDefaultVoiceId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    fishVoices: [
      { name: 'TestVoice', referenceId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', style: 'test', volumeDb: 4 },
    ],
  });

  let attempts = 0;
  let capturedPayload = null;
  const sleeps = [];
  const fakeMp3 = Buffer.alloc(256, 0xaa);

  const resMp3 = await synthesizeWithFish(
    ctx,
    rtMp3,
    { text: '你好世界', voice: 'TestVoice', speed: 1.05 },
    {
      sleepFn: async (ms) => { sleeps.push(ms); },
      fishTransport: async ({ bodyBuf, headers }) => {
        attempts += 1;
        assert.equal(headers.Authorization, 'Bearer unit-fish-token');
        capturedPayload = JSON.parse(bodyBuf.toString('utf8'));
        if (attempts === 1) {
          return { status: 429, retryAfter: '1', body: Buffer.from('rate limited') };
        }
        return { status: 200, retryAfter: '', body: fakeMp3 };
      },
    },
  );

  assert.equal(attempts, 2);
  assert.deepEqual(sleeps, [1000]);
  assert.equal(capturedPayload.format, 'mp3');
  assert.equal(capturedPayload.prosody.volume, 4, 'mp3 must pass volumeDb directly to Fish API');
  assert.equal(resMp3.ext, '.mp3');

  // Case 2: wav with autoNormalizeVolume=true sends prosody.volume=0 and normalizes locally
  const rtWav = resolveRuntimeConfig({
    ttsBackend: 'fish',
    fishFormat: 'wav',
    autoNormalizeVolume: true,
    targetLoudnessDb: -16,
    fishDefaultVoiceId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    fishVoices: [
      { name: 'TestVoice', referenceId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', style: 'test', volumeDb: 2 },
    ],
  });
  let wavPayload = null;
  const quietWav = makePcmWav({ amplitude: 0.04 });
  const resWav = await synthesizeWithFish(
    ctx,
    rtWav,
    { text: '测试响度归一化', voice: '', speed: 1.0 },
    {
      fishTransport: async ({ bodyBuf }) => {
        wavPayload = JSON.parse(bodyBuf.toString('utf8'));
        return { status: 200, retryAfter: '', body: quietWav };
      },
    },
  );
  assert.equal(wavPayload.prosody.volume, 0, 'wav with local normalization must pass volume=0 to Fish API');
  assert.match(resWav.voiceSummary, /响度/);
  assert.equal(resWav.ext, '.wav');

  // Case 3: 401 does NOT retry
  let authAttempts = 0;
  await assert.rejects(
    () =>
      synthesizeWithFish(
        ctx,
        rtWav,
        { text: 'hello', voice: '', speed: 1.0 },
        {
          sleepFn: async () => {},
          fishTransport: async () => {
            authAttempts += 1;
            return { status: 401, retryAfter: '', body: Buffer.from('invalid key') };
          },
        },
      ),
    /认证失败/,
  );
  assert.equal(authAttempts, 1);
});

test('executeTtsSpeak local Qwen3-TTS backend saves audio and prunes cache to maxTtsCacheFiles', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'yunxi-media-tts-'));
  try {
    const rt = resolveRuntimeConfig({
      runtimeRoot: dir,
      ttsOutputDir: join(dir, 'cache', 'tts'),
      ttsBackend: 'local',
      localTtsBaseUrl: 'http://127.0.0.1:7860',
      maxTtsCacheFiles: 2,
    });

    const wav = makePcmWav({ amplitude: 0.1 });
    const fakeFetch = async (url, opts) => {
      assert.equal(url, 'http://127.0.0.1:7860/v1/audio/speech');
      const body = JSON.parse(opts.body);
      assert.equal(body.response_format, 'wav');
      return { ok: true, status: 200, arrayBuffer: async () => wav };
    };

    const ctx = new Context();
    for (let i = 0; i < 3; i += 1) {
      const now = new Date(2026, 11, 16, 10, 0, i);
      const out = await executeTtsSpeak(ctx, rt, { text: `测试语音${i}` }, { fetchFn: fakeFetch, now });
      assert.match(out, /语音已就绪/);
      // Slight stagger in mtime via delay not needed if filenames differ, wait 15ms so mtime orders reliably
      await new Promise((r) => setTimeout(r, 15));
    }

    const sharedDir = join(dir, 'cache', 'tts', '_shared');
    const remaining = await readdir(sharedDir);
    assert.equal(remaining.length, 2, `expected _shared cache pruned to 2 files, got ${remaining.length}`);
    for (const name of remaining) {
      assert.match(name, /^20261216-10000\d-/, `expected compact YYYYMMDD-HHmmss prefix, got ${name}`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('executeTtsSpeak isolates private and group sessions into independent subdirs with separate LRU caps', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'yunxi-media-tts-peer-'));
  try {
    const rt = resolveRuntimeConfig({
      runtimeRoot: dir,
      ttsOutputDir: join(dir, 'cache', 'tts'),
      ttsBackend: 'local',
      localTtsBaseUrl: 'http://127.0.0.1:7860',
      maxPrivateTtsCacheFiles: 6,
      maxGroupTtsCacheFiles: 5,
      maxTtsCacheFiles: 2,
    });

    const wav = makePcmWav({ amplitude: 0.1 });
    const fakeFetch = async () => ({ ok: true, status: 200, arrayBuffer: async () => wav });
    const ctx = new Context();

    const privExec = { agent: { cwd: join(dir, 'workspace', '私聊_10001') } };
    const groupQq = { getActiveTurnContext: () => ({ scope: 'group', peerId: '20001' }) };

    // Write 6 files to private chat (at limit 6)
    for (let i = 0; i < 6; i += 1) {
      await executeTtsSpeak(
        ctx,
        rt,
        { text: `私聊语音${i}` },
        { fetchFn: fakeFetch, now: new Date(2026, 11, 20, 9, 0, i), exec: privExec },
      );
      await new Promise((r) => setTimeout(r, 15));
    }

    // Write 7 files to group chat (exceeds group limit 5 -> prunes only group dir to 5)
    for (let i = 0; i < 7; i += 1) {
      await executeTtsSpeak(
        ctx,
        rt,
        { text: `群聊语音${i}` },
        { fetchFn: fakeFetch, now: new Date(2026, 11, 20, 9, 1, i), yunxiQq: groupQq },
      );
      await new Promise((r) => setTimeout(r, 15));
    }

    const privFiles = await readdir(join(dir, 'cache', 'tts', '私聊_10001'));
    const groupFiles = await readdir(join(dir, 'cache', 'tts', '群_20001'));
    assert.equal(privFiles.length, 6, 'private TTS cache must keep all 6 files untouched by group activity');
    assert.equal(groupFiles.length, 5, 'group TTS cache must prune independently to maxGroupTtsCacheFiles=5');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('loopback SSRF & proxy validation blocks external hosts', () => {
  assert.equal(assertLoopbackUrl('http://127.0.0.1:8188', 'comfy'), 'http://127.0.0.1:8188');
  assert.equal(assertLoopbackUrl('http://localhost:8188/foo', 'comfy'), 'http://localhost:8188');
  assert.equal(assertLoopbackUrl('http://[::1]:8188', 'comfy'), 'http://[::1]:8188');
  assert.throws(() => assertLoopbackUrl('http://169.254.169.254', 'comfy'), /回环/);
  assert.throws(() => assertLoopbackUrl('https://evil.example.com', 'comfy'), /回环/);

  assert.equal(assertLoopbackProxy(''), null);
  assert.equal(assertLoopbackProxy('http://127.0.0.1:7890').port, 7890);
  assert.throws(() => assertLoopbackProxy('http://10.0.0.1:7890'), /回环/);
  assert.throws(() => assertLoopbackProxy('socks5://127.0.0.1:1080'), /http:\/\//);
});

test('qq_fetch_comfy_image enforces loopback SSRF + path traversal checks and prunes generated cache', async () => {
  assert.throws(
    () => parseComfyImageRequest({ filename: 'http://evil.example.com/view?filename=a.png' }, 'http://127.0.0.1:8188'),
    /回环/,
  );
  assert.throws(
    () => parseComfyImageRequest({ filename: '//evil.example.com/view?filename=a.png' }, 'http://127.0.0.1:8188'),
    /协议相对/,
  );
  assert.throws(
    () => parseComfyImageRequest({ filename: '../secret.png' }, 'http://127.0.0.1:8188'),
    /路径/,
  );
  assert.throws(
    () => parseComfyImageRequest({ filename: 'ok.png', subfolder: '../../etc' }, 'http://127.0.0.1:8188'),
    /路径穿越/,
  );
  assert.throws(
    () => parseComfyImageRequest({ filename: '/comfyui/media?file=ok.png&type=system' }, 'http://127.0.0.1:8188'),
    /不支持的 ComfyUI type/,
  );

  const parsedRel = parseComfyImageRequest(
    { filename: '/comfyui/media?file=demo_001.png&subfolder=mossYume' },
    'http://127.0.0.1:8188',
  );
  assert.equal(
    parsedRel.viewUrl,
    'http://127.0.0.1:8188/view?filename=demo_001.png&type=output&subfolder=mossYume',
  );

  const dir = await mkdtemp(join(tmpdir(), 'yunxi-media-comfy-'));
  try {
    const rt = resolveRuntimeConfig({
      runtimeRoot: dir,
      generatedImageDir: join(dir, 'cache', 'generated'),
      comfyBaseUrl: 'http://127.0.0.1:8188',
      maxGeneratedImages: 2,
    });

    const fakeFetch = async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => PNG_BYTES,
    });

    let lastPath = '';
    for (let i = 0; i < 3; i += 1) {
      const res = await fetchComfyImage(
        rt,
        { filename: `sample_${i}.jpg`, subfolder: 'mossYume', label: `图${i}` },
        { fetchFn: fakeFetch, now: new Date(2026, 11, 16, 12, 0, i) },
      );
      lastPath = res.outPath;
      assert.equal(res.ext, '.png', 'magic bytes should fix .jpg -> .png');
      assert.ok(existsSync(res.outPath));
      await new Promise((r) => setTimeout(r, 15));
    }

    const st = await stat(lastPath);
    assert.ok(st.size >= PNG_BYTES.length);
    const remaining = await readdir(join(dir, 'cache', 'generated', '_shared'));
    assert.equal(remaining.length, 2, 'generated _shared cache must prune to maxGeneratedImages=2');
    for (const name of remaining) {
      assert.match(name, /^20261216-12000\d-/, `expected compact YYYYMMDD-HHmmss prefix, got ${name}`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('qq_fetch_comfy_image isolates private and group generated caches with independent LRU limits', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'yunxi-media-comfy-peer-'));
  try {
    const rt = resolveRuntimeConfig({
      runtimeRoot: dir,
      generatedImageDir: join(dir, 'cache', 'generated'),
      comfyBaseUrl: 'http://127.0.0.1:8188',
      maxPrivateGeneratedImages: 6,
      maxGroupGeneratedImages: 5,
      maxGeneratedImages: 2,
    });

    const fakeFetch = async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => PNG_BYTES,
    });

    const privExec = { agent: { cwd: join(dir, 'workspace', '私聊_10001') } };
    const groupQq = { getActiveTurnContext: () => ({ scope: 'group', peerId: '20001' }) };

    for (let i = 0; i < 6; i += 1) {
      const res = await fetchComfyImage(
        rt,
        { filename: `priv_${i}.png`, label: `私图${i}` },
        { fetchFn: fakeFetch, now: new Date(2026, 11, 20, 10, 0, i), exec: privExec },
      );
      assert.ok(res.outPath.includes('私聊_10001'));
      await new Promise((r) => setTimeout(r, 15));
    }

    for (let i = 0; i < 7; i += 1) {
      const res = await fetchComfyImage(
        rt,
        { filename: `grp_${i}.png`, label: `群图${i}` },
        { fetchFn: fakeFetch, now: new Date(2026, 11, 20, 10, 1, i), yunxiQq: groupQq },
      );
      assert.ok(res.outPath.includes('群_20001'));
      await new Promise((r) => setTimeout(r, 15));
    }

    const privFiles = await readdir(join(dir, 'cache', 'generated', '私聊_10001'));
    const groupFiles = await readdir(join(dir, 'cache', 'generated', '群_20001'));
    assert.equal(privFiles.length, 6, 'private generated images must not be evicted by group images');
    assert.equal(groupFiles.length, 5, 'group generated images must prune independently to maxGroupGeneratedImages=5');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
