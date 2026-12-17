/**
 * Outbound text sanitization & deduplication:
 * - Strips `<think>`, `<system-reminder>`, `<system>`, leaked tool call / DSML markup
 * - Recognizes & strips `[SILENT]` protocol marker
 * - Prevents `qq_send` / `qq_reply` + final assistant text echo
 */

export const SILENT_MARKER = '[SILENT]'
export const SELF_SENDING_TOOLS = new Set(['qq_send', 'qq_reply'])

const SILENT_RE = /\[?\s*SILENT\s*\]?/i
const SILENT_EXACT_TOKEN_RE = /\[\s*SILENT\s*\]/gi
const DSML_LEAK_RE = /DSML|<\s*\/?\s*\|\s*\|/i

export function hasSilentMark(text) {
  return /\[\s*SILENT\s*\]/i.test(String(text ?? ''))
}

export function stripSilentMark(text) {
  return String(text ?? '').replace(SILENT_EXACT_TOKEN_RE, '').trim()
}

export function extractText(message) {
  const content = message?.content
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  let out = ''
  for (const part of content) {
    if (part?.type === 'text' && typeof part.text === 'string') {
      out += part.text
    }
  }
  return out.trim()
}

export function hasToolUse(message) {
  const content = message?.content
  if (!Array.isArray(content)) return false
  return content.some((part) => /tool|function/i.test(String(part?.type ?? '')))
}

export function hasSelfSendingToolUse(message) {
  const content = message?.content
  if (!Array.isArray(content)) return false
  return content.some((part) => {
    if (!/tool|function/i.test(String(part?.type ?? ''))) return false
    const name = String(part?.name ?? part?.toolName ?? '')
    return SELF_SENDING_TOOLS.has(name)
  })
}

export function looksLikeLeakedToolMarkup(text) {
  return DSML_LEAK_RE.test(String(text ?? ''))
}

export function stripOutboundArtifacts(rawText) {
  let text = String(rawText ?? '')
  if (!text) return ''

  // 1) Strip <think>...</think>, <system-reminder>...</system-reminder>, <system>...</system>
  text = text
    .replace(/<\s*think\b[^>]*>[\s\S]*?<\s*\/\s*think\s*>/gi, '')
    .replace(/<\/?\s*think\b[^>]*>/gi, '')
    .replace(/<\s*system-reminder\b[^>]*>[\s\S]*?<\s*\/\s*system-reminder\s*>/gi, '')
    .replace(/<\/?\s*system-reminder\b[^>]*>/gi, '')
    .replace(/<\s*system\b[^>]*>[\s\S]*?<\s*\/\s*system\s*>/gi, '')
    .replace(/<\/?\s*system\b[^>]*>/gi, '')

  // 2) Strip leaked XML/DSML tool invocation markup & tool drafts
  text = text
    .replace(/<\s*(function_calls|invoke|parameter|tool_call)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/^[^\S\n]*<\s*(?:function_calls|invoke|parameter|tool_call|antml:[a-z_]+)\b[^>]*>[\s\S]*$/gim, '')
    .replace(/<\/?\s*(?:parameter|invoke|function_calls|function|tool_call|antml:[a-z_]+)\b[^>]*>/gi, '')
    .replace(
      /<\s*\|\|\s*DSML\s*\|\|(invoke|function_calls|tool_calls|parameters)\b[^>]*>[\s\S]*?<\s*\/\s*\|\|\s*DSML\s*\|\|\s*\1\s*>/gi,
      '',
    )
    .replace(/<\/?\s*\|\|\s*DSML\s*\|\|[^>]*>/gi, '')

  // 3) Strip leaked plugin envelope echoes if echoed inline or at start of lines
  const replayCut = text.search(/\[\s*现在是\s*(?:19|20)\d\d[-年]|【[^】]*(?:主动机会|定时提醒|系统提示)[^】]*】/i)
  if (replayCut >= 0) {
    text = text.slice(0, replayCut)
  }

  // 4) Normalize HTML linebreaks and excessive blank lines
  text = text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return text
}

/**
 * Full outbound cleaning pass returning `{ text, silent }`.
 * When `silent` is true and `text` is empty, caller must suppress sending.
 */
export function sanitizeOutboundText(rawText) {
  const source = String(rawText ?? '')
  const hadSilent = hasSilentMark(source)
  let cleaned = stripOutboundArtifacts(source)
  if (!cleaned) {
    return { text: '', silent: hadSilent }
  }
  const withoutSilent = stripSilentMark(cleaned)
  if (!withoutSilent) {
    return { text: '', silent: hadSilent || SILENT_RE.test(cleaned) }
  }
  return { text: withoutSilent, silent: false }
}

function normalizeForDedup(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
}

function lcsLength(a, b) {
  const n = a.length
  const m = b.length
  if (!n || !m) return 0
  let prev = new Array(m + 1).fill(0)
  for (let i = 1; i <= n; i += 1) {
    const cur = new Array(m + 1).fill(0)
    for (let j = 1; j <= m; j += 1) {
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1])
    }
    prev = cur
  }
  return prev[m]
}

/**
 * Removes lines from final assistant text that duplicate messages already sent
 * via `qq_send` / `qq_reply` during the same turn, preventing double-echoing.
 */
export function stripToolSentDuplicates(cleanText, sentTexts) {
  const src = String(cleanText ?? '').trim()
  if (!src) return ''
  if (!Array.isArray(sentTexts) || sentTexts.length === 0) return src
  const sentNorms = sentTexts.map(normalizeForDedup).filter(Boolean)
  if (sentNorms.length === 0) return src

  const rawLines = src.split('\n')
  const kept = []
  let removedAny = false

  for (const line of rawLines) {
    if (!line.trim()) {
      kept.push(line)
      continue
    }
    const pNorm = normalizeForDedup(line)
    if (!pNorm) {
      kept.push(line)
      continue
    }
    const isDup = sentNorms.some((sNorm) => {
      if (pNorm === sNorm) return true
      if (pNorm.length >= 2 && sNorm.includes(pNorm)) return true
      if (sNorm.length >= 4 && pNorm.includes(sNorm) && sNorm.length / pNorm.length >= 0.75) return true
      const minLen = Math.min(pNorm.length, sNorm.length)
      if (minLen >= 8 && lcsLength(pNorm, sNorm) / pNorm.length >= 0.75) return true
      return false
    })
    if (isDup) {
      removedAny = true
    } else {
      kept.push(line)
    }
  }

  if (!removedAny) return src
  if (!kept.some((line) => line.trim().length > 0)) return ''
  return kept
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
