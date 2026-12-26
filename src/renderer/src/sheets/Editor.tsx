import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  AlignCenter, AlignLeft, AlignRight, ArrowDownAZ, ArrowLeft, ArrowUpAZ, Bold, ChartColumn, ChevronDown, Columns3, Copy, DollarSign, FileDown, Funnel, Grid2x2, Italic, ListChevronsUpDown, MessageSquare, PaintBucket, Palette, Pencil, Percent, Plus, Printer,
  Redo2, RemoveFormatting, Rows3, Search, Sigma, Snowflake, SquareFunction, Strikethrough, TableCellsMerge, TableProperties, Trash2, Type, Underline, Undo2, WrapText
} from 'lucide-react'
import { api } from '../api'
import { Button, IconButton, Menu, type MenuItem } from '../components/ui'
import { download } from '../documents/page'
import { useBeforeClosing } from '../state/closing'
import { fail, notify } from '../state/data'
import { emptySheet, freeName, inside, painter, removeSheet, renameSheet, series, shiftBook, toBook, touching, type Area, type Book, type Cell, type ChartSpec, type Sheet } from './book'
import { ChartCard, readChart } from './Chart'
import { areaText, FilterDialog, FindDialog, FunctionsDialog, ListDialog, NoteDialog, PivotDialog, RuleDialog } from './Dialogs'
import { cellKey, colName, display, FUNCTION_NAMES, parseKey, shiftFormula, SheetError, type Format } from './formula'
import { pivotFields, refreshPivots, type Pivot } from './pivot'
import { bookCalculator, extent, toCsv, toHtml, toXlsx } from './files'

const ROW = 26
const WIDTH = 104
const HEAD = 48
interface Spot { row: number; col: number }
const FORMATS: readonly (readonly [string, string])[] = [['auto', 'Automatic'], ['comma', '1,234.56'], ['money', 'Money'], ['accounting', 'Accounting'], ['percent', 'Percent'], ['date', 'Date'], ['longdate', 'Long date'], ['time', 'Time'], ['science', 'Scientific'], ['text', 'Plain text']]

export function SheetEditor({ id, onClose }: { id: number; onClose: () => void }) {
  const [book, setBook] = useState<Book>({ sheets: [emptySheet()], active: 0 })
  const sheet = book.sheets[book.active]
  const [title, setTitle] = useState('')
  const [past, setPast] = useState<Book[]>([])
  const [future, setFuture] = useState<Book[]>([])
  const [active, setActive] = useState<Spot>({ row: 0, col: 0 })
  const [end, setEnd] = useState<Spot>({ row: 0, col: 0 })
  const [editing, setEditing] = useState<string | null>(null)
  const [saved, setSaved] = useState(true)
  const [dialog, setDialog] = useState<'rules' | 'list' | 'note' | 'functions' | 'pivot' | null>(null)
  const [filtering, setFiltering] = useState<number | null>(null)
  const [finding, setFinding] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [renaming, setRenaming] = useState<number | null>(null)
  const [fillTo, setFillTo] = useState<Spot | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const dragging = useRef(false)
  const copied = useRef<{ text: string; cells: (Cell | undefined)[][]; from: Spot } | null>(null)

  useEffect(() => {
    api.getSheet(id).then((s) => { if (s) { setBook(toBook(JSON.parse(s.content))); setTitle(s.title) } grid.current?.focus() }, fail)
  }, [id])

  // ---- saving
  const latest = useRef({ book, title, saved })
  latest.current = { book, title, saved }
  const save = useCallback(async () => {
    const { book: s, title: t, saved: done } = latest.current
    if (done) return
    await api.saveSheet(id, t, JSON.stringify(s)).then(() => { if (latest.current.book === s && latest.current.title === t) setSaved(true) }, fail)
  }, [id])
  useEffect(() => { if (!saved) { const timer = setTimeout(save, 700); return () => clearTimeout(timer) } return undefined }, [book, title, saved, save])
  useEffect(() => () => void save(), [save])
  useBeforeClosing(save)

  const lookup = useMemo(() => bookCalculator({ sheets: book.sheets }), [book.sheets])
  const page = `${sheet.name.toUpperCase()}!`
  const value = useCallback((key: string) => lookup(page + key), [lookup, page])
  const show = useCallback((key: string) => display(value(key), sheet.cells[key]?.f, sheet.cells[key]?.v), [value, sheet])
  const size = useMemo(() => extent(sheet.cells), [sheet])
  const [rowCount, colCount] = [Math.max(200, size.rows + 100), Math.max(26, size.cols + 10)]

  const commit = (changed: Book) => {
    if (changed === book) return
    const next = refreshPivots(changed)
    setPast((p) => [...p.slice(-99), book])
    setFuture([])
    setBook(next)
    setSaved(false)
  }
  const withSheet = (patch: Partial<Sheet>): Book => ({ ...book, sheets: book.sheets.map((s, i) => (i === book.active ? { ...s, ...patch } : s)) })
  const patchSheet = (patch: Partial<Sheet>) => commit(withSheet(patch))
  /** Changes that follow the pointer and shouldn't each be an undo step. */
  const nudge = (patch: Partial<Sheet>) => { setBook(withSheet(patch)); setSaved(false) }
  const change = (cells: Record<string, Cell | null>, more: Partial<Sheet> = {}) => {
    const next = { ...sheet.cells }
    for (const [key, cell] of Object.entries(cells)) {
      if (cell && (cell.v || cell.f || cell.note)) next[key] = cell
      else delete next[key]
    }
    patchSheet({ cells: next, ...more })
  }
  const undo = () => { const last = past.at(-1); if (last) { setFuture([book, ...future]); setPast(past.slice(0, -1)); setBook(last); setSaved(false) } }
  const redo = () => { const next = future[0]; if (next) { setPast([...past, book]); setFuture(future.slice(1)); setBook(next); setSaved(false) } }

  const { rows: frozenRows = 0, cols: frozenCols = 0 } = sheet.freeze ?? {}
  const hidden = useMemo(() => {
    const out = new Set<number>()
    if (sheet.filter) for (let r = sheet.filter.r1 + 1; r <= sheet.filter.r2; r++) if (Object.entries(sheet.filter.hide).some(([c, list]) => list.includes(show(cellKey(r, Number(c)))))) out.add(r)
    return out
  }, [sheet.filter, show])
  // Rows grow for wrapped or large text unless their height was set by hand.
  const heights = useMemo(() => {
    const out: Record<number, number> = {}
    for (const [key, { f, v }] of Object.entries(sheet.cells)) {
      if (!f?.wrap && !(f?.size && f.size > 13)) continue
      const { row, col } = parseKey(key)
      const text = f.size ?? 11
      const lines = f.wrap ? show(key).split('\n').reduce((n, line) => n + Math.max(1, Math.ceil((line.length * text * 0.68) / Math.max(20, (sheet.widths[col] ?? WIDTH) - 12))), 0) : 1
      if (v) out[row] = Math.max(out[row] ?? ROW, Math.round(lines * text * 1.6 + 8))
    }
    return { ...out, ...sheet.heights }
  }, [sheet.cells, sheet.heights, sheet.widths, show])
  const heightOf = (r: number) => (hidden.has(r) ? 0 : (heights[r] ?? ROW))
  const paint = useMemo(() => painter(sheet.rules, value), [sheet.rules, value])

  // ---- selection
  const box = { r1: Math.min(active.row, end.row), r2: Math.max(active.row, end.row), c1: Math.min(active.col, end.col), c2: Math.max(active.col, end.col) }
  /** Whole columns and rows count as far as the data goes. */
  const work: Area = { ...box, r2: box.r2 === rowCount - 1 && box.r1 === 0 ? Math.max(0, size.rows - 1) : box.r2, c2: box.c2 === colCount - 1 && box.c1 === 0 ? Math.max(0, size.cols - 1) : box.c2 }
  const keys = () => { const out: string[] = []; for (let r = work.r1; r <= work.r2; r++) for (let c = work.c1; c <= work.c2; c++) if (!hidden.has(r)) out.push(cellKey(r, c)); return out }
  const key = cellKey(active.row, active.col)
  const cell = sheet.cells[key]
  const merged = (r: number, c: number) => sheet.merges?.find((m) => inside(m, r, c))

  const rows = useVirtualizer({ count: rowCount, getScrollElement: () => scroller.current, estimateSize: heightOf, overscan: 8, paddingStart: ROW, scrollPaddingStart: ROW })
  const cols = useVirtualizer({ horizontal: true, count: colCount, getScrollElement: () => scroller.current, estimateSize: (i) => sheet.widths[i] ?? WIDTH, overscan: 3, paddingStart: HEAD, scrollPaddingStart: HEAD })
  useEffect(() => cols.measure(), [sheet.widths]) // eslint-disable-line
  useEffect(() => rows.measure(), [heights, hidden]) // eslint-disable-line

  const select = (row: number, col: number, extend = false) => {
    const down = row >= (extend ? end : active).row ? 1 : -1
    while (hidden.has(row) && row > 0 && row < rowCount) row += down
    const spot = { row: Math.max(0, Math.min(rowCount - 1, row)), col: Math.max(0, Math.min(colCount - 1, col)) }
    const joined = extend ? undefined : merged(spot.row, spot.col)
    if (joined) { spot.row = joined.r1; spot.col = joined.c1 }
    if (!extend) setActive(spot)
    setEnd(spot)
    rows.scrollToIndex(spot.row)
    cols.scrollToIndex(spot.col)
  }
  const finish = (move?: [number, number]) => {
    if (editing !== null && editing !== (cell?.v ?? '')) change({ [key]: { ...cell, v: editing } })
    setEditing(null)
    grid.current?.focus()
    if (move) select(active.row + move[0], active.col + move[1])
  }
  const format = (f: Format) => change(Object.fromEntries(keys().map((k) => {
    const merged = Object.fromEntries(Object.entries({ ...sheet.cells[k]?.f, ...f }).filter(([, v]) => v !== undefined && v !== false)) as Format
    return [k, { ...sheet.cells[k], v: sheet.cells[k]?.v ?? '', f: undefined, ...(Object.keys(merged).length ? { f: merged } : {}) }]
  })))

  // ---- clipboard
  const copy = (e: React.ClipboardEvent) => {
    if (editing !== null) return
    e.preventDefault()
    const cells = Array.from({ length: work.r2 - work.r1 + 1 }, (_, r) => Array.from({ length: work.c2 - work.c1 + 1 }, (_, c) => sheet.cells[cellKey(box.r1 + r, box.c1 + c)]))
    const text = cells.map((row, r) => row.map((_, c) => show(cellKey(box.r1 + r, box.c1 + c))).join('\t')).join('\n')
    copied.current = { text, cells, from: { row: box.r1, col: box.c1 } }
    e.clipboardData.setData('text/plain', text)
    if (e.type === 'cut') change(Object.fromEntries(keys().map((k) => [k, null])))
  }
  const paste = (e: React.ClipboardEvent) => {
    if (editing !== null) return
    e.preventDefault()
    const text = e.clipboardData.getData('text/plain').replace(/\r/g, '')
    const own = copied.current?.text === text ? copied.current : null
    const block: (Cell | undefined)[][] = own ? own.cells : text.replace(/\n$/, '').split('\n').map((line) => line.split('\t').map((v) => ({ v })))
    // One copied cell fills the whole selection.
    const [high, wide] = block.length === 1 && block[0].length === 1 ? [box.r2 - box.r1 + 1, box.c2 - box.c1 + 1] : [block.length, block[0].length]
    const cells: Record<string, Cell | null> = {}
    for (let r = 0; r < high; r++) for (let c = 0; c < wide; c++) {
      const source = block[r % block.length][c % block[0].length]
      const [br, bc] = [r % block.length, c % block[0].length]
      cells[cellKey(box.r1 + r, box.c1 + c)] = source ? { ...source, v: own ? shiftFormula(source.v, box.r1 + r - own.from.row - br, box.c1 + c - own.from.col - bc) : source.v } : null
    }
    change(cells)
    setActive({ row: box.r1, col: box.c1 })
    setEnd({ row: box.r1 + high - 1, col: box.c1 + wide - 1 })
  }
  const fill = (down: boolean) => {
    const cells: Record<string, Cell | null> = {}
    for (let r = box.r1; r <= box.r2; r++) for (let c = box.c1; c <= box.c2; c++) {
      const [fr, fc] = down ? [box.r1, c] : [r, box.c1]
      const source = sheet.cells[cellKey(fr, fc)]
      cells[cellKey(r, c)] = source ? { ...source, v: shiftFormula(source.v, r - fr, c - fc) } : null
    }
    change(cells)
  }
  const sort = (down: boolean) => {
    // A single cell means the block around it, minus a heading row of plain text.
    const single = box.r1 === box.r2 && !sheet.filter
    const f = sheet.filter
    const [r1, r2, c1, c2] = single ? [0, size.rows - 1, 0, size.cols - 1] : f && inside(f, active.row, active.col) ? [f.r1 + 1, f.r2, f.c1, f.c2] : [work.r1, work.r2, work.c1, work.c2]
    if (sheet.merges?.some((m) => touching(m, { r1, r2, c1, c2 }))) return notify('Unmerge the cells first, then sort')
    const by = active.col
    const heading = !f && typeof value(cellKey(r1, by)) === 'string' && typeof value(cellKey(r1 + 1, by)) === 'number' ? 1 : 0
    const order = Array.from({ length: Math.max(0, r2 - r1 - heading + 1) }, (_, i) => r1 + heading + i)
    const words = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    order.sort((a, b) => {
      const [x, y] = [value(cellKey(a, by)), value(cellKey(b, by))]
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
      const diff = typeof x === 'number' && typeof y === 'number' ? x - y : typeof x === 'number' ? -1 : typeof y === 'number' ? 1 : words.compare(String(x), String(y))
      return down ? -diff : diff
    })
    const cells: Record<string, Cell | null> = {}
    order.forEach((from, i) => { const to = r1 + heading + i; for (let c = c1; c <= c2; c++) { const s = sheet.cells[cellKey(from, c)]; cells[cellKey(to, c)] = s ? { ...s, v: shiftFormula(s.v, to - from, 0) } : null } })
    change(cells)
  }

  // ---- commands
  const showMenu = (e: React.MouseEvent, items: MenuItem[]) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items }) }
  const shift = (axis: 'row' | 'col', at: number, count: number) => commit(shiftBook(book, axis, at, count))
  const many = (n: number, what: string) => (n === 1 ? what : `${n} ${what}s`)
  const rowItems = (b: Area = box): MenuItem[] => { const n = b.r2 - b.r1 + 1; return n >= rowCount ? [] : [{ label: `Add ${many(n, 'row')} above`, icon: Rows3, run: () => shift('row', b.r1, n) }, { label: `Add ${many(n, 'row')} below`, icon: Rows3, run: () => shift('row', b.r2 + 1, n) }, { label: `Delete ${many(n, 'row')}`, icon: Trash2, bad: true, run: () => shift('row', b.r1, -n) }] }
  const colItems = (b: Area = box): MenuItem[] => { const n = b.c2 - b.c1 + 1; return n >= colCount ? [] : [{ label: `Add ${many(n, 'column')} left`, icon: Columns3, run: () => shift('col', b.c1, n) }, { label: `Add ${many(n, 'column')} right`, icon: Columns3, run: () => shift('col', b.c2 + 1, n) }, { label: `Delete ${many(n, 'column')}`, icon: Trash2, bad: true, run: () => shift('col', b.c1, -n) }] }
  const cellItems = (b: Area = box): MenuItem[] => [{ label: sheet.cells[cellKey(b.r1, b.c1)]?.note ? 'Edit note' : 'Add note', icon: MessageSquare, run: () => setDialog('note') }, ...rowItems(b), ...colItems(b)]

  const merge = () => {
    const inBox = sheet.merges?.filter((m) => touching(m, box)) ?? []
    if (inBox.length) return patchSheet({ merges: sheet.merges!.filter((m) => !inBox.includes(m)) })
    if (work.r1 === work.r2 && work.c1 === work.c2) return notify('Select more than one cell to merge')
    const first = keys().find((k) => sheet.cells[k]?.v)
    const cells = Object.fromEntries(keys().map((k, i) => [k, i ? null : { ...sheet.cells[k], v: first ? sheet.cells[first].v : '', f: { align: 'center' as const, ...sheet.cells[k]?.f } }]))
    change(cells, { merges: [...(sheet.merges ?? []), work] })
    setActive({ row: work.r1, col: work.c1 }); setEnd({ row: work.r2, col: work.c2 })
  }
  const borders = (how: 'all' | 'outside' | 'bottom' | 'none') => change(Object.fromEntries(keys().map((k) => {
    const { row, col } = parseKey(k)
    const outside = `${row === work.r1 ? 't' : ''}${row === work.r2 ? 'b' : ''}${col === work.c1 ? 'l' : ''}${col === work.c2 ? 'r' : ''}`
    const border = how === 'all' ? 'tblr' : how === 'none' ? undefined : how === 'bottom' ? (row === work.r2 ? 'b' : sheet.cells[k]?.f?.border) : outside || sheet.cells[k]?.f?.border
    const next = { ...sheet.cells[k]?.f, border }
    if (!border) delete next.border
    return [k, { ...sheet.cells[k], v: sheet.cells[k]?.v ?? '', f: Object.keys(next).length ? next : undefined }]
  })))
  const total = () => { // Adds a sum under a selected block, or under the numbers above.
    if (work.r1 !== work.r2) return change(Object.fromEntries(Array.from({ length: work.c2 - work.c1 + 1 }, (_, i) => work.c1 + i).filter((c) => typeof value(cellKey(work.r1, c)) === 'number' || typeof value(cellKey(work.r2, c)) === 'number').map((c) => { const last = sheet.cells[cellKey(work.r2, c)]?.v ? work.r2 : work.r2 - 1; const at = cellKey(last + 1, c); return [at, { ...sheet.cells[at], v: `=SUM(${cellKey(work.r1, c)}:${cellKey(last, c)})` }] })))
    let top = active.row
    while (top > 0 && typeof value(cellKey(top - 1, active.col)) === 'number') top--
    if (top < active.row) return setEditing(`=SUM(${cellKey(top, active.col)}:${cellKey(active.row - 1, active.col)})`)
    let left = active.col
    while (left > 0 && typeof value(cellKey(active.row, left - 1)) === 'number') left--
    setEditing(left < active.col ? `=SUM(${cellKey(active.row, left)}:${cellKey(active.row, active.col - 1)})` : '=SUM(')
  }
  const toggleFilter = () => {
    if (sheet.filter) return patchSheet({ filter: undefined })
    if (!size.rows) return notify('Type some data first')
    patchSheet({ filter: { ...(work.r1 === work.r2 ? { r1: 0, r2: size.rows - 1, c1: 0, c2: size.cols - 1 } : work), hide: {} } })
  }
  const freeze = (e: React.MouseEvent) => showMenu(e, [
    { label: 'Freeze the top row', icon: Snowflake, run: () => patchSheet({ freeze: { rows: 1, cols: 0 } }) }, { label: 'Freeze the first column', icon: Snowflake, run: () => patchSheet({ freeze: { rows: 0, cols: 1 } }) },
    { label: `Freeze up to ${key}`, icon: Snowflake, run: () => patchSheet({ freeze: { rows: Math.min(20, active.row), cols: Math.min(8, active.col) } }) }, ...(frozenRows || frozenCols ? [{ label: 'Unfreeze', icon: Snowflake, run: () => patchSheet({ freeze: undefined }) }] : [])
  ])
  const addChart = () => {
    const from = work.r1 === work.r2 && work.c1 === work.c2 ? { r1: 0, r2: size.rows - 1, c1: 0, c2: size.cols - 1 } : { ...work }
    if (from.r2 < 0) return notify('Type some numbers first')
    if (sheet.pivot?.size && from.r2 === sheet.pivot.size.rows - 1 && from.r2 > 1) { from.r2--; if (sheet.pivot.across && from.c2 === sheet.pivot.size.cols - 1) from.c2 -= sheet.pivot.values.length } // Totals would dwarf the rest.
    const at = scroller.current!
    patchSheet({ charts: [...(sheet.charts ?? []), { ...from, id: crypto.randomUUID(), kind: 'bar', title: '', x: at.scrollLeft + Math.max(80, at.clientWidth - 560), y: at.scrollTop + 60, w: 500, h: 330 }] })
  }
  /** The block a new pivot table sums up, or the one this sheet already does. */
  const pivotFrom = (): { source: Sheet; area: Area } | null => {
    const own = sheet.pivot
    if (own) { const source = book.sheets.find((s) => s.name === own.from); return source ? { source, area: { r1: own.r1, r2: own.r2, c1: own.c1, c2: own.c2 } } : null }
    return { source: sheet, area: work.r1 === work.r2 ? { r1: 0, r2: size.rows - 1, c1: 0, c2: size.cols - 1 } : work }
  }
  const openPivot = () => { const p = pivotFrom(); if (!p) return notify('The sheet this was made from is gone'); if (p.area.r2 - p.area.r1 < 1) return notify('Type some data with headings in the first row'); setDialog('pivot') }
  const makePivot = (pivot: Pivot) => {
    setDialog(null)
    if (sheet.pivot) return patchSheet({ pivot })
    const name = freeName(book, 'Pivot ')
    commit({ sheets: [...book.sheets, { ...emptySheet(name), pivot, widths: { 0: 160, 1: 130, 2: 130, 3: 130 } }], active: book.sheets.length })
    setActive({ row: 0, col: 0 }); setEnd({ row: 0, col: 0 }); scroller.current?.scrollTo(0, 0)
  }
  const setChart = (id: string, c: Partial<ChartSpec>, done: boolean) => (done ? patchSheet : nudge)({ charts: sheet.charts!.map((x) => (x.id === id ? { ...x, ...c } : x)) })
  const drop = (to: Spot) => { // Dragging the corner carries on a pattern, or repeats the cells.
    const down = to.row > work.r2
    const cells: Record<string, Cell | null> = {}
    const [lines, long] = down ? [[work.c1, work.c2], work.r2 - work.r1 + 1] : [[work.r1, work.r2], work.c2 - work.c1 + 1]
    for (let line = lines[0]; line <= lines[1]; line++) {
      const at = (i: number) => (down ? cellKey(work.r1 + i, line) : cellKey(line, work.c1 + i))
      const next = series(Array.from({ length: long }, (_, i) => sheet.cells[at(i)]?.v ?? ''))
      for (let i = long; i <= (down ? to.row - work.r1 : to.col - work.c1); i++) {
        const source = sheet.cells[at(i % long)]
        const move = i - (i % long)
        cells[at(i)] = source ? { ...source, note: undefined, v: next ? next(i) : shiftFormula(source.v, down ? move : 0, down ? 0 : move) } : null
      }
    }
    change(cells)
    setEnd(down ? { row: to.row, col: work.c2 } : { row: work.r2, col: to.col }); setActive({ row: work.r1, col: work.c1 })
  }
  const startFill = (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation()
    let last: Spot | null = null
    const move = (m: PointerEvent) => {
      const at = (document.elementFromPoint(m.clientX, m.clientY)?.closest('[data-cell]') as HTMLElement | null)?.dataset.cell
      if (!at) return
      const spot = parseKey(at)
      const [dr, dc] = [spot.row - work.r2, spot.col - work.c2]
      last = dr > 0 && dr >= dc ? { row: spot.row, col: work.c2 } : dc > 0 ? { row: work.r2, col: spot.col } : null
      setFillTo(last)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', () => { window.removeEventListener('pointermove', move); setFillTo(null); if (last) drop(last) }, { once: true })
  }
  const findNext = (text: string, back = false) => {
    const wanted = text.toLowerCase()
    const spots = Object.keys(sheet.cells).filter((k) => show(k).toLowerCase().includes(wanted) || sheet.cells[k].v.toLowerCase().includes(wanted)).map(parseKey).filter((p) => !hidden.has(p.row)).sort((a, b) => a.row - b.row || a.col - b.col)
    if (!spots.length) return false
    const after = (p: Spot) => p.row > active.row || (p.row === active.row && p.col > active.col)
    const before = (p: Spot) => p.row < active.row || (p.row === active.row && p.col < active.col)
    const hit = back ? (spots.findLast(before) ?? spots.at(-1)!) : (spots.find(after) ?? spots[0])
    select(hit.row, hit.col)
    return true
  }
  const replaceAll = (text: string, to: string) => {
    const test = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
    const cells = Object.fromEntries(Object.entries(sheet.cells).map(([k, c]) => [k, { ...c, v: c.v.replace(test, () => to) }]).filter(([k, c]) => (c as Cell).v !== sheet.cells[k as string].v)) as Record<string, Cell>
    if (Object.keys(cells).length) change(cells)
    return Object.keys(cells).length
  }
  const openSheet = (i: number) => { finish(); setBook((b) => ({ ...b, active: i })); setSaved(false); setActive({ row: 0, col: 0 }); setEnd({ row: 0, col: 0 }); scroller.current?.scrollTo(0, 0); grid.current?.focus() }
  const addSheet = (from?: Sheet) => { const name = freeName(book, from ? `${from.name.slice(0, 25)} ` : 'Sheet'); commit({ sheets: [...book.sheets, from ? { ...from, name } : emptySheet(name)], active: book.sheets.length }); setActive({ row: 0, col: 0 }); setEnd({ row: 0, col: 0 }); grid.current?.focus() }
  const choices = sheet.lists?.find((l) => inside(l, active.row, active.col))
  const setList = (options: string[]) => { setDialog(null); patchSheet({ lists: [...(sheet.lists ?? []).filter((l) => !touching(l, work)), ...(options.length ? [{ ...work, options }] : [])] }) }
  const html = () => toHtml(sheet, show, (k) => typeof value(k) === 'number', title || sheet.name)

  const onKey = (e: React.KeyboardEvent) => {
    if (editing !== null) return
    const act = (f: () => void) => { e.preventDefault(); e.stopPropagation(); f() }
    const step: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
    if (step[e.key]) return act(() => {
      const from = e.shiftKey ? end : active
      let [r, c] = [from.row + step[e.key][0], from.col + step[e.key][1]]
      if (e.ctrlKey) { // Jump to the edge of the data.
        const [dr, dc] = step[e.key]
        const has = (y: number, x: number) => !!sheet.cells[cellKey(y, x)]?.v
        const inside = (y: number, x: number) => y >= 0 && x >= 0 && y < rowCount && x < colCount
        if (inside(r, c) && has(r, c)) while (inside(r + dr, c + dc) && has(r + dr, c + dc)) { r += dr; c += dc }
        else { while (inside(r, c) && !has(r, c)) { r += dr; c += dc } if (!inside(r, c)) { r = dr < 0 ? 0 : dr > 0 ? Math.max(0, size.rows - 1) : r; c = dc < 0 ? 0 : dc > 0 ? Math.max(0, size.cols - 1) : c } }
      }
      select(r, c, e.shiftKey)
    })
    if (e.ctrlKey) {
      const shortcuts: Record<string, () => void> = {
        z: e.shiftKey ? redo : undo, y: redo, b: () => format({ bold: !cell?.f?.bold }), u: () => format({ underline: !cell?.f?.underline }), f: () => setFinding(true), h: () => setFinding(true), i: () => format({ italic: !cell?.f?.italic }), d: () => fill(true), r: () => fill(false), s: () => void save(),
        a: () => { setActive({ row: 0, col: 0 }); setEnd({ row: Math.max(0, size.rows - 1), col: Math.max(0, size.cols - 1) }) }, home: () => select(0, 0)
      }
      const run = shortcuts[e.key.toLowerCase()]
      if (run) act(run)
      return
    }
    if (e.key === 'Enter' || e.key === 'F2') act(() => (e.key === 'Enter' && e.shiftKey ? select(active.row - 1, active.col) : setEditing(cell?.v ?? '')))
    else if (e.key === 'Tab') act(() => select(active.row, active.col + (e.shiftKey ? -1 : 1)))
    else if (e.key === 'Home') act(() => select(active.row, 0))
    else if (e.key === 'PageDown' || e.key === 'PageUp') act(() => select(active.row + (e.key === 'PageDown' ? 20 : -20), active.col))
    else if (e.key === 'Delete' || e.key === 'Backspace') act(() => change(Object.fromEntries(keys().map((k) => [k, sheet.cells[k]?.f ? { ...sheet.cells[k], v: '' } : null]))))
    else if (e.key.length === 1 && !e.altKey) act(() => setEditing(e.key))
  }
  const editKeys = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Enter') { e.preventDefault(); finish([e.shiftKey ? -1 : 1, 0]) }
    else if (e.key === 'Tab') { e.preventDefault(); finish([0, e.shiftKey ? -1 : 1]) }
    else if (e.key === 'Escape') { setEditing(null); grid.current?.focus() }
  }

  const picked = box.r1 === box.r2 && box.c1 === box.c2 ? [] : keys().map(value).filter((v): v is number => typeof v === 'number')
  const sum = picked.reduce((a, b) => a + b, 0)
  const resize = (col: number, e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation()
    const start = e.clientX
    const from = sheet.widths[col] ?? WIDTH
    const move = (m: PointerEvent) => { nudge({ widths: { ...sheet.widths, [col]: Math.max(36, from + m.clientX - start) } }) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true })
  }
  const resizeRow = (row: number, e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation()
    const start = e.clientY
    const from = heightOf(row)
    const move = (m: PointerEvent) => nudge({ heights: { ...sheet.heights, [row]: Math.max(18, from + m.clientY - start) } })
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true })
  }
  const fitCol = (col: number) => patchSheet({ widths: { ...sheet.widths, [col]: Math.min(480, Math.max(48, ...Object.keys(sheet.cells).filter((k) => parseKey(k).col === col && !merged(parseKey(k).row, col)).map((k) => Math.max(...show(k).split('\n').map((l) => l.length)) * 7.6 * ((sheet.cells[k].f?.size ?? 11) / 11) + 18))) } })
  const word = /([A-Z]{2,})$/i.exec(editing?.startsWith('=') ? editing : '')?.[1].toUpperCase()
  const hints = word ? FUNCTION_NAMES.filter((n) => n.startsWith(word)).slice(0, 8) : []

  const drawn = cols.getVirtualItems()
  const colAt = (c: number) => cols.measurementsCache[c]
  const rowAt = (r: number) => rows.measurementsCache[r]

  const drawCell = (row: number, c: { index: number; start: number; size: number }, height: number, left = c.start) => {
    const k = cellKey(row, c.index)
    const joined = merged(row, c.index)
    if (joined && (joined.r1 !== row || joined.c1 !== c.index)) return null
    const v = value(k)
    const fmt = sheet.cells[k]?.f
    const chosen = row >= box.r1 && row <= box.r2 && c.index >= box.c1 && c.index <= box.c2
    const here = row === active.row && c.index === active.col
    const look = paint(row, c.index)
    const text = show(k)
    let [w, h] = [c.size, height]
    if (joined) { w = (colAt(joined.c2)?.end ?? 0) - (colAt(joined.c1)?.start ?? 0); h = (rowAt(joined.r2)?.end ?? 0) - (rowAt(joined.r1)?.start ?? 0) }
    // Long text runs over the empty cells beside it.
    let spill = w
    if (typeof v === 'string' && !fmt?.wrap && !joined && (fmt?.align ?? 'left') === 'left' && text.length * 6 > w) for (let n = c.index + 1; n < c.index + 12 && spill < text.length * 9 && !sheet.cells[cellKey(row, n)]?.v && !merged(row, n); n++) spill += colAt(n)?.size ?? 0
    const line = (side: string) => (fmt?.border?.includes(side) ? '1.5px solid #c9c6d2' : undefined)
    const corner = row === (fillTo?.row ?? box.r2) && c.index === (fillTo?.col ?? box.c2)
    const coming = fillTo && row >= work.r1 && row <= Math.max(work.r2, fillTo.row) && c.index >= work.c1 && c.index <= Math.max(work.c2, fillTo.col)
    const list = here && editing === null ? choices : undefined
    const picker = sheet.filter && row === sheet.filter.r1 && c.index >= sheet.filter.c1 && c.index <= sheet.filter.c2
    return (
      <div key={k} data-cell={k} role="gridcell" aria-selected={chosen} title={sheet.cells[k]?.note} onContextMenu={(e) => { if (!chosen) { finish(); select(row, c.index) } showMenu(e, cellItems(chosen ? box : { r1: row, r2: row, c1: c.index, c2: c.index })) }} onPointerDown={(e) => {
        if (e.button !== 0 || (here && editing !== null)) return
        e.preventDefault()
        // While typing a formula, clicking a cell adds it.
        if (editing?.startsWith('=') && /[=+\-*/^&(,:<>]$/.test(editing)) return setEditing(editing + k)
        finish(); dragging.current = true
        if (e.shiftKey) setEnd({ row, col: c.index })
        else { setActive({ row, col: c.index }); setEnd(joined ? { row: joined.r2, col: joined.c2 } : { row, col: c.index }) }
      }} onPointerEnter={(e) => e.buttons === 1 && dragging.current && setEnd({ row, col: c.index })} onDoubleClick={() => setEditing(sheet.cells[k]?.v ?? '')}
        className={`absolute top-0 border-r border-b border-line tabular-nums ${spill > w || here ? 'z-[1]' : ''}`} style={{ left, width: w, height: h, background: look?.fill ?? fmt?.fill ?? (joined ? 'var(--color-bg)' : undefined), borderTop: line('t'), borderBottom: line('b'), borderLeft: line('l'), borderRight: line('r'), zIndex: joined ? 1 : undefined }}>
        {look?.bar !== undefined && <span className="absolute inset-y-[3px] left-0.5 rounded-sm opacity-60" style={{ width: `calc(${look.bar * 100}% - 4px)`, background: look.color }} />}
        {here && editing !== null ? <input ref={input} aria-label={k} autoFocus value={editing} onChange={(e) => setEditing(e.target.value)} onKeyDown={editKeys} className="absolute inset-0 z-[2] h-full min-w-full bg-bg px-1.5 text-left text-text outline-none" style={{ width: Math.max(w, editing.length * 8 + 20) }} />
          : text && <span className={`absolute flex overflow-hidden px-1.5 ${fmt?.wrap ? 'break-words whitespace-pre-wrap' : 'whitespace-pre'}`} style={{ width: spill, height: h - 1, alignItems: 'center', fontSize: fmt?.size ? `${fmt.size * 1.2727}px` : undefined, lineHeight: fmt?.wrap ? 1.35 : undefined, color: v instanceof SheetError ? 'var(--color-bad)' : fmt?.color, fontWeight: fmt?.bold ? 700 : undefined, fontStyle: fmt?.italic ? 'italic' : undefined, textDecoration: [fmt?.underline && 'underline', fmt?.strike && 'line-through'].filter(Boolean).join(' ') || undefined, justifyContent: { left: 'flex-start', center: 'center', right: 'flex-end' }[fmt?.align ?? (typeof v === 'number' ? 'right' : typeof v === 'boolean' ? 'center' : 'left')], textAlign: fmt?.align }}>{text}</span>}
        {sheet.cells[k]?.note && <span className="absolute top-0 right-0 border-t-[7px] border-l-[7px] border-t-bulb border-l-transparent" />}
        {(chosen || coming) && !here && <span className={`pointer-events-none absolute inset-0 ${coming && !chosen ? 'bg-bulb/6' : 'bg-bulb/12'}`} />}{here && <span className="pointer-events-none absolute inset-0 border-2 border-bulb" />}
        {picker && <button type="button" aria-label={`Filter ${text || colName(c.index)}`} onPointerDown={(e) => e.stopPropagation()} onClick={() => setFiltering(c.index)} className={`absolute top-1/2 right-1 z-[2] flex size-5 -translate-y-1/2 items-center justify-center rounded ${sheet.filter!.hide[c.index]?.length ? 'bg-bulb text-ink' : 'bg-raised text-dim hover:text-text'}`}><ChevronDown size={13} /></button>}
        {list && <button type="button" aria-label="Choose from the list" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { const at = e.currentTarget.getBoundingClientRect(); setMenu({ x: at.right - 220, y: at.bottom + 4, items: list.options.map((o) => ({ label: o, icon: Pencil, run: () => { change({ [k]: { ...cell, v: o } }); grid.current?.focus() } })) }) }} className="absolute top-1/2 right-1 z-[2] flex size-5 -translate-y-1/2 items-center justify-center rounded bg-raised"><ChevronDown size={13} /></button>}
        {corner && editing === null && <span onPointerDown={startFill} className="absolute -right-1 -bottom-1 z-[3] size-2.5 cursor-crosshair border border-bg bg-bulb" />}
      </div>
    )
  }
  const colHead = (c: { index: number; start: number; size: number }) => (
    <div key={c.index} onContextMenu={(e) => { const out = c.index < box.c1 || c.index > box.c2; if (out) { setActive({ row: 0, col: c.index }); setEnd({ row: rowCount - 1, col: c.index }) } showMenu(e, colItems(out ? { ...box, c1: c.index, c2: c.index } : box)) }} onPointerDown={(e) => { if (e.button) return; finish(); if (!e.shiftKey) setActive({ row: 0, col: c.index }); setEnd({ row: rowCount - 1, col: c.index }) }}
      className={`absolute top-0 flex items-center justify-center border-r border-b border-line text-xs ${c.index >= box.c1 && c.index <= box.c2 ? 'bg-raised text-text' : 'bg-card text-dim'}`} style={{ left: c.start, width: c.size, height: ROW }}>
      {colName(c.index)}<span onPointerDown={(e) => resize(c.index, e)} onDoubleClick={() => fitCol(c.index)} title="Double-click to fit" className="absolute top-0 -right-1 z-10 h-full w-2 cursor-col-resize" />
    </div>
  )
  const drawRow = (row: number, top: number, height: number, pinned = false) => (
    <div key={row} role="row" className={`absolute left-0 ${pinned ? 'bg-bg' : ''}`} style={{ top, height, width: cols.getTotalSize() }}>
      <div className="sticky left-0 z-[5]" style={{ width: HEAD, height }}>
        <div onContextMenu={(e) => { const out = row < box.r1 || row > box.r2; if (out) { setActive({ row, col: 0 }); setEnd({ row, col: colCount - 1 }) } showMenu(e, rowItems(out ? { ...box, r1: row, r2: row } : box)) }} onPointerDown={(e) => { if (e.button) return; finish(); if (!e.shiftKey) setActive({ row, col: 0 }); setEnd({ row, col: colCount - 1 }) }} className={`relative flex size-full items-center justify-center border-r border-b border-line text-xs tabular-nums ${row >= box.r1 && row <= box.r2 ? 'bg-raised text-text' : 'bg-card text-dim'}`}>{row + 1}<span onPointerDown={(e) => resizeRow(row, e)} className="absolute -bottom-1 left-0 z-10 h-2 w-full cursor-row-resize" /></div>
        {frozenCols > 0 && <div className="absolute top-0 border-r-2 border-[#4a4a55] bg-bg" style={{ left: HEAD, height, width: (colAt(frozenCols - 1)?.end ?? HEAD) - HEAD }}>{Array.from({ length: frozenCols }, (_, i) => colAt(i)).map((c) => c && drawCell(row, c, height, c.start - HEAD))}</div>}
      </div>
      {drawn.filter((c) => c.index >= frozenCols).map((c) => drawCell(row, c, height))}
    </div>
  )
  const f = cell?.f ?? {}
  const tool = 'size-8!'

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-2 px-5 pb-2">
        <IconButton icon={ArrowLeft} label="All spreadsheets" onClick={() => void save().then(onClose)} />
        <input aria-label="Spreadsheet title" value={title} placeholder="Untitled spreadsheet" onChange={(e) => { setTitle(e.target.value); setSaved(false) }} className="min-w-0 flex-1 rounded bg-transparent px-2 py-1 text-lg font-bold outline-none placeholder:text-faint focus:bg-card" />
        <span className="px-2 text-xs text-dim">{saved ? 'Saved' : 'Saving…'}</span>
        <IconButton icon={Printer} label="Print this sheet" onClick={() => api.printDocument(html()).catch(fail)} />
        <Button onClick={() => api.savePdf(title || sheet.name, html()).then((file) => file && notify(`Saved ${file}`), fail)}>PDF</Button>
        <Button onClick={() => download(new Blob(['\uFEFF', toCsv(sheet, show)], { type: 'text/csv' }), `${title || 'Spreadsheet'}.csv`)}>CSV</Button>
        <Button icon={FileDown} onClick={() => toXlsx(book, (i, k) => lookup(`${book.sheets[i].name.toUpperCase()}!${k}`)).then((b) => { download(b, `${title || 'Spreadsheet'}.xlsx`); if (book.sheets.some((s) => s.charts?.length)) notify('Saved. Charts stay in Marquee, so save those as pictures.') }, fail)}>Save as Excel</Button>
      </header>
      <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-0.5 border-t border-line px-5 py-1.5" onMouseDown={(e) => !['INPUT', 'SELECT'].includes((e.target as HTMLElement).tagName) && e.preventDefault()}>
        <IconButton icon={Undo2} size={17} className={tool} label="Undo" disabled={!past.length} onClick={undo} /><IconButton icon={Redo2} size={17} className={tool} label="Redo" disabled={!future.length} onClick={redo} /><Gap />
        <select aria-label="Number format" value={f.number ?? 'auto'} onChange={(e) => { format({ number: e.target.value === 'auto' ? undefined : (e.target.value as Format['number']) }); grid.current?.focus() }} className="h-8 rounded bg-raised px-2 outline-none">{FORMATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <IconButton icon={DollarSign} size={17} className={tool} label="Money" active={f.number === 'money'} onClick={() => format({ number: f.number === 'money' ? undefined : 'money' })} /><IconButton icon={Percent} size={17} className={tool} label="Percent" active={f.number === 'percent'} onClick={() => format({ number: f.number === 'percent' ? undefined : 'percent' })} />
        <button type="button" title="Fewer decimals" className="size-8 text-dim hover:text-text" onClick={() => format({ decimals: Math.max(0, (f.decimals ?? 2) - 1) })}>.0</button><button type="button" title="More decimals" className="size-8 text-dim hover:text-text" onClick={() => format({ decimals: Math.min(8, (f.decimals ?? (f.number === 'money' ? 2 : 0)) + 1) })}>.00</button><Gap />
        <select aria-label="Text size" value={f.size ?? 11} onChange={(e) => { format({ size: Number(e.target.value) === 11 ? undefined : Number(e.target.value) }); grid.current?.focus() }} className="h-8 rounded bg-raised px-2 outline-none">{[...new Set([f.size ?? 11, 8, 9, 10, 11, 12, 14, 16, 18, 24, 36])].sort((a, b) => a - b).map((n) => <option key={n}>{n}</option>)}</select>
        <IconButton icon={Bold} size={17} className={tool} label="Bold (Ctrl+B)" active={!!f.bold} onClick={() => format({ bold: !f.bold })} /><IconButton icon={Italic} size={17} className={tool} label="Italic (Ctrl+I)" active={!!f.italic} onClick={() => format({ italic: !f.italic })} /><IconButton icon={Underline} size={17} className={tool} label="Underline (Ctrl+U)" active={!!f.underline} onClick={() => format({ underline: !f.underline })} /><IconButton icon={Strikethrough} size={17} className={tool} label="Strikethrough" active={!!f.strike} onClick={() => format({ strike: !f.strike })} />
        <Paint icon={Type} label="Text color" value={f.color ?? '#f2f0f5'} onChange={(color) => format({ color })} /><Paint icon={PaintBucket} label="Cell color" value={f.fill ?? '#141418'} onChange={(c) => format({ fill: c })} />
        <IconButton icon={Grid2x2} size={17} className={tool} label="Borders" onClick={(e) => showMenu(e, (['all', 'outside', 'bottom', 'none'] as const).map((h) => ({ label: { all: 'All borders', outside: 'Outside border', bottom: 'Bottom border', none: 'No borders' }[h], icon: Grid2x2, run: () => borders(h) })))} />
        <IconButton icon={RemoveFormatting} size={17} className={tool} label="Clear formatting" onClick={() => change(Object.fromEntries(keys().map((k) => [k, sheet.cells[k] ? { ...sheet.cells[k], f: undefined } : null])))} /><Gap />
        <IconButton icon={AlignLeft} size={17} className={tool} label="Align left" active={f.align === 'left'} onClick={() => format({ align: 'left' })} /><IconButton icon={AlignCenter} size={17} className={tool} label="Align center" active={f.align === 'center'} onClick={() => format({ align: 'center' })} /><IconButton icon={AlignRight} size={17} className={tool} label="Align right" active={f.align === 'right'} onClick={() => format({ align: 'right' })} /><IconButton icon={WrapText} size={17} className={tool} label="Wrap text" active={!!f.wrap} onClick={() => format({ wrap: !f.wrap })} /><IconButton icon={TableCellsMerge} size={17} className={tool} label="Merge or unmerge cells" active={!!merged(active.row, active.col)} onClick={merge} /><Gap />
        <IconButton icon={Sigma} size={17} className={tool} label="Add up" onClick={total} /><IconButton icon={SquareFunction} size={17} className={tool} label="All functions" onClick={() => setDialog('functions')} /><IconButton icon={ArrowDownAZ} size={17} className={tool} label="Sort low to high" onClick={() => sort(false)} /><IconButton icon={ArrowUpAZ} size={17} className={tool} label="Sort high to low" onClick={() => sort(true)} /><IconButton icon={Funnel} size={17} className={tool} label="Filter" active={!!sheet.filter} onClick={toggleFilter} /><IconButton icon={Snowflake} size={17} className={tool} label="Freeze rows or columns" active={!!(frozenRows || frozenCols)} onClick={freeze} />
        <IconButton icon={Palette} size={17} className={tool} label="Color cells by rule" active={!!sheet.rules?.length} onClick={() => setDialog('rules')} /><IconButton icon={TableProperties} size={17} className={tool} label={sheet.pivot ? 'Change this pivot table' : 'Pivot table'} active={!!sheet.pivot} onClick={openPivot} /><IconButton icon={ListChevronsUpDown} size={17} className={tool} label="Drop-down list" active={!!choices} onClick={() => setDialog('list')} /><IconButton icon={MessageSquare} size={17} className={tool} label="Note" active={!!cell?.note} onClick={() => setDialog('note')} /><IconButton icon={ChartColumn} size={17} className={tool} label="Chart the selection" onClick={addChart} /><IconButton icon={Search} size={17} className={tool} label="Find and replace (Ctrl+F)" active={finding} onClick={() => setFinding(!finding)} />
      </div>
      {finding && <FindDialog onClose={() => { setFinding(false); grid.current?.focus() }} onFind={findNext} onReplace={replaceAll} />}
      <div className="relative flex h-9 shrink-0 items-center border-y border-line">
        <span className="w-24 border-r border-line px-3 text-dim tabular-nums">{areaText(box)}</span>
        <input aria-label="Cell contents" value={editing ?? cell?.v ?? ''} onFocus={() => setEditing((e) => e ?? cell?.v ?? '')} onChange={(e) => setEditing(e.target.value)} onKeyDown={editKeys} className="h-full flex-1 bg-transparent px-3 outline-none" />
        {hints.length > 0 && <div className="absolute top-9 left-24 z-20 flex gap-1 rounded-b-md bg-raised p-1.5">{hints.map((h) => <button key={h} type="button" onMouseDown={(e) => { e.preventDefault(); setEditing(editing!.slice(0, -word!.length) + h + '('); input.current?.focus() }} className="rounded px-2 py-0.5 text-xs hover:bg-track">{h}</button>)}</div>}
      </div>

      <div ref={scroller} className="min-h-0 flex-1 overflow-auto bg-bg">
        <div ref={grid} role="grid" aria-label="Cells" tabIndex={0} onKeyDown={onKey} onCopy={copy} onCut={copy} onPaste={paste} onPointerUp={() => (dragging.current = false)} className="relative outline-none" style={{ height: rows.getTotalSize(), width: cols.getTotalSize() }}>
          <div className="sticky top-0 z-10 h-0">
            <div className="sticky left-0 z-10" style={{ width: HEAD, height: ROW }}>
              <button type="button" aria-label="Select everything" className="block size-full border-r border-b border-line bg-card" onClick={() => { setActive({ row: 0, col: 0 }); setEnd({ row: rowCount - 1, col: colCount - 1 }) }} />
              {Array.from({ length: frozenCols }, (_, i) => colAt(i)).map((c) => c && colHead(c))}
            </div>
            {drawn.filter((c) => c.index >= frozenCols).map(colHead)}
            {frozenRows > 0 && <div className="absolute left-0 border-b-2 border-[#4a4a55] bg-bg" style={{ top: ROW, width: cols.getTotalSize(), height: (rowAt(frozenRows - 1)?.end ?? ROW) - ROW }}>{Array.from({ length: frozenRows }, (_, i) => rowAt(i)).map((r) => r && r.size > 0 && drawRow(r.index, r.start - ROW, r.size, true))}</div>}
          </div>
          {rows.getVirtualItems().filter((r) => r.index >= frozenRows && r.size > 0).map((r) => drawRow(r.index, r.start, r.size))}
          {sheet.charts?.map((c) => <ChartCard key={c.id} spec={c} at={{ left: c.x, top: c.y }} data={readChart(c, value, show, size.rows, size.cols)} onChange={(p, done) => setChart(c.id, p, done)} onRemove={() => patchSheet({ charts: sheet.charts!.filter((x) => x !== c) })} onShowData={() => { setActive({ row: c.r1, col: c.c1 }); setEnd({ row: c.r2, col: c.c2 }) }} />)}
        </div>
      </div>
      <footer className="flex h-9 shrink-0 items-center gap-1 border-t border-line px-3 text-dim">
        <IconButton icon={Plus} size={16} label="Add a sheet" className="size-7!" onClick={() => addSheet()} />
        <div className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto" role="tablist">
          {book.sheets.map((s, i) => renaming === i ? <input key={i} autoFocus aria-label="Sheet name" defaultValue={s.name} onFocus={(e) => e.currentTarget.select()} onBlur={(e) => { commit(renameSheet(book, i, e.target.value)); setRenaming(null); grid.current?.focus() }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setRenaming(null) }} className="h-7 w-32 rounded bg-raised px-2 text-text outline-none" />
            : <button key={i} type="button" role="tab" aria-selected={i === book.active} onClick={() => i !== book.active && openSheet(i)} onDoubleClick={() => setRenaming(i)} onContextMenu={(e) => { if (i !== book.active) openSheet(i); showMenu(e, [{ label: 'Rename', icon: Pencil, run: () => setRenaming(i) }, { label: 'Duplicate', icon: Copy, run: () => addSheet(s) }, ...(book.sheets.length > 1 ? [{ label: 'Delete sheet', icon: Trash2, bad: true, run: () => { commit(removeSheet(book, i)); notify(`Deleted ${s.name}. Undo brings it back.`) } }] : [])]) }} className={`h-7 shrink-0 rounded px-3 font-semibold ${i === book.active ? 'bg-raised text-text' : 'hover:text-text'}`}>{s.name}</button>)}
        </div>
        <div className="flex shrink-0 gap-5 pr-2 text-xs tabular-nums">{hidden.size > 0 && <span>{hidden.size} rows filtered out</span>}{picked.length > 0 && <><span>Average {display(Number((sum / picked.length).toFixed(2)))}</span><span>Lowest {display(picked.reduce((a, b) => Math.min(a, b)))}</span><span>Highest {display(picked.reduce((a, b) => Math.max(a, b)))}</span><span>Count {picked.length}</span><span>Sum {display(sum)}</span></>}</div>
      </footer>
      {menu && <Menu at={menu} items={menu.items} onClose={() => { setMenu(null); grid.current?.focus() }} />}
      {dialog === 'rules' && <RuleDialog area={work} rules={sheet.rules ?? []} onClose={() => setDialog(null)} onChange={(rules) => patchSheet({ rules })} />}
      {dialog === 'pivot' && (() => { const p = pivotFrom(); if (!p) return null; const name = p.source.name.toUpperCase(); return <PivotDialog area={p.area} from={p.source.name} now={sheet.pivot ?? null} fields={pivotFields(p.source, p.area, (k) => lookup(`${name}!${k}`))} onClose={() => setDialog(null)} onDone={makePivot} /> })()}
      {dialog === 'list' && <ListDialog area={work} now={choices?.options ?? []} onClose={() => setDialog(null)} onDone={setList} />}
      {dialog === 'note' && <NoteDialog at={key} now={cell?.note ?? ''} onClose={() => setDialog(null)} onDone={(note) => { setDialog(null); change({ [key]: { ...cell, v: cell?.v ?? '', note: note || undefined } }) }} />}
      {dialog === 'functions' && <FunctionsDialog names={FUNCTION_NAMES} onClose={() => setDialog(null)} onPick={(n) => { setDialog(null); setTimeout(() => setEditing(`${editing?.startsWith('=') ? editing : '='}${n}(`)) }} />}
      {filtering !== null && sheet.filter && <FilterDialog title={show(cellKey(sheet.filter.r1, filtering)) || colName(filtering)} hidden={sheet.filter.hide[filtering] ?? []} onClose={() => setFiltering(null)} values={[...new Set(Array.from({ length: sheet.filter.r2 - sheet.filter.r1 }, (_, i) => show(cellKey(sheet.filter!.r1 + 1 + i, filtering))))].sort(new Intl.Collator(undefined, { numeric: true }).compare)}
        onDone={(hide) => { setFiltering(null); patchSheet({ filter: { ...sheet.filter!, hide: { ...sheet.filter!.hide, [filtering]: hide } } }) }} />}
    </div>
  )
}

const Gap = () => <span className="mx-1.5 h-5 w-px bg-line" />
const Paint = ({ icon: Icon, label, value, onChange }: { icon: typeof Type; label: string; value: string; onChange: (c: string) => void }) => (
  <label title={label} className="relative flex size-8 flex-col items-center justify-center text-dim hover:text-text"><Icon size={15} /><span className="mt-0.5 h-1 w-4 rounded-sm border border-line" style={{ background: value }} /><input type="color" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 opacity-0" /></label>
)

