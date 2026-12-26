import { calculator, cellKey, colName, display, fromSerial, parseKey, toDate, toNumber, SheetError, type Format, type Value } from './formula'
import { emptySheet, type Area, type Book, type Sheet } from './book'

export function parseCsv(text: string, comma = ','): string[][] {
  const rows: string[][] = [[]]
  let cell = ''
  let quoted = false
  const source = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"' && !cell) quoted = true
    else if (c === comma) { rows.at(-1)!.push(cell); cell = '' }
    else if (c === '\n') { rows.at(-1)!.push(cell.replace(/\r$/, '')); cell = ''; rows.push([]) }
    else cell += c
  }
  rows.at(-1)!.push(cell)
  return rows
}

export function fromRows(rows: string[][]): Sheet {
  const cells: Sheet['cells'] = {}
  rows.forEach((row, r) => row.forEach((v, c) => { if (v !== '') cells[cellKey(r, c)] = { v } }))
  return { ...emptySheet(), cells }
}

export function extent(cells: Sheet['cells']): { rows: number; cols: number } {
  let [rows, cols] = [0, 0]
  for (const key in cells) {
    if (!cells[key].v) continue
    const { row, col } = parseKey(key)
    rows = Math.max(rows, row + 1)
    cols = Math.max(cols, col + 1)
  }
  return { rows, cols }
}

export function toCsv(sheet: Sheet, show: (key: string) => string): string {
  const { rows, cols } = extent(sheet.cells)
  return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => {
    const text = show(cellKey(r, c))
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }).join(',')).join('\r\n')
}

const NUMBER_FORMATS: Record<NonNullable<Format['number']>, string> = { money: '"$"#,##0', percent: '0', date: 'm/d/yyyy', plain: '0', comma: '#,##0', accounting: '"$"#,##0', time: 'h:mm AM/PM', longdate: 'mmmm d, yyyy', science: '0', text: '@' }
const areaName = (a: Area) => `${cellKey(a.r1, a.c1)}:${cellKey(a.r2, a.c2)}`
const argb = (color: string) => `FF${color.slice(1)}`

/** `value` answers for a sheet by its place in the book. */
export async function toXlsx(book: Book, value: (sheet: number, key: string) => Value | SheetError): Promise<Blob> {
  const { default: Excel } = await import('exceljs')
  const out = new Excel.Workbook()
  book.sheets.forEach((sheet, i) => {
    const page = out.addWorksheet(sheet.name)
    if (sheet.freeze && (sheet.freeze.rows || sheet.freeze.cols)) page.views = [{ state: 'frozen', xSplit: sheet.freeze.cols, ySplit: sheet.freeze.rows }]
    for (const [col, width] of Object.entries(sheet.widths)) page.getColumn(Number(col) + 1).width = width / 7
    for (const [row, height] of Object.entries(sheet.heights ?? {})) page.getRow(Number(row) + 1).height = height * 0.75
    for (const [key, { v, f = {}, note }] of Object.entries(sheet.cells)) {
      const cell = page.getCell(key)
      const result = value(i, key)
      const plain = result instanceof Error ? undefined : (result ?? undefined)
      const date = f.number !== 'text' && !v.startsWith('=') && toDate(v) !== null
      if (v.startsWith('=')) cell.value = { formula: v.slice(1), result: result instanceof Error ? ({ error: result.message } as never) : (plain as number) }
      else if (f.number === 'text') cell.value = v.replace(/^'/, '')
      else if (date) cell.value = fromSerial(plain as number)
      else if (v) cell.value = plain as string | number | boolean
      const kind = f.number ?? (date ? 'date' : v.startsWith('$') ? 'money' : /^-?[\d.]+%$/.test(v) ? 'percent' : undefined)
      const places = f.decimals ?? (kind === 'money' || kind === 'accounting' || kind === 'science' ? 2 : 0)
      if (kind && ['date', 'time', 'longdate', 'text'].includes(kind)) cell.numFmt = NUMBER_FORMATS[kind]
      else if (kind || f.decimals !== undefined) cell.numFmt = `${NUMBER_FORMATS[kind ?? 'comma']}${places ? `.${'0'.repeat(places)}` : ''}${kind === 'percent' ? '%' : kind === 'science' ? 'E+00' : ''}`
      if (f.bold || f.italic || f.underline || f.strike || f.size || f.color) cell.font = { bold: f.bold, italic: f.italic, underline: f.underline, strike: f.strike, size: f.size ?? 11, color: f.color ? { argb: argb(f.color) } : undefined }
      if (f.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(f.fill) } }
      if (f.align || f.wrap) cell.alignment = { horizontal: f.align, wrapText: f.wrap }
      if (f.border) { const line = (side: string) => (f.border!.includes(side) ? { style: 'thin' as const } : undefined); cell.border = { top: line('t'), bottom: line('b'), left: line('l'), right: line('r') } }
      if (note) cell.note = note
    }
    sheet.merges?.forEach((m) => page.mergeCells(m.r1 + 1, m.c1 + 1, m.r2 + 1, m.c2 + 1))
    if (sheet.filter) page.autoFilter = areaName(sheet.filter)
    sheet.lists?.forEach((l) => { for (let r = l.r1; r <= Math.min(l.r2, l.r1 + 999); r++) for (let c = l.c1; c <= l.c2; c++) page.getCell(r + 1, c + 1).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${l.options.join(',')}"`] } })
    sheet.rules?.forEach((rule, n) => {
      const first = cellKey(rule.r1, rule.c1)
      const style = { fill: { type: 'pattern' as const, pattern: 'solid' as const, bgColor: { argb: argb(rule.color) } } }
      const test = /^-?[\d.]+$/.test(rule.a) ? rule.a : String(toNumber(rule.a) ?? toDate(rule.a) ?? `"${rule.a.replace(/"/g, '""')}"`)
      const formula = { greater: `AND(ISNUMBER(${first}),${first}>${test})`, less: `AND(ISNUMBER(${first}),${first}<${test})`, equal: `${first}=${test}`, between: `AND(${first}>=${test},${first}<=${toNumber(rule.b) ?? 0})`, text: `ISNUMBER(SEARCH(${test},${first}))`, repeat: `COUNTIF($${colName(rule.c1)}$${rule.r1 + 1}:$${colName(rule.c2)}$${rule.r2 + 1},${first})>1`, top: '', scale: '', bar: '' }[rule.kind]
      const made = rule.kind === 'scale' ? { type: 'colorScale', priority: n + 1, cfvo: [{ type: 'min' }, { type: 'max' }], color: [{ argb: 'FFFFFFFF' }, { argb: argb(rule.color) }] }
        : rule.kind === 'bar' ? { type: 'dataBar', priority: n + 1, cfvo: [{ type: 'min' }, { type: 'max' }], color: { argb: argb(rule.color) } }
        : rule.kind === 'top' ? { type: 'top10', priority: n + 1, rank: Number(rule.a) || 10, percent: false, bottom: false, style } : { type: 'expression', priority: n + 1, formulae: [formula], style }
      page.addConditionalFormatting({ ref: areaName(rule), rules: [made as never] })
    })
  })
  const { addCharts } = await import('./excelCharts')
  return new Blob([addCharts(new Uint8Array(await out.xlsx.writeBuffer()), book, value) as Uint8Array<ArrayBuffer>], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

export async function fromXlsx(data: ArrayBuffer): Promise<Book> {
  const { default: Excel } = await import('exceljs')
  const file = new Excel.Workbook()
  const { chartsIn, withoutDrawings } = await import('./excelCharts')
  await file.xlsx.load(withoutDrawings(new Uint8Array(data)).buffer as ArrayBuffer)
  let charts: ReturnType<typeof chartsIn> | null = null
  try { charts = chartsIn(new Uint8Array(data)) } catch { /* The numbers still open without their charts. */ }
  const sheets = file.worksheets.map((page): Sheet => {
    const sheet: Sheet = { ...emptySheet(page.name), heights: {} }
    const drawn = charts?.get(page.name)
    if (drawn) sheet.charts = drawn
    page.columns?.forEach((c, i) => { if (c.width) sheet.widths[i] = Math.round(c.width * 7) })
    const view = page.views?.[0] as { state?: string; xSplit?: number; ySplit?: number } | undefined
    if (view?.state === 'frozen') sheet.freeze = { rows: view.ySplit ?? 0, cols: view.xSplit ?? 0 }
    sheet.merges = ((page.model as { merges?: string[] }).merges ?? []).map((m) => { const [a, b] = m.split(':').map(parseKey); return { r1: a.row, c1: a.col, r2: b.row, c2: b.col } })
    page.eachRow((row, n) => {
      if (row.height) sheet.heights![n - 1] = Math.round(row.height / 0.75)
      row.eachCell((cell) => {
        if (cell.isMerged && cell.master !== cell) return
        const raw = cell.value
        const f: Format = {}
        const format = cell.numFmt ?? ''
        let v = ''
        if (raw instanceof Date) v = raw.getUTCHours() + raw.getUTCMinutes() ? String((raw.getTime() - Date.UTC(1899, 11, 30)) / 86_400_000) : raw.toISOString().slice(0, 10)
        else if (cell.formula) v = `=${cell.formula}`
        else if (raw !== null && typeof raw === 'object') v = cell.text
        else if (typeof raw === 'string' && (raw.startsWith('=') || raw.startsWith("'") || toNumber(raw) !== null || toDate(raw) !== null)) v = `'${raw}`
        else if (raw !== null && raw !== undefined) v = String(raw)
        const color = (c?: { argb?: string }) => (c?.argb ? `#${c.argb.slice(-6).toLowerCase()}` : undefined)
        if (cell.font?.bold) f.bold = true
        if (cell.font?.italic) f.italic = true
        if (cell.font?.underline) f.underline = true
        if (cell.font?.strike) f.strike = true
        if (cell.font?.size && Math.round(cell.font.size) !== 11) f.size = Math.round(cell.font.size)
        const ink = color(cell.font?.color as never)
        if (cell.fill?.type === 'pattern' && cell.fill.pattern === 'solid') f.fill = color(cell.fill.fgColor as never)
        // Black text was made for a white page. On the dark sheet it only stays black over a color.
        if (ink && (ink !== '#000000' || f.fill)) f.color = ink
        else if (f.fill) f.color = '#000000'
        const align = cell.alignment?.horizontal
        if (align === 'left' || align === 'center' || align === 'right') f.align = align
        if (cell.alignment?.wrapText) f.wrap = true
        const border = (['top', 'bottom', 'left', 'right'] as const).filter((side) => cell.border?.[side]?.style).map((side) => side[0]).join('')
        if (border) f.border = border
        const bare = format.replace(/"[^"]*"|\[[^\]]*\]/g, (t) => (t.includes('$') ? '$' : ''))
        if (bare.includes('%')) f.number = 'percent'
        else if (bare.includes('$')) f.number = 'money'
        else if (/h/i.test(bare)) f.number = 'time'
        else if (/[dy]/i.test(bare)) f.number = /mmmm/i.test(bare) ? 'longdate' : 'date'
        else if (/E\+/i.test(bare)) f.number = 'science'
        else if (bare === '@') f.number = 'text'
        else if (/#,##0/.test(bare)) f.number = 'comma'
        const places = /0\.(0+)/.exec(bare)?.[1].length
        if (places !== undefined) f.decimals = places
        const note = typeof cell.note === 'string' ? cell.note : cell.note?.texts?.map((t) => t.text).join('')
        const list = cell.dataValidation?.type === 'list' && /^"(.*)"$/.exec(String(cell.dataValidation.formulae?.[0] ?? ''))
        if (list) { const at = parseKey(cell.address); (sheet.lists ??= []).push({ r1: at.row, r2: at.row, c1: at.col, c2: at.col, options: list[1].split(',').map((o) => o.trim()) }) }
        const kept = Object.fromEntries(Object.entries(f).filter(([, x]) => x !== undefined)) as Format
        if (v || note || Object.keys(kept).length) sheet.cells[cell.address] = { v, ...(Object.keys(kept).length ? { f: kept } : {}), ...(note ? { note } : {}) }
      })
    })
    return sheet
  })
  return { sheets: sheets.length ? sheets : [emptySheet()], active: 0 }
}

/** A plain page of the sheet, for printing and PDF. */
export function toHtml(sheet: Sheet, show: (key: string) => string, isNumber: (key: string) => boolean, title: string): string {
  const { rows, cols } = extent(sheet.cells)
  const clean = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const total = Array.from({ length: cols }, (_, c) => sheet.widths[c] ?? 104).reduce((a, b) => a + b, 0)
  const body = Array.from({ length: rows }, (_, r) => `<tr>${Array.from({ length: cols }, (_, c) => {
    const merge = sheet.merges?.find((m) => r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2)
    if (merge && (merge.r1 !== r || merge.c1 !== c)) return ''
    const key = cellKey(r, c)
    const f = sheet.cells[key]?.f ?? {}
    const css = [f.bold && 'font-weight:700', f.italic && 'font-style:italic', (f.underline || f.strike) && `text-decoration:${f.underline ? 'underline' : ''} ${f.strike ? 'line-through' : ''}`, f.fill && `background:${f.fill}`, f.color && f.fill && `color:${f.color}`, f.size && `font-size:${f.size}pt`, `text-align:${f.align ?? (isNumber(key) ? 'right' : 'left')}`].filter(Boolean).join(';')
    return `<td${merge ? ` colspan="${merge.c2 - merge.c1 + 1}" rowspan="${merge.r2 - merge.r1 + 1}"` : ''} style="${css}">${clean(show(key))}</td>`
  }).join('')}</tr>`).join('')
  return `<!doctype html><meta charset="utf-8"><title>${clean(title)}</title><style>@page{size:Letter ${total > 720 ? 'landscape' : 'portrait'};margin:.5in;@bottom-center{content:"Page " counter(page) " of " counter(pages);font:9pt Arial;color:#666}}
*{box-sizing:border-box}body{margin:0;font:10pt Calibri,Carlito,Arial,sans-serif;color:#111}table{border-collapse:collapse;width:100%;table-layout:fixed}td{border:1px solid #c8c8c8;padding:3px 6px;overflow-wrap:anywhere}tr{break-inside:avoid}</style><table><colgroup>${Array.from({ length: cols }, (_, c) => `<col style="width:${(((sheet.widths[c] ?? 104) / total) * 100).toFixed(2)}%">`).join('')}</colgroup>${body}</table>`
}

/** Works out any cell in the book, named like "SHEET1!A1". */
export function bookCalculator(book: Pick<Book, 'sheets'>): (key: string) => Value | SheetError {
  const pages = new Map(book.sheets.map((s) => [s.name.toUpperCase(), s]))
  return calculator((key) => {
    const cut = key.lastIndexOf('!')
    const page = pages.get(key.slice(0, cut))
    if (!page) throw new SheetError('#REF!')
    return page.cells[key.slice(cut + 1)]?.v
  })
}

/** Every row of a sheet as it reads on screen, formulas worked out. */
export function readRows(book: Book, at = book.active): string[][] {
  const value = bookCalculator(book)
  const sheet = book.sheets[at]
  const { rows, cols } = extent(sheet.cells)
  return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => { const cell = sheet.cells[cellKey(r, c)]; return cell ? display(value(`${sheet.name.toUpperCase()}!${cellKey(r, c)}`), cell.f, cell.v) : '' }))
}
