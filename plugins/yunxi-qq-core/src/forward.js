import { readMessage } from './onebot/segment.js'

/**
 * Expands OneBot merged forward (`forward`) segments via `get_forward_msg`.
 * Enforces hard caps:
 * - maxDepth (default 2)
 * - maxMessages (default 25)
 * - maxChars (default 4000)
 * Inner images are strictly represented as `[图片]` with zero binary downloads.
 */
export async function expandForwards(
  adapter,
  forwards,
  {
    maxDepth = 2,
    maxMessages = 25,
    maxChars = 4000,
    selfId = '',
    selfName = '',
    logger = null,
  } = {},
) {
  if (!Array.isArray(forwards) || forwards.length === 0) return ''
  const depthCap = Math.max(1, Number(maxDepth) || 2)
  const msgCap = Math.max(1, Number(maxMessages) || 25)
  const charCap = Math.max(100, Number(maxChars) || 4000)

  const state = {
    msgCount: 0,
    charCount: 0,
    truncated: false,
    visited: new Set(),
  }

  async function expandOne(forwardId, depth) {
    if (!forwardId) return ['[合并转发·缺少 id]']
    if (depth > depthCap) {
      state.truncated = true
      return ['[合并转发·已达最大嵌套层级]']
    }
    if (state.visited.has(forwardId)) {
      return ['[合并转发·已展开]']
    }
    state.visited.add(forwardId)

    let res
    try {
      res =
        typeof adapter?.getForwardMessage === 'function'
          ? await adapter.getForwardMessage(forwardId)
          : await adapter.call('get_forward_msg', { message_id: forwardId, id: forwardId })
    } catch (err) {
      logger?.debug?.(`[yunxi-qq-core] get_forward_msg failed (${forwardId}): ${err?.message ?? err}`)
      return ['[合并转发·展开失败]']
    }

    const list = Array.isArray(res?.messages)
      ? res.messages
      : Array.isArray(res?.data?.messages)
        ? res.data.messages
        : res?.message
          ? [res]
          : []

    if (list.length === 0) return ['[合并转发·空]']

    const indent = '  '.repeat(Math.max(0, depth - 1))
    const lines = []

    for (const item of list) {
      if (state.msgCount >= msgCap || state.charCount >= charCap) {
        state.truncated = true
        break
      }

      const sender = item?.sender ?? {}
      const who = String(sender.card || sender.nickname || sender.user_id || '?')
      const rawMsg = item?.message ?? item?.content ?? ''
      const decoded = readMessage(rawMsg, { selfId, selfName })
      const body = decoded.text || (decoded.images.length > 0 ? '[图片]' : '[非文字内容]')
      let line = `${indent}${who}：${body}`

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
        state.truncated = true
        break
      }

      state.msgCount += 1
      state.charCount += line.length + 1
      lines.push(line)

      if (decoded.forwards.length > 0) {
        for (const nested of decoded.forwards) {
          if (state.msgCount >= msgCap || state.charCount >= charCap) {
            state.truncated = true
            break
          }
          if (depth >= depthCap) {
            const note = `${indent}  [嵌套合并转发已截断（最多 ${depthCap} 层）]`
            if (state.charCount + note.length <= charCap) {
              state.charCount += note.length + 1
              lines.push(note)
            }
            state.truncated = true
            continue
          }
          const subLines = await expandOne(nested.id, depth + 1)
          for (const sl of subLines) {
            if (state.charCount + sl.length > charCap) {
              state.truncated = true
              break
            }
            state.charCount += sl.length + 1
            lines.push(sl)
          }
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
    const lines = await expandOne(fwd?.id, 1)
    blocks.push(`[合并转发内容]\n${lines.join('\n')}`)
  }

  let output = blocks.join('\n')
  if (state.truncated) {
    output += `\n…（合并转发已按上限截断：最多 ${depthCap} 层 / ${msgCap} 条 / ${charCap} 字）`
  }
  return output
}
