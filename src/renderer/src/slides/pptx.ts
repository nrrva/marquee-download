import type PptxGenJS from 'pptxgenjs'
import { escapeHtml, H, ink, lookOf, LOOKS, newId, seriesColors, W, type Ink, type Item, type Show, type Slide, type Words } from './model'
import { isEmpty } from './View'

// A PowerPoint slide of this shape is 13.333 by 7.5 inches, so 96 of our units make an inch.
const inch = (n: number) => n / 96
const hex = (c: string) => c.replace('#', '').slice(0, 6).toUpperCase()

type Run = { text: string; options: Record<string, unknown> }
function runs(html: string): Run[] {
  const body = new DOMParser().parseFromString(html, 'text/html').body
  const out: Run[] = []
  const walk = (node: Node, style: Record<string, unknown>) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) { if (child.textContent) out.push({ text: child.textContent, options: { ...style } }); continue }
      const el = child as HTMLElement
      const tag = el.tagName
      if (tag === 'BR') { out.push({ text: '', options: { ...style, softBreakBefore: true } }); continue }
      const next = { ...style }
      if (/^(STRONG|B|H[1-6])$/.test(tag)) next.bold = true
      if (/^(EM|I)$/.test(tag)) next.italic = true
      if (tag === 'U') next.underline = { style: 'sng' }
      if (/^(S|STRIKE|DEL)$/.test(tag)) next.strike = 'sngStrike'
      if (tag === 'A') next.hyperlink = { url: el.getAttribute('href') ?? '' }
      if (el.style?.color) { const m = /(\d+)\D+(\d+)\D+(\d+)/.exec(el.style.color); if (m) next.color = [1, 2, 3].map((i) => Number(m[i]).toString(16).padStart(2, '0')).join('') }
      if (tag === 'LI') { next.bullet = el.parentElement?.tagName === 'OL' ? { type: 'number' } : true; let level = -1; for (let p = el.parentElement; p; p = p.parentElement) if (/^[UO]L$/.test(p.tagName)) level++; next.indentLevel = level }
      const from = out.length
      walk(el, next)
      if (/^(P|H[1-6])$/.test(tag)) { if (out.length === from) out.push({ text: '', options: next }); out.at(-1)!.options.breakLine = true }
    }
  }
  walk(body, {})
  if (out.length) delete out.at(-1)!.options.breakLine
  return out
}

export async function toPptx(title: string, show: Show): Promise<Uint8Array> {
  const { default: Pptx } = await import('pptxgenjs')
  const file: PptxGenJS = new Pptx()
  file.layout = 'LAYOUT_WIDE'
  file.title = title
  const look = lookOf(show.theme)
  file.theme = { headFontFace: look.heading, bodyFontFace: look.body }
  const color = (c: Ink) => hex(ink(c, look))
  for (const s of show.slides) {
    const page = file.addSlide()
    page.hidden = !!s.hidden
    page.background = s.backImage ? { data: s.backImage } : { color: s.back === 'theme' ? hex(look.bg) : color(s.back) }
    if (s.notes) page.addNotes(s.notes)
    for (const i of s.items) {
      const box = { x: inch(i.x), y: inch(i.y), w: inch(i.w), h: inch(Math.max(i.h, 0)), ...(i.turn ? { rotate: (i.turn + 360) % 360 } : {}) }
      const clear = Math.round((1 - i.opacity) * 100)
      if (i.kind === 'image') page.addImage({ ...box, data: await cropped(i), transparency: clear })
      else if (i.kind === 'table') page.addTable(i.cells.map((row, r) => row.map((c) => ({ text: c, options: { bold: r === 0 && i.header, color: r === 0 && i.header ? hex(look.bg) : hex(look.text), ...(r === 0 && i.header ? { fill: { color: hex(look.accent) } } : r % 2 ? {} : { fill: { color: hex(look.panel) } }) } }))), { x: box.x, y: box.y, w: box.w, h: box.h, fontSize: i.size * 0.75, fontFace: look.body, valign: 'middle', border: { type: 'solid', pt: 0.5, color: hex(look.dim) } })
      else if (i.kind === 'chart') {
        const data = i.type === 'pie' ? [{ name: i.series[0]?.name ?? '', labels: i.labels, values: i.labels.map((_, n) => i.series[0]?.values[n] ?? 0) }] : i.series.map((x) => ({ name: x.name, labels: i.labels, values: i.labels.map((_, n) => x.values[n] ?? 0) }))
        page.addChart(file.ChartType[i.type], data, { ...box, chartColors: seriesColors(look).map(hex), showLegend: i.type === 'pie' || i.series.length > 1, legendPos: 't', legendColor: hex(look.dim), legendFontSize: i.size * 0.75, catAxisLabelColor: hex(look.dim), valAxisLabelColor: hex(look.dim), catAxisLabelFontSize: i.size * 0.75, valAxisLabelFontSize: i.size * 0.75, valGridLine: { color: hex(look.dim), size: 0.5 }, ...(i.type === 'pie' ? { showPercent: true, dataLabelColor: hex(look.bg) } : { barGapWidthPct: 40 }) })
      } else {
        if (i.kind === 'text' && isEmpty(i.html)) continue
        const style = { ...box, margin: 0, fontSize: i.size * 0.75, fontFace: i.font === 'heading' ? look.heading : look.body, color: color(i.color), bold: i.bold, align: i.align, valign: i.valign, lineSpacingMultiple: i.leading / 1.2, transparency: clear, fit: 'shrink' as const }
        if (i.kind === 'text') { page.addText(runs(i.html) as PptxGenJS.TextProps[], style); continue }
        const kind = ({ rect: 'rect', round: 'roundRect', ellipse: 'ellipse', triangle: 'triangle', diamond: 'diamond', star: 'star5', arrow: 'rightArrow', chevron: 'chevron', line: 'line' } as const)[i.shape]
        const paint = { ...(i.fill === 'none' ? {} : { fill: { color: color(i.fill), transparency: clear } }), ...(i.stroke === 'none' ? {} : { line: { color: color(i.stroke), width: i.strokeWidth * 0.75 } }) }
        if (isEmpty(i.html)) page.addShape(kind, { ...box, ...paint })
        else page.addText(runs(i.html) as PptxGenJS.TextProps[], { ...style, margin: 8, shape: kind as never, ...paint })
      }
    }
  }
  return (await file.write({ outputType: 'uint8array' })) as Uint8Array
}

/** PowerPoint stretches pictures, so ones that fill their frame are cut to its shape first. */
async function cropped(i: Extract<Item, { kind: 'image' }>): Promise<string> {
  const image = new Image()
  image.src = i.src
  await image.decode()
  const [iw, ih] = [image.naturalWidth || i.w, image.naturalHeight || i.h]
  if (Math.abs(iw / ih - i.w / i.h) < 0.01 && !i.round) return i.src
  const scale = Math.min(3, Math.max(iw / i.w, ih / i.h))
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(i.w * scale), height: Math.round(i.h * scale) })
  const c = canvas.getContext('2d')!
  if (i.round) { c.beginPath(); c.roundRect(0, 0, canvas.width, canvas.height, i.round * scale); c.clip() }
  const s = Math[i.fit === 'cover' ? 'max' : 'min'](canvas.width / iw, canvas.height / ih)
  c.drawImage(image, (canvas.width - iw * s) / 2, (canvas.height - ih * s) / 2, iw * s, ih * s)
  return canvas.toDataURL('image/png')
}

// ---------------------------------------------------------------- opening PowerPoint files

const kids = (el: Element | null | undefined, name: string) => [...(el?.children ?? [])].filter((c) => c.localName === name)
const kid = (el: Element | null | undefined, ...path: string[]): Element | undefined => path.reduce<Element | undefined>((e, name) => kids(e, name)[0], el ?? undefined)
const find = (el: Element | Document, name: string) => [...el.getElementsByTagName('*')].filter((e) => e.localName === name)
const num = (el: Element | null | undefined, name: string) => (el?.hasAttribute(name) ? Number(el.getAttribute(name)) : undefined)

export async function fromPptx(data: Uint8Array): Promise<Show> {
  const { unzip } = await import('fflate')
  const files = await new Promise<Record<string, Uint8Array>>((ok, no) => unzip(data, (e, f) => (e ? no(new Error('That file couldn’t be opened. It needs to be a .pptx, not an older .ppt.')) : ok(f))))
  const read = (path: string) => (files[path] ? new DOMParser().parseFromString(new TextDecoder().decode(files[path]), 'application/xml') : null)
  const links = (path: string) => {
    const at = path.lastIndexOf('/')
    const map = new Map<string, { path: string; type: string }>()
    for (const r of find(read(`${path.slice(0, at)}/_rels/${path.slice(at + 1)}.rels`) ?? document.implementation.createDocument(null, null), 'Relationship')) {
      const target = r.getAttribute('Target') ?? ''
      map.set(r.getAttribute('Id') ?? '', { type: (r.getAttribute('Type') ?? '').split('/').pop()!, path: r.getAttribute('TargetMode') === 'External' ? target : new URL(target, `http://x/${path}`).pathname.slice(1) })
    }
    return map
  }
  const main = read('ppt/presentation.xml')
  if (!main) throw new Error('That isn’t a PowerPoint file.')
  const size = find(main, 'sldSz')[0]
  const [cx, cy] = [num(size, 'cx') ?? 12192000, num(size, 'cy') ?? 6858000]
  // Older 4:3 slides keep their shape and sit in the middle.
  const scale = Math.min(W / cx, H / cy)
  const [ox, oy] = [(W - cx * scale) / 2, (H - cy * scale) / 2]
  const points = scale * 12700
  const order = links('ppt/presentation.xml')
  const slides: Slide[] = []
  let theme = 'paper'

  for (const entry of find(main, 'sldId')) {
    const id = [...entry.attributes].find((a) => a.localName === 'id' && a.prefix)?.value ?? ''
    const path = order.get(id)?.path
    const xml = path && read(path)
    if (!path || !xml) continue
    const rels = links(path)
    const linked = (from: Map<string, { path: string; type: string }>, type: string) => [...from.values()].find((l) => l.type === type)?.path
    const layoutPath = linked(rels, 'slideLayout')
    const layout = layoutPath ? read(layoutPath) : null
    const masterPath = layoutPath && linked(links(layoutPath), 'slideMaster')
    const master = masterPath ? read(masterPath) : null
    const themePath = masterPath && linked(links(masterPath), 'theme')
    const themeXml = themePath ? read(themePath) : null
    const scheme = new Map<string, string>()
    for (const c of find(themeXml ?? xml, 'clrScheme')[0]?.children ?? []) { const v = c.firstElementChild; scheme.set(c.localName, `#${v?.getAttribute('lastClr') ?? v?.getAttribute('val') ?? '000000'}`) }
    const map = master && find(master, 'clrMap')[0]
    const colorOf = (holder: Element | undefined): `#${string}` | null => {
      const el = kids(holder, 'srgbClr')[0] ?? kids(holder, 'schemeClr')[0] ?? kids(holder, 'sysClr')[0]
      if (!el) return null
      let value = el.localName === 'srgbClr' ? `#${el.getAttribute('val')}` : el.localName === 'sysClr' ? `#${el.getAttribute('lastClr') ?? '000000'}` : scheme.get(map?.getAttribute(el.getAttribute('val') ?? '') ?? el.getAttribute('val') ?? '') ?? '#000000'
      const [mod, off] = [num(kids(el, 'lumMod')[0], 'val'), num(kids(el, 'lumOff')[0], 'val')]
      if (mod !== undefined || off !== undefined) value = `#${[1, 3, 5].map((n) => Math.max(0, Math.min(255, Math.round(parseInt(value.slice(n, n + 2), 16) * ((mod ?? 100000) / 100000) + 255 * ((off ?? 0) / 100000)))).toString(16).padStart(2, '0')).join('')}`
      return /^#[0-9a-f]{6}$/i.test(value) ? (value as `#${string}`) : null
    }
    const fillOf = (holder: Element | undefined) => (kids(holder, 'noFill')[0] ? null : colorOf(kids(holder, 'solidFill')[0]) ?? colorOf(kid(holder, 'gradFill', 'gsLst', 'gs')))
    const image = (from: Map<string, { path: string }>, blip: Element | undefined): string | null => {
      const ref = blip && [...blip.attributes].find((a) => a.localName === 'embed')?.value
      const file = ref && from.get(ref)?.path
      const type = file && ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', bmp: 'image/bmp', webp: 'image/webp' } as Record<string, string>)[file.split('.').pop()!.toLowerCase()]
      if (!file || !type || !files[file]) return null
      let text = ''
      for (let i = 0; i < files[file].length; i += 0x8000) text += String.fromCharCode(...files[file].subarray(i, i + 0x8000))
      return `data:${type};base64,${btoa(text)}`
    }
    let back: `#${string}` | null = null
    let backImage: string | null = null
    for (const [doc, from] of [[xml, rels], [layout, layoutPath ? links(layoutPath) : rels], [master, masterPath ? links(masterPath) : rels]] as const) {
      const bg = doc && find(doc, 'bg')[0]
      if (!bg) continue
      const props = kids(bg, 'bgPr')[0]
      backImage = image(from, kid(props, 'blipFill', 'blip'))
      back = fillOf(props) ?? colorOf(kids(bg, 'bgRef')[0])
      break
    }
    const dark = (c: string) => [1, 3, 5].reduce((n, i, k) => n + parseInt(c.slice(i, i + 2), 16) * [0.3, 0.59, 0.11][k], 0) < 128
    if (!slides.length) theme = LOOKS.find((l) => l.id === (back && dark(back) ? 'night' : 'paper'))!.id
    const plain = colorOf(kid(find(master ?? xml, 'bodyStyle')[0], 'lvl1pPr', 'defRPr', 'solidFill')) ?? (back && dark(back) ? '#ffffff' : '#1c1c21')

    const holder = (sp: Element) => find(kids(sp, 'nvSpPr')[0] ?? kids(sp, 'nvPicPr')[0] ?? sp, 'ph')[0]
    /** What a placeholder takes from the layout and the master when the slide doesn't say. */
    const parents = (ph: Element | undefined): Element[] => {
      if (!ph) return []
      const [type, idx] = [ph.getAttribute('type') ?? 'body', ph.getAttribute('idx')]
      const kin = (t: string) => ({ ctrTitle: 'title', subTitle: 'body' }[t] ?? t)
      const match = (doc: Document | null, loose: boolean) => doc && find(doc, 'sp').find((s) => { const p = holder(s); return p && (loose ? kin(p.getAttribute('type') ?? 'body') === kin(type) : idx !== null ? p.getAttribute('idx') === idx : (p.getAttribute('type') ?? 'body') === type) })
      return [match(layout, false) ?? match(layout, true), match(master, true)].filter((e): e is Element => !!e)
    }
    const items: Item[] = []
    type Frame = { sx: number; sy: number; dx: number; dy: number }
    const place = (xfrm: Element | undefined, f: Frame) => {
      const [off, ext] = [kids(xfrm, 'off')[0], kids(xfrm, 'ext')[0]]
      if (!off || !ext) return null
      return { x: ox + ((num(off, 'x') ?? 0) * f.sx + f.dx) * scale, y: oy + ((num(off, 'y') ?? 0) * f.sy + f.dy) * scale, w: (num(ext, 'cx') ?? 0) * f.sx * scale, h: (num(ext, 'cy') ?? 0) * f.sy * scale, turn: (num(xfrm, 'rot') ?? 0) / 60000 }
    }
    const read_ = (tree: Element, f: Frame) => {
      for (const el of tree.children) {
        if (el.localName === 'grpSp') {
          const x = kid(el, 'grpSpPr', 'xfrm')
          const [off, ext, coff, cext] = ['off', 'ext', 'chOff', 'chExt'].map((n) => kids(x, n)[0])
          const [sx, sy] = [(num(ext, 'cx') ?? 1) / (num(cext, 'cx') || 1), (num(ext, 'cy') ?? 1) / (num(cext, 'cy') || 1)]
          read_(el, off && coff ? { sx: f.sx * sx, sy: f.sy * sy, dx: f.dx + ((num(off, 'x') ?? 0) - (num(coff, 'x') ?? 0) * sx) * f.sx, dy: f.dy + ((num(off, 'y') ?? 0) - (num(coff, 'y') ?? 0) * sy) * f.sy } : f)
          continue
        }
        const common = { id: newId(), opacity: 1, entrance: 'none' as const }
        if (el.localName === 'pic') {
          const box = place(kid(el, 'spPr', 'xfrm') ?? kid(parents(holder(el))[0], 'spPr', 'xfrm'), f)
          const src = image(rels, kid(el, 'blipFill', 'blip'))
          if (box && src) items.push({ ...common, ...box, kind: 'image', src, fit: 'cover', round: 0 })
          continue
        }
        if (el.localName === 'graphicFrame') {
          const box = place(kids(el, 'xfrm')[0], f)
          const tbl = find(el, 'tbl')[0]
          if (box && tbl) { const cells = kids(tbl, 'tr').map((tr) => kids(tr, 'tc').map((tc) => find(tc, 't').map((t) => t.textContent).join(''))); const run = find(tbl, 'rPr')[0]; items.push({ ...common, ...box, kind: 'table', cells, header: kids(tbl, 'tblPr')[0]?.getAttribute('firstRow') === '1', size: Math.round(((num(run, 'sz') ?? 1800) / 100) * points) }) }
          const ref = find(el, 'chart')[0]
          const chartId = ref && [...ref.attributes].find((a) => a.localName === 'id')?.value
          const chartXml = chartId && read(rels.get(chartId)?.path ?? '')
          if (box && chartXml) {
            const ser = find(chartXml, 'ser')
            const cache = (s: Element, n: string) => find(kids(s, n)[0] ?? s, 'pt').map((p) => kids(p, 'v')[0]?.textContent ?? '')
            const type = find(chartXml, 'pieChart')[0] || find(chartXml, 'doughnutChart')[0] ? 'pie' : find(chartXml, 'lineChart')[0] ? 'line' : find(chartXml, 'areaChart')[0] ? 'area' : 'bar'
            if (ser.length) items.push({ ...common, ...box, kind: 'chart', type, size: 18, labels: kids(ser[0], 'cat')[0] ? cache(ser[0], 'cat') : cache(ser[0], 'val').map((_, n) => String(n + 1)), series: ser.map((s, n) => ({ name: (kids(s, 'tx')[0] && cache(s, 'tx')[0]) || `Series ${n + 1}`, values: cache(s, 'val').map(Number) })) })
          }
          continue
        }
        if (el.localName !== 'sp' && el.localName !== 'cxnSp') continue
        const ph = holder(el)
        const above = parents(ph)
        if (ph && ['dt', 'ftr', 'sldNum'].includes(ph.getAttribute('type') ?? '')) continue
        const props = kids(el, 'spPr')[0]
        const box = place(kids(props, 'xfrm')[0] ?? above.map((p) => kid(p, 'spPr', 'xfrm')).find(Boolean), f)
        if (!box) continue
        const body = kids(el, 'txBody')[0]
        const heading = ['title', 'ctrTitle'].includes(ph?.getAttribute('type') ?? '')
        const styles = [...[el, ...above].map((e) => kid(e, 'txBody', 'lstStyle', 'lvl1pPr')), master ? kid(find(master, heading ? 'titleStyle' : ph ? 'bodyStyle' : 'otherStyle')[0], 'lvl1pPr') : undefined].filter((e): e is Element => !!e)
        const defaults = styles.map((s) => kids(s, 'defRPr')[0]).filter((e): e is Element => !!e)
        const first = body && (find(body, 'rPr')[0] ?? find(body, 'endParaRPr')[0])
        const sz = num(first, 'sz') ?? defaults.map((d) => num(d, 'sz')).find((n) => n !== undefined) ?? 1800
        const shrink = (num(kid(body, 'bodyPr', 'normAutofit'), 'fontScale') ?? 100000) / 100000
        const color = colorOf(kids(first, 'solidFill')[0]) ?? defaults.map((d) => colorOf(kids(d, 'solidFill')[0])).find(Boolean) ?? colorOf(kid(el, 'style', 'fontRef')) ?? plain
        const bullets = !!ph && !heading && !['subTitle'].includes(ph.getAttribute('type') ?? '') && !styles.some((s) => kids(s, 'buNone')[0])
        const bold = (r: Element | undefined) => r?.getAttribute('b') ?? defaults.map((d) => d.getAttribute('b')).find((b) => b !== null) ?? '0'
        const algn = (p: Element | undefined) => p?.getAttribute('algn') ?? styles.map((s) => s.getAttribute('algn')).find(Boolean)
        const paragraphs = kids(body, 'p')
        const lines = paragraphs.map((p) => {
          const pp = kids(p, 'pPr')[0]
          const html = [...p.children].map((r) => {
            if (r.localName === 'br') return '<br>'
            if (r.localName !== 'r' && r.localName !== 'fld') return ''
            const rp = kids(r, 'rPr')[0]
            let t = escapeHtml(kids(r, 't')[0]?.textContent ?? '')
            const c = colorOf(kids(rp, 'solidFill')[0])
            if (c && c !== color) t = `<span style="color: ${c}">${t}</span>`
            if (bold(rp) === '1' && bold(first) !== '1') t = `<strong>${t}</strong>`
            if (rp?.getAttribute('i') === '1') t = `<em>${t}</em>`
            if (rp?.getAttribute('u') && rp.getAttribute('u') !== 'none') t = `<u>${t}</u>`
            return t
          }).join('')
          const list = !kids(pp, 'buNone')[0] && (bullets || !!kids(pp, 'buChar')[0] || !!kids(pp, 'buAutoNum')[0]) && html !== ''
          return { html, list: list ? (kids(pp, 'buAutoNum')[0] ? 'ol' : 'ul') : null, level: num(pp, 'lvl') ?? 0 }
        })
        let html = ''
        const open: string[] = []
        for (const l of lines) {
          const depth = l.list ? l.level + 1 : 0
          while (open.length > depth) html += `</li></${open.pop()}>`
          if (l.list) {
            if (open.length === depth) html += '</li>'
            while (open.length < depth) { html += `${open.length && !html.endsWith('</p>') ? '<li><p></p>' : ''}<${l.list}>`; open.push(l.list) }
            html += `<li><p>${l.html}</p>`
          } else html += `<p>${l.html}</p>`
        }
        while (open.length) html += `</li></${open.pop()}>`
        const anchor = [el, ...above].map((e) => kid(e, 'txBody', 'bodyPr')?.getAttribute('anchor')).find(Boolean) ?? (heading ? 'ctr' : 't')
        const align = algn(kids(paragraphs[0], 'pPr')[0])
        const t: Words = { html: isEmpty(html) ? '' : html, size: Math.max(6, Math.round((sz / 100) * points * shrink)), color, font: heading ? 'heading' : 'body', bold: bold(first) === '1', align: align === 'ctr' ? 'center' : align === 'r' ? 'right' : 'left', valign: anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top', leading: heading ? 1.1 : 1.2 }
        const geometry = kids(props, 'prstGeom')[0]?.getAttribute('prst') ?? 'rect'
        const style = kids(el, 'style')[0]
        const fill = kids(props, 'noFill')[0] ? null : fillOf(props) ?? (style && !ph ? colorOf(kids(style, 'fillRef')[0]) : null)
        const line = kids(props, 'ln')[0]
        const stroke = kids(line, 'noFill')[0] ? null : colorOf(kids(line, 'solidFill')[0]) ?? (style ? colorOf(kids(style, 'lnRef')[0]) : null)
        const kind = el.localName === 'cxnSp' || geometry === 'line' ? 'line' : ({ roundRect: 'round', ellipse: 'ellipse', triangle: 'triangle', rtTriangle: 'triangle', diamond: 'diamond', star5: 'star', rightArrow: 'arrow', chevron: 'chevron', homePlate: 'chevron' } as const)[geometry as 'ellipse'] ?? 'rect'
        if (kind === 'line') { const [dx, dy] = [box.w, kids(props, 'xfrm')[0]?.getAttribute('flipV') === '1' ? -box.h : box.h]; const long = Math.hypot(dx, dy); items.push({ ...common, x: box.x + box.w / 2 - long / 2, y: box.y + box.h / 2, w: long, h: 0, turn: (Math.atan2(dy, dx) * 180) / Math.PI, kind: 'shape', shape: 'line', fill: 'none', stroke: stroke ?? plain, strokeWidth: Math.max(1, ((num(line, 'w') ?? 12700) / 12700) * points), ...t }) } else if (fill || stroke) items.push({ ...common, ...box, kind: 'shape', shape: kind, fill: fill ?? 'none', stroke: stroke ?? 'none', strokeWidth: Math.max(1, ((num(line, 'w') ?? 9525) / 12700) * points), ...t })
        else if (t.html || ph) {
          // PowerPoint keeps a small margin inside every text box.
          const [px, py] = [91440 * scale, 45720 * scale]
          items.push({ ...common, ...box, x: box.x + px, y: box.y + py, w: Math.max(20, box.w - px * 2), h: Math.max(10, box.h - py * 2), kind: 'text', hint: heading ? 'Title' : 'Type here', ...t })
        }
      }
    }
    const top: Frame = { sx: 1, sy: 1, dx: 0, dy: 0 }
    // Decoration from the design comes first, underneath everything.
    for (const [doc, from] of [[master, masterPath], [layout, layoutPath]] as const) {
      if (!doc || !from || find(xml, 'sld')[0]?.getAttribute('showMasterSp') === '0' || (doc === master && layout?.documentElement.getAttribute('showMasterSp') === '0')) continue
      const tree = find(doc, 'spTree')[0].cloneNode(true) as Element
      find(tree, 'sp').filter((s) => holder(s)).forEach((s) => s.remove())
      find(tree, 'pic').forEach((p) => { const src = image(links(from), kid(p, 'blipFill', 'blip')); const box = place(kid(p, 'spPr', 'xfrm'), top); p.remove(); if (src && box) items.push({ id: newId(), opacity: 1, entrance: 'none', ...box, kind: 'image', src, fit: 'cover', round: 0 }) })
      read_(tree, top)
    }
    read_(find(xml, 'spTree')[0], top)
    const notesPath = linked(rels, 'notesSlide')
    const notesXml = notesPath ? read(notesPath) : null
    const notes = notesXml ? find(notesXml, 'sp').filter((s) => holder(s)?.getAttribute('type') === 'body').flatMap((s) => find(s, 'p').map((p) => find(p, 't').map((t) => t.textContent).join(''))).join('\n') : ''
    slides.push({ id: newId(), items, notes, back: back ?? 'theme', backImage, transition: 'fade', hidden: find(xml, 'sld')[0]?.getAttribute('show') === '0' })
  }
  if (!slides.length) throw new Error('There are no slides in that file.')
  return { theme, slides }
}
