import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { CHATLOG_DIR, localDay } from '../src/chatlog.js'
import {
  collapseShortChatBlankLines,
  computeBubbleDelayMs,
  prepareOutboundBubbles,
  scanMarkdownSegments,
} from '../src/chunk.js'
import {
  CORE_OVERRIDE_ALLOWLIST,
  DEFAULT_CONFIG,
  filterOverridePatch,
  normalizeConfig,
} from '../src/config.js'
import { createOutbound, createSender } from '../src/outbound.js'
import { stripToolSentDuplicates } from '../src/sanitize.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..', '..', '..')

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'yunxi-qq-core-split-'))
}

test('chunk lexical scanner: protects fenced code blocks (```, ~~~, 4-ticks, unclosed) and inline code', () => {
  const fencedBacktick = '看这段代码：\n```js\nconst sep = "a ||| b"\n\nconsole.log(sep)\n```'
  assert.deepEqual(prepareOutboundBubbles(fencedBacktick, { enableBubbleSplit: true }), [fencedBacktick])

  const fencedTilde = '示例：\n~~~\nfirst ||| second\n\nthird\n~~~'
  assert.deepEqual(prepareOutboundBubbles(fencedTilde, { enableBubbleSplit: true }), [fencedTilde])

  const nestedFourTick = '````md\n```js\nconst x = "a ||| b"\n```\n\nstill inside\n````'
  assert.deepEqual(prepareOutboundBubbles(nestedFourTick, { enableBubbleSplit: true }), [nestedFourTick])

  const unclosedFence = '前面说明\n```python\nx = "a ||| b"\n\ny = 2'
  assert.deepEqual(prepareOutboundBubbles(unclosedFence, { enableBubbleSplit: true }), [unclosedFence])

  // Inline code single & double backticks preserve |||, while outer ||| still splits
  const inlineSingle = '用 `a ||| b` 表示分隔 ||| 你懂了吗'
  assert.deepEqual(prepareOutboundBubbles(inlineSingle, { enableBubbleSplit: true }), [
    '用 `a ||| b` 表示分隔',
    '你懂了吗',
  ])

  const inlineDouble = '试试 ``a ` ||| b`` 语法 ||| 很稳吧'
  assert.deepEqual(prepareOutboundBubbles(inlineDouble, { enableBubbleSplit: true }), [
    '试试 ``a ` ||| b`` 语法',
    '很稳吧',
  ])

  // Unmatched lone backtick does NOT swallow the rest of the text
  const unmatchedTick = "it's `not closed ||| second bubble"
  assert.deepEqual(prepareOutboundBubbles(unmatchedTick, { enableBubbleSplit: true }), [
    "it's `not closed",
    'second bubble',
  ])

  // GFM Markdown table with empty cells (`|||`) is never split or mangled (including 1-2 dash separators)
  const gfmTable = '| A | B | C |\n|---|---|---|\n| 1 |||'
  assert.deepEqual(prepareOutboundBubbles(gfmTable, { enableBubbleSplit: true }), [gfmTable])

  const gfmShortDashTable = '| A | B | C |\n| - | -- | :-: |\n| 1 |||\n\n补充说明'
  assert.deepEqual(prepareOutboundBubbles(gfmShortDashTable, { enableBubbleSplit: true }), [gfmShortDashTable])

  // Adjacent fenced code blocks separated by inline `|||` on the closing fence line
  const chainedFences = '```js\nconst a = 1\n``` ||| ```py\nconst b = "x ||| y"\n```'
  assert.deepEqual(prepareOutboundBubbles(chainedFences, { enableBubbleSplit: true }), [
    '```js\nconst a = 1\n```',
    '```py\nconst b = "x ||| y"\n```',
  ])
  assert.deepEqual(prepareOutboundBubbles(chainedFences, { enableBubbleSplit: false }), [
    '```js\nconst a = 1\n```\n```py\nconst b = "x ||| y"\n```',
  ])
  assert.equal(scanMarkdownSegments(chainedFences).map((t) => t.value).join(''), chainedFences)

  // Concatenation invariant on scanner tokens
  const complex = '开头 `x ||| y` 中间\n```js\na ||| b\n```\n尾巴'
  const tokens = scanMarkdownSegments(complex)
  assert.equal(tokens.map((t) => t.value).join(''), complex)
})

test('prepareOutboundBubbles: handles degenerate ||| edges, preserves ||, and merges overflow > maxParts without dropping text', () => {
  assert.deepEqual(prepareOutboundBubbles('|||开头', { enableBubbleSplit: true }), ['开头'])
  assert.deepEqual(prepareOutboundBubbles('结尾|||', { enableBubbleSplit: true }), ['结尾'])
  assert.deepEqual(prepareOutboundBubbles('a ||| ||| b', { enableBubbleSplit: true }), ['a', 'b'])
  assert.deepEqual(prepareOutboundBubbles('a |||| b', { enableBubbleSplit: true }), ['a', 'b'])
  assert.deepEqual(prepareOutboundBubbles('早呀\n\n|||\n\n吃了吗', { enableBubbleSplit: true }), ['早呀', '吃了吗'])
  assert.deepEqual(prepareOutboundBubbles('|||', { enableBubbleSplit: true }), [])
  assert.deepEqual(prepareOutboundBubbles('   |||   |||  ', { enableBubbleSplit: true }), [])

  // Double pipe (logical OR in prose) must NOT be split
  assert.deepEqual(prepareOutboundBubbles('选 A || B 都可以', { enableBubbleSplit: true }), ['选 A || B 都可以'])

  // Exceeding maxParts merges trailing segments into the final bubble (ZERO text dropped)
  assert.deepEqual(prepareOutboundBubbles('一 ||| 二 ||| 三 ||| 四 ||| 五', { enableBubbleSplit: true, maxParts: 3 }), [
    '一',
    '二',
    '三\n四\n五',
  ])
  assert.deepEqual(prepareOutboundBubbles('一 ||| 二 ||| 三 ||| 四', { enableBubbleSplit: true, maxParts: 2 }), [
    '一',
    '二\n三\n四',
  ])
  assert.deepEqual(prepareOutboundBubbles('一 ||| 二 ||| 三', { enableBubbleSplit: true, maxParts: 1 }), [
    '一\n二\n三',
  ])
})

test('prepareOutboundBubbles: enableBubbleSplit=false strips all non-code ||| while protecting code spans', () => {
  assert.deepEqual(prepareOutboundBubbles('早呀 ||| 吃早饭了吗', { enableBubbleSplit: false }), ['早呀\n吃早饭了吗'])
  assert.deepEqual(prepareOutboundBubbles('||| 只有后面 |||', { enableBubbleSplit: false }), ['只有后面'])
  assert.deepEqual(prepareOutboundBubbles('a ||| ||| b', { enableBubbleSplit: false }), ['a\nb'])
  assert.deepEqual(prepareOutboundBubbles('|||', { enableBubbleSplit: false }), [])

  // Code spans keep their literal |||, non-code ||| is stripped
  assert.deepEqual(prepareOutboundBubbles('用 `a ||| b` 吧 ||| 好的', { enableBubbleSplit: false }), [
    '用 `a ||| b` 吧\n好的',
  ])
  assert.deepEqual(
    prepareOutboundBubbles('先看代码 ||| ```js\nconst s = "a ||| b"\n```', { enableBubbleSplit: false }),
    ['先看代码\n```js\nconst s = "a ||| b"\n```'],
  )
  assert.deepEqual(
    prepareOutboundBubbles('先看代码 ||| ```js\nconst s = "a ||| b"\n``` ||| 看懂了吗', { enableBubbleSplit: true }),
    ['先看代码', '```js\nconst s = "a ||| b"\n```', '看懂了吗'],
  )
  assert.deepEqual(
    prepareOutboundBubbles('先看代码 ||| ```js\nconst s = "a ||| b"\n``` ||| 看懂了吗', { enableBubbleSplit: false }),
    ['先看代码\n```js\nconst s = "a ||| b"\n```\n看懂了吗'],
  )
})

test('collapseShortChatBlankLines: folds short casual chat blank lines while preserving long text, lists, headings, tables, and code blocks', () => {
  // Casual short chat (<= 300 chars) collapses \n\n and whitespace blank lines
  assert.equal(collapseShortChatBlankLines('早\n\n你醒得还挺早嘛'), '早\n你醒得还挺早嘛')
  assert.equal(collapseShortChatBlankLines('第一句\n   \n\n第二句\r\n\r\n第三句'), '第一句\n第二句\n第三句')

  // Per-bubble folding with explicit |||
  assert.deepEqual(
    prepareOutboundBubbles('早\n\n睡得好吗 ||| 记得吃早饭\n\n别饿着', { enableBubbleSplit: true }),
    ['早\n睡得好吗', '记得吃早饭\n别饿着'],
  )

  // Long text (> 300 chars) preserves paragraph blank lines
  const longText = `${'这是一段较长的说明文字。'.repeat(18)}\n\n${'这是第二段较长的说明文字。'.repeat(18)}`
  assert.ok(longText.length > 300)
  assert.equal(collapseShortChatBlankLines(longText), longText)

  // Unordered lists (- / *) preserve blank lines
  const ulDash = '- 第一项\n\n- 第二项'
  assert.equal(collapseShortChatBlankLines(ulDash), ulDash)
  const ulStar = '* 第一项\n\n* 第二项'
  assert.equal(collapseShortChatBlankLines(ulStar), ulStar)

  // Ordered lists preserve blank lines
  const ol = '1. 第一步\n\n2. 第二步'
  assert.equal(collapseShortChatBlankLines(ol), ol)

  // Headings preserve blank lines
  const heading = '# 今日安排\n\n先喝水'
  assert.equal(collapseShortChatBlankLines(heading), heading)

  // Tables preserve blank lines
  const table = '| 列1 | 列2 |\n|---|---|\n| 1 | 2 |\n\n补充说明'
  assert.equal(collapseShortChatBlankLines(table), table)

  // Fenced code blocks preserve blank lines
  const code = '示例：\n\n```js\nconst a = 1\n\nconst b = 2\n```'
  assert.equal(collapseShortChatBlankLines(code), code)

  // Oversized bubble still splits by chunkLimit
  const huge = '这是一句很长的测试话。'.repeat(200)
  const chunks = prepareOutboundBubbles(huge, { enableBubbleSplit: true, chunkLimit: 500 })
  assert.ok(chunks.length >= 4)
  for (const c of chunks) {
    assert.ok(c.length <= 500)
  }
})

test('computeBubbleDelayMs: supports range, auto-swaps when min > max, and clamps negatives', () => {
  assert.equal(computeBubbleDelayMs(400, 1100, () => 0), 400)
  assert.equal(computeBubbleDelayMs(400, 1100, () => 1), 1100)
  assert.equal(computeBubbleDelayMs(400, 1100, () => 0.5), 750)
  // Swapped bounds (min > max)
  assert.equal(computeBubbleDelayMs(1200, 300, () => 0), 300)
  assert.equal(computeBubbleDelayMs(1200, 300, () => 1), 1200)
  // Equal & zero bounds
  assert.equal(computeBubbleDelayMs(500, 500, () => 0.7), 500)
  assert.equal(computeBubbleDelayMs(0, 0, () => 0.5), 0)
  assert.equal(computeBubbleDelayMs(-100, -50, () => 0.5), 0)
})

test('stripToolSentDuplicates: preserves legitimate blank lines when untouched or partially deduped', () => {
  const untouched = '第一段完整内容\n\n第二段完整内容'
  assert.equal(stripToolSentDuplicates(untouched, ['完全不相关的已发消息']), untouched)

  const partial = '好呀，我先去画一张~\n\n画完啦！\n\n这是细节说明'
  assert.equal(stripToolSentDuplicates(partial, ['好呀，我先去画一张~']), '画完啦！\n\n这是细节说明')
})

test('outbound sender: private split + random delay, group strip, noBubbleSplit exemption, qq_reply quote on chunk[0], turn quota tail merge, multi-message join without blank line', async () => {
  const dir = makeTempDir()
  try {
    const sent = []
    const delays = []
    const peerDir = join(dir, 'workspace', '私聊_10001')

    const privateRecord = {
      sessionId: 'sess-priv-1',
      scope: 'private',
      peerId: '10001',
      label: '私聊 小明(10001)',
      dir: peerDir,
      turnSends: 0,
      recent: [],
    }
    const groupRecord = {
      sessionId: 'sess-grp-1',
      scope: 'group',
      peerId: '20001',
      label: '群 20001',
      dir: join(dir, 'workspace', '群_20001'),
      turnSends: 0,
      recent: [],
    }

    const manager = {
      selfId: '90001',
      selfName: '云汐',
      find: (id) => (id === 'sess-priv-1' ? privateRecord : id === 'sess-grp-1' ? groupRecord : null),
      findByPeer: (scope, peerId) =>
        scope === 'private' && peerId === '10001'
          ? privateRecord
          : scope === 'group' && peerId === '20001'
            ? groupRecord
            : null,
    }
    const adapter = {
      async sendText(opts) {
        sent.push(opts)
        return { messageId: 1000 + sent.length }
      },
      async setInputStatus() {},
    }

    const config = normalizeConfig({
      selfId: '90001',
      workspaceRoot: join(dir, 'workspace'),
      bubbleSplitEnabled: true,
      bubbleSplitInGroup: false,
      bubbleMaxParts: 3,
      bubbleDelayMinMs: 900, // intentionally > max to test swap tolerance
      bubbleDelayMaxMs: 400,
      splitDelayMs: 123,
      maxMessagesPerTurn: 6,
      dedupeWindowMs: 5000,
      chatLog: true,
    })

    const randomSeq = [0, 1, 0.5]
    let rIdx = 0
    const sender = createSender({
      adapter,
      manager,
      config,
      sleepImpl: async (ms) => {
        delays.push(ms)
      },
      randomImpl: () => randomSeq[rIdx++ % randomSeq.length],
    })
    const onSessionEvent = createOutbound({ manager, config, sender })

    // 1) Private chat: 3 bubbles with swapped delay bounds [900, 400] -> delays 400 and 900; qq_reply quote ONLY on chunk[0]
    const res1 = await sender.sendText(privateRecord, '早呀 ||| 刚醒吗 ||| 记得吃早饭', { replyMessageId: 777 })
    assert.equal(res1.ok, true)
    assert.equal(res1.chunks, 3)
    assert.deepEqual(
      sent.map((s) => ({ text: s.text, reply: s.replyMessageId })),
      [
        { text: '早呀', reply: 777 },
        { text: '刚醒吗', reply: 0 },
        { text: '记得吃早饭', reply: 0 },
      ],
    )
    assert.deepEqual(delays, [400, 900])

    // 2) Dedupe on normalized full text catches equivalent single-newline resend without raw |||
    const dupRes = await sender.sendText(privateRecord, '早呀\n刚醒吗\n记得吃早饭')
    assert.equal(dupRes.skipped, true)
    assert.equal(sent.length, 3)

    // 3) Remaining turn quota merge: turnSends is 3, maxMessagesPerTurn is 6 -> set turnSends=4 so remaining=2
    privateRecord.turnSends = 4
    const quotaRes = await sender.sendText(privateRecord, '第一条 ||| 第二条 ||| 第三条')
    assert.equal(quotaRes.ok, true)
    assert.equal(quotaRes.chunks, 2)
    assert.deepEqual(
      sent.slice(3).map((s) => s.text),
      ['第一条', '第二条\n第三条'],
    )
    privateRecord.turnSends = 0

    // 4) Group chat default (bubbleSplitInGroup=false): strips ||| into single message, NEVER leaks |||
    const grpRes = await sender.sendText(groupRecord, '大家好 ||| 今天天气不错')
    assert.equal(grpRes.ok, true)
    assert.equal(grpRes.chunks, 1)
    assert.equal(sent[sent.length - 1].text, '大家好\n今天天气不错')
    assert.ok(!sent[sent.length - 1].text.includes('|||'))

    // 5) noBubbleSplit: true exempts system / slash command output (keeps \n\n and literal |||)
    const sysBefore = sent.length
    const sysText = '命令帮助\n\n用法: /help ||| /status'
    const sysRes = await sender.sendText(privateRecord, sysText, { noBubbleSplit: true, bypassDedupe: true })
    assert.equal(sysRes.ok, true)
    assert.equal(sysRes.chunks, 1)
    assert.equal(sent[sysBefore].text, sysText)

    // 6) Multiple assistant/message in one turn merge with single \n (NO \n\n injection) and dedupe identical segments
    const multiBefore = sent.length
    await onSessionEvent(
      { header: { id: 'sess-priv-1' } },
      {
        type: 'assistant/message',
        data: { message: { content: [{ type: 'text', text: '我查一下天气' }, { type: 'tool_use', name: 'web_search' }] } },
      },
    )
    await onSessionEvent(
      { header: { id: 'sess-priv-1' } },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '我查一下天气' }] } } },
    )
    await onSessionEvent(
      { header: { id: 'sess-priv-1' } },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '今天晴天 22 度' }] } } },
    )
    await onSessionEvent(
      { header: { id: 'sess-priv-1' } },
      { type: 'turn/end', data: { reason: { kind: 'completed' } } },
    )
    assert.equal(sent.length, multiBefore + 1)
    assert.equal(sent[multiBefore].text, '我查一下天气\n今天晴天 22 度')
    assert.ok(!sent[multiBefore].text.includes('\n\n'))

    // 7) Chatlog contains delivered clean bubbles without raw |||
    await new Promise((r) => setTimeout(r, 30))
    const logFile = join(peerDir, CHATLOG_DIR, `${localDay()}.md`)
    const logContent = readFileSync(logFile, 'utf8')
    assert.match(logContent, /早呀 ⏎ 刚醒吗 ⏎ 记得吃早饭/)
    assert.doesNotMatch(logContent, /早呀 \|\|\| 刚醒吗/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('config & template contracts: 7 new hot keys, range clamping, and cordis.patch.yml.tmpl wiring', () => {
  const expectedNewKeys = [
    'maxPrivateInboundImages',
    'maxGroupInboundImages',
    'bubbleSplitEnabled',
    'bubbleSplitInGroup',
    'bubbleMaxParts',
    'bubbleDelayMinMs',
    'bubbleDelayMaxMs',
  ]
  assert.equal(CORE_OVERRIDE_ALLOWLIST.length, 49)
  for (const key of expectedNewKeys) {
    assert.ok(CORE_OVERRIDE_ALLOWLIST.includes(key), `Allowlist missing ${key}`)
    assert.ok(Object.prototype.hasOwnProperty.call(DEFAULT_CONFIG, key), `DEFAULT_CONFIG missing ${key}`)
  }

  assert.equal(DEFAULT_CONFIG.maxPrivateInboundImages, 200)
  assert.equal(DEFAULT_CONFIG.maxGroupInboundImages, 80)
  assert.equal(DEFAULT_CONFIG.bubbleSplitEnabled, true)
  assert.equal(DEFAULT_CONFIG.bubbleSplitInGroup, false)
  assert.equal(DEFAULT_CONFIG.bubbleMaxParts, 3)
  assert.equal(DEFAULT_CONFIG.bubbleDelayMinMs, 400)
  assert.equal(DEFAULT_CONFIG.bubbleDelayMaxMs, 1100)

  // Integer range clamping in normalizeConfig and filterOverridePatch
  const clamped = normalizeConfig({
    maxPrivateInboundImages: 99999,
    maxGroupInboundImages: 2,
    bubbleMaxParts: 99,
    bubbleDelayMinMs: -50,
    bubbleDelayMaxMs: 99999,
  })
  assert.equal(clamped.maxPrivateInboundImages, 2000)
  assert.equal(clamped.maxGroupInboundImages, 10)
  assert.equal(clamped.bubbleMaxParts, 6)
  assert.equal(clamped.bubbleDelayMinMs, 0)
  assert.equal(clamped.bubbleDelayMaxMs, 8000)

  const patchRes = filterOverridePatch({
    maxPrivateInboundImages: 5,
    maxGroupInboundImages: 5000,
    bubbleSplitEnabled: false,
    bubbleSplitInGroup: true,
    bubbleMaxParts: 0,
    bubbleDelayMinMs: 6000,
    bubbleDelayMaxMs: 9000,
  })
  assert.deepEqual(patchRes.clean, {
    maxPrivateInboundImages: 10,
    maxGroupInboundImages: 2000,
    bubbleSplitEnabled: false,
    bubbleSplitInGroup: true,
    bubbleMaxParts: 1,
    bubbleDelayMinMs: 5000,
    bubbleDelayMaxMs: 8000,
  })

  // Template wiring check
  const tmpl = readFileSync(join(REPO_ROOT, 'templates', 'profile', 'cordis.patch.yml.tmpl'), 'utf8')
  assert.match(tmpl, /inboundImageCacheDir:\s*'\$\{\{INBOUND_IMAGE_CACHE_DIR\}\}'/)
  assert.match(tmpl, /qq_view_image/)
  assert.match(tmpl, /\|\|\|/)

  // scripts/capture.ps1 $CoreAllowedKeys stays 100% synchronized with CORE_OVERRIDE_ALLOWLIST
  const capturePs1 = readFileSync(join(REPO_ROOT, 'scripts', 'capture.ps1'), 'utf8')
  const match = /\$CoreAllowedKeys\s*=\s*@\(([\s\S]*?)\)/.exec(capturePs1)
  assert.ok(match, 'scripts/capture.ps1 must define $CoreAllowedKeys')
  const captureKeys = [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
  assert.deepEqual(captureKeys, [...CORE_OVERRIDE_ALLOWLIST])
})
