import type { JSONContent } from '@tiptap/core'
import {
  AlignmentType, BorderStyle, CommentRangeEnd, CommentRangeStart, CommentReference, DeletedTextRun, Document, ExternalHyperlink, Footer, FootnoteReferenceRun, Header, HeadingLevel, ImageRun, InsertedTextRun, LevelFormat, Packer, PageBreak, PageNumber, PageOrientation, Paragraph, ShadingType,
  Tab, Table, TableCell, TableOfContents, TableRow, TabStopType, TextRun, WidthType, type FileChild, type IRunOptions, type IParagraphOptions, type ParagraphChild
} from 'docx'
import { SETUP, SIZES, type Setup } from './page'

const ALIGN: Record<string, (typeof AlignmentType)[keyof typeof AlignmentType]> = {
  left: AlignmentType.LEFT, center: AlignmentType.CENTER, right: AlignmentType.RIGHT, justify: AlignmentType.JUSTIFIED
}
const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4]

/** Any CSS color as the six hex digits Word wants. */
export function hex(color?: string | null): string | undefined {
  if (!color) return undefined
  const short = /^#([\da-f])([\da-f])([\da-f])$/i.exec(color)
  if (short) return short.slice(1).map((c) => c + c).join('')
  if (/^#[\da-f]{6}$/i.test(color)) return color.slice(1)
  const rgb = /^rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/.exec(color)
  return rgb ? rgb.slice(1).map((n) => Number(n).toString(16).padStart(2, '0')).join('') : undefined
}

/** Word counts text size in half points. */
export function halfPoints(size?: string | null): number | undefined {
  const match = /^([\d.]+)(pt|px)$/.exec(size ?? '')
  return match ? Math.round(Number(match[1]) * (match[2] === 'px' ? 0.75 : 1) * 2) : undefined
}

async function image(node: JSONContent): Promise<ImageRun | null> {
  try {
    const picture = new Image()
    picture.src = node.attrs!.src
    await picture.decode()
    const width = Math.min(Number(node.attrs!.width) || picture.naturalWidth, widest)
    const canvas = document.createElement('canvas')
    canvas.width = picture.naturalWidth
    canvas.height = picture.naturalHeight
    canvas.getContext('2d')!.drawImage(picture, 0, 0)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    return new ImageRun({ type: 'png', data: await blob!.arrayBuffer(), transformation: { width, height: Math.round((width * picture.naturalHeight) / picture.naturalWidth) } })
  } catch {
    return null
  }
}

let notes: string[] = []
let comments: string[] = []
let widest = 624
let edits = 0

async function inline(nodes: JSONContent[] = []): Promise<ParagraphChild[]> {
  const out: ParagraphChild[] = []
  for (const node of nodes) {
    if (node.type === 'hardBreak') out.push(new TextRun({ break: 1 }))
    else if (node.type === 'footnote') { notes.push(node.attrs?.text ?? ''); out.push(new FootnoteReferenceRun(notes.length)) }
    else if (node.type === 'image') {
      const run = await image(node)
      if (run) out.push(run)
    } else if (node.type === 'text') {
      const mark = (type: string) => node.marks?.find((m) => m.type === type)
      const style = mark('textStyle')?.attrs ?? {}
      const highlight = hex(mark('highlight')?.attrs?.color ?? style.backgroundColor) ?? (mark('highlight') ? 'ffff00' : undefined)
      const link = mark('link')
      const look: IRunOptions = {
        text: node.text, bold: !!mark('bold'), italics: !!mark('italic'), strike: !!mark('strike'), subScript: !!mark('subscript') || undefined, superScript: !!mark('superscript') || undefined,
        underline: mark('underline') || link ? {} : undefined, color: hex(style.color) ?? (link ? '0b57c2' : undefined),
        size: halfPoints(style.fontSize), font: mark('code') ? 'Consolas' : style.fontFamily?.split(',')[0].replace(/["']/g, ''),
        shading: highlight ? { type: ShadingType.CLEAR, fill: highlight, color: 'auto' } : undefined
      }
      const [added, gone] = [mark('insertion'), mark('deletion')]
      const by = (gone ?? added)?.attrs
      const who = by && { id: ++edits, author: by.author || 'Someone', date: by.date || new Date().toISOString() }
      const run = who ? (gone ? new DeletedTextRun({ ...look, ...who, text: node.text ?? '' }) : new InsertedTextRun({ ...look, ...who })) : new TextRun(look)
      const said = mark('comment')?.attrs?.text as string | undefined
      if (said) {
        const id = comments.push(said) - 1
        out.push(new CommentRangeStart(id), run, new CommentRangeEnd(id), new TextRun({ children: [new CommentReference(id)] }))
      } else out.push(link?.attrs?.href ? new ExternalHyperlink({ link: link.attrs.href, children: [run] }) : run)
    }
  }
  return out
}

let lists = 0

/** "0.5in" or "12pt" as twentieths of a point, Word's unit. */
const twips = (size?: string | null) => { const m = /^(-?[\d.]+)(in|pt|px)$/.exec(size ?? ''); return m ? Math.round(Number(m[1]) * { in: 1440, pt: 20, px: 15 }[m[2] as 'in']) : undefined }
const shape = (a: JSONContent['attrs'], extra: IParagraphOptions): IParagraphOptions => ({
  ...(a?.lineHeight || a?.spaceAfter || a?.spaceBefore ? { spacing: { line: a.lineHeight ? Math.round(Number(a.lineHeight) * 200) : undefined, before: twips(a.spaceBefore), after: twips(a.spaceAfter) } } : {}),
  ...(a?.indent || a?.firstLine ? { indent: { ...(extra.indent as object), left: twips(a.indent), firstLine: twips(a.firstLine) } } : {})
})

async function blocks(nodes: JSONContent[] = [], extra: IParagraphOptions = {}, depth = 0): Promise<FileChild[]> {
  const out: FileChild[] = []
  for (const node of nodes) {
    const alignment = ALIGN[node.attrs?.textAlign]
    switch (node.type) {
      case 'paragraph':
        out.push(new Paragraph({ ...extra, ...shape(node.attrs, extra), alignment, children: await inline(node.content) }))
        break
      case 'heading':
        out.push(new Paragraph({ ...extra, ...shape(node.attrs, extra), alignment, heading: HEADINGS[(node.attrs?.level ?? 1) - 1], children: await inline(node.content) }))
        break
      case 'bulletList':
      case 'orderedList': {
        const instance = ++lists
        for (const item of node.content ?? []) {
          const [first, ...rest] = item.content ?? []
          out.push(...(await blocks([first], { numbering: { reference: node.type, level: Math.min(depth, 5), instance } }, depth)))
          out.push(...(await blocks(rest, { indent: { left: 360 * (depth + 2) } }, depth + 1)))
        }
        break
      }
      case 'taskList':
        for (const item of node.content ?? []) {
          const [first, ...rest] = item.content ?? []
          const box = new TextRun(item.attrs?.checked ? '☒ ' : '☐ ')
          out.push(new Paragraph({ indent: { left: 360 * depth }, children: [box, ...(await inline(first?.content))] }), ...(await blocks(rest, {}, depth + 1)))
        }
        break
      case 'blockquote':
        out.push(...(await blocks(node.content, { indent: { left: 480 }, border: { left: { style: BorderStyle.SINGLE, size: 18, color: 'C4C4C4', space: 10 } } }, depth)))
        break
      case 'codeBlock':
        for (const line of (node.content?.map((n) => n.text).join('') ?? '').split('\n')) {
          out.push(new Paragraph({ shading: { type: ShadingType.CLEAR, fill: 'F2F2F2', color: 'auto' }, children: [new TextRun({ text: line, font: 'Consolas' })] }))
        }
        break
      case 'horizontalRule':
        out.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'B8B8B8', space: 1 } }, children: [] }))
        break
      case 'pageBreak':
        out.push(new Paragraph({ children: [new PageBreak()] }))
        break
      case 'contents':
        out.push(new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-4' }))
        break
      case 'image':
        out.push(new Paragraph({ children: await inline([node]) }))
        break
      case 'table': {
        const rows: TableRow[] = []
        for (const row of node.content ?? []) {
          const cells: TableCell[] = []
          for (const cell of row.content ?? []) {
            cells.push(new TableCell({
              columnSpan: cell.attrs?.colspan ?? 1, rowSpan: cell.attrs?.rowspan ?? 1,
              shading: hex(cell.attrs?.backgroundColor) || cell.type === 'tableHeader' ? { type: ShadingType.CLEAR, fill: hex(cell.attrs?.backgroundColor) ?? 'EFEFEF', color: 'auto' } : undefined,
              children: (await blocks(cell.content)) as Paragraph[]
            }))
          }
          rows.push(new TableRow({ children: cells }))
        }
        const widths = (node.content?.[0]?.content ?? []).flatMap((c) => (c.attrs?.colwidth as number[] | null) ?? [])
        out.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows, ...(widths.length && widths.every((w) => w > 0) ? { columnWidths: widths.map((w) => w * 15) } : {}) }))
        break
      }
      default:
        out.push(...(await blocks(node.content, extra, depth)))
    }
  }
  return out
}

export async function toDocx(title: string, content: JSONContent, setup: Setup = SETUP): Promise<Blob> {
  const level = (format: 'bullet' | 'number') => [0, 1, 2, 3, 4, 5].map((n) => ({
    level: n,
    format: format === 'bullet' ? LevelFormat.BULLET : n % 2 ? LevelFormat.LOWER_LETTER : LevelFormat.DECIMAL,
    text: format === 'bullet' ? (n % 2 ? '◦' : '•') : `%${n + 1}.`,
    alignment: AlignmentType.LEFT,
    style: { paragraph: { indent: { left: 720 + 360 * n, hanging: 360 } } }
  }))
  const heading = (size: number) => ({ run: { size, bold: true, color: '1B1B1B', font: 'Calibri' }, paragraph: { spacing: { before: 240, after: 80 } } })
  const inches = SIZES[setup.size]
  const across = (setup.landscape ? inches[1] : inches[0]) - setup.margin * 2
  widest = across * 96
  notes = []
  comments = []
  const children = await blocks(content.content)
  const number = [new TextRun({ children: setup.total ? [PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES] : [PageNumber.CURRENT] })]
  const tab = new TextRun({ children: [new Tab()] })
  const said = setup.footer ? [new TextRun(setup.footer)] : []
  const line = { none: said, left: [...number, tab, tab, ...said], center: [...said, tab, ...number], right: [...said, tab, tab, ...number] }[setup.numbers]
  const empty = { default: new Paragraph({}) }
  return Packer.toBlob(new Document({
    title,
    styles: { default: { document: { run: { font: 'Calibri', size: 22 }, paragraph: { spacing: { after: 120, line: 288 } } }, heading1: heading(44), heading2: heading(32), heading3: heading(26), heading4: heading(22) } },
    features: { updateFields: JSON.stringify(content).includes('"contents"') },
    footnotes: Object.fromEntries(notes.map((text, i) => [i + 1, { children: [new Paragraph(text)] }])),
    ...(comments.length ? { comments: { children: comments.map((text, id) => ({ id, author: 'Marquee', date: new Date(), children: [new Paragraph(text)] })) } } : {}),
    numbering: { config: [{ reference: 'bulletList', levels: level('bullet') }, { reference: 'orderedList', levels: level('number') }] },
    sections: [{
      properties: { titlePage: setup.skipFirst, page: { size: { width: Math.round(inches[0] * 1440), height: Math.round(inches[1] * 1440), orientation: setup.landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT }, margin: { top: setup.margin * 1440, right: setup.margin * 1440, bottom: setup.margin * 1440, left: setup.margin * 1440 } } },
      ...(setup.header ? { headers: { default: new Header({ children: [new Paragraph(setup.header)] }), ...(setup.skipFirst ? { first: new Header({ children: [empty.default] }) } : {}) } } : {}),
      ...(line.length ? { footers: { default: new Footer({ children: [new Paragraph({ tabStops: [{ type: TabStopType.CENTER, position: across * 720 }, { type: TabStopType.RIGHT, position: across * 1440 }], children: line })] }), ...(setup.skipFirst ? { first: new Footer({ children: [new Paragraph({})] }) } : {}) } } : {}),
      children
    }]
  }))
}
