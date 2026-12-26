import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { COLORS, readChart } from './Chart'
import { cellKey, display, parseKey, quoteName, type SheetError, type Value } from './formula'
import { extent } from './files'
import type { Book, ChartKind, ChartSpec, Sheet } from './book'

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const C = 'http://schemas.openxmlformats.org/drawingml/2006/chart'
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const XDR = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing'
const safe = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const EMU = 9525

function chartXml(spec: ChartSpec, sheet: Sheet, value: (key: string) => Value | SheetError): string | null {
  const size = extent(sheet.cells)
  const data = readChart(spec, value, (k) => display(value(k), sheet.cells[k]?.f, sheet.cells[k]?.v), size.rows, size.cols)
  if (!data.series.length || !data.body.length) return null
  const [first, last] = [data.body[0], data.body.at(-1)!]
  const at = (r: number, c: number) => `$${cellKey(r, c).replace(/\d+$/, '')}$${r + 1}`
  const range = (c: number) => safe(`${quoteName(sheet.name)}!${at(first, c)}:${at(last, c)}`)
  const points = <T,>(list: T[], show: (v: T) => string | null) => `<c:ptCount val="${last - first + 1}"/>${list.map((v, i) => { const t = show(v); return t === null ? '' : `<c:pt idx="${data.body[i] - first}"><c:v>${safe(t)}</c:v></c:pt>` }).join('')}`
  const numbers = (c: number, list: (number | null)[]) => `<c:numRef><c:f>${range(c)}</c:f><c:numCache><c:formatCode>General</c:formatCode>${points(list, (v) => (v === null ? null : String(v)))}</c:numCache></c:numRef>`
  const paint = (i: number) => `<a:solidFill><a:srgbClr val="${COLORS[i % COLORS.length].slice(1)}"/></a:solidFill>`
  const labels = data.names === null ? '' : `<c:cat><c:strRef><c:f>${range(data.names)}</c:f><c:strCache>${points(data.labels, (v) => v)}</c:strCache></c:strRef></c:cat>`
  const ser = (tag: string, look: (i: number) => string, extra = '') => data.series.slice(0, spec.kind === 'pie' ? 1 : undefined).map((s, i) => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${data.head === null ? `<c:tx><c:v>${safe(s.name)}</c:v></c:tx>` : `<c:tx><c:strRef><c:f>${safe(`${quoteName(sheet.name)}!${at(data.head, data.used[i])}`)}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${safe(s.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>`}${look(i)}${extra}${tag === 'xy' ? `${data.names === null ? '' : `<c:xVal>${numbers(data.names, data.xs ?? data.body.map((_, n) => n + 1))}</c:xVal>`}<c:yVal>${numbers(data.used[i], s.values)}</c:yVal>` : `${labels}<c:val>${numbers(data.used[i], s.values)}</c:val>${tag === 'line' ? '<c:smooth val="0"/>' : ''}`}</c:ser>`).join('')
  const fill = (i: number) => `<c:spPr>${paint(i)}</c:spPr>`
  const line = (i: number) => `<c:spPr><a:ln w="28575">${paint(i)}</a:ln></c:spPr>`
  const axes = '<c:axId val="111"/><c:axId val="222"/>'
  const plot = {
    bar: () => `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${ser('bar', fill, '<c:invertIfNegative val="0"/>')}<c:gapWidth val="60"/>${axes}</c:barChart>`,
    stack: () => `<c:barChart><c:barDir val="col"/><c:grouping val="stacked"/><c:varyColors val="0"/>${ser('bar', fill, '<c:invertIfNegative val="0"/>')}<c:gapWidth val="60"/><c:overlap val="100"/>${axes}</c:barChart>`,
    line: () => `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser('line', line, '<c:marker><c:symbol val="none"/></c:marker>')}<c:marker val="1"/>${axes}</c:lineChart>`,
    area: () => `<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser('area', fill)}${axes}</c:areaChart>`,
    pie: () => `<c:pieChart><c:varyColors val="1"/>${ser('pie', () => '', data.body.slice(0, 400).map((r, i) => `<c:dPt><c:idx val="${r - first}"/><c:bubble3D val="0"/>${fill(i)}</c:dPt>`).join(''))}<c:firstSliceAng val="0"/></c:pieChart>`,
    scatter: () => `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${ser('xy', (i) => `<c:spPr><a:ln w="19050"><a:noFill/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="7"/>${fill(i)}</c:marker>`)}${axes}</c:scatterChart>`
  }[spec.kind]()
  const axis = (kind: string, id: number, other: number, side: string) => `<c:${kind}><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${side}"/>${side === 'l' ? '<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>' : ''}<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="${other}"/><c:crosses val="autoZero"/></c:${kind}>`
  const frame = spec.kind === 'pie' ? '' : `${axis(spec.kind === 'scatter' ? 'valAx' : 'catAx', 111, 222, 'b')}${axis('valAx', 222, 111, 'l')}`
  const title = spec.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:rPr lang="en-US" sz="1400" b="1"/><a:t>${safe(spec.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>` : '<c:autoTitleDeleted val="1"/>'
  return `${HEAD}<c:chartSpace xmlns:c="${C}" xmlns:a="${A}" xmlns:r="${REL}"><c:chart>${title}<c:plotArea><c:layout/>${plot}${frame}</c:plotArea>${data.series.length > 1 || spec.kind === 'pie' ? '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>' : ''}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`
}

/** Puts real, editable Excel charts into a finished Excel file. */
export function addCharts(file: Uint8Array, book: Book, value: (sheet: number, key: string) => Value | SheetError): Uint8Array {
  if (!book.sheets.some((s) => s.charts?.length)) return file
  const zip = unzipSync(file)
  let types = strFromU8(zip['[Content_Types].xml'])
  let count = 0
  book.sheets.forEach((sheet, i) => {
    const charts = (sheet.charts ?? []).flatMap((spec) => { const xml = chartXml(spec, sheet, (k) => value(i, k)); return xml ? [{ spec, xml }] : [] })
    const path = `xl/worksheets/sheet${i + 1}.xml`
    if (!charts.length || !zip[path]) return
    const drawing = `drawing-marquee${i + 1}`
    const anchors = charts.map(({ spec, xml }, n) => {
      count++
      zip[`xl/charts/chart${count}.xml`] = strToU8(xml)
      types = types.replace('</Types>', `<Override PartName="/xl/charts/chart${count}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>`)
      return { id: `rId${n + 1}`, file: count, xml: `<xdr:absoluteAnchor><xdr:pos x="${Math.round(Math.max(0, spec.x) * EMU)}" y="${Math.round(Math.max(0, spec.y) * EMU)}"/><xdr:ext cx="${Math.round(spec.w * EMU)}" cy="${Math.round(spec.h * EMU)}"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${n + 2}" name="Chart ${n + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${C}"><c:chart xmlns:c="${C}" r:id="rId${n + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:absoluteAnchor>` }
    })
    zip[`xl/drawings/${drawing}.xml`] = strToU8(`${HEAD}<xdr:wsDr xmlns:xdr="${XDR}" xmlns:a="${A}" xmlns:r="${REL}">${anchors.map((a) => a.xml).join('')}</xdr:wsDr>`)
    zip[`xl/drawings/_rels/${drawing}.xml.rels`] = strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${anchors.map((a) => `<Relationship Id="${a.id}" Type="${REL}/chart" Target="../charts/chart${a.file}.xml"/>`).join('')}</Relationships>`)
    types = types.replace('</Types>', `<Override PartName="/xl/drawings/${drawing}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`)
    const relPath = `xl/worksheets/_rels/sheet${i + 1}.xml.rels`
    const rels = zip[relPath] ? strFromU8(zip[relPath]) : `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`
    zip[relPath] = strToU8(rels.replace('</Relationships>', `<Relationship Id="rIdCharts" Type="${REL}/drawing" Target="../drawings/${drawing}.xml"/></Relationships>`))
    const page = strFromU8(zip[path])
    // Excel insists on the order of these parts.
    const later = ['<legacyDrawing', '<picture', '<oleObjects', '<controls', '<tableParts', '<extLst', '</worksheet>'].map((t) => page.indexOf(t)).filter((n) => n > 0)
    const spot = Math.min(...later)
    zip[path] = strToU8(`${page.slice(0, spot)}<drawing xmlns:r="${REL}" r:id="rIdCharts"/>${page.slice(spot)}`)
  })
  zip['[Content_Types].xml'] = strToU8(types)
  return zipSync(zip)
}

/** The charts in someone else's Excel file, by sheet name. Only charts of cells side by side can come along. */
export function chartsIn(file: Uint8Array): Map<string, ChartSpec[]> {
  const out = new Map<string, ChartSpec[]>()
  const zip = unzipSync(file, { filter: (f) => /^xl\/(charts|drawings|worksheets\/_rels|_rels|workbook)/.test(f.name) })
  const xml = (path: string) => (zip[path] ? new DOMParser().parseFromString(strFromU8(zip[path]), 'application/xml') : null)
  const all = (el: Document | Element | null | undefined, name: string) => (el ? [...el.getElementsByTagNameNS('*', name)] : [])
  const links = (path: string) => { const cut = path.lastIndexOf('/'); return new Map(all(xml(`${path.slice(0, cut)}/_rels${path.slice(cut)}.rels`), 'Relationship').map((r) => { const t = r.getAttribute('Target')!; return [r.getAttribute('Id')!, t.startsWith('/') ? t.slice(1) : new URL(t, `http://x/${path}`).pathname.slice(1)] })) }
  const books = links('xl/workbook.xml')
  for (const s of all(xml('xl/workbook.xml'), 'sheet')) {
    const name = s.getAttribute('name')!
    const path = books.get(s.getAttribute('r:id') ?? '')
    if (!path) continue
    for (const drawing of links(path).values()) {
      if (!/drawings\/drawing[^/]*\.xml$/.test(drawing)) continue
      const charts = links(drawing)
      for (const anchor of [...(xml(drawing)?.documentElement.children ?? [])]) {
        const doc = xml(charts.get(all(anchor, 'chart')[0]?.getAttribute('r:id') ?? '') ?? '')
        const plot = all(doc, 'plotArea')[0]
        const type = [...(plot?.children ?? [])].find((c) => /Chart$/.test(c.localName))
        if (!type) continue
        const refs = all(type, 'f').map((f) => /^(?:'((?:[^']|'')+)'|([^!']+))!\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/.exec(f.textContent ?? '')).filter((m) => m !== null)
        if (!refs.length || refs.some((m) => (m[1]?.replace(/''/g, "'") ?? m[2]) !== name)) continue
        const cells = refs.flatMap((m) => [parseKey(m[3] + m[4]), parseKey((m[5] ?? m[3]) + (m[6] ?? m[4]))])
        const kind: ChartKind = { lineChart: 'line', areaChart: 'area', pieChart: 'pie', doughnutChart: 'pie', scatterChart: 'scatter' }[type.localName] as ChartKind ?? (all(type, 'grouping')[0]?.getAttribute('val') === 'clustered' ? 'bar' : 'stack')
        const spot = (which: string) => { const e = all(anchor, which)[0]; const n = (t: string) => Number(all(e, t)[0]?.textContent ?? 0); return e ? { x: n('col') * 64 + n('colOff') / EMU, y: n('row') * 20 + n('rowOff') / EMU } : null }
        const [from, to, pos, ext] = [spot('from'), spot('to'), all(anchor, 'pos')[0], all(anchor, 'ext')[0]]
        const number = (e: Element | undefined, a: string) => Number(e?.getAttribute(a) ?? 0) / EMU
        const at = from ?? { x: number(pos, 'x'), y: number(pos, 'y') }
        const title = all(all(all(doc, 'chart')[0], 'title').find((t) => t.parentElement?.localName === 'chart'), 't').map((t) => t.textContent).join('')
        out.set(name, [...(out.get(name) ?? []), {
          id: crypto.randomUUID(), kind, title, x: Math.round(at.x), y: Math.round(at.y), w: Math.round(Math.max(260, to ? to.x - at.x : number(ext, 'cx') || 500)), h: Math.round(Math.max(200, to ? to.y - at.y : number(ext, 'cy') || 330)),
          r1: Math.min(...cells.map((c) => c.row)), r2: Math.max(...cells.map((c) => c.row)), c1: Math.min(...cells.map((c) => c.col)), c2: Math.max(...cells.map((c) => c.col))
        }])
      }
    }
  }
  return out
}

/** Leaves out the drawings, which the Excel reader trips over. Charts are read separately, above. */
export function withoutDrawings(file: Uint8Array): Uint8Array {
  const zip = unzipSync(file)
  for (const path of Object.keys(zip)) {
    if (/^xl\/(drawings|charts|chartsheets|media)\//.test(path)) delete zip[path]
    else if (/^xl\/worksheets\/[^/]+\.xml$/.test(path)) zip[path] = strToU8(strFromU8(zip[path]).replace(/<(\w+:)?(drawing|legacyDrawing|legacyDrawingHF|picture)\b[^>]*\/>/g, ''))
    else if (/^xl\/worksheets\/_rels\//.test(path)) {
      zip[path] = strToU8(strFromU8(zip[path]).replace(/<Relationship\b[^>]*?\/>/g, (r) => {
        const target = /Target="([^"]*)"/.exec(r)?.[1] ?? ''
        if (/\/(drawing|vmlDrawing|image)"/.test(r)) return ''
        if (!/\/comments"/.test(r)) return r
        const name = target.split('/').pop()!
        const number = /(\d+)\.xml$/.exec(name)?.[1]
        const from = target.startsWith('/') ? target.slice(1) : new URL(target, 'http://x/xl/worksheets/x').pathname.slice(1)
        if (!number || !zip[from]) return ''
        const to = `xl/comments${number}.xml`
        if (from !== to) { zip[to] = zip[from]; delete zip[from] }
        return r.replace(target, `../comments${number}.xml`)
      }))
    }
  }
  return zipSync(zip, { level: 0 })
}
