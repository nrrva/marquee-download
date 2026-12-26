import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import type { PDFDocument as Pdf } from 'pdf-lib'
import type { PickedFile } from '@shared/types'

/** Something put on top of a page. Positions are in points from the page's top left, as it looked when opened. */
export type Mark =
  | { id: string; kind: 'text'; x: number; y: number; w: number; h: number; text: string; size: number; color: string; font: 'Helvetica' | 'Times' | 'Courier'; bold: boolean }
  | { id: string; kind: 'image'; x: number; y: number; w: number; h: number; src: string }
  | { id: string; kind: 'highlight' | 'cover' | 'redact' | 'box'; x: number; y: number; w: number; h: number; color: string }
  | { id: string; kind: 'ink'; x: number; y: number; w: number; h: number; points: [number, number][][]; color: string; width: number }

export interface Source { id: string; name: string; bytes: Uint8Array; doc: PDFDocumentProxy; locked: boolean; values: Record<string, string | boolean> }
export interface PdfPage { id: string; source: string; index: number; turn: number; marks: Mark[]; w: number; h: number }
export interface Field { name: string; kind: 'text' | 'check' | 'radio' | 'choice'; value: string; on: string; options: { value: string; label: string }[]; lines: boolean; x: number; y: number; w: number; h: number }

const pdfjs = async () => {
  const [pdf, { default: worker }] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
  pdf.GlobalWorkerOptions.workerSrc = worker
  return pdf
}
export class NeedsPassword extends Error {}

export async function openPdf(file: PickedFile, password?: string): Promise<{ source: Source; pages: PdfPage[] }> {
  const { getDocument } = await pdfjs()
  const doc = await getDocument({ data: file.data.slice(), password }).promise.catch((e: Error) => {
    if (e.name === 'PasswordException') throw new NeedsPassword(password ? 'That password didn’t work.' : 'This PDF is locked.')
    throw new Error(`${file.name} couldn’t be opened. It may be damaged.`)
  })
  const { PDFDocument } = await import('pdf-lib')
  // Files with any protection can't be edited in place, so their pages are redrawn when saved.
  const locked = await PDFDocument.load(file.data).then(() => false, () => true)
  const source: Source = { id: crypto.randomUUID(), name: file.name, bytes: file.data, doc, locked, values: {} }
  const pages: PdfPage[] = []
  for (let index = 0; index < doc.numPages; index++) {
    const { width, height } = (await doc.getPage(index + 1)).getViewport({ scale: 1 })
    pages.push({ id: crypto.randomUUID(), source: source.id, index, turn: 0, marks: [], w: width, h: height })
  }
  return { source, pages }
}

/** Draws a page as it was opened, before any turning or marks. */
export async function drawPage(source: Source, index: number, scale: number, forms = false): Promise<HTMLCanvasElement> {
  const page: PDFPageProxy = await source.doc.getPage(index + 1)
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(viewport.width))
  canvas.height = Math.max(1, Math.round(viewport.height))
  // 1 draws form boxes as part of the page, 2 leaves them out for the boxes on top.
  await page.render({ canvas, viewport, annotationMode: forms ? 2 : 1 }).promise
  return canvas
}

export async function fieldsOf(source: Source, index: number): Promise<Field[]> {
  const page = await source.doc.getPage(index + 1)
  const viewport = page.getViewport({ scale: 1 })
  return ((await page.getAnnotations()) as any[]).filter((a) => a.subtype === 'Widget' && a.fieldName && !a.readOnly && !a.hidden && !a.pushButton && ['Tx', 'Btn', 'Ch'].includes(a.fieldType)).map((a): Field => {
    const [[x1, y1], [x2, y2]] = [viewport.convertToViewportPoint(a.rect[0], a.rect[1]), viewport.convertToViewportPoint(a.rect[2], a.rect[3])] as [number, number][]
    const value = Array.isArray(a.fieldValue) ? a.fieldValue[0] ?? '' : a.fieldValue ?? ''
    return {
      name: a.fieldName, kind: a.fieldType === 'Tx' ? 'text' : a.fieldType === 'Ch' ? 'choice' : a.radioButton ? 'radio' : 'check', value: String(value), on: a.buttonValue ?? a.exportValue ?? 'Yes',
      options: (a.options ?? []).map((o: any) => ({ value: o.exportValue, label: o.displayValue })), lines: !!a.multiLine, x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1)
    }
  })
}

export const LEADING = 1.2
const FACE = { Helvetica: 'Arial, Helvetica, sans-serif', Times: '"Times New Roman", Times, serif', Courier: '"Courier New", Courier, monospace' }
export const fontOf = (m: Extract<Mark, { kind: 'text' }>) => `${m.bold ? 'bold ' : ''}${m.size}px ${FACE[m.font]}`

/** Breaks text to fit its box, the same way on screen and in the file. */
export function wrap(text: string, width: number, measure: (s: string) => number): string[] {
  return text.split('\n').flatMap((paragraph) => {
    const lines: string[] = []
    let line = ''
    for (const word of paragraph.split(/(?<=\s)/)) {
      if (line && measure((line + word).trimEnd()) > width) { lines.push(line.trimEnd()); line = '' }
      line += word
    }
    return [...lines, line]
  })
}

const picture = async (src: string) => { const image = new Image(); image.src = src; await image.decode(); return image }

/** Marks as pixels, for whatever can't be written as real text or shapes. */
async function paint(marks: Mark[], w: number, h: number, scale: number, over?: HTMLCanvasElement): Promise<HTMLCanvasElement> {
  const canvas = over ?? Object.assign(document.createElement('canvas'), { width: Math.round(w * scale), height: Math.round(h * scale) })
  const c = canvas.getContext('2d')!
  c.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0)
  for (const m of marks) {
    c.globalCompositeOperation = 'source-over'
    if (m.kind === 'text') {
      c.font = fontOf(m)
      c.fillStyle = m.color
      c.textBaseline = 'alphabetic'
      wrap(m.text, m.w, (s) => c.measureText(s).width).forEach((line, i) => c.fillText(line, m.x, m.y + m.size * (0.93 + i * LEADING)))
    } else if (m.kind === 'image') c.drawImage(await picture(m.src), m.x, m.y, m.w, m.h)
    else if (m.kind === 'ink') {
      c.strokeStyle = m.color; c.lineWidth = m.width; c.lineCap = c.lineJoin = 'round'
      for (const stroke of m.points) { c.beginPath(); stroke.forEach(([x, y], i) => (i ? c.lineTo(m.x + x, m.y + y) : c.moveTo(m.x + x, m.y + y))); if (stroke.length === 1) c.lineTo(m.x + stroke[0][0] + 0.01, m.y + stroke[0][1]); c.stroke() }
    } else if (m.kind === 'box') { c.strokeStyle = m.color; c.lineWidth = 1.5; c.strokeRect(m.x, m.y, m.w, m.h) } else {
      if (m.kind === 'highlight') c.globalCompositeOperation = 'multiply'
      c.fillStyle = m.kind === 'redact' ? '#000' : m.color
      c.fillRect(m.x, m.y, m.w, m.h)
    }
  }
  c.setTransform(1, 0, 0, 1, 0, 0)
  return canvas
}

const bytesOf = (canvas: HTMLCanvasElement, type: string, quality?: number) => new Promise<Uint8Array>((ok, no) => canvas.toBlob((b) => (b ? b.arrayBuffer().then((a) => ok(new Uint8Array(a))) : no(new Error('A page is too big to save.'))), type, quality))
const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]

export interface SaveOptions { numbers: 'none' | 'left' | 'center' | 'right'; from: number; stamp: string; flatten: boolean; smaller: 'no' | 'some' | 'most' }
export const PLAIN: SaveOptions = { numbers: 'none', from: 1, stamp: '', flatten: false, smaller: 'no' }

export async function buildPdf(sources: Source[], pages: PdfPage[], options: SaveOptions = PLAIN, progress: (n: number) => void = () => {}): Promise<Uint8Array> {
  const lib = await import('pdf-lib')
  const { PDFDocument, StandardFonts, rgb, degrees, BlendMode, PDFName, concatTransformationMatrix, pushGraphicsState, popGraphicsState } = lib
  const used = sources.filter((s) => pages.some((p) => p.source === s.id))
  const loaded = new Map<string, Pdf>()
  // Untouched order in a single file is edited in place, which keeps its bookmarks, links and form.
  const [only] = used
  const whole = used.length === 1 && !only.locked && pages.length === only.doc.numPages && pages.every((p, i) => p.index === i) && !pages.some((p) => p.marks.some((m) => m.kind === 'redact'))
  for (const s of used) {
    if (s.locked) continue
    const doc = await PDFDocument.load(s.bytes)
    if (doc.catalog.has(PDFName.of('AcroForm'))) {
      const form = doc.getForm()
      let odd = false
      for (const [name, value] of Object.entries(s.values)) {
        const field = form.getFieldMaybe(name)
        try {
          if (field instanceof lib.PDFTextField) field.setText(String(value))
          else if (field instanceof lib.PDFCheckBox) value ? field.check() : field.uncheck()
          else if (field instanceof lib.PDFRadioGroup) field.select(String(value))
          else if (field instanceof lib.PDFDropdown || field instanceof lib.PDFOptionList) value ? field.select(String(value)) : field.clear()
        } catch { odd = true }
      }
      if (!whole || options.flatten) { try { form.updateFieldAppearances(); form.flatten() } catch { odd = true } }
      if (odd) try { form.deleteXFA() } catch { /* Most forms don't have one. */ }
    }
    loaded.set(s.id, doc)
  }
  const out = whole ? loaded.get(only.id)! : await PDFDocument.create()
  const fonts = new Map<string, Awaited<ReturnType<typeof out.embedFont>>>()
  const fontFor = async (name: 'Helvetica' | 'Times' | 'Courier', bold: boolean) => {
    const key = { Helvetica: bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica, Times: bold ? StandardFonts.TimesRomanBold : StandardFonts.TimesRoman, Courier: bold ? StandardFonts.CourierBold : StandardFonts.Courier }[name]
    if (!fonts.has(key)) fonts.set(key, await out.embedFont(key))
    return fonts.get(key)!
  }
  for (const [n, p] of pages.entries()) {
    progress(n / pages.length)
    const source = sources.find((s) => s.id === p.source)!
    // What's under a black box has to be gone, not hidden, so that page becomes a picture.
    const redraw = source.locked || p.marks.some((m) => m.kind === 'redact')
    let page
    if (redraw) {
      const canvas = await drawFilled(source, p.index, 200 / 72, loaded.get(source.id))
      await paint(p.marks, p.w, p.h, 200 / 72, canvas)
      page = out.addPage([p.w, p.h])
      page.drawImage(await out.embedJpg(await bytesOf(canvas, 'image/jpeg', 0.88)), { x: 0, y: 0, width: p.w, height: p.h })
      page.setRotation(degrees(p.turn))
    } else {
      if (whole) page = out.getPage(n)
      else { [page] = await out.copyPages(loaded.get(source.id)!, [p.index]); out.addPage(page) }
      if (p.marks.length) {
        // From "points from the top left as seen" back to the page's own coordinates.
        const [a, b, c, d, e, f] = (await source.doc.getPage(p.index + 1)).getViewport({ scale: 1 }).transform
        const det = a * d - b * c
        const back = [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det] as const
        page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...back), concatTransformationMatrix(1, 0, 0, -1, 0, p.h))
        for (const m of p.marks) {
          if (m.kind === 'highlight' || m.kind === 'cover') { const [r, g, bl] = rgbOf(m.color); page.drawRectangle({ x: m.x, y: p.h - m.y - m.h, width: m.w, height: m.h, color: rgb(r, g, bl), ...(m.kind === 'highlight' ? { blendMode: BlendMode.Multiply } : {}) }); continue }
          if (m.kind === 'text') {
            const font = await fontFor(m.font, m.bold)
            try {
              const lines = wrap(m.text, m.w, (s) => font.widthOfTextAtSize(s, m.size))
              lines.forEach((l) => font.encodeText(l))
              const [r, g, bl] = rgbOf(m.color)
              lines.forEach((l, i) => page!.drawText(l, { x: m.x, y: p.h - (m.y + m.size * (0.93 + i * LEADING)), size: m.size, font, color: rgb(r, g, bl) }))
              continue
            } catch { /* Letters the built-in fonts don't have are drawn as a picture below. */ }
          }
          const box = { x: m.x - 3, y: m.y - 3, w: m.w + 6, h: (m.kind === 'text' ? Math.max(m.h, m.text.split('\n').length * m.size * LEADING * 3) : m.h) + 6 }
          const image = await out.embedPng(await bytesOf(await paint([{ ...m, x: m.x - box.x, y: m.y - box.y }], box.w, box.h, 4), 'image/png'))
          page.drawImage(image, { x: box.x, y: p.h - box.y - box.h, width: box.w, height: box.h })
        }
        page.pushOperators(popGraphicsState())
      }
      if (p.turn) page.setRotation(degrees((page.getRotation().angle + p.turn) % 360))
    }
    if (options.numbers !== 'none' || options.stamp) await furnish(page, n)
  }

  /** Page numbers and a watermark, upright however the page is turned. */
  async function furnish(page: ReturnType<typeof out.getPage>, n: number) {
    const { x: x0, y: y0, width, height } = page.getCropBox()
    const angle = ((page.getRotation().angle % 360) + 360) % 360
    const [w, h] = angle % 180 ? [height, width] : [width, height]
    const m = { 0: [1, 0, 0, 1, x0, y0], 90: [0, 1, -1, 0, x0 + width, y0], 180: [-1, 0, 0, -1, x0 + width, y0 + height], 270: [0, -1, 1, 0, x0, y0 + height] }[angle] ?? [1, 0, 0, 1, x0, y0]
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...(m as [number, number, number, number, number, number])))
    const font = await fontFor('Helvetica', false)
    if (options.numbers !== 'none') {
      const text = String(n + options.from)
      const wide = font.widthOfTextAtSize(text, 10)
      page.drawText(text, { x: { left: 36, center: (w - wide) / 2, right: w - 36 - wide }[options.numbers as 'left'], y: 24, size: 10, font, color: rgb(0.2, 0.2, 0.2) })
    }
    if (options.stamp) {
      const bold = await fontFor('Helvetica', true)
      const text = options.stamp.replace(/[^\x20-\x7e\xa0-\xff]/g, '')
      const size = Math.min(110, (Math.hypot(w, h) * 0.62) / Math.max(1, bold.widthOfTextAtSize(text, 1)))
      const turn = Math.atan2(h, w)
      const wide = bold.widthOfTextAtSize(text, size)
      page.drawText(text, { x: w / 2 - (Math.cos(turn) * wide) / 2 + Math.sin(turn) * size * 0.35, y: h / 2 - (Math.sin(turn) * wide) / 2 - Math.cos(turn) * size * 0.35, size, font: bold, color: rgb(0.5, 0.5, 0.5), opacity: 0.22, rotate: degrees((turn * 180) / Math.PI) })
    }
    page.pushOperators(popGraphicsState())
  }

  if (options.smaller !== 'no') await shrinkImages(out, options.smaller === 'most' ? { long: 1000, quality: 0.5 } : { long: 1700, quality: 0.72 }, lib)
  out.setProducer('Marquee')
  progress(1)
  return out.save({ useObjectStreams: options.smaller !== 'no' })
}

/** A page with whatever was typed into its form. */
async function drawFilled(source: Source, index: number, scale: number, filled?: { save: () => Promise<Uint8Array> }): Promise<HTMLCanvasElement> {
  if (!filled || !Object.keys(source.values).length) return drawPage(source, index, scale)
  const { getDocument } = await pdfjs()
  const doc = await getDocument({ data: await filled.save() }).promise
  try { return await drawPage({ ...source, doc }, index, scale) } finally { void doc.loadingTask.destroy() }
}

/** Photos are what make PDFs big. Text and drawings are left exactly as they are. */
async function shrinkImages(doc: any, { long, quality }: { long: number; quality: number }, { PDFRawStream, PDFName, PDFNumber }: typeof import('pdf-lib')): Promise<void> {
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue
    const { dict } = object
    const is = (key: string, value: string) => dict.lookup(PDFName.of(key))?.toString() === value
    const filter = dict.lookup(PDFName.of('Filter'))?.toString().replace(/[[\]\s]/g, '')
    if (!is('Subtype', '/Image') || filter !== '/DCTDecode' || dict.has(PDFName.of('Decode'))) continue
    const space = dict.lookup(PDFName.of('ColorSpace'))?.toString() ?? ''
    if (/CMYK|Separation|DeviceN|Lab/.test(space)) continue
    try {
      const contents: Uint8Array = object.contents
      const bitmap = await createImageBitmap(new Blob([contents as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }))
      const scale = Math.min(1, long / Math.max(bitmap.width, bitmap.height))
      const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) })
      const c = canvas.getContext('2d')!
      c.imageSmoothingQuality = 'high'
      c.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const data = await bytesOf(canvas, 'image/jpeg', quality)
      if (data.length > contents.length * 0.9) continue
      const next = dict.clone(doc.context)
      next.set(PDFName.of('Width'), PDFNumber.of(canvas.width))
      next.set(PDFName.of('Height'), PDFNumber.of(canvas.height))
      next.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'))
      next.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8))
      next.set(PDFName.of('Length'), PDFNumber.of(data.length))
      doc.context.assign(ref, PDFRawStream.of(next, data))
    } catch { /* An unusual picture stays as it was. */ }
  }
}

export async function textOf(sources: Source[], pages: PdfPage[]): Promise<string> {
  let text = ''
  for (const p of pages) {
    const page = await sources.find((s) => s.id === p.source)!.doc.getPage(p.index + 1)
    for (const item of (await page.getTextContent()).items) if ('str' in item) text += item.str + (item.hasEOL ? ' ' : '')
    text += '\n\n'
  }
  // Words split across lines are joined again.
  return text.replace(/(\w)- (\w)/g, '$1$2').replace(/[ \t]+/g, ' ')
}
