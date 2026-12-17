import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import test from 'node:test';
import {
  buildAllowedStickerSources,
  cleanupTempDir,
  compileMossLayout,
  healHashStickers,
  isUnderAllowedRoots,
  listStickers,
  pickRecommendedSize,
  pruneCacheDir,
  readImageSize,
  resolveRuntimeConfig,
  runSandboxedAnimaValidator,
  runSandboxedTagger,
  saveSticker,
  sendSticker,
  sniffImageExt,
} from '../src/index.js';
import { findLatestInboundImage, resolveSessionPeerDirName } from '../src/stickers.js';

const PNG_1024x1536 = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]),
  Buffer.from([0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0x06, 0x00]),
  Buffer.alloc(64, 0x11),
]);
const JPEG_BYTES = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 0x22)]);
const GIF_BYTES = Buffer.concat([Buffer.from('GIF89a', 'ascii'), Buffer.alloc(64, 0x33)]);
const WEBP_BYTES = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.alloc(4, 0),
  Buffer.from('WEBP', 'ascii'),
  Buffer.alloc(64, 0x44),
]);

test('sniffImageExt identifies PNG, JPEG, GIF, WEBP magic bytes regardless of wrong/missing extension', () => {
  assert.equal(sniffImageExt(PNG_1024x1536, '.jpg'), '.png');
  assert.equal(sniffImageExt(JPEG_BYTES, ''), '.jpg');
  assert.equal(sniffImageExt(GIF_BYTES, '.png'), '.gif');
  assert.equal(sniffImageExt(WEBP_BYTES, ''), '.webp');
});

test('qq_save_sticker enforces allowlist including dshHome/attachments, fixes magic bytes, writes atomically, and guides to qq_send_sticker', async () => {
  const root = await mkdtemp(join(tmpdir(), 'yunxi-media-stk-'));
  const dshHome = join(root, 'dsh-home');
  const runtimeRoot = join(root, 'runtime');
  const outsideDir = join(root, 'outside-secret');

  try {
    const rt = resolveRuntimeConfig({ runtimeRoot, dshHome });
    const allowed = buildAllowedStickerSources(rt);
    const attachDir = join(dshHome, 'attachments');
    await mkdir(attachDir, { recursive: true });
    await mkdir(outsideDir, { recursive: true });

    // Allowed: dshHome/attachments with WRONG extension (.jpg containing PNG bytes!)
    const attachImg = join(attachDir, 'inbound_noext_or_wrong.jpg');
    await writeFile(attachImg, PNG_1024x1536);
    assert.equal(isUnderAllowedRoots(attachImg, allowed), true);

    const saved = await saveSticker(
      rt,
      { path: attachImg, summary: '无语盯', tags: '无语,吐槽' },
      { now: new Date(2026, 11, 16, 14, 30, 0) },
    );

    assert.equal(extname(saved.entry.path), '.png', 'magic bytes must override wrong .jpg extension');
    assert.ok(existsSync(saved.entry.path));
    assert.deepEqual(saved.entry.tags, ['无语', '吐槽']);
    assert.match(saved.text, /qq_send_sticker/);
    assert.doesNotMatch(saved.text, /qq_keep_face|qq_mface/);

    // Verify atomic index persistence
    const indexPath = join(rt.stickerWorkspaceDir, '表情包收藏.json');
    const persisted = JSON.parse(await readFile(indexPath, 'utf8'));
    assert.equal(persisted.length, 1);
    assert.equal(persisted[0].name, '无语盯');

    // Disallowed: outside path MUST be rejected
    const outsideImg = join(outsideDir, 'secret.png');
    await writeFile(outsideImg, PNG_1024x1536);
    assert.equal(isUnderAllowedRoots(outsideImg, allowed), false);
    await assert.rejects(
      () => saveSticker(rt, { path: outsideImg, summary: '越权图' }),
      /安全拦截/,
    );

    // Disallowed: traversal from allowed dir to outside dir
    const traversal = join(attachDir, '..', '..', 'outside-secret', 'secret.png');
    await assert.rejects(
      () => saveSticker(rt, { path: traversal, summary: '穿越图' }),
      /安全拦截/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('qq_send_sticker follows exact -> unique fuzzy/tag -> multi-candidate list -> not_found -> standalone fallback', async () => {
  const root = await mkdtemp(join(tmpdir(), 'yunxi-media-send-'));
  try {
    const rt = resolveRuntimeConfig({ runtimeRoot: root, dshHome: join(root, 'dsh') });
    const cacheDir = join(root, 'cache', 'inbound');
    await mkdir(cacheDir, { recursive: true });

    const f1 = join(cacheDir, 'a.png');
    const f2 = join(cacheDir, 'b.gif');
    const f3 = join(cacheDir, 'c.webp');
    await writeFile(f1, PNG_1024x1536);
    await writeFile(f2, GIF_BYTES);
    await writeFile(f3, WEBP_BYTES);

    await saveSticker(rt, { path: f1, summary: '无语', tags: '吐槽,猫咪' });
    await saveSticker(rt, { path: f2, summary: '无语盯', tags: '吐槽,冷漠' });
    await saveSticker(rt, { path: f3, summary: '暗中观察', tags: '偷看,好奇' });

    // List with tag filter
    const listed = await listStickers(rt.stickerWorkspaceDir, { tag: '吐槽' });
    assert.equal(listed.total, 2);

    const sentCalls = [];
    const mockQq = {
      isConnected: () => true,
      async sendImage(target, filePath, opts) {
        sentCalls.push({ target, filePath, opts });
        return { ok: true, messageId: 1001, target: 'user:10001' };
      },
    };

    // 1. Exact match wins even when '无语' is also a substring of '无语盯'
    const exactRes = await sendSticker(rt, { name: ' 无语 ' }, { yunxiQq: mockQq, exec: { tag: 'turn1' } });
    assert.equal(exactRes.status, 'sent');
    assert.equal(exactRes.sent, true);
    assert.equal(sentCalls.length, 1);
    assert.equal(sentCalls[0].opts.logLabel, '表情包:无语');

    // 2. Unique substring / tag match sends uniquely
    const fuzzyRes = await sendSticker(rt, { name: '好奇' }, { yunxiQq: mockQq });
    assert.equal(fuzzyRes.status, 'sent');
    assert.equal(sentCalls.length, 2);
    assert.equal(sentCalls[1].opts.logLabel, '表情包:暗中观察');

    // 3. Multiple matches -> NEVER blind send, return structured candidate list!
    const multiRes = await sendSticker(rt, { name: '吐槽' }, { yunxiQq: mockQq });
    assert.equal(multiRes.status, 'ambiguous');
    assert.equal(multiRes.sent, false);
    assert.equal(multiRes.candidates.length, 2);
    assert.equal(sentCalls.length, 2, 'must NOT call sendImage on ambiguous match');
    assert.match(multiRes.text, /无语/);
    assert.match(multiRes.text, /无语盯/);

    // 4. Zero matches -> clear error suggesting qq_list_stickers
    const noneRes = await sendSticker(rt, { name: '不存在的表情' }, { yunxiQq: mockQq });
    assert.equal(noneRes.status, 'not_found');
    assert.equal(noneRes.sent, false);
    assert.match(noneRes.text, /qq_list_stickers/);

    // 5. Rate-limited response from yunxiQq.sendImage
    const throttledQq = {
      isConnected: () => true,
      async sendImage() {
        return { ok: false, throttled: true, reason: '群聊冷却中（剩余 20s）' };
      },
    };
    const throttledRes = await sendSticker(rt, { name: '暗中观察' }, { yunxiQq: throttledQq });
    assert.equal(throttledRes.status, 'throttled');
    assert.match(throttledRes.text, /限流/);

    // 6. Standalone mode (yunxiQq absent) -> graceful message + local file path
    const standaloneRes = await sendSticker(rt, { name: '暗中观察' }, { yunxiQq: null });
    assert.equal(standaloneRes.status, 'standalone');
    assert.equal(standaloneRes.sent, false);
    assert.ok(existsSync(standaloneRes.path));
    assert.ok(standaloneRes.text.includes(standaloneRes.path));

    // 7. Disconnected mode
    const discRes = await sendSticker(
      rt,
      { name: '暗中观察' },
      { yunxiQq: { isConnected: () => false, sendImage: async () => ({ ok: false }) } },
    );
    assert.equal(discRes.status, 'disconnected');
    assert.ok(discRes.text.includes(discRes.path));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('healHashStickers repairs cross-drive stale paths AND extensionless hash stickers atomically', async () => {
  const root = await mkdtemp(join(tmpdir(), 'yunxi-media-heal-'));
  try {
    const workspaceDir = join(root, 'workspace');
    const facesDir = join(workspaceDir, '表情包');
    await mkdir(facesDir, { recursive: true });

    // File 1: cross-drive stale path (file actually exists in current facesDir)
    const movedFile = join(facesDir, '开心猫_120000.png');
    await writeFile(movedFile, PNG_1024x1536);

    // File 2: legacy extensionless 32-char hex hash sticker ALSO with a stale cross-drive path!
    const hashName = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const hashFile = join(facesDir, hashName);
    await writeFile(hashFile, GIF_BYTES);

    // File 3: genuinely missing file
    const indexPath = join(workspaceDir, '表情包收藏.json');
    await writeFile(
      indexPath,
      JSON.stringify(
        [
          { kind: 'image', path: 'Z:\\OldDrive\\MovedBot\\workspace\\表情包\\开心猫_120000.png', summary: '开心猫' },
          { kind: 'image', path: `Y:/AnotherOS/workspace/表情包/${hashName}`, summary: '转圈圈' },
          { kind: 'image', path: 'X:\\Gone\\workspace\\表情包\\missing.png', summary: '已丢失' },
        ],
        null,
        2,
      ),
      'utf8',
    );

    const res = await healHashStickers(workspaceDir);
    assert.equal(res.pathRepaired, 2);
    assert.equal(res.hashHealed, 1);
    assert.equal(res.healed, 3);
    assert.equal(res.missing, 1);
    assert.equal(res.total, 3);

    const updated = JSON.parse(await readFile(indexPath, 'utf8'));
    assert.equal(updated[0].path, movedFile);
    assert.ok(existsSync(updated[0].path));
    assert.equal(extname(updated[1].path), '.gif', 'extensionless hash GIF must be renamed with .gif');
    assert.match(updated[1].path, /转圈圈\.gif$/);
    assert.ok(existsSync(updated[1].path));
    assert.equal(existsSync(hashFile), false, 'old extensionless hash file should be renamed');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('qq_compile_moss_layout compiles abs/xyxy draft to abs_centralized/yxyx and validates errors', () => {
  const layout = compileMossLayout(
    JSON.stringify({
      width: 1024,
      height: 1536,
      bbox_coord_space: 'abs',
      bbox_format: 'xyxy',
      summary: { caption: 'A vertical poster', canvas: 'single' },
      items: [
        { label: 'character', caption: 'Heroine center', bbox: [256, 384, 768, 1152] },
        { label: 'text', caption: 'Title at top', text: 'HELLO', bbox: [128, 64, 896, 192] },
      ],
    }),
  );
  assert.equal(layout.mode, 'layout');
  assert.equal(layout.itemCount, 2);
  const compiled = JSON.parse(layout.prompt);
  assert.equal(compiled.bbox_coord_space, 'abs_centralized');
  assert.equal(compiled.bbox_format, 'yxyx');
  assert.deepEqual(compiled.items[0].bbox, [-384, -256, 384, 256]);

  const cap = compileMossLayout({ caption: 'Simple prose caption' });
  assert.equal(cap.mode, 'caption');
  assert.equal(cap.prompt, 'Simple prose caption');

  assert.throws(
    () =>
      compileMossLayout({
        width: 1000, // not multiple of 16
        height: 1024,
        bbox_coord_space: 'abs',
        bbox_format: 'xyxy',
        summary: { caption: 'bad' },
        items: [{ label: 'object', caption: 'x', bbox: [0, 0, 10, 10] }],
      }),
    /multiple of 16/,
  );
});

test('qq_tag_image and qq_validate_anima_prompt run zero-shell execFn and clean temp nl-file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'yunxi-media-prompt-'));
  try {
    const fakePy = join(root, 'python.fake');
    const fakeTagger = join(root, 'pixai_tagger.py');
    const fakeValidator = join(root, 'anima_validate.py');
    const imgPath = join(root, 'sample.png');
    await writeFile(fakePy, 'stub');
    await writeFile(fakeTagger, 'stub');
    await writeFile(fakeValidator, 'stub');
    await writeFile(imgPath, PNG_1024x1536);

    const dims = await readImageSize(imgPath);
    assert.deepEqual(dims, { width: 1024, height: 1536 });
    assert.deepEqual(pickRecommendedSize(dims.width, dims.height), {
      width: 1024,
      height: 1536,
      orientation: 'portrait',
    });

    const taggerOut = await runSandboxedTagger({
      imagePath: imgPath,
      pythonPath: fakePy,
      scriptPath: fakeTagger,
      execFn: async (exe, args) => {
        assert.equal(exe, fakePy);
        assert.equal(args[0], fakeTagger);
        return {
          exitCode: 0,
          stdout: JSON.stringify([{ character: { alice: 0.91 }, general: { '1girl': 0.99 }, device: 'cuda' }]),
          stderr: '',
        };
      },
    });
    assert.equal(taggerOut.record.character.alice, 0.91);
    assert.equal(taggerOut.recommended.orientation, 'portrait');

    const tempSubDir = join(root, 'custom-tmp');
    let observedNlFile = '';
    const valOut = await runSandboxedAnimaValidator({
      tags: '1girl, solo',
      nl: 'Line one.\nLine two with newline triggers --nl-file.',
      pythonPath: fakePy,
      scriptPath: fakeValidator,
      tempDir: tempSubDir,
      execFn: async (exe, args) => {
        assert.equal(exe, fakePy);
        const flagIdx = args.indexOf('--nl-file');
        assert.ok(flagIdx >= 0, 'multiline nl must be passed via --nl-file');
        observedNlFile = args[flagIdx + 1];
        assert.ok(existsSync(observedNlFile));
        return {
          exitCode: 0,
          stdout: JSON.stringify({ tokens: { count: 42, limit: 512, method: 't5' }, conflicts: [], problems: [] }),
          stderr: '',
        };
      },
    });
    assert.equal(valOut.ok, true);
    assert.equal(valOut.result.tokens.count, 42);
    assert.equal(existsSync(observedNlFile), false, 'temporary --nl-file must be deleted after execution');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('pruneCacheDir removes emptied subdirs bottom-up without deleting root, and cleanupTempDir clears cache/tmp', async () => {
  const root = await mkdtemp(join(tmpdir(), 'yunxi-media-prune-'));
  try {
    const cacheRoot = join(root, 'cache', 'generated');
    const oldDay = join(cacheRoot, '2026-12-01');
    const nestedEmpty = join(oldDay, 'nested');
    const newDay = join(cacheRoot, '2026-12-17');
    await mkdir(nestedEmpty, { recursive: true });
    await mkdir(newDay, { recursive: true });

    const fOld = join(oldDay, 'old.png');
    const fNew = join(newDay, 'new.png');
    await writeFile(fOld, PNG_1024x1536);
    await writeFile(fNew, PNG_1024x1536);
    const tOld = new Date(Date.now() - 120_000);
    await utimes(fOld, tOld, tOld);

    const removed = await pruneCacheDir(cacheRoot, 1, new Set(['.png']));
    assert.equal(removed, 1);
    assert.equal(existsSync(fOld), false);
    assert.equal(existsSync(nestedEmpty), false, 'nested empty subdir must be removed');
    assert.equal(existsSync(oldDay), false, 'emptied date subdir must be removed');
    assert.equal(existsSync(newDay), true, 'non-empty date subdir must remain');
    assert.equal(existsSync(cacheRoot), true, 'root cache dir MUST NEVER be deleted');

    // cleanupTempDir removes stale items inside cache/tmp and ignores missing dir
    const tmpDir = join(root, 'cache', 'tmp');
    assert.equal(await cleanupTempDir(tmpDir), 0);
    await mkdir(join(tmpDir, 'stale-sub'), { recursive: true });
    await writeFile(join(tmpDir, 'stale.txt'), 'leftover');
    await writeFile(join(tmpDir, 'stale-sub', 'a.txt'), 'nested');
    const cleaned = await cleanupTempDir(tmpDir);
    assert.equal(cleaned, 2);
    assert.equal(existsSync(tmpDir), true, 'tempDir root itself remains');
    assert.equal(existsSync(join(tmpDir, 'stale.txt')), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('saveSticker & findLatestInboundImage prefer current session subdir over newer cross-session image, with fallback', async () => {
  const root = await mkdtemp(join(tmpdir(), 'yunxi-media-peer-'));
  try {
    const rt = resolveRuntimeConfig({ runtimeRoot: root, dshHome: join(root, 'dsh') });
    const groupDir = join(rt.inboundImageCacheDir, '群_20001');
    const privDir = join(rt.inboundImageCacheDir, '私聊_10001');
    await mkdir(groupDir, { recursive: true });
    await mkdir(privDir, { recursive: true });

    const groupImg = join(groupDir, 'qq-1111111111111111.gif');
    const privImg = join(privDir, 'qq-2222222222222222.png');
    await writeFile(groupImg, GIF_BYTES);
    await writeFile(privImg, PNG_1024x1536);

    // Make private image NEWER than group image
    const tOlder = new Date(Date.now() - 60_000);
    await utimes(groupImg, tOlder, tOlder);

    // 1) Peer dir resolved from exec.agent.cwd -> picks groupImg despite privImg being newer!
    const groupExec = { agent: { cwd: join(root, 'workspace', '群_20001') } };
    assert.equal(resolveSessionPeerDirName({ exec: groupExec }), '群_20001');
    const picked = await findLatestInboundImage(rt, { exec: groupExec });
    assert.equal(picked, groupImg);

    // saveSticker without path inside group session must save the GIF from 群_20001!
    const saved = await saveSticker(rt, { summary: '群内动图' }, { exec: groupExec });
    assert.equal(extname(saved.entry.path), '.gif');

    // 2) Peer dir resolved from yunxiQq.getActiveTurnContext -> picks privImg
    const mockQq = { getActiveTurnContext: () => ({ scope: 'private', peerId: '10001' }) };
    assert.equal(await findLatestInboundImage(rt, { yunxiQq: mockQq }), privImg);

    // 3) Empty session subdir -> gracefully falls back to global inbound cache (newest = privImg)
    const emptyPeerExec = { agent: { cwd: join(root, 'workspace', '群_99999') } };
    assert.equal(await findLatestInboundImage(rt, { exec: emptyPeerExec }), privImg);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
