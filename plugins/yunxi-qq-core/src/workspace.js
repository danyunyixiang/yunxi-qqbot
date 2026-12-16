import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Iron contract (Section 2.3): workspace directory names MUST be
 * `私聊_<uin>` and `群_<gid>` so dsh-agent-persona workspace targets
 * and dsh-mneme scopeHardWallWorkspaces match 100%.
 */
export function peerDirName(scope, peerId) {
  const prefix = scope === 'group' ? '群' : '私聊'
  const safeId = String(peerId ?? 'unknown').replace(/[\\/:*?"<>|]/g, '_').trim() || 'unknown'
  return `${prefix}_${safeId}`
}

export function resolvePeerWorkspace(config, scope, peerId) {
  if (!config || config.isolateByPeer === false) return null
  const root =
    String(config.workspaceRoot ?? '').trim() ||
    (String(config.runtimeRoot ?? '').trim() ? join(String(config.runtimeRoot).trim(), 'workspace') : '') ||
    join(String(config.cwd ?? '').trim() || process.cwd(), 'workspace')
  return join(root, peerDirName(scope, peerId))
}

export async function ensurePeerWorkspace(dir) {
  if (!dir) return null
  await mkdir(dir, { recursive: true })
  return dir
}
