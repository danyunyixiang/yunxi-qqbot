/**
 * Outbound security audit: blocks accidental leakage of local filesystem paths,
 * API keys, tokens, or PEM private keys before any message leaves to QQ.
 */

const PATH_PATTERNS = [
  /(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'<>|，。；）)]{2,}/,
  /(?:^|[\s"'(`])\/(?:home|Users|root|etc|var|opt|srv)\/[^\s"'<>|，。；）)]{2,}/,
  /\bfile:\/\/[^\s"'<>)]+/i,
]

const SECRET_PATTERNS = [
  /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bdshqq_[0-9a-fA-F]{16,}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/i,
  /\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|password|passwd)\s*[:=：]\s*["']?[A-Za-z0-9._~+/=-]{8,}/i,
]

function firstHit(patterns, value) {
  for (const re of patterns) {
    const match = re.exec(value)
    if (match) return match[0].slice(0, 120)
  }
  return ''
}

export function auditOutbound(text, options = {}) {
  const value = String(text ?? '')
  if (!value) return { ok: true }

  const pathHit = firstHit(PATH_PATTERNS, value)
  if (pathHit) return { ok: false, kind: 'path', hit: pathHit }

  const secretHit = firstHit(SECRET_PATTERNS, value)
  if (secretHit) return { ok: false, kind: 'credential', hit: secretHit }

  for (const source of options.extraPatterns ?? []) {
    try {
      const re = new RegExp(source, 'i')
      const match = re.exec(value)
      if (match) return { ok: false, kind: 'custom', hit: match[0].slice(0, 120) }
    } catch {
      // Skip malformed custom pattern rather than breaking outbound path
    }
  }

  return { ok: true }
}
