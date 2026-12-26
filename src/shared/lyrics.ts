export interface LyricLine { time: number | null; text: string }

/** Reads LRC text. Lines without times come back untimed, and a song without any is plain text. */
export function parseLyrics(text: string): { synced: boolean; lines: LyricLine[] } {
  const shift = Number(/^\[offset:\s*([+-]?\d+)\]/im.exec(text)?.[1] ?? 0) / 1000
  const timed: { time: number; text: string }[] = []
  const plain: string[] = []
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)]
    // Word-by-word stamps such as <00:12.30> aren't shown.
    const words = raw.replace(/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/g, '').replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').trim()
    if (stamps.length) for (const [, m, s] of stamps) timed.push({ time: Math.max(0, Number(m) * 60 + Number(s.replace(':', '.')) - shift), text: words })
    else if (!/^\[[a-z#]+:.*\]$/i.test(raw.trim())) plain.push(words)
  }
  if (timed.length) return { synced: true, lines: timed.sort((a, b) => a.time - b.time) }
  while (plain.length && !plain[0]) plain.shift()
  while (plain.length && !plain.at(-1)) plain.pop()
  return { synced: false, lines: plain.map((line) => ({ time: null, text: line })) }
}

/** The line being sung, or -1 before the first one. */
export function lineAt(lines: LyricLine[], time: number): number {
  let low = 0, high = lines.length - 1, found = -1
  while (low <= high) {
    const mid = (low + high) >> 1
    if (lines[mid].time! <= time) { found = mid; low = mid + 1 } else high = mid - 1
  }
  return found
}
