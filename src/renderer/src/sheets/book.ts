import type { Pivot } from './pivot'
import { cellKey, moveRefs, parseKey, renameRefs, serial, toDate, toNumber, fromSerial, type Format, type Value } from './formula'

export interface Cell { v: string; f?: Format; note?: string }
export interface Area { r1: number; r2: number; c1: number; c2: number }
export type RuleKind = 'greater' | 'less' | 'equal' | 'between' | 'text' | 'repeat' | 'top' | 'scale' | 'bar'
export interface Rule extends Area { id: string; kind: RuleKind; a: string; b: string; color: string }
export type ChartKind = 'bar' | 'stack' | 'line' | 'area' | 'pie' | 'scatter'
export interface ChartSpec extends Area { id: string; kind: ChartKind; title: string; x: number; y: number; w: number; h: number }
export interface Sheet {
  /** This sheet is a summary of another one. */
  pivot?: Pivot
  name: string
  cells: Record<string, Cell>
  widths: Record<number, number>
  heights?: Record<number, number>
  freeze?: { rows: number; cols: number }
  merges?: Area[]
  rules?: Rule[]
  charts?: ChartSpec[]
  lists?: (Area & { options: string[] })[]
  filter?: Area & { hide: Record<number, string[]> }
}
export interface Book { sheets: Sheet[]; active: number }

export const emptySheet = (name = 'Sheet1'): Sheet => ({ name, cells: {}, widths: {} })
/** Files from the first version held one sheet with no name. */
export function toBook(saved: unknown): Book {
  const s = (saved ?? {}) as Partial<Book & Sheet>
  if (s.sheets?.length) return { sheets: s.sheets, active: Math.min(s.active ?? 0, s.sheets.length - 1) }
  return { sheets: [{ ...emptySheet(), cells: s.cells ?? {}, widths: s.widths ?? {} }], active: 0 }
}

export function freeName(book: Book, base = 'Sheet'): string {
  for (let n = 1; ; n++) { const name = `${base}${n}`; if (!book.sheets.some((s) => s.name.toLowerCase() === name.toLowerCase())) return name }
}
export const inside = (a: Area, r: number, c: number) => r >= a.r1 && r <= a.r2 && c >= a.c1 && c <= a.c2
export const touching = (a: Area, b: Area) => a.r1 <= b.r2 && a.r2 >= b.r1 && a.c1 <= b.c2 && a.c2 >= b.c1

const mapCells = (sheet: Sheet, f: (v: string) => string): Sheet => {
  let changed = false
  const cells = Object.fromEntries(Object.entries(sheet.cells).map(([k, c]) => { const v = c.v.startsWith('=') ? f(c.v) : c.v; if (v === c.v) return [k, c]; changed = true; return [k, { ...c, v }] }))
  return changed ? { ...sheet, cells } : sheet
}

/** Adds (count > 0) or removes rows or columns, and keeps every formula, merge, rule and chart pointing at the same data. */
export function shiftBook(book: Book, axis: 'row' | 'col', at: number, count: number): Book {
  const target = book.sheets[book.active].name
  const [lo, hi] = axis === 'row' ? (['r1', 'r2'] as const) : (['c1', 'c2'] as const)
  const to = (n: number) => (n >= at ? Math.max(at, n + count) : n)
  const gone = (n: number) => count < 0 && n >= at && n < at - count
  const area = <T extends Area>(a: T): T[] => (gone(a[lo]) && gone(a[hi]) ? [] : [{ ...a, [lo]: gone(a[lo]) ? at : to(a[lo]), [hi]: gone(a[hi]) ? at - 1 : to(a[hi]) }])
  const sizes = (list: Record<number, number> = {}) => Object.fromEntries(Object.entries(list).filter(([n]) => !gone(Number(n))).map(([n, v]) => [to(Number(n)), v]))
  const pivots = (sheet: Sheet): Sheet => {
    if (sheet.pivot?.from !== target) return sheet
    const [kept] = area(sheet.pivot)
    const col = <T extends { col: number }>(f: T): T[] => (axis === 'row' ? [f] : gone(f.col) ? [] : [{ ...f, col: to(f.col) }])
    const next = kept && { ...kept, rows: kept.rows.flatMap(col), across: kept.across && (col(kept.across)[0] ?? null), values: kept.values.flatMap(col) }
    return { ...sheet, pivot: next?.values.length ? next : undefined }
  }
  const sheets = book.sheets.map((sheet, i) => {
    const next = pivots(mapCells(sheet, (v) => moveRefs(v, sheet.name, target, axis, at, count)))
    if (i !== book.active) return next
    const cells: Sheet['cells'] = {}
    for (const [key, cell] of Object.entries(next.cells)) {
      const { row, col } = parseKey(key)
      if (gone(axis === 'row' ? row : col)) continue
      cells[axis === 'row' ? cellKey(to(row), col) : cellKey(row, to(col))] = cell
    }
    const filter = next.filter && area(next.filter)[0]
    return {
      ...next, cells, widths: axis === 'col' ? sizes(next.widths) : next.widths, heights: axis === 'row' ? sizes(next.heights) : next.heights,
      merges: next.merges?.flatMap(area).filter((m) => m.r1 !== m.r2 || m.c1 !== m.c2), rules: next.rules?.flatMap(area), charts: next.charts?.flatMap(area), lists: next.lists?.flatMap(area),
      filter: filter && (axis === 'col' ? { ...filter, hide: Object.fromEntries(Object.entries(filter.hide).filter(([n]) => !gone(Number(n))).map(([n, v]) => [to(Number(n)), v])) } : filter)
    }
  })
  return { ...book, sheets }
}

export function renameSheet(book: Book, i: number, wanted: string): Book {
  const name = wanted.replace(/[[\]:*?/\\]/g, '').replace(/^'+|'+$/g, '').trim().slice(0, 31)
  const old = book.sheets[i].name
  if (!name || name === old || book.sheets.some((s, j) => j !== i && s.name.toLowerCase() === name.toLowerCase())) return book
  return { ...book, sheets: book.sheets.map((s, j) => ({ ...mapCells(s, (v) => renameRefs(v, old, name)), ...(s.pivot?.from === old ? { pivot: { ...s.pivot, from: name } } : {}), ...(j === i ? { name } : {}) })) }
}
export const removeSheet = (book: Book, i: number): Book => {
  const { name } = book.sheets[i]
  const sheets = book.sheets.filter((_, j) => j !== i).map((s) => mapCells(s, (v) => renameRefs(v, name, name).replace(new RegExp(`(?:'${name.replace(/'/g, "''").replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'|(?<![\\w.'])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})!\\$?[A-Z]{1,3}\\$?\\d+(?::\\$?[A-Z]{1,3}\\$?\\d+)?`, 'gi'), '#REF!')))
  return { sheets, active: Math.max(0, Math.min(sheets.length - 1, book.active > i ? book.active - 1 : book.active)) }
}

const WORDS = [['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']].flatMap((l) => [l, l.map((w) => w.slice(0, 3))])

/** What dragging the corner continues: 1, 2 → 3; Jan → Feb; Week 1 → Week 2. Null means just repeat the cells. */
export function series(from: string[]): ((step: number) => string) | null {
  if (!from.length || from.some((v) => !v || v.startsWith('='))) return null
  const dates = from.map(toDate)
  if (dates.every((d) => d !== null)) {
    const iso = /^\d{4}-/.test(from[0])
    const gap = from.length > 1 ? dates[1]! - dates[0]! : 1
    const sameDay = from.length > 1 && fromSerial(dates[0]!).getUTCDate() === fromSerial(dates[1]!).getUTCDate() && gap > 27
    const months = sameDay ? (fromSerial(dates[1]!).getUTCFullYear() - fromSerial(dates[0]!).getUTCFullYear()) * 12 + fromSerial(dates[1]!).getUTCMonth() - fromSerial(dates[0]!).getUTCMonth() : 0
    return (n) => {
      const start = fromSerial(dates[0]!)
      const last = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months * n + 1, 0))
      const d = fromSerial(months ? serial(last.getUTCFullYear(), last.getUTCMonth() + 1, Math.min(start.getUTCDate(), last.getUTCDate())) : dates[0]! + gap * n)
      return iso ? d.toISOString().slice(0, 10) : `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`
    }
  }
  const numbers = from.map(toNumber)
  if (numbers.every((n) => n !== null)) {
    if (from.length < 2) return null
    const gap = (numbers.at(-1)! - numbers[0]!) / (from.length - 1)
    const [money, percent] = [from[0].includes('$'), from[0].endsWith('%')]
    return (n) => { const v = Number((numbers[0]! + gap * n).toPrecision(12)); return percent ? `${Number((v * 100).toPrecision(12))}%` : money ? `${v < 0 ? '-' : ''}$${Math.abs(v)}` : String(v) }
  }
  for (const list of WORDS) {
    const at = from.map((v) => list.findIndex((w) => w.toLowerCase() === v.toLowerCase()))
    if (at.some((i) => i < 0)) continue
    const gap = at.length > 1 ? at[1] - at[0] : 1
    return (n) => list[(((at[0] + gap * n) % list.length) + list.length) % list.length]
  }
  const ends = from.map((v) => /^(.*?)(\d+)$/.exec(v))
  if (ends.every((m) => m && m[1] === ends[0]![1])) { const gap = ends.length > 1 ? Number(ends[1]![2]) - Number(ends[0]![2]) : 1; return (n) => `${ends[0]![1]}${Number(ends[0]![2]) + gap * n}` }
  return null
}

const mix = (a: string, b: string, k: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - k) + parseInt(b.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('')}`

interface Look { fill?: string; bar?: number; color?: string }

/** Turns color rules into a quick answer for each cell: its color, and how long its bar is. */
export function painter(rules: Rule[] = [], value: (key: string) => Value | Error): (r: number, c: number) => Look | null {
  if (!rules.length) return () => null
  const ready = rules.map((rule) => {
    const list: (Value | Error)[] = []
    if (['repeat', 'top', 'scale', 'bar'].includes(rule.kind)) for (let r = rule.r1; r <= Math.min(rule.r2, rule.r1 + 5000); r++) for (let c = rule.c1; c <= Math.min(rule.c2, rule.c1 + 100); c++) list.push(value(cellKey(r, c)))
    const numbers = list.filter((v): v is number => typeof v === 'number').sort((x, y) => x - y)
    const counts = new Map<string, number>()
    if (rule.kind === 'repeat') list.forEach((v) => v !== null && !(v instanceof Error) && counts.set(String(v).toLowerCase(), (counts.get(String(v).toLowerCase()) ?? 0) + 1))
    const [a, b] = [toNumber(rule.a) ?? toDate(rule.a), toNumber(rule.b) ?? toDate(rule.b)]
    const cut = numbers[Math.max(0, numbers.length - (a ?? 10))]
    const test = (v: Value | Error): boolean => {
      if (v === null || v instanceof Error) return false
      const n = typeof v === 'number' ? v : null
      switch (rule.kind) {
        case 'greater': return n !== null && a !== null && n > a
        case 'less': return n !== null && a !== null && n < a
        case 'between': return n !== null && a !== null && b !== null && n >= Math.min(a, b) && n <= Math.max(a, b)
        case 'equal': return a !== null ? n === a : String(v).toLowerCase() === rule.a.toLowerCase()
        case 'text': return !!rule.a && String(v).toLowerCase().includes(rule.a.toLowerCase())
        case 'repeat': return (counts.get(String(v).toLowerCase()) ?? 0) > 1
        case 'top': return n !== null && n >= cut
        default: return n !== null
      }
    }
    return { rule, test, low: numbers[0] ?? 0, high: numbers.at(-1) ?? 0 }
  })
  return (r, c) => {
    let out: Look | null = null
    for (const { rule, test, low, high } of ready) {
      if (!inside(rule, r, c)) continue
      const v = value(cellKey(r, c))
      if (!test(v)) continue
      if (rule.kind === 'bar') out = { ...(out ?? {}), bar: high > Math.min(0, low) ? ((v as number) - Math.min(0, low)) / (high - Math.min(0, low)) : 0, color: rule.color }
      else out = { ...(out ?? {}), fill: rule.kind === 'scale' ? mix('#1d1d23', rule.color, high > low ? ((v as number) - low) / (high - low) : 1) : rule.color }
    }
    return out
  }
}
