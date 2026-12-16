/**
 * Pure in-memory ring buffer for allowlisted QQ groups.
 * - Retains at most `maxMessages` (default 15) messages within `maxAgeMinutes` (default 30 min).
 * - Never downloads image binaries for un-triggered messages (stores text/placeholder only).
 * - Tracks last delivered sequence so triggered turns only receive unseen background since the last reply.
 */
export class GroupRingBuffer {
  #groups = new Map() // groupId -> { entries: Array<{ seq, ts, line }>, lastDeliveredSeq: number }
  #seq = 0

  constructor({ getMaxMessages = () => 15, getMaxAgeMinutes = () => 30 } = {}) {
    this.getMaxMessages = getMaxMessages
    this.getMaxAgeMinutes = getMaxAgeMinutes
  }

  #limits() {
    const maxMessages = Math.max(0, Number(this.getMaxMessages?.()) || 0)
    const maxAgeMs = Math.max(0, Number(this.getMaxAgeMinutes?.()) || 0) * 60_000
    return { maxMessages, maxAgeMs }
  }

  #prune(bucket, now) {
    const { maxMessages, maxAgeMs } = this.#limits()
    if (maxMessages === 0) {
      bucket.entries = []
      return
    }
    if (maxAgeMs > 0) {
      const cutoff = now - maxAgeMs
      bucket.entries = bucket.entries.filter((e) => e.ts >= cutoff)
    }
    if (bucket.entries.length > maxMessages) {
      bucket.entries.splice(0, bucket.entries.length - maxMessages)
    }
  }

  push(groupId, line, now = Date.now()) {
    const gid = String(groupId ?? '').trim()
    const text = String(line ?? '').trim()
    if (!gid || !text) return 0

    let bucket = this.#groups.get(gid)
    if (!bucket) {
      bucket = { entries: [], lastDeliveredSeq: 0 }
      this.#groups.set(gid, bucket)
    }
    const seq = ++this.#seq
    bucket.entries.push({ seq, ts: now, line: text })
    this.#prune(bucket, now)
    return seq
  }

  /**
   * Returns only unseen background messages since the last reply/delivery
   * within maxMessages & maxAgeMinutes caps, and advances the delivery cursor.
   */
  takeUnseen(groupId, now = Date.now()) {
    const gid = String(groupId ?? '').trim()
    const bucket = this.#groups.get(gid)
    if (!bucket) return []

    this.#prune(bucket, now)
    const unseen = bucket.entries.filter((e) => e.seq > bucket.lastDeliveredSeq)
    if (unseen.length > 0) {
      bucket.lastDeliveredSeq = unseen[unseen.length - 1].seq
    }
    return unseen.map((e) => e.line)
  }

  markDelivered(groupId, now = Date.now()) {
    const gid = String(groupId ?? '').trim()
    const bucket = this.#groups.get(gid)
    if (!bucket) return
    this.#prune(bucket, now)
    if (bucket.entries.length > 0) {
      bucket.lastDeliveredSeq = Math.max(bucket.lastDeliveredSeq, bucket.entries[bucket.entries.length - 1].seq)
    }
  }

  peek(groupId, now = Date.now()) {
    const gid = String(groupId ?? '').trim()
    const bucket = this.#groups.get(gid)
    if (!bucket) return []
    this.#prune(bucket, now)
    return bucket.entries.map((e) => e.line)
  }

  clear(groupId) {
    if (groupId === undefined) {
      this.#groups.clear()
      return
    }
    this.#groups.delete(String(groupId))
  }
}
