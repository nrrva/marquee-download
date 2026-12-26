import type { Card } from './types'

export type Grade = 'again' | 'hard' | 'good' | 'easy'
const DAY = 86_400_000
const MINUTE = 60_000

/** When a card comes back after an answer. Misses return in minutes; hits wait longer each time. */
export function schedule(card: Pick<Card, 'interval' | 'ease' | 'reps' | 'lapses'>, grade: Grade, now = Date.now()): Pick<Card, 'interval' | 'ease' | 'reps' | 'lapses' | 'dueAt'> {
  let { interval, ease, reps, lapses } = card
  if (grade === 'again') {
    return { interval: 0, ease: Math.max(1.3, ease - 0.2), reps: 0, lapses: lapses + (reps > 0 ? 1 : 0), dueAt: now + MINUTE }
  }
  if (reps === 0) interval = grade === 'easy' ? 4 : grade === 'good' ? 1 : 0
  else interval = grade === 'hard' ? Math.max(1, interval * 1.2) : grade === 'good' ? Math.max(interval + 1, interval * ease) : Math.max(interval + 2, interval * ease * 1.3)
  ease = Math.max(1.3, ease + (grade === 'hard' ? -0.15 : grade === 'easy' ? 0.15 : 0))
  if (!interval) return { interval, ease, reps: 0, lapses, dueAt: now + 10 * MINUTE }
  // Cards learned together shouldn't all come back on the same day.
  interval = Math.min(3650, interval < 3 ? interval : Math.round(interval * (0.95 + Math.random() * 0.1)))
  return { interval, ease, reps: reps + 1, lapses, dueAt: startOfDay(now) + Math.max(1, Math.round(interval)) * DAY + 4 * 60 * MINUTE }
}
const startOfDay = (now: number) => new Date(now).setHours(0, 0, 0, 0)

export function waitText(ms: number): string {
  if (ms < 90 * MINUTE) return `${Math.max(1, Math.round(ms / MINUTE))} min`
  const days = Math.max(1, Math.round(ms / DAY))
  return days < 31 ? `${days} day${days === 1 ? '' : 's'}` : days < 365 ? `${Math.round(days / 30)} mo` : `${(days / 365).toFixed(1)} yr`
}

/** Reads cards pasted from Quizlet, a spreadsheet, or typed as "word - meaning". */
export function readCards(text: string): { front: string; back: string }[] {
  const rows = text.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean)
  const share = (test: RegExp) => rows.filter((r) => test.test(r)).length / (rows.length || 1)
  const split = share(/\t/) > 0.6 ? /\t+/ : share(/ [-–—] /) > 0.6 ? / [-–—] / : share(/;/) > 0.6 ? /;\s*/ : share(/:\s/) > 0.6 ? /:\s+/ : share(/,/) > 0.6 ? /,\s*/ : /\s*=\s*|\t+/
  return rows.flatMap((row) => {
    const at = split.exec(row)
    if (!at) return []
    const tidy = (s: string) => s.trim().replace(/^"(.*)"$/, '$1').replace(/""/g, '"')
    const [front, back] = [tidy(row.slice(0, at.index)), tidy(row.slice(at.index + at[0].length))]
    return front && back ? [{ front, back }] : []
  })
}

const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\([^)]*\)/g, '').replace(/^(a|an|the|to) /, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Forgives capitals, accents, articles and one small slip in longer answers. */
export function isRight(answer: string, wanted: string): boolean {
  const given = plain(answer)
  if (!given) return false
  return [wanted, ...wanted.split(/[;/]| or /)].some((option) => {
    const goal = plain(option)
    return !!goal && (given === goal || (goal.length > 5 && distance(given, goal) <= (goal.length > 11 ? 2 : 1)))
  })
}
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}
