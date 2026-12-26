import type { Cue, Word } from './types'

const ENDS = /[.!?…]["')\]]?$/

/** Groups spoken words into captions that are short enough to read and break where people pause. */
export function toCues(words: Word[], maxChars = 42, maxLines = 2): Cue[] {
  const cues: Cue[] = []
  let line: Word[] = []
  const limit = maxChars * maxLines
  const flush = () => {
    if (line.length) cues.push({ start: line[0].start, end: Math.max(line.at(-1)!.end, line[0].start + 0.5), text: wrap(line.map((w) => w.text).join(' '), maxChars, maxLines) })
    line = []
  }
  for (const word of words) {
    const last = line.at(-1)
    const chars = line.reduce((n, w) => n + w.text.length + 1, 0)
    if (last && (word.start - last.end > 0.7 || chars + word.text.length > limit || word.end - line[0].start > 6 ||
      (ENDS.test(last.text) && chars > limit * 0.3) || (/[,;:]$/.test(last.text) && chars > limit * 0.7))) flush()
    line.push(word)
  }
  flush()
  // Captions stay up a little longer when nothing follows right away.
  return cues.map((cue, i) => ({ ...cue, end: Math.min(cue.end + 0.4, cues[i + 1]?.start ?? Infinity) }))
}

/** Splits into lines of about the same length. */
function wrap(text: string, maxChars: number, maxLines: number): string {
  if (maxLines < 2 || text.length <= maxChars) return text
  const middle = text.length / 2
  const spaces = [...text.matchAll(/ /g)].map((m) => m.index).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))
  return spaces.length ? `${text.slice(0, spaces[0])}\n${text.slice(spaces[0] + 1)}` : text
}

const stamp = (s: number, mark: string) => {
  const ms = Math.round(s * 1000)
  const two = (n: number) => String(Math.floor(n)).padStart(2, '0')
  return `${two(ms / 3600000)}:${two((ms / 60000) % 60)}:${two((ms / 1000) % 60)}${mark}${String(ms % 1000).padStart(3, '0')}`
}
export const toSrt = (cues: Cue[]): string => cues.map((c, i) => `${i + 1}\r\n${stamp(c.start, ',')} --> ${stamp(c.end, ',')}\r\n${c.text.replace(/\n/g, '\r\n')}\r\n`).join('\r\n')

/** Reads like an article: a new paragraph wherever the speaker rests. */
export function toTranscript(words: Word[]): string {
  let text = ''
  words.forEach((w, i) => {
    const gap = i ? w.start - words[i - 1].end : 0
    text += !i ? '' : gap > 1.6 && ENDS.test(words[i - 1].text) ? '\r\n\r\n' : ' '
    text += w.text
  })
  return text
}

/** Splits writing into pieces to say one at a time, each with its place in the text. */
export function sentences(text: string, max = 260): { text: string; from: number; to: number }[] {
  const out: { text: string; from: number; to: number }[] = []
  const push = (from: number, to: number) => {
    const raw = text.slice(from, to)
    const lead = raw.length - raw.trimStart().length
    const said = raw.trim()
    if (/[\p{L}\p{N}]/u.test(said)) out.push({ text: said.replace(/\s+/g, ' '), from: from + lead, to: from + lead + said.length })
  }
  for (const { segment, index } of new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)) {
    let from = index
    const end = index + segment.length
    while (end - from > max) {
      const part = text.slice(from, from + max)
      const cut = Math.max(part.lastIndexOf('; '), part.lastIndexOf(', '), part.lastIndexOf(': '))
      const at = cut > max * 0.3 ? cut + 1 : part.lastIndexOf(' ') > 0 ? part.lastIndexOf(' ') : max
      push(from, from + at)
      from += at
    }
    push(from, end)
  }
  return out
}
