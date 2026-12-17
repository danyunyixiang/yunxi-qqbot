import { readMessage } from './onebot/segment.js'

function hasMessagePayload(value) {
  if (Array.isArray(value)) return value.length > 0
  return value !== undefined && value !== null && value !== ''
}

function extractMessageList(res) {
  if (Array.isArray(res)) return res
  if (Array.isArray(res?.messages)) return res.messages
  if (Array.isArray(res?.data?.messages)) return res.data.messages
  if (Array.isArray(res?.data)) return res.data
  if (hasMessagePayload(res?.message) || hasMessagePayload(res?.content)) return [res]
  return []
}

function normalizeForwardItem(item) {
  if (!item || typeof item !== 'object') return null
  const nodeData = item.type === 'node' && item.data && typeof item.data === 'object' ? item.data : null
  const src = nodeData ?? item
  const senderObj = src.sender && typeof src.sender === 'object' ? src.sender : {}

  const userId = String(senderObj.user_id ?? src.user_id ?? src.uin ?? item.user_id ?? item.uin ?? '').trim()
  const nickname = String(
    senderObj.card ||
      senderObj.nickname ||
      src.card ||
      src.nickname ||
      src.name ||
      item.nickname ||
      item.name ||
      '',
  ).trim()

  const rawMsg = hasMessagePayload(src.message)
    ? src.message
    : hasMessagePayload(src.content)
      ? src.content
      : hasMessagePayload(src.raw_message)
        ? src.raw_message
        : hasMessagePayload(item.raw_message)
          ? item.raw_message
          : ''

  return { userId, nickname, rawMsg }
}

function formatSenderLabel({ userId, nickname, selfId }) {
  const self = String(selfId ?? '').trim()
  if (self && userId && userId === self) {
    return nickname ? `我自己(${nickname})` : '我自己'
  }
  return nickname || userId || '?'
}

function renderBodyWithLazyImageIds(decoded, { who, nextImageId, nowFn }) {
  const baseText = decoded.text || ''
  const items = Array.isArray(decoded.imageItems) ? decoded.imageItems : []
  const offsets = Array.isArray(decoded.imageOffsets) ? decoded.imageOffsets : []

  if (items.length === 0) {
    return { body: baseText || '[非文字内容]', images: [] }
  }

  const collected = []
  const token = '[图片]'
  let out = ''
  let cursor = 0

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    const url = String(item?.url ?? '').trim()
    const fileUnique = String(item?.fileUnique ?? '').trim()
    const offset = offsets[i]

    if (typeof offset === 'number' && offset >= cursor && baseText.slice(offset, offset + token.length) === token) {
      out += baseText.slice(cursor, offset)
      if (url) {
        const id = nextImageId()
        out += `[图片#${id}]`
        collected.push({ id, url, fileUnique, sender: who, createdAt: nowFn() })
      } else {
        out += token
      }
      cursor = offset + token.length
    } else if (url) {
      const id = nextImageId()
      collected.push({ id, url, fileUnique, sender: who, createdAt: nowFn() })
      if (!baseText) {
        out += `[图片#${id}]`
      }
    }
  }

  if (cursor < baseText.length) {
    out += baseText.slice(cursor)
  }

  return { body: out || '[非文字内容]', images: collected }
}

async function fetchForwardViaAdapter(adapter, targetId) {
  if (!adapter) throw new Error('Adapter unavailable')
  if (typeof adapter.getForwardMessage === 'function') {
    return await adapter.getForwardMessage(targetId)
  }
  return await adapter.call('get_forward_msg', { message_id: targetId, id: targetId })
}

/**
 * Expands OneBot merged forward (`forward`) segments with detailed metadata.
 * - Consumes inline `fwd.content` directly without redundant `get_forward_msg` RPC (fixes NapCat 4.18.42 nested forwards).
 * - Supports both flat OB11 messages and standard `{ type: 'node', data: { ... } }` nodes, with `raw_message` fallback.
 * - Enforces hard caps: maxDepth (default 2), maxMessages (default 25), maxChars (default 4000) without double-counting nested chars.
 * - Strictly lazy-loads inner images: zero binary downloads, assigns per-session short IDs (`[图片#f1]`) and returns image metadata.
 */
export async function expandForwardsDetailed(
  adapter,
  forwards,
  {
    maxDepth = 2,
    maxMessages = 25,
    maxChars = 4000,
    selfId = '',
    selfName = '',
    nextImageId = null,
    nowFn = () => Date.now(),
    logger = null,
  } = {},
) {
  if (!Array.isArray(forwards) || forwards.length === 0) {
    return { text: '', images: [], msgCount: 0, truncated: false }
  }

  const depthCap = Math.max(1, Number(maxDepth) || 2)
  const msgCap = Math.max(1, Number(maxMessages) || 25)
  const charCap = Math.max(100, Number(maxChars) || 4000)

  let localImgSeq = 0
  const allocateImageId =
    typeof nextImageId === 'function'
      ? nextImageId
      : () => {
          localImgSeq += 1
          return `f${localImgSeq}`
        }

  const state = {
    msgCount: 0,
    charCount: 0,
    truncated: false,
    visited: new Set(),
    images: [],
  }

  function pushStatusLine(lines, text) {
    if (state.charCount + text.length > charCap) {
      state.truncated = true
      return
    }
    state.charCount += text.length + 1
    lines.push(text)
  }

  async function resolveForwardList(fwd) {
    if (Array.isArray(fwd?.content) && fwd.content.length > 0) {
      return { ok: true, list: fwd.content }
    }

    const primaryId = String(fwd?.id ?? fwd?.resId ?? '').trim()
    const fallbackResId = String(fwd?.resId ?? '').trim()
    if (!primaryId) {
      if (Array.isArray(fwd?.content)) return { ok: true, list: [] }
      return { ok: false, reason: 'missing_id', list: [] }
    }

    if (state.visited.has(primaryId)) {
      return { ok: false, reason: 'visited', list: [] }
    }
    state.visited.add(primaryId)

    let primaryErr = null
    try {
      const res = await fetchForwardViaAdapter(adapter, primaryId)
      const list = extractMessageList(res)
      if (list.length > 0 || !fallbackResId || fallbackResId === primaryId) {
        return { ok: true, list }
      }
    } catch (err) {
      primaryErr = err
    }

    if (fallbackResId && fallbackResId !== primaryId && !state.visited.has(fallbackResId)) {
      state.visited.add(fallbackResId)
      try {
        const res = await fetchForwardViaAdapter(adapter, fallbackResId)
        return { ok: true, list: extractMessageList(res) }
      } catch (fallbackErr) {
        logger?.warn?.(
          `[yunxi-qq-core] get_forward_msg failed (id=${primaryId}, resId=${fallbackResId}): ${fallbackErr?.message ?? fallbackErr}`,
        )
        return { ok: false, reason: 'rpc_failed', list: [] }
      }
    }

    if (primaryErr) {
      logger?.warn?.(
        `[yunxi-qq-core] get_forward_msg failed (${primaryId}): ${primaryErr?.message ?? primaryErr}`,
      )
      return { ok: false, reason: 'rpc_failed', list: [] }
    }

    return { ok: true, list: [] }
  }

  async function expandOne(fwdRaw, depth) {
    const fwd = typeof fwdRaw === 'string' ? { id: fwdRaw, resId: '', content: null } : (fwdRaw ?? {})
    const indent = '  '.repeat(Math.max(0, depth - 1))

    if (depth > depthCap) {
      state.truncated = true
      const lines = []
      pushStatusLine(lines, `${indent}[合并转发·已达最大嵌套层级]`)
      return lines
    }

    // Track inline forward IDs too so accidental cycles cannot loop forever
    const hasInline = Array.isArray(fwd.content) && fwd.content.length > 0
    if (hasInline && fwd.id) {
      if (state.visited.has(fwd.id)) {
        const lines = []
        pushStatusLine(lines, `${indent}[合并转发·已展开]`)
        return lines
      }
      state.visited.add(fwd.id)
    }

    const resolved = await resolveForwardList(fwd)
    if (!resolved.ok) {
      const lines = []
      const label =
        resolved.reason === 'missing_id'
          ? '[合并转发·缺少 id]'
          : resolved.reason === 'visited'
            ? '[合并转发·已展开]'
            : '[合并转发·展开失败]'
      pushStatusLine(lines, `${indent}${label}`)
      return lines
    }

    const list = resolved.list
    if (list.length === 0) {
      const lines = []
      pushStatusLine(lines, `${indent}[合并转发·空]`)
      return lines
    }

    const lines = []

    for (const item of list) {
      if (state.msgCount >= msgCap || state.charCount >= charCap) {
        state.truncated = true
        break
      }

      const norm = normalizeForwardItem(item)
      if (!norm) continue

      const who = formatSenderLabel({ userId: norm.userId, nickname: norm.nickname, selfId })
      const decoded = readMessage(norm.rawMsg, { selfId, selfName })
      const rendered = renderBodyWithLazyImageIds(decoded, {
        who,
        nextImageId: allocateImageId,
        nowFn,
      })

      let line = `${indent}${who}：${rendered.body}`
      const remainingChars = charCap - state.charCount
      if (remainingChars <= 0) {
        state.truncated = true
        break
      }

      if (line.length > remainingChars) {
        line = `${line.slice(0, Math.max(0, remainingChars - 1))}…`
        state.charCount = charCap
        state.msgCount += 1
        lines.push(line)
        for (const img of rendered.images) {
          if (line.includes(`[图片#${img.id}]`)) state.images.push(img)
        }
        state.truncated = true
        break
      }

      state.msgCount += 1
      state.charCount += line.length + 1
      lines.push(line)
      if (rendered.images.length > 0) {
        state.images.push(...rendered.images)
      }

      if (decoded.forwards.length > 0) {
        for (const nested of decoded.forwards) {
          if (state.msgCount >= msgCap || state.charCount >= charCap) {
            state.truncated = true
            break
          }
          if (depth >= depthCap) {
            pushStatusLine(lines, `${indent}  [嵌套合并转发已截断（最多 ${depthCap} 层）]`)
            state.truncated = true
            continue
          }
          // Child expandOne already accounts for state.charCount and state.msgCount — NEVER double-count!
          const subLines = await expandOne(nested, depth + 1)
          lines.push(...subLines)
        }
      }
    }

    return lines
  }

  const blocks = []
  for (const fwd of forwards) {
    if (state.msgCount >= msgCap || state.charCount >= charCap) {
      state.truncated = true
      break
    }
    const lines = await expandOne(fwd, 1)
    blocks.push(`[合并转发内容]\n${lines.join('\n')}`)
  }

  let output = blocks.join('\n')
  if (state.truncated) {
    output += `\n…（合并转发已按上限截断：最多 ${depthCap} 层 / ${msgCap} 条 / ${charCap} 字）`
  }

  return {
    text: output,
    images: state.images,
    msgCount: state.msgCount,
    truncated: state.truncated,
  }
}

/**
 * Convenience string-returning wrapper over `expandForwardsDetailed`.
 */
export async function expandForwards(adapter, forwards, options = {}) {
  const res = await expandForwardsDetailed(adapter, forwards, options)
  return res.text
}
