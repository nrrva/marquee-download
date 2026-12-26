import type { ConvertFile, ConvertKind, ConvertOptions } from '@shared/types'
import { toCues, toSrt, toTranscript } from '@shared/captions'
import { api } from '../api'

export interface Target { to: string; label: string }
const t = (...list: [string, string][]): Target[] => list.map(([to, label]) => ({ to, label }))
const SOUND = t(['mp3', 'MP3'], ['m4a', 'M4A'], ['wav', 'WAV'], ['flac', 'FLAC'], ['ogg', 'OGG'], ['opus', 'Opus'])
const SAID = t(['srt', 'Subtitles from speech (SRT)'], ['txt', 'Transcript of what’s said'])
export const TARGETS: Record<ConvertKind, Target[]> = {
  video: [...t(['mp4', 'MP4'], ['mkv', 'MKV'], ['mov', 'MOV'], ['webm', 'WebM'], ['avi', 'AVI'], ['gif', 'GIF']), ...SOUND.map((s) => ({ ...s, label: `${s.label} (sound only)` })), ...SAID],
  audio: [...SOUND, ...SAID],
  picture: t(['jpg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP'], ['pdf', 'PDF'], ['gif', 'GIF'], ['bmp', 'BMP'], ['tiff', 'TIFF'], ['avif', 'AVIF'], ['ico', 'ICO (icon)']),
  document: t(['pdf', 'PDF'], ['docx', 'Word'], ['txt', 'Text'], ['html', 'Web page'], ['epub', 'EPUB book']),
  pdf: t(['docx', 'Word (text only)'], ['txt', 'Text'], ['jpg', 'JPG, one per page'], ['png', 'PNG, one per page']),
  sheet: t(['xlsx', 'Excel'], ['csv', 'CSV'], ['pdf', 'PDF']),
  book: t(['pdf', 'PDF'], ['docx', 'Word'], ['txt', 'Text'], ['html', 'Web page']),
  subtitle: t(['srt', 'SRT'], ['vtt', 'VTT'], ['ass', 'ASS'])
}
const same = (a: string, b: string) => ({ jpeg: 'jpg', jfif: 'jpg', tif: 'tiff', htm: 'html', aif: 'aiff' }[a] ?? a) === b
export const targetsFor = (f: ConvertFile): Target[] => (f.kind ? TARGETS[f.kind].filter((x) => !same(f.extension, x.to)) : [])

const clean = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const bytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer())
const toBlob = (c: HTMLCanvasElement, type: string, quality: number) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('That picture is too big to convert.'))), type, quality))
const Q = { high: 0.95, medium: 0.85, small: 0.65 }

async function decode(source: Blob): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(source)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    // An SVG has no pixels of its own, so it's drawn large.
    const svg = source.type === 'image/svg+xml'
    const [w, h] = [image.naturalWidth || 1024, image.naturalHeight || 1024]
    const scale = svg ? Math.max(1, 2048 / Math.max(w, h)) : 1
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(w * scale)
    canvas.height = Math.round(h * scale)
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally { URL.revokeObjectURL(url) }
}

export async function openPicture(f: ConvertFile): Promise<HTMLCanvasElement> {
  if (f.extension === 'psd') {
    const [{ openPsd }, { render }] = await Promise.all([import('../studio/psd'), import('../studio/engine')])
    const { readPsd } = await import('ag-psd')
    const data = (await api.readConvertFile(f.id)).slice().buffer as ArrayBuffer
    // Photoshop saves a finished copy of the picture. Layers are only drawn if it's missing.
    return readPsd(data, { skipLayerImageData: true, skipThumbnail: true }).canvas ?? render(openPsd(data))
  }
  const { isRaw, RAW_LOOK, rawToCanvas } = await import('../studio/smart')
  if (isRaw(`x.${f.extension}`)) return rawToCanvas(await api.developRaw(await api.readConvertFile(f.id), RAW_LOOK, false))
  if (!['heic', 'heif', 'tif', 'tiff', 'jxl', 'tga'].includes(f.extension)) {
    const type = { svg: 'image/svg+xml', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', ico: 'image/x-icon' }[f.extension] ?? `image/${f.extension}`
    try { return await decode(new Blob([await api.readConvertFile(f.id) as Uint8Array<ArrayBuffer>], { type })) } catch { /* Let the other reader try. */ }
  }
  return decode(new Blob([await api.decodePicture(f.id) as Uint8Array<ArrayBuffer>], { type: 'image/png' }))
}

function shrink(source: HTMLCanvasElement, height: number, fill: boolean): HTMLCanvasElement {
  const scale = height && source.height > height ? height / source.height : 1
  if (scale === 1 && !fill) return source
  const out = document.createElement('canvas')
  out.width = Math.max(1, Math.round(source.width * scale))
  out.height = Math.max(1, Math.round(source.height * scale))
  const c = out.getContext('2d')!
  c.imageSmoothingQuality = 'high'
  if (fill) { c.fillStyle = '#fff'; c.fillRect(0, 0, out.width, out.height) }
  c.drawImage(source, 0, 0, out.width, out.height)
  return out
}

const pictureHtml = (pages: { src: string; w: number; h: number }[]) => `<!doctype html><meta charset="utf-8"><style>*{margin:0}${pages.map((p, i) => `@page p${i}{size:${p.w > p.h ? '11in 8.5in' : '8.5in 11in'};margin:.25in}.p${i}{page:p${i}}`).join('')}div{height:calc(100vh - 1px);display:flex;align-items:center;justify-content:center;break-after:page}div:last-child{break-after:auto}img{max-width:100%;max-height:${'100%'};object-fit:contain}</style>${pages.map((p, i) => `<div class="p${i}" style="height:${p.w > p.h ? '7.95in' : '10.45in'}"><img src="${p.src}"></div>`).join('')}`
const pageOf = async (f: ConvertFile, o: ConvertOptions) => { const c = shrink(await openPicture(f), o.height, true); return { src: c.toDataURL('image/jpeg', Q[o.quality]), w: c.width, h: c.height } }

/** Several pictures become one PDF, a page each. */
export async function joinPictures(files: ConvertFile[], options: ConvertOptions, folder: string | null): Promise<string> {
  const pages = []
  for (const f of files) pages.push(await pageOf(f, options))
  return api.convertHtml(files[0].id, pictureHtml(pages), 'pdf', folder)
}

const decodeText = (data: Uint8Array) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(data) } catch { return new TextDecoder('windows-1252').decode(data) } }

async function readPdf(f: ConvertFile) {
  const [pdf, { default: worker }] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
  pdf.GlobalWorkerOptions.workerSrc = worker
  return pdf.getDocument({ data: (await api.readConvertFile(f.id)).slice() }).promise.catch((e: Error) => { throw new Error(/password/i.test(e.message) ? 'That PDF is locked with a password.' : 'That PDF couldn’t be opened.') })
}

/** Paragraphs from a PDF: lines close together belong together, and bigger text is a heading. */
async function pdfText(f: ConvertFile): Promise<{ kind: 'h' | 'p'; text: string }[]> {
  const doc = await readPdf(f)
  const lines: { text: string; size: number; gap: number; page: number; end: number }[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const items = (await (await doc.getPage(n)).getTextContent()).items.filter((i) => 'str' in i)
    let last: { y: number; line: (typeof lines)[number]; end: number } | null = null
    for (const i of items) {
      if (!i.str) continue
      const [size, x, y] = [Math.hypot(i.transform[2], i.transform[3]) || i.height, i.transform[4], i.transform[5]]
      if (last && Math.abs(last.y - y) < size * 0.5) { last.line.text += `${x - last.end > size * 0.15 && !/\s$/.test(last.line.text) && !/^\s/.test(i.str) ? ' ' : ''}${i.str}`; last.end = last.line.end = x + i.width } else {
        if (!i.str.trim()) continue
        const line: (typeof lines)[number] = { text: i.str, size, gap: last ? Math.abs(last.y - y) / size : 99, page: n, end: x + i.width }
        lines.push(line)
        last = { y, line, end: x + i.width }
      }
    }
  }
  void doc.loadingTask.destroy()
  if (!lines.some((l) => l.text.trim())) throw new Error('That PDF is made of pictures, so there’s no text to take out. Try JPG or PNG.')
  const sizes = new Map<number, number>()
  lines.forEach((l) => { const s = Math.round(l.size); sizes.set(s, (sizes.get(s) ?? 0) + l.text.length) })
  const usual = [...sizes].sort((a, b) => b[1] - a[1])[0][0]
  const gaps = lines.filter((l) => l.gap < 4 && Math.round(l.size) === usual).map((l) => l.gap).sort((a, b) => a - b)
  const tight = gaps[gaps.length >> 2] ?? 1.2
  const out: { kind: 'h' | 'p'; text: string }[] = []
  const edge = Math.max(...lines.map((l) => l.end))
  let page = 0
  let before = edge
  for (const l of lines) {
    const kind = l.size > usual * 1.15 && l.text.length < 200 ? 'h' : 'p'
    const now = out.at(-1)
    const joins = now && now.kind === kind && (l.page === page ? l.gap < tight * 1.25 && !(before < edge * 0.8 && /[.!?:”")\d]\s*$/.test(now.text)) : kind === 'p' && !/[.!?:”"]\s*$/.test(now.text))
    if (joins) now.text = /[a-z]-$/.test(now.text) && /^[a-z]/.test(l.text) ? now.text.slice(0, -1) + l.text : `${now.text.trimEnd()} ${l.text.trimStart()}`
    else out.push({ kind, text: l.text.trim() })
    page = l.page
    before = l.end
  }
  return out.filter((p) => p.text)
}

/** Any writing as a web page body. */
async function toHtml(f: ConvertFile): Promise<string> {
  if (f.kind === 'book') { const { title, author, blocks } = await api.readEpubText(f.id); return `<h1>${clean(title)}</h1>${author ? `<p>${clean(author)}</p>` : ''}${blocks.map(([k, text]) => (k === 'h' ? `<h2>${clean(text)}</h2>` : `<p>${clean(text)}</p>`)).join('')}` }
  if (f.kind === 'pdf') return (await pdfText(f)).map((p) => (p.kind === 'h' ? `<h2>${clean(p.text)}</h2>` : `<p>${clean(p.text)}</p>`)).join('')
  const data = await api.readConvertFile(f.id)
  if (f.extension === 'docx') { const { fromDocx } = await import('../documents/fromDocx'); return fromDocx(data).html }
  const text = decodeText(data)
  if (f.extension === 'md') { const { marked } = await import('marked'); return marked.parse(text, { async: false }) }
  if (f.extension === 'txt') return text.split(/\r?\n/).map((l) => `<p>${clean(l)}</p>`).join('')
  return new DOMParser().parseFromString(text, 'text/html').body.innerHTML
}

export function htmlToText(html: string): string {
  const body = new DOMParser().parseFromString(html, 'text/html').body
  body.querySelectorAll('script, style').forEach((n) => n.remove())
  body.querySelectorAll('br').forEach((n) => n.replaceWith('\n'))
  body.querySelectorAll('li').forEach((n) => n.prepend('• '))
  body.querySelectorAll('td, th').forEach((n) => { n.textContent = `${(n.textContent ?? '').trim()}\t` })
  body.querySelectorAll('h1, h2, h3, h4, h5, h6, blockquote, table, ul, ol').forEach((n) => n.append('\n'))
  body.querySelectorAll('p, h1, h2, h3, h4, h5, h6, tr, div, pre, li').forEach((n) => n.append('\n'))
  return (body.textContent ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().replace(/\n/g, '\r\n')
}

/** Converts one file and gives back where the new one is. */
export async function convertFile(f: ConvertFile, to: string, options: ConvertOptions, folder: string | null): Promise<string> {
  const save = (data: Uint8Array, tail = '') => api.writeConverted(f.id, to, data, folder, tail)
  if ((f.kind === 'video' || f.kind === 'audio') && (to === 'srt' || to === 'txt')) {
    const packs = await api.getSpeechPacks()
    const has = (name: string) => packs.find((p) => p.name === name)?.installed
    if (!has('captions') && !has('captions-plus')) throw new Error('Download speech recognition first, in Settings under Voices and captions.')
    // The bigger one knows English too, so it's used whenever it's there.
    const words = await api.transcribeConvert(f.id, !!has('captions-plus'))
    if (!words.length) throw new Error('No speech was found in this file.')
    return save(new TextEncoder().encode(`\uFEFF${to === 'srt' ? toSrt(toCues(words)) : toTranscript(words)}\r\n`))
  }
  if (f.kind === 'video' || f.kind === 'audio' || f.kind === 'subtitle') return api.convertMedia(f.id, to, options, folder)
  if (f.kind === 'picture') {
    if (to === 'pdf') return api.convertHtml(f.id, pictureHtml([await pageOf(f, options)]), 'pdf', folder)
    const canvas = shrink(await openPicture(f), options.height, to === 'jpg' || to === 'bmp')
    if (to === 'jpg' || to === 'webp') return save(await bytes(await toBlob(canvas, to === 'jpg' ? 'image/jpeg' : 'image/webp', Q[options.quality])))
    const png = await bytes(await toBlob(canvas, 'image/png', 1))
    return to === 'png' ? save(png) : api.encodePicture(f.id, png, to as 'bmp', options.quality, folder)
  }
  if (f.kind === 'sheet') {
    const [{ fromXlsx, parseCsv, fromRows, toXlsx, toCsv, toHtml: sheetHtml }, { calculator, display, SheetError }] = await Promise.all([import('../sheets/files'), import('../sheets/formula')])
    const data = await api.readConvertFile(f.id)
    const book = f.extension === 'xlsx' ? await fromXlsx(data.slice().buffer as ArrayBuffer) : { sheets: [fromRows(parseCsv(decodeText(data), f.extension === 'tsv' ? '\t' : ','))], active: 0 }
    const pages = new Map(book.sheets.map((s) => [s.name.toUpperCase(), s]))
    const value = calculator((key) => { const cut = key.lastIndexOf('!'); const page = pages.get(key.slice(0, cut)); if (!page) throw new SheetError('#REF!'); return page.cells[key.slice(cut + 1)]?.v })
    if (to === 'xlsx') return save(await bytes(await toXlsx(book, (i, k) => value(`${book.sheets[i].name.toUpperCase()}!${k}`))))
    let first = ''
    for (const sheet of book.sheets) {
      const at = (k: string) => value(`${sheet.name.toUpperCase()}!${k}`)
      const show = (k: string) => display(at(k), sheet.cells[k]?.f, sheet.cells[k]?.v)
      if (to === 'pdf') return api.convertHtml(f.id, sheetHtml(sheet, show, (k) => typeof at(k) === 'number', sheet.name), 'pdf', folder)
      const path = await save(new TextEncoder().encode(`\uFEFF${toCsv(sheet, show)}`), book.sheets.length > 1 ? ` - ${sheet.name}` : '')
      first ||= path
    }
    return first
  }
  if (f.kind === 'pdf' && (to === 'jpg' || to === 'png')) {
    const doc = await readPdf(f)
    let first = ''
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n)
      const canvas = document.createElement('canvas')
      const viewport = page.getViewport({ scale: { high: 3, medium: 2, small: 1.2 }[options.quality] })
      canvas.width = viewport.width
      canvas.height = viewport.height
      await page.render({ canvas, viewport }).promise
      const path = await save(await bytes(await toBlob(canvas, to === 'jpg' ? 'image/jpeg' : 'image/png', Q[options.quality])), doc.numPages > 1 ? ` - page ${String(n).padStart(String(doc.numPages).length, '0')}` : '')
      first ||= path
    }
    void doc.loadingTask.destroy()
    return first
  }
  const html = await toHtml(f)
  const name = f.name.replace(/\.\w+$/, '')
  if (to === 'txt') return save(new TextEncoder().encode(`\uFEFF${htmlToText(html)}\r\n`))
  const { finish, printable } = await import('../documents/page')
  if (to === 'pdf') return api.convertHtml(f.id, printable(name, html), 'pdf', folder)
  if (to === 'html') return save(new TextEncoder().encode(printable(name, html)))
  if (to === 'epub') return api.convertHtml(f.id, `<title>${clean(name)}</title>${finish(html)}`, 'epub', folder)
  const [{ generateJSON }, { EXTENSIONS }, { toDocx }] = await Promise.all([import('@tiptap/html'), import('../documents/extensions'), import('../documents/toDocx')])
  return save(await bytes(await toDocx(name, generateJSON(html, EXTENSIONS))))
}
