import { bookCalculator } from './files'
import { cellKey, display, fromSerial, SheetError, type Format, type Value } from './formula'
import type { Area, Book, Cell, Sheet } from './book'

export type PivotHow = 'sum' | 'count' | 'average' | 'min' | 'max' | 'share'
export type PivotDates = 'day' | 'month' | 'quarter' | 'year'
export interface PivotField { col: number; dates?: PivotDates }
export interface Pivot extends Area { from: string; rows: PivotField[]; across: PivotField | null; values: { col: number; how: PivotHow }[]; size?: { rows: number; cols: number } }
export const HOWS: readonly (readonly [PivotHow, string])[] = [['sum', 'Total'], ['count', 'Count'], ['average', 'Average'], ['min', 'Smallest'], ['max', 'Largest'], ['share', 'Share of total']]

const words = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
interface Group { sort: Value; text: string }

export function pivotFields(sheet: Sheet, area: Area, value: (key: string) => Value | SheetError): { col: number; name: string; numbers: boolean; dates: boolean }[] {
  const isDate = (key: string) => { const c = sheet.cells[key]; return ['date', 'longdate'].includes(c?.f?.number ?? '') || (!c?.v.startsWith('=') && /^(\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d\d-\d\d)$/.test(c?.v ?? '')) }
  return Array.from({ length: area.c2 - area.c1 + 1 }, (_, i) => area.c1 + i).map((col) => {
    const head = value(cellKey(area.r1, col))
    const rows = Array.from({ length: Math.min(200, area.r2 - area.r1) }, (_, i) => cellKey(area.r1 + 1 + i, col)).filter((k) => sheet.cells[k]?.v)
    return { col, name: head === null || head instanceof Error ? `Column ${col + 1}` : String(head), numbers: rows.length > 0 && rows.every((k) => typeof value(k) === 'number'), dates: rows.length > 0 && rows.every(isDate) }
  })
}

/** Works the summary out as cells for a sheet of its own. */
export function buildPivot(pivot: Pivot, source: Sheet, value: (key: string) => Value | SheetError): { cells: Record<string, Cell>; rows: number; cols: number } {
  const fields = new Map(pivotFields(source, pivot, value).map((f) => [f.col, f]))
  const groupOf = (row: number, { col, dates }: PivotField): Group => {
    const key = cellKey(row, col)
    const v = value(key)
    if (v === null || v === '') return { sort: null, text: '(blank)' }
    if (v instanceof Error) return { sort: v.message, text: v.message }
    if (dates && dates !== 'day' && typeof v === 'number') {
      const d = fromSerial(v)
      const [y, m] = [d.getUTCFullYear(), d.getUTCMonth()]
      if (dates === 'year') return { sort: y, text: String(y) }
      if (dates === 'quarter') return { sort: y * 4 + Math.floor(m / 3), text: `Q${Math.floor(m / 3) + 1} ${y}` }
      return { sort: y * 12 + m, text: d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) }
    }
    return { sort: v, text: display(v, source.cells[key]?.f, source.cells[key]?.v) }
  }
  const order = (a: Group, b: Group) => (a.sort === null ? 1 : b.sort === null ? -1 : typeof a.sort === 'number' && typeof b.sort === 'number' ? a.sort - b.sort : words.compare(a.text, b.text))

  const data: { groups: Group[]; across: Group | null; row: number }[] = []
  for (let r = pivot.r1 + 1; r <= pivot.r2; r++) {
    if (!Array.from(fields.keys()).some((c) => source.cells[cellKey(r, c)]?.v)) continue
    data.push({ groups: pivot.rows.map((f) => groupOf(r, f)), across: pivot.across && groupOf(r, pivot.across), row: r })
  }
  const unique = (groups: Group[]) => [...new Map(groups.map((g) => [g.text.toLowerCase(), g])).values()].sort(order)
  const across = pivot.across ? unique(data.map((d) => d.across!)) : []
  const lines = [...new Map(data.map((d) => [d.groups.map((g) => g.text.toLowerCase()).join('\n'), d.groups])).values()].sort((a, b) => { for (let i = 0; i < a.length; i++) { const o = order(a[i], b[i]); if (o) return o } return 0 })

  const work = (list: typeof data, col: number, how: PivotHow, all: typeof data): number | null => {
    const numbers = list.map((d) => value(cellKey(d.row, col))).filter((v): v is number => typeof v === 'number')
    if (how === 'count') return list.filter((d) => source.cells[cellKey(d.row, col)]?.v).length || null
    if (!numbers.length) return null
    const sum = numbers.reduce((a, b) => a + b, 0)
    if (how === 'sum') return sum
    if (how === 'average') return sum / numbers.length
    if (how === 'min') return numbers.reduce((a, b) => Math.min(a, b))
    if (how === 'max') return numbers.reduce((a, b) => Math.max(a, b))
    const whole = work(all, col, 'sum', all)
    return whole ? sum / whole : null
  }
  const looks = (col: number, how: PivotHow): Format => {
    if (how === 'count') return { number: 'comma' }
    if (how === 'share') return { number: 'percent', decimals: 1 }
    const first = Array.from({ length: pivot.r2 - pivot.r1 }, (_, i) => source.cells[cellKey(pivot.r1 + 1 + i, col)]).find((c) => c?.v)
    const money = first?.f?.number === 'money' || first?.f?.number === 'accounting' || first?.v.startsWith('$')
    return money ? { number: 'money', decimals: 2 } : first?.f?.number ? { number: first.f.number, ...(first.f.decimals !== undefined ? { decimals: first.f.decimals } : {}) } : { number: 'comma', ...(how === 'average' ? { decimals: 2 } : {}) }
  }

  const cells: Record<string, Cell> = {}
  const put = (r: number, c: number, v: string | number | null, f: Format = {}) => { if (v !== null && v !== '') cells[cellKey(r, c)] = { v: typeof v === 'number' ? String(Number(v.toPrecision(14))) : /^[=']|^[-$\d.,%/]+$/.test(v) && f.number !== 'text' ? `'${v}` : v, ...(Object.keys(f).length ? { f } : {}) } }
  const headLook: Format = { bold: true, border: 'b' }
  const left = pivot.rows.length
  const named = (v: Pivot['values'][number]) => `${HOWS.find((h) => h[0] === v.how)![1]} of ${fields.get(v.col)?.name ?? ''}`
  const columns = [...across.map((g) => ({ g: g as Group | null })), { g: null }]
  const two = across.length > 0 && pivot.values.length > 1
  const top = two ? 1 : 0
  pivot.rows.forEach((f, i) => put(top, i, fields.get(f.col)?.name ?? '', headLook))
  if (!left) put(top, 0, '', headLook)
  columns.forEach(({ g }, i) => pivot.values.forEach((v, j) => {
    const at = left + i * pivot.values.length + j
    const label = g?.text ?? 'All'
    if (two) { if (!j) put(0, at, label, { bold: true }); put(1, at, named(v), { ...headLook, align: 'right' }) } else put(0, at, across.length ? label : named(v), { ...headLook, align: 'right' })
  }))
  const numbers = (r: number, list: typeof data, f: Format) => columns.forEach(({ g }, i) => {
    const mine = g ? list.filter((d) => d.across!.text.toLowerCase() === g.text.toLowerCase()) : list
    pivot.values.forEach((v, j) => put(r, left + i * pivot.values.length + j, work(mine, v.col, v.how, data), { ...looks(v.col, v.how), ...f }))
  })
  let r = top + 1
  const byLine = new Map<string, typeof data>()
  for (const d of data) { const k = d.groups.map((g) => g.text.toLowerCase()).join('\n'); byLine.set(k, [...(byLine.get(k) ?? []), d]) }
  let before: Group[] = []
  for (const groups of left ? lines : []) {
    let same = true
    groups.forEach((g, i) => { same = same && before[i]?.text === g.text; if (!same || i === left - 1) put(r, i, g.text) })
    numbers(r, byLine.get(groups.map((g) => g.text.toLowerCase()).join('\n'))!, {})
    before = groups
    r++
  }
  put(r, 0, 'Total', { bold: true, border: 't' })
  numbers(r, data, { bold: true, border: 't' })
  return { cells, rows: r + 1, cols: Math.max(1, left + columns.length * pivot.values.length) }
}

/** Brings every summary up to date with the numbers it was made from. */
export function refreshPivots(book: Book): Book {
  if (!book.sheets.some((s) => s.pivot)) return book
  let sheets = book.sheets
  sheets.forEach((sheet, i) => {
    const pivot = sheet.pivot
    const source = pivot && sheets.find((s) => s.name === pivot.from)
    if (!pivot || !source || source === sheet) return
    const value = bookCalculator({ sheets })
    // Rows added under the data count too.
    let r2 = pivot.r2
    while (Array.from({ length: pivot.c2 - pivot.c1 + 1 }, (_, c) => pivot.c1 + c).some((c) => source.cells[cellKey(r2 + 1, c)]?.v)) r2++
    const area = { ...pivot, r2 }
    const made = buildPivot(area, source, (key) => value(`${source.name.toUpperCase()}!${key}`))
    const cells = { ...sheet.cells }
    for (let r = 0; r < (pivot.size?.rows ?? 0); r++) for (let c = 0; c < pivot.size!.cols; c++) delete cells[cellKey(r, c)]
    const next = { ...cells, ...made.cells }
    if (r2 === pivot.r2 && JSON.stringify(next) === JSON.stringify(sheet.cells)) return
    sheets = sheets.map((s, j) => (j === i ? { ...sheet, cells: next, pivot: { ...area, size: { rows: made.rows, cols: made.cols } } } : s))
  })
  return sheets === book.sheets ? book : { ...book, sheets }
}
