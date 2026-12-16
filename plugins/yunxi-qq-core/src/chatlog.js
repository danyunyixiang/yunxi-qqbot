import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

export const CHATLOG_DIR = '聊天记录'

function pad2(n) {
  return String(n).padStart(2, '0')
}

export function localDay(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

export function localClock(d = new Date()) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

/**
 * Appends a single utterance line to `<peerDir>/聊天记录/YYYY-MM-DD.md`.
 * Used uniformly for user messages, assistant final outputs, and `qq_send`/`qq_reply` tool utterances.
 */
export async function appendChatLog(dir, entry = {}, logger) {
  if (!dir) return false
  const text = String(entry.text ?? '').replace(/\r/g, '').trim()
  if (!text) return false

  const time = entry.time instanceof Date ? entry.time : new Date()
  const who = String(entry.who ?? '').trim() || '未知'
  const body = text.replace(/\n+/g, ' ⏎ ')
  const msgId = String(entry.msgId ?? '').trim()
  const tail = /^\d+$/.test(msgId) ? ` #msg=${msgId}` : ''
  const line = `- ${localClock(time)} · ${who}：${body}${tail}\n`
  const logDir = join(dir, CHATLOG_DIR)
  const file = join(logDir, `${localDay(time)}.md`)

  try {
    await mkdir(logDir, { recursive: true })
    await appendFile(file, line, 'utf8')
    return true
  } catch (err) {
    logger?.debug?.(`[yunxi-qq-core] Chat log write failed: ${err?.message ?? err}`)
    return false
  }
}
