/**
 * Headless approval auto-reject fallback (Section 2.4).
 * Listens to `approval/request` for owned QQ sessions and immediately replies
 * `'rejected'` + logs a warning so headless chat turns can never hang waiting
 * on interactive approvals. Non-QQ sessions pass through via `next()`.
 */
export function installApprovalAutoReject(ctx, { manager, logger = console } = {}) {
  if (!ctx || typeof ctx.on !== 'function') return () => {}

  const listener = (req, next) => {
    const sessionId = req?.agent?.session?.header?.id ?? req?.agent?.id
    const record =
      (sessionId !== undefined && sessionId !== null ? manager?.find?.(String(sessionId)) : null) ??
      (req?.agent ? manager?.findByAgent?.(req.agent) : null)

    if (!record) {
      return typeof next === 'function' ? next() : undefined
    }

    const callId = req?.callId ?? 'unknown'
    logger?.warn?.(
      `[yunxi-qq-core] Auto-rejected headless approval/request for ${record.label} (session=${record.sessionId}, callId=${callId})`,
    )
    return 'rejected'
  }

  return ctx.on('approval/request', listener, { prepend: true })
}
