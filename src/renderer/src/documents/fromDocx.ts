import { strFromU8, unzipSync } from 'fflate'
import { SETUP, SIZES, type Setup } from './page'

type Run = Partial<{ b: boolean; i: boolean; u: boolean; strike: boolean; hidden: boolean; caps: boolean; script: 'sub' | 'sup'; color: string; size: number; font: string; mark: string }>
type Para = Partial<{ align: string; left: number; first: number; before: number; after: number; line: number; tight: boolean; level: number; numId: string; ilvl: number; breakBefore: boolean; quote: boolean; rule: boolean }>
interface Style { name: string; base: string; run: Run; para: Para; row?: { fill?: string; run: Run }; band?: string }

const kids = (el: Element | null | undefined, name?: string): Element[] => (el ? [...el.children].filter((c) => !name || c.localName === name) : [])
const kid = (el: Element | null | undefined, name: string) => kids(el, name)[0] as Element | undefined
const deep = (el: Element | Document | null | undefined, name: string): Element[] => (el ? [...el.getElementsByTagNameNS('*', name)] : [])
const at = (el: Element | null | undefined, name = 'val'): string | null => el?.getAttribute(`w:${name}`) ?? el?.getAttribute(name) ?? null
const num = (el: Element | null | undefined, name = 'val') => { const v = at(el, name); return v === null || Number.isNaN(Number(v)) ? undefined : Number(v) }
/** A bare <w:b/> means yes. */
const flag = (el: Element | undefined) => (el ? !['0', 'false', 'off', 'none'].includes(at(el) ?? '1') : undefined)
const safe = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** HTML squeezes spaces together, so doubled ones and tabs need stand-ins. */
const spaced = (text: string) => safe(text).replace(/ {2,}/g, (s) => ' \u00a0'.repeat(Math.ceil(s.length / 2)).slice(0, s.length)).replace(/\t/g, '\u2003\u2003')
const plain = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T

const HIGHLIGHT: Record<string, string> = { yellow: '#ffff00', green: '#00ff00', cyan: '#00ffff', magenta: '#ff00ff', blue: '#0000ff', red: '#ff0000', darkBlue: '#000080', darkCyan: '#008080', darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000', darkYellow: '#808000', darkGray: '#808080', lightGray: '#c0c0c0', black: '#000000' }
const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml' }
const HEADING_SIZE = [11, 22, 16, 13, 11]

function base64(data: Uint8Array): string {
  let text = ''
  for (let i = 0; i < data.length; i += 0x8000) text += String.fromCharCode(...data.subarray(i, i + 0x8000))
  return btoa(text)
}

/** Reads a Word file with its fonts, sizes, colors, lists, tables, pictures, notes, comments and tracked changes. */
export function fromDocx(data: Uint8Array): { html: string; setup: Setup } {
  const files = unzipSync(data)
  const xml = (path: string) => (files[path] ? new DOMParser().parseFromString(strFromU8(files[path]), 'application/xml') : null)
  const links = (part: string) => new Map(deep(xml(`word/_rels/${part}.rels`), 'Relationship').map((r) => [r.getAttribute('Id')!, r.getAttribute('Target')!]))
  const main = xml('word/document.xml')
  const body = deep(main, 'body')[0]
  if (!body) throw new Error('This isn’t a Word document.')
  const rels = links('document.xml')

  const theme = xml('word/theme/theme1.xml')
  const themeFont = (which: string) => deep(deep(theme, which)[0], 'latin')[0]?.getAttribute('typeface') || undefined
  const FONTS: Record<string, string | undefined> = { minorHAnsi: themeFont('minorFont'), minorAscii: themeFont('minorFont'), majorHAnsi: themeFont('majorFont'), majorAscii: themeFont('majorFont') }

  const readRun = (pr: Element | undefined): Run => {
    if (!pr) return {}
    const fonts = kid(pr, 'rFonts')
    const color = at(kid(pr, 'color'))
    const mark = at(kid(pr, 'highlight'))
    const shade = at(kid(pr, 'shd'), 'fill')
    const script = at(kid(pr, 'vertAlign'))
    const size = num(kid(pr, 'sz'))
    return plain<Run>({
      b: flag(kid(pr, 'b')), i: flag(kid(pr, 'i')), u: flag(kid(pr, 'u')), strike: flag(kid(pr, 'strike')) ?? flag(kid(pr, 'dstrike')), hidden: flag(kid(pr, 'vanish')), caps: flag(kid(pr, 'caps')),
      script: script === 'superscript' ? 'sup' : script === 'subscript' ? 'sub' : undefined, color: color ? (color === 'auto' ? '' : `#${color.toLowerCase()}`) : undefined, size: size ? size / 2 : undefined,
      font: FONTS[at(fonts, 'asciiTheme') ?? ''] ?? at(fonts, 'ascii') ?? undefined, mark: mark ? (HIGHLIGHT[mark] ?? '') : shade && shade !== 'auto' && !/^f{6}$/i.test(shade) ? `#${shade.toLowerCase()}` : undefined
    })
  }
  const readPara = (pr: Element | undefined): Para => {
    if (!pr) return {}
    const [ind, space, n, edges] = [kid(pr, 'ind'), kid(pr, 'spacing'), kid(pr, 'numPr'), kid(pr, 'pBdr')]
    const inches = (v: number | undefined) => (v === undefined ? undefined : v / 1440)
    const hanging = num(ind, 'hanging')
    const outline = num(kid(pr, 'outlineLvl'))
    const drawn = (side: string) => { const e = kid(edges, side); return !!e && !['nil', 'none'].includes(at(e) ?? 'none') }
    return plain<Para>({
      align: at(kid(pr, 'jc')) ?? undefined, left: inches(num(ind, 'left') ?? num(ind, 'start')), first: inches(hanging ? -hanging : num(ind, 'firstLine')), before: space ? num(space, 'before') : undefined, after: space ? num(space, 'after') : undefined,
      line: space && (at(space, 'lineRule') ?? 'auto') === 'auto' ? num(space, 'line') : undefined, tight: flag(kid(pr, 'contextualSpacing')), level: outline === undefined ? undefined : outline + 1,
      numId: at(kid(n, 'numId')) ?? undefined, ilvl: num(kid(n, 'ilvl')), breakBefore: flag(kid(pr, 'pageBreakBefore')), quote: drawn('left') && !drawn('top') ? true : undefined, rule: drawn('bottom') && !drawn('top') ? true : undefined
    })
  }

  const styleDoc = xml('word/styles.xml')
  const raw = new Map<string, Style>()
  let normal = ''
  for (const s of deep(styleDoc, 'style')) {
    const id = at(s, 'styleId') ?? ''
    if (at(s, 'type') === 'paragraph' && at(s, 'default') === '1') normal = id
    const part = (type: string) => kids(s, 'tblStylePr').find((p) => at(p, 'type') === type)
    const fill = (el: Element | undefined) => { const f = at(kid(kid(el, 'tcPr'), 'shd'), 'fill'); return f && f !== 'auto' ? `#${f.toLowerCase()}` : undefined }
    raw.set(id, { name: (at(kid(s, 'name')) ?? '').toLowerCase(), base: at(kid(s, 'basedOn')) ?? '', run: readRun(kid(s, 'rPr')), para: readPara(kid(s, 'pPr')), row: part('firstRow') && { fill: fill(part('firstRow')), run: readRun(kid(part('firstRow'), 'rPr')) }, band: fill(part('band1Horz')) })
  }
  const defaults = deep(styleDoc, 'docDefaults')[0]
  const base = { run: readRun(deep(defaults, 'rPr')[0]), para: readPara(deep(defaults, 'pPr')[0]) }
  const resolved = new Map<string, { run: Run; para: Para; name: string; heading: number }>()
  const styled = (id: string, depth = 0): { run: Run; para: Para; name: string; heading: number } => {
    const known = resolved.get(id)
    if (known) return known
    const s = raw.get(id)
    if (!s || depth > 12) return { run: {}, para: {}, name: '', heading: 0 }
    const up = s.base ? styled(s.base, depth + 1) : { run: {}, para: {}, name: '', heading: 0 }
    const heading = /^heading (\d)/.exec(s.name)?.[1] ?? (s.name === 'title' ? '1' : s.name === 'subtitle' ? '3' : null)
    const made = { run: { ...up.run, ...s.run }, para: { ...up.para, ...s.para }, name: s.name, heading: Math.min(4, heading ? Number(heading) : (s.para.level ?? 0) > 9 ? 0 : (s.para.level ?? up.heading)) }
    resolved.set(id, made)
    return made
  }

  const numbering = xml('word/numbering.xml')
  const abstract = new Map(deep(numbering, 'abstractNum').map((a) => [at(a, 'abstractNumId'), a]))
  const lists = new Map(deep(numbering, 'num').map((n) => {
    const levels = kids(abstract.get(at(kid(n, 'abstractNumId'))), 'lvl').map((l) => ({ format: at(kid(l, 'numFmt')) ?? 'decimal', start: num(kid(l, 'start')) ?? 1 }))
    for (const o of kids(n, 'lvlOverride')) { const level = levels[num(o, 'ilvl') ?? 0]; const start = num(kid(o, 'startOverride')); if (level && start !== undefined) level.start = start }
    return [at(n, 'numId'), levels]
  }))
  const counts = new Map<string, number>()

  const words = (el: Element) => deep(el, 'p').map((p) => deep(p, 't').map((t) => t.textContent).join('')).join('\n').trim()
  const texts = (path: string, tag: string) => new Map(deep(xml(path), tag).map((n) => [at(n, 'id'), words(n)]))
  const notes = { footnoteReference: texts('word/footnotes.xml', 'footnote'), endnoteReference: texts('word/endnotes.xml', 'endnote') } as Record<string, Map<string | null, string>>
  const remarks = texts('word/comments.xml', 'comment')
  const talking = new Set<string>()
  // A field is an instruction, then what it currently shows.
  const fields: { code: string; showing: boolean }[] = []
  const inContents = () => fields.some((f) => /^\s*TOC\b/.test(f.code))

  const picture = (el: Element): string => {
    const id = deep(el, 'blip')[0]?.getAttribute('r:embed') ?? deep(el, 'imagedata')[0]?.getAttribute('r:id')
    const target = id ? rels.get(id) : undefined
    const file = target && files[target.startsWith('/') ? target.slice(1) : `word/${target}`]
    const type = TYPES[target?.split('.').pop()?.toLowerCase() ?? '']
    if (!file || !type) return ''
    const wide = Number(deep(el, 'extent')[0]?.getAttribute('cx')) / 9525 || parseFloat(/width:([\d.]+)pt/.exec(deep(el, 'shape')[0]?.getAttribute('style') ?? '')?.[1] ?? '') * 96 / 72
    return `<img src="data:${type};base64,${base64(file)}"${wide ? ` width="${Math.round(wide)}"` : ''}>`
  }

  function paragraph(p: Element, inherited: Run = {}): { html: string; list?: { id: string; level: number; left: number }; style: string } {
    const pr = kid(p, 'pPr')
    const styleId = at(kid(pr, 'pStyle')) ?? normal
    const style = styled(styleId)
    const para: Para = { ...base.para, ...style.para, ...readPara(pr) }
    const under: Run = { ...base.run, ...inherited, ...style.run }
    const heading = style.heading || (para.level && para.level <= 4 ? para.level : 0)
    const pieces: string[] = ['']
    const after: string[] = []
    const add = (html: string) => { pieces[pieces.length - 1] += html }
    const block = (html: string) => { if (html) pieces.push(`!${html}`, '') }

    const write = (text: string, run: Run, wrap: { link?: string; change?: string }) => {
      if (!text || run.hidden) return
      let html = spaced(run.caps ? text.toUpperCase() : text)
      const css: string[] = []
      if (run.font && run.font !== 'Calibri') css.push(`font-family:'${run.font.replace(/['";<>]/g, '')}'`)
      if (run.size && run.size !== HEADING_SIZE[heading]) css.push(`font-size:${run.size}pt`)
      if (run.color && !['#000000', '#1b1b1b'].includes(run.color) && !(wrap.link && /^#0(563c1|b57c2|000ff)$/.test(run.color))) css.push(`color:${run.color}`)
      if (css.length) html = `<span style="${css.join(';')}">${html}</span>`
      if (run.mark) html = `<mark data-color="${run.mark}" style="background-color:${run.mark}">${html}</mark>`
      if (run.b && !heading) html = `<strong>${html}</strong>`
      if (run.i) html = `<em>${html}</em>`
      if (run.u && !wrap.link) html = `<u>${html}</u>`
      if (run.strike) html = `<s>${html}</s>`
      if (run.script) html = `<${run.script}>${html}</${run.script}>`
      if (wrap.link) html = `<a href="${safe(wrap.link)}">${html}</a>`
      const said = [...talking].map((id) => remarks.get(id)).filter(Boolean).join('\n')
      if (said) html = `<span data-comment="${safe(said)}">${html}</span>`
      add(wrap.change ? wrap.change.replace('|', () => html) : html)
    }

    const read = (el: Element, wrap: { link?: string; change?: string }) => {
      for (const c of el.children) {
        switch (c.localName) {
          case 'r': {
            const rpr = kid(c, 'rPr')
            const run: Run = { ...under, ...styled(at(kid(rpr, 'rStyle')) ?? '').run, ...readRun(rpr) }
            const code = fields.at(-1)
            const link = wrap.link ?? (code?.showing ? /HYPERLINK\s+"([^"]+)"/.exec(code.code)?.[1] : undefined)
            const how = { ...wrap, link }
            for (const t of c.children) {
              const field = fields.at(-1)
              if (t.localName === 'fldChar') {
                const type = at(t, 'fldCharType')
                if (type === 'begin') fields.push({ code: '', showing: false })
                else if (type === 'separate' && field) { field.showing = true; if (/^\s*TOC\b/.test(field.code)) block('<div data-contents></div>') }
                else if (type === 'end') fields.pop()
              } else if (t.localName === 'instrText') { if (field) field.code += t.textContent }
              else if ((field && !field.showing) || inContents()) continue
              else if (t.localName === 't' || t.localName === 'delText') write(t.textContent ?? '', run, how)
              else if (t.localName === 'tab') write('\t', run, how)
              else if (t.localName === 'noBreakHyphen') write('\u2011', run, how)
              else if (t.localName === 'sym') write('•', { ...run, font: undefined }, how)
              else if (t.localName === 'br' || t.localName === 'cr') { if (at(t, 'type') === 'page') block('<div data-page-break></div>'); else add('<br>') }
              else if (t.localName in notes) { const text = notes[t.localName].get(at(t, 'id')); if (text) add(`<sup data-footnote="${safe(text)}"></sup>`) }
              else if (['drawing', 'pict', 'object', 'AlternateContent'].includes(t.localName)) {
                const source = t.localName === 'AlternateContent' ? (kid(t, 'Choice') ?? t) : t
                block(picture(source))
                const box = deep(source, 'txbxContent')[0]
                if (box) after.push(blocks(box))
              }
            }
            break
          }
          case 'hyperlink': { const url = rels.get(c.getAttribute('r:id') ?? ''); read(c, { ...wrap, link: url && /^(https?|mailto|tel):/i.test(url) ? url : undefined }); break }
          case 'ins': case 'moveTo': case 'del': case 'moveFrom': {
            const tag = c.localName === 'ins' || c.localName === 'moveTo' ? 'ins' : 'del'
            read(c, { ...wrap, change: `<${tag} data-author="${safe(at(c, 'author') ?? '')}" data-date="${safe(at(c, 'date') ?? '')}">|</${tag}>` })
            break
          }
          case 'commentRangeStart': talking.add(at(c, 'id') ?? ''); break
          case 'commentRangeEnd': talking.delete(at(c, 'id') ?? ''); break
          case 'sdt': read(kid(c, 'sdtContent') ?? c, wrap); break
          case 'smartTag': case 'fldSimple': case 'customXml': read(c, wrap); break
          case 'oMath': case 'oMathPara': write(deep(c, 't').map((t) => t.textContent).join(''), { ...under, i: true }, wrap); break
        }
      }
    }
    const quiet = inContents()
    read(p, {})

    const listed = para.numId && para.numId !== '0' && lists.get(para.numId)?.length ? { id: para.numId, level: Math.min(para.ilvl ?? 0, 8), left: para.left ?? 0 } : undefined
    const css: string[] = []
    const align = { center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify' }[para.align ?? '']
    if (align) css.push(`text-align:${align}`)
    const line = Math.round(((para.line ?? 240) / 240) * 120) / 100
    if (Math.abs(line - 1.5) > 0.03) css.push(`line-height:${line}`)
    if (!listed && !para.quote) {
      css.push(`margin-top:${(para.before ?? 0) / 20}pt`, `margin-bottom:${(para.after ?? 0) / 20}pt`)
      if (para.left) css.push(`margin-left:${Math.round(para.left * 100) / 100}in`)
      if (para.first) css.push(`text-indent:${Math.round(para.first * 100) / 100}in`)
    }
    const tag = heading ? `h${heading}` : 'p'
    const filled = pieces.filter((x) => x)
    const only = filled.length > 0 && filled.every((x) => x.startsWith('!'))
    let html = pieces.map((x, i) => (x.startsWith('!') ? x.slice(1) : x || (!only && i === 0 && !quiet && filled.length === 0) ? `<${tag} style="${css.join(';')}">${x}</${tag}>` : '')).join('') + after.join('')
    if (para.rule && !filled.length) html = '<hr>'
    if (para.quote && filled.length) html = `<blockquote>${html}</blockquote>`
    if (para.breakBefore) html = `<div data-page-break></div>${html}`
    const section = kid(pr, 'sectPr')
    if (section && at(kid(section, 'type')) !== 'continuous') html += '<div data-page-break></div>'
    return { html, list: listed, style: para.tight ? styleId : '' }
  }

  function table(el: Element): string {
    const pr = kid(el, 'tblPr')
    const look = raw.get(at(kid(pr, 'tblStyle')) ?? '')
    const which = kid(pr, 'tblLook')
    const first = !!look?.row && (at(which, 'firstRow') ?? ((parseInt(at(which) ?? '0', 16) & 0x20) ? '1' : '0')) === '1'
    const widths = kids(kid(el, 'tblGrid'), 'gridCol').map((g) => Math.round((num(g, 'w') ?? 0) / 15))
    const rows = kids(el, 'tr').map((r) => {
      let col = 0
      return { head: flag(kid(kid(r, 'trPr'), 'tblHeader')), cells: kids(r).flatMap((c) => (c.localName === 'sdt' ? kids(kid(c, 'sdtContent'), 'tc') : c.localName === 'tc' ? [c] : [])).map((c) => {
        const cp = kid(c, 'tcPr')
        const merge = kid(cp, 'vMerge')
        const span = num(kid(cp, 'gridSpan')) ?? 1
        const fill = at(kid(cp, 'shd'), 'fill')
        const cell = { el: c, col, span, down: merge ? (at(merge) === 'restart' ? 'start' : 'more') : '', fill: fill && fill !== 'auto' ? `#${fill.toLowerCase()}` : '' }
        col += span
        return cell
      }) }
    })
    return `<table><tbody>${rows.map((row, r) => `<tr>${row.cells.map((c) => {
      if (c.down === 'more') return ''
      let tall = 1
      if (c.down) while (rows[r + tall]?.cells.some((x) => x.col === c.col && x.down === 'more')) tall++
      const top = first && r === 0
      const fill = c.fill || (top ? look!.row!.fill : r % 2 === (first ? 1 : 0) ? look?.band : '') || ''
      const wide = widths.slice(c.col, c.col + c.span)
      const tag = row.head || top ? 'th' : 'td'
      return `<${tag}${c.span > 1 ? ` colspan="${c.span}"` : ''}${tall > 1 ? ` rowspan="${tall}"` : ''}${wide.length === c.span && wide.every((w) => w > 0) ? ` colwidth="${wide.join(',')}"` : ''}${fill ? ` style="background-color:${fill}"` : ''}>${blocks(c.el, top ? look!.row!.run : {}) || '<p></p>'}</${tag}>`
    }).join('')}</tr>`).join('')}</tbody></table>`
  }

  function blocks(parent: Element, inherited: Run = {}): string {
    const out: string[] = []
    const open: { tag: string; id: string; level: number; left: number }[] = []
    let before = ''
    const close = (to = 0) => { while (open.length > to) out.push(`</li></${open.pop()!.tag}>`) }
    const visit = (el: Element) => {
      for (const c of el.children) {
        if (c.localName === 'p') {
          const made = paragraph(c, inherited)
          if (made.style && made.style === before && !made.list) made.html = made.html.replace(/margin-top:[\d.]+pt/, 'margin-top:0pt')
          before = made.style
          if (!made.list) { close(); out.push(made.html); continue }
          const { id, level, left } = made.list
          // "List Bullet 2" is a list of its own that only looks nested, by being set further in.
          const inner = (o: (typeof open)[number]) => o.id !== id && left > 0 && left > o.left + 0.05
          while (open.length && !inner(open.at(-1)!) && (open.at(-1)!.level > level || (open.at(-1)!.level === level && open.at(-1)!.id !== id))) close(open.length - 1)
          const { format, start } = lists.get(id)![level] ?? { format: 'bullet', start: 1 }
          const tag = format === 'bullet' || format === 'none' ? 'ul' : 'ol'
          const count = (counts.get(`${id}:${level}`) ?? start - 1) + 1
          counts.set(`${id}:${level}`, count)
          for (let deeper = level + 1; deeper < 9; deeper++) counts.delete(`${id}:${deeper}`)
          if (open.at(-1)?.level === level && open.at(-1)!.id === id) out.push('</li><li>')
          else { out.push(`<${tag}${tag === 'ol' && count > 1 ? ` start="${count}"` : ''}><li>`); open.push({ tag, id, level, left }) }
          out.push(made.html)
        } else if (c.localName === 'tbl') { close(); before = ''; out.push(table(c)) }
        else if (c.localName === 'sdt') {
          if (/table of contents/i.test(at(deep(kid(c, 'sdtPr'), 'docPartGallery')[0]) ?? '')) { close(); const heading = kids(kid(c, 'sdtContent'), 'p')[0]; if (heading && !deep(heading, 'fldChar').length) out.push(paragraph(heading).html); out.push('<div data-contents></div>') } else visit(kid(c, 'sdtContent') ?? c)
        } else if (['ins', 'moveTo', 'customXml'].includes(c.localName)) visit(c)
      }
    }
    visit(parent)
    close()
    return out.join('')
  }

  // The last section says how the page is set up.
  const setup: Setup = { ...SETUP }
  const section = kids(body, 'sectPr').at(-1)
  const page = kid(section, 'pgSz')
  if (page) {
    const [w, h] = [(num(page, 'w') ?? 12240) / 1440, (num(page, 'h') ?? 15840) / 1440]
    setup.landscape = w > h
    const [short, long] = [Math.min(w, h), Math.max(w, h)]
    setup.size = (Object.keys(SIZES) as Setup['size'][]).reduce((best, s) => (Math.hypot(SIZES[s][0] - short, SIZES[s][1] - long) < Math.hypot(SIZES[best][0] - short, SIZES[best][1] - long) ? s : best))
  }
  const margin = num(kid(section, 'pgMar'), 'left')
  if (margin !== undefined) setup.margin = Math.min(2, Math.max(0.4, Math.round((margin / 1440) * 100) / 100))
  setup.skipFirst = !!flag(kid(section, 'titlePg'))
  const strip = (kind: string) => {
    const ref = kids(section, kind).find((r) => (at(r, 'type') ?? 'default') === 'default')
    const doc = ref && xml(`word/${rels.get(ref.getAttribute('r:id') ?? '')}`)
    if (!doc) return { text: '', number: false, total: false, side: 'left' }
    const codes = [...deep(doc, 'instrText').map((i) => i.textContent ?? ''), ...deep(doc, 'fldSimple').map((f) => at(f, 'instr') ?? '')]
    let depth = 0
    let text = ''
    let [tabs, numberAt] = [0, 0]
    for (const e of doc.documentElement.getElementsByTagName('*')) {
      if (e.localName === 'fldChar') { depth += at(e, 'fldCharType') === 'begin' ? 1 : at(e, 'fldCharType') === 'end' ? -1 : 0; if (/begin/.test(at(e, 'fldCharType') ?? '')) numberAt = tabs }
      else if (e.localName === 't' && !depth && !e.closest('fldSimple')) text += e.textContent
      else if (e.localName === 'tab' && e.parentElement?.localName === 'r') { tabs++; text += ' ' }
    }
    const number = codes.some((c) => /\bPAGE\b/.test(c))
    const total = codes.some((c) => /NUMPAGES/.test(c))
    const jc = at(deep(doc, 'jc')[0])
    return { text: (total ? text.replace(/\b(page|of)\b/gi, '') : number ? text.replace(/\bpage\b/i, '') : text).replace(/\s+/g, ' ').trim(), number, total, side: jc === 'center' || numberAt === 1 ? 'center' : jc === 'right' || jc === 'end' || numberAt > 1 ? 'right' : 'left' }
  }
  const [top, bottom] = [strip('headerReference'), strip('footerReference')]
  setup.header = top.text
  setup.footer = bottom.text
  if (bottom.number || top.number) { setup.numbers = (bottom.number ? bottom.side : 'right') as Setup['numbers']; setup.total = bottom.total || top.total }

  return { html: blocks(body), setup }
}
