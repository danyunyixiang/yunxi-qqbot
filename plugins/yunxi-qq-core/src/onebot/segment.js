/**
 * OneBot 11 message segment encoder & decoder.
 * Primarily handles OneBot `array` format, with CQ string fallback.
 * Explicitly does NOT parse share cards (json/xml -> `[卡片消息]`) or voice ASR.
 */

const CQ_RE = /\[CQ:([a-zA-Z0-9_.-]+)((?:,[^\]]*)?)\]/g
const CQ_UNESCAPE = [
  ['&#91;', '['],
  ['&#93;', ']'],
  ['&#44;', ','],
  ['&amp;', '&'],
]

function unescapeCQ(value) {
  let out = String(value ?? '')
  for (const [from, to] of CQ_UNESCAPE) {
    out = out.split(from).join(to)
  }
  return out
}

export function parseCQString(source) {
  const text = String(source ?? '')
  const segments = []
  let cursor = 0
  for (const match of text.matchAll(CQ_RE)) {
    if (match.index > cursor) {
      segments.push({ type: 'text', data: { text: text.slice(cursor, match.index) } })
    }
    const data = {}
    for (const pair of (match[2] || '').replace(/^,/, '').split(',')) {
      if (!pair) continue
      const at = pair.indexOf('=')
      if (at < 0) continue
      data[pair.slice(0, at)] = unescapeCQ(pair.slice(at + 1))
    }
    segments.push({ type: match[1], data })
    cursor = match.index + match[0].length
  }
  if (cursor < text.length) {
    segments.push({ type: 'text', data: { text: text.slice(cursor) } })
  }
  return segments
}

export function toSegments(message) {
  if (Array.isArray(message)) return message
  if (typeof message === 'string') {
    if (!message.includes('[CQ:')) return [{ type: 'text', data: { text: message } }]
    return parseCQString(message)
  }
  if (message && typeof message === 'object' && Array.isArray(message.data)) {
    return message.data
  }
  return []
}

export function sanitizeForwardId(raw) {
  const s = String(raw ?? '').trim()
  if (!s || s.length > 256) return ''
  return /^[\w:.\-/=+@$%~,&?#!;*()]+$/.test(s) ? s : ''
}

export function forwardIdFromData(data) {
  if (!data || typeof data !== 'object') return ''
  for (const key of ['id', 'res_id', 'resId', 'file_id', 'forward_id']) {
    const v = data[key]
    if (v === undefined || v === null || v === '') continue
    const clean = sanitizeForwardId(v)
    if (clean) return clean
  }
  return ''
}

/**
 * Decodes OneBot 11 message segments into structured metadata + readable text.
 */
export function readMessage(message, { selfId = '', selfName = '' } = {}) {
  const segments = toSegments(message)
  const self = String(selfId ?? '')

  let text = ''
  const images = []
  const imageItems = []
  const imageOffsets = []
  const files = []
  const records = []
  const atNames = []
  const forwards = []
  let atMe = false
  let atAll = false
  let replyId = null

  for (const seg of segments) {
    const type = seg?.type
    const data = seg?.data ?? {}
    switch (type) {
      case 'text':
        text += String(data.text ?? '')
        break
      case 'at': {
        const qq = String(data.qq ?? '')
        if (qq === 'all') {
          atAll = true
          text += '@全体成员'
        } else if (self && qq === self) {
          atMe = true
          text += `@${selfName || '机器人'}`
        } else {
          text += `@${data.name || qq}`
          if (qq) atNames.push(qq)
        }
        break
      }
      case 'image': {
        const url = String(data.url || data.file || '')
        const fileUnique = String(data.file_unique || data.file_id || data.file || '').trim()
        images.push(url)
        imageItems.push({ url, fileUnique })
        imageOffsets.push(text.length)
        text += '[图片]'
        break
      }
      case 'face':
        text += `[表情${data.id ?? ''}]`
        break
      case 'mface':
        text += data.summary ? `[表情包:${String(data.summary).slice(0, 24)}]` : '[表情包]'
        break
      case 'record':
        records.push({
          file: String(data.file || ''),
          url: String(data.url || ''),
          duration: data.duration ?? '',
        })
        text += '[语音]'
        break
      case 'video':
        text += '[视频]'
        break
      case 'file':
        files.push({
          name: String(data.name || ''),
          file: String(data.file || ''),
          url: String(data.url || ''),
        })
        text += `[文件 ${data.name || ''}]`.trim()
        break
      case 'reply':
        replyId = data.id === undefined || data.id === null ? null : String(data.id)
        break
      case 'forward': {
        const id = forwardIdFromData(data)
        const resId = sanitizeForwardId(data.res_id ?? data.resId ?? '')
        const content = Array.isArray(data.content)
          ? data.content
          : Array.isArray(data.messages)
            ? data.messages
            : null
        forwards.push({ id, resId, content })
        text += '[合并转发]'
        break
      }
      case 'json':
      case 'xml':
        // Explicitly NO share card parsing
        text += '[卡片消息]'
        break
      case 'poke':
        text += '[戳一戳]'
        break
      case 'location':
        text += '[位置]'
        break
      case 'music':
        text += '[音乐分享]'
        break
      default:
        if (type) text += `[${type}]`
        break
    }
  }

  const trimmedStartDiff = text.length - text.trimStart().length
  return {
    text: text.trim(),
    images,
    imageItems,
    imageOffsets: images.length ? imageOffsets.map((o) => Math.max(0, o - trimmedStartDiff)) : [],
    files,
    records,
    atNames,
    atMe,
    atAll,
    replyId,
    forwards,
  }
}

export function textSegments(text) {
  const value = String(text ?? '')
  return value ? [{ type: 'text', data: { text: value } }] : []
}

export function imageSegment(file) {
  return { type: 'image', data: { file: String(file ?? '') } }
}

export function recordSegment(file) {
  return { type: 'record', data: { file: String(file ?? '') } }
}

export function replySegment(messageId) {
  return { type: 'reply', data: { id: String(messageId) } }
}
