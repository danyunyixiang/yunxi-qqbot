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
