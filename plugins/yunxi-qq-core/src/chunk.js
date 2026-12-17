const DEFAULT_SHORT_CHAT_MAX_CHARS = 300
const DEFAULT_BUBBLE_MAX_PARTS = 3
const DEFAULT_CHUNK_LIMIT = 1500

const GFM_TABLE_SEP_RE = /^[ \t]*\|?[ \t]*:?-{1,}:?[ \t]*(?:\|[ \t]*:?-{1,}:?[ \t]*)+\|?[ \t]*$/
const GFM_SINGLE_COL_SEP_RE = /^[ \t]*\|[ \t]*:?-{1,}:?[ \t]*\|[ \t]*$/
const HEADING_LINE_RE = /^[ \t]*#{1,6}[ \t]+\S/
const UNORDERED_LIST_LINE_RE = /^[ \t]*[-*+][ \t]+\S/
const ORDERED_LIST_LINE_RE = /^[ \t]*\d+[.)][ \t]+\S/
const PIPE_ROW_RE = /^[ \t]*\|.+\|[ \t]*$/

function matchFenceOpen(line) {
  const m = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line)
  if (!m) return null
  const marker = m[1]
  const ch = marker[0]
  const rest = m[2]
  // CommonMark: backtick fence info string cannot contain backticks (prevents ```inline``` false positives)
  if (ch === '`' && rest.includes('`')) return null
  return { ch, len: marker.length }
}

function matchFenceCloseWithTrailingDelimiter(line, ch, minLen) {
  let i = 0
  while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i += 1
  let count = 0
  while (i + count < line.length && line[i + count] === ch) count += 1
  if (count < minLen) return null
  const fenceEnd = i + count
  let j = fenceEnd
  while (j < line.length && (line[j] === ' ' || line[j] === '\t')) j += 1
  if (j === line.length) {
    return { fencePart: line, trailing: '' }
  }
  // Allow explicit `|||` bubble delimiter immediately after a closing fence on the same line
  if (line[j] === '|' && line[j + 1] === '|' && line[j + 2] === '|') {
    return { fencePart: line.slice(0, fenceEnd), trailing: line.slice(fenceEnd) }
  }
  return null
}

/**
 * Checks if a single line contains an explicit `|||` outside inline code
 * immediately followed by a fenced code block opener (e.g. `先看代码 ||| ```js`).
 */
function findInlineDelimiterFenceOpen(lineContent) {
  const inlineTokens = []
  scanInlineSegments(lineContent, inlineTokens)
  let offset = 0
  for (let t = 0; t < inlineTokens.length; t += 1) {
    const tok = inlineTokens[t]
    if (tok.type === 'text') {
      const s = tok.value
      let i = 0
      while (i < s.length) {
        if (s[i] === '|') {
          let run = 0
          while (i + run < s.length && s[i + run] === '|') run += 1
          if (run >= 3) {
            const afterDelim = offset + i + run
            let j = afterDelim
            while (j < lineContent.length && (lineContent[j] === ' ' || lineContent[j] === '\t')) {
              j += 1
            }
            const rest = lineContent.slice(j)
            const fence = matchFenceOpen(rest)
            if (fence) {
              return { prefix: lineContent.slice(0, j), fenceStart: j, fence }
            }
          }
          i += run
          continue
        }
        i += 1
      }
    }
    offset += tok.value.length
  }
  return null
}

function isTableSeparatorLine(line) {
  return GFM_TABLE_SEP_RE.test(line) || GFM_SINGLE_COL_SEP_RE.test(line)
}

function scanInlineSegments(chunk, out) {
  const len = chunk.length
  let textStart = 0
  let i = 0

  while (i < len) {
    if (chunk[i] !== '`') {
      i += 1
      continue
    }

    // Count opening backtick run length
    let tickLen = 0
    while (i + tickLen < len && chunk[i + tickLen] === '`') {
      tickLen += 1
    }

    // Search for an exact-length matching closing backtick run (never crossing a blank line)
    let j = i + tickLen
    let closeStart = -1
    while (j < len) {
      if (chunk[j] === '\n') {
        // Check if followed by a blank line (\n[ \t]*\n)
        let k = j + 1
        while (k < len && (chunk[k] === ' ' || chunk[k] === '\t')) k += 1
        if (k < len && chunk[k] === '\n') {
          break
        }
        j += 1
        continue
      }
      if (chunk[j] === '`') {
        let run = 0
        while (j + run < len && chunk[j + run] === '`') run += 1
        if (run === tickLen) {
          closeStart = j
          break
        }
        j += run
        continue
      }
      j += 1
    }

    if (closeStart >= 0) {
      if (i > textStart) {
        out.push({ type: 'text', value: chunk.slice(textStart, i) })
      }
      const closeEnd = closeStart + tickLen
      out.push({ type: 'code_inline', value: chunk.slice(i, closeEnd) })
      i = closeEnd
      textStart = closeEnd
    } else {
      // Unmatched backtick sequence is plain text
      i += tickLen
    }
  }

  if (textStart < len) {
    out.push({ type: 'text', value: chunk.slice(textStart) })
  }
}

/**
 * Lexical Markdown scanner that partitions text into immutable protected regions
 * (`code_fence`, `code_inline`, `markdown_table`) and mutable plain `text` tokens.
 * Concatenating all token values reproduces the exact input string.
 */
export function scanMarkdownSegments(input) {
  const text = String(input ?? '').replace(/\r\n?/g, '\n')
  if (!text) return []

  // Split into lines while preserving exact line endings
  const lines = []
  let pos = 0
  while (pos < text.length) {
    const nl = text.indexOf('\n', pos)
    if (nl < 0) {
      lines.push({ raw: text.slice(pos), content: text.slice(pos) })
      break
    }
    lines.push({ raw: text.slice(pos, nl + 1), content: text.slice(pos, nl) })
    pos = nl + 1
  }

  const tokens = []
  let plainBuf = ''
  const flushPlain = () => {
    if (!plainBuf) return
    scanInlineSegments(plainBuf, tokens)
    plainBuf = ''
  }

  let idx = 0
  while (idx < lines.length) {
    const line = lines[idx]

    // 1) Fenced code block (``` or ~~~, 3+ markers, unclosed falls through to EOF safely)
    //    Also supports fence opening immediately after an inline `|||` on the same line.
    let fence = matchFenceOpen(line.content)
    let fenceOpeningRaw = line.raw
    if (!fence) {
      const inlineFence = findInlineDelimiterFenceOpen(line.content)
      if (inlineFence) {
        plainBuf += inlineFence.prefix
        fence = inlineFence.fence
        fenceOpeningRaw = line.raw.slice(inlineFence.fenceStart)
      }
    }
    if (fence) {
      flushPlain()
      let block = fenceOpeningRaw
      idx += 1
      while (idx < lines.length) {
        const closeMatch = matchFenceCloseWithTrailingDelimiter(lines[idx].content, fence.ch, fence.len)
        if (closeMatch) {
          if (closeMatch.trailing) {
            const nlSuffix = lines[idx].raw.endsWith('\n') ? '\n' : ''
            block += closeMatch.fencePart
            // Re-queue remaining trailing text on the same line for full line-level scanning
            // (e.g. ` ``` ||| ```py `) without advancing idx.
            lines[idx] = {
              raw: closeMatch.trailing + nlSuffix,
              content: closeMatch.trailing,
            }
          } else {
            block += lines[idx].raw
            idx += 1
          }
          break
        }
        block += lines[idx].raw
        idx += 1
      }
      tokens.push({ type: 'code_fence', value: block })
      continue
    }

    // 2) GFM table block (header with `|` + separator row + contiguous pipe rows)
    if (
      idx + 1 < lines.length &&
      line.content.includes('|') &&
      isTableSeparatorLine(lines[idx + 1].content)
    ) {
      flushPlain()
      let block = line.raw + lines[idx + 1].raw
      idx += 2
      while (idx < lines.length) {
        const cur = lines[idx]
        if (!cur.content.trim() || !cur.content.includes('|')) break
        if (matchFenceOpen(cur.content)) break
        block += cur.raw
        idx += 1
      }
      tokens.push({ type: 'markdown_table', value: block })
      continue
    }

    plainBuf += line.raw
    idx += 1
  }

  flushPlain()
  return tokens
}

/**
 * Checks whether a message bubble contains structured Markdown elements
 * (fenced code blocks, GFM tables, pipe table rows, lists, or headings)
 * whose paragraph blank lines should be preserved.
 */
export function hasStructuredMarkdown(text, preScannedTokens = null) {
  const tokens = preScannedTokens ?? scanMarkdownSegments(text)
  for (const tok of tokens) {
    if (tok.type === 'code_fence' || tok.type === 'markdown_table') {
      return true
    }
  }
  // Reconstruct non-code-fence lines with inline code masked so list/heading markers are inspected cleanly
  const nonCodeText = tokens
    .map((tok) => (tok.type === 'text' ? tok.value : 'x'))
    .join('')
  const lines = nonCodeText.split('\n')
  for (const line of lines) {
    if (
      HEADING_LINE_RE.test(line) ||
      UNORDERED_LIST_LINE_RE.test(line) ||
      ORDERED_LIST_LINE_RE.test(line) ||
      PIPE_ROW_RE.test(line) ||
      isTableSeparatorLine(line)
    ) {
      return true
    }
  }
  return false
}

/**
 * Splits scanned tokens on explicit `|||` (3+ consecutive pipes) ONLY inside
 * plain `text` tokens. Protected code fences, inline code, and GFM tables are
 * never split or modified.
 */
function splitTokensOnBubbleDelimiter(tokens) {
  const parts = []
  let current = ''

  const pushCurrent = () => {
    const trimmed = current.trim()
    if (trimmed) parts.push(trimmed)
    current = ''
  }

  for (const tok of tokens) {
    if (tok.type !== 'text') {
      current += tok.value
      continue
    }

    const s = tok.value
    let segStart = 0
    let i = 0
    while (i < s.length) {
      if (s[i] === '|') {
        let run = 0
        while (i + run < s.length && s[i + run] === '|') run += 1
        if (run >= 3) {
          current += s.slice(segStart, i)
          pushCurrent()
          i += run
          segStart = i
          continue
        }
        i += run
        continue
      }
      i += 1
    }
    if (segStart < s.length) {
      current += s.slice(segStart)
    }
  }

  pushCurrent()
  return parts
}

/**
 * Collapses redundant blank lines (`\n\n+`) to single `\n` in short casual chat
 * bubbles (length <= maxChars and free of fenced code blocks, lists, headings,
 * and tables). Protected code spans remain untouched.
 */
export function collapseShortChatBlankLines(text, maxChars = DEFAULT_SHORT_CHAT_MAX_CHARS) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n').trim()
  if (!source) return ''
  const threshold = Number.isFinite(Number(maxChars)) ? Math.max(0, Number(maxChars)) : DEFAULT_SHORT_CHAT_MAX_CHARS
  if (source.length > threshold) return source

  const tokens = scanMarkdownSegments(source)
  if (hasStructuredMarkdown(source, tokens)) return source

  const collapsed = tokens
    .map((tok) => {
      if (tok.type !== 'text') return tok.value
      return tok.value.replace(/\n(?:[ \t]*\n)+/g, '\n')
    })
    .join('')
    .trim()

  return collapsed
}

/**
 * Full outbound bubble preparation pipeline:
 * 1. Lexically protects fenced code blocks, inline code, and GFM tables.
 * 2. Processes explicit `|||` delimiters outside protected regions:
 *    - When `enableBubbleSplit` is true: splits into bubbles, discards empty
 *      parts, and merges overflow segments (> `maxParts`) into the final bubble
 *      with `\n` (never truncating or dropping text).
 *    - When `enableBubbleSplit` is false: strips all non-code `|||` delimiters
 *      and joins segments cleanly with `\n` so raw `|||` never leaks.
 * 3. Collapses blank lines in short casual chat bubbles (<= 300 chars, non-structured).
 * 4. Applies protocol `splitText(bubble, chunkLimit)` safety chunking per bubble.
 */
export function prepareOutboundBubbles(text, options = {}) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n').trim()
  if (!source) return []

  const enableBubbleSplit = options.enableBubbleSplit !== false
  const maxParts = Math.max(1, Math.floor(Number(options.maxParts ?? DEFAULT_BUBBLE_MAX_PARTS) || DEFAULT_BUBBLE_MAX_PARTS))
  const chunkLimit = Math.max(100, Number(options.chunkLimit ?? DEFAULT_CHUNK_LIMIT) || DEFAULT_CHUNK_LIMIT)
  const shortChatMaxChars =
    options.shortChatMaxChars === undefined ? DEFAULT_SHORT_CHAT_MAX_CHARS : Number(options.shortChatMaxChars)
  const collapseBlankLines = options.collapseBlankLines !== false

  const tokens = scanMarkdownSegments(source)
  const rawParts = splitTokensOnBubbleDelimiter(tokens)
  if (rawParts.length === 0) return []

  let bubbles
  if (!enableBubbleSplit) {
    bubbles = [rawParts.join('\n').trim()]
  } else if (rawParts.length > maxParts) {
    const head = rawParts.slice(0, maxParts - 1)
    const mergedTail = rawParts.slice(maxParts - 1).join('\n').trim()
    bubbles = mergedTail ? [...head, mergedTail] : head
  } else {
    bubbles = rawParts
  }

  const finalChunks = []
  for (const rawBubble of bubbles) {
    const normalized = collapseBlankLines
      ? collapseShortChatBlankLines(rawBubble, shortChatMaxChars)
      : String(rawBubble ?? '').trim()
    if (!normalized) continue
    const sized = splitText(normalized, chunkLimit)
    for (const chunk of sized) {
      if (chunk) finalChunks.push(chunk)
    }
  }

  return finalChunks
}

/**
 * Computes a randomized human-like inter-bubble delay in [minMs, maxMs].
 * Automatically swaps bounds if `minMs > maxMs` and clamps negatives to 0.
 */
export function computeBubbleDelayMs(minMs = 400, maxMs = 1100, randomFn = Math.random) {
  const a = Math.max(0, Number.isFinite(Number(minMs)) ? Number(minMs) : 400)
  const b = Math.max(0, Number.isFinite(Number(maxMs)) ? Number(maxMs) : 1100)
  const low = Math.min(a, b)
  const high = Math.max(a, b)
  if (high <= 0) return 0
  if (low === high) return Math.round(low)
  const r = Number(randomFn?.())
  const unit = Number.isFinite(r) ? Math.min(1, Math.max(0, r)) : 0.5
  return Math.round(low + unit * (high - low))
}

export function splitText(text, limit = 1500) {
  const source = String(text ?? '').trim()
  if (!source) return []
  const max = Math.max(100, Number(limit) || 1500)
  if (source.length <= max) return [source]

  const chunks = []
  let rest = source
  while (rest.length > max) {
    const window = rest.slice(0, max)
    let cut = -1
    for (const sep of ['\n\n', '\n', '。', '！', '？', '；', '. ', '! ', '? ', '，']) {
      const idx = window.lastIndexOf(sep)
      if (idx > max * 0.4) {
        cut = idx + sep.length
        break
      }
    }
    if (cut <= 0) cut = max
    const head = rest.slice(0, cut).trim()
    if (head) chunks.push(head)
    rest = rest.slice(cut).trimStart()
  }
  if (rest.trim()) chunks.push(rest.trim())
  return chunks
}

export function sleep(ms) {
  const delay = Math.max(0, Number(ms) || 0)
  if (delay === 0) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, delay)
    timer.unref?.()
  })
}
