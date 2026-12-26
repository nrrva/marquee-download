import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, extname, join } from 'node:path'
import { app, BrowserWindow, dialog } from 'electron'
import { strToU8, zipSync, type Zippable } from 'fflate'
import type { BookHits, BookSite, FreeBook, NewerList } from '@shared/types'
import { all, get, run } from './db'
import { toPdf } from './documents'
import { emit } from './events'
import { decodeText, safeFileName } from './parse'
import { bookSections, epubFile, indexRead } from './reads'
import { getSettings } from './settings'

type Block = [kind: 'h' | 'p' | 'v', text: string]
interface Passages { count: number; close: boolean; hits: { block: number; before: string; match: string; after: string }[] }
interface Nightstand {
  setUp(folder: string): void
  search: Record<BookSite, (words: string, page: number) => Promise<{ books: FreeBook[]; more: boolean }>>
  newerStatus(): Promise<NewerList>
  newerFetch(): void
  fetchBook(id: string): Promise<{ title: string; author: string; cover: string | null; epub?: Buffer; scan?: Buffer; text?: Buffer }>
  getCover(address: string): Promise<Buffer | null>
  findPassages(blocks: Block[], text: string, limit: number): Passages
}

const load = createRequire(__filename)
let books: Nightstand | null = null
function nightstand(): Nightstand {
  if (!books) {
    books = load(join(__dirname, '../../nightstand/books.js')) as Nightstand
    books.setUp(app.getPath('userData'))
  }
  return books
}
const text = () => load(join(__dirname, '../../nightstand/text.js')) as { textToBlocks(t: string, o?: { gutenberg?: boolean }): Block[]; scanToBlocks(t: string): Block[] }

// ---------------------------------------------------------------- finding

export const findBooks = (site: BookSite, query: string, page: number) => nightstand().search[site](query.slice(0, 200), page)
export const getNewerList = (): Promise<NewerList> => nightstand().newerStatus()
export const fetchNewerList = (): void => nightstand().newerFetch()

async function booksFolder(): Promise<string> {
  const { bookFolder } = getSettings()
  await mkdir(bookFolder, { recursive: true })
  return bookFolder
}

async function freePath(title: string, author: string, extension: string): Promise<string> {
  const folder = await booksFolder()
  const stem = safeFileName(author && author !== 'Unknown author' ? `${title} - ${author}` : title)
  let target = join(folder, `${stem}.${extension}`)
  for (let n = 2; existsSync(target); n++) target = join(folder, `${stem} (${n}).${extension}`)
  return target
}

const adding = new Map<string, Promise<number>>()

export function addFreeBook(id: string): Promise<number> {
  const known = get('SELECT id FROM reads WHERE source = ?', id)
  if (known) return Promise.resolve(known.id)
  let job = adding.get(id)
  if (!job) {
    job = (async () => {
      const book = await nightstand().fetchBook(id)
      const file = await freePath(book.title, book.author, 'epub')
      if (book.epub) await writeFile(file, book.epub)
      else {
        const { textToBlocks, scanToBlocks } = text()
        const blocks = book.scan ? scanToBlocks(decodeText(book.scan)) : textToBlocks(decodeText(book.text!), { gutenberg: true })
        if (blocks.reduce((n, b) => n + b[1].length, 0) < 200) throw new Error('That copy has almost no readable text in it. Try another one.')
        const cover = book.cover ? await nightstand().getCover(book.cover).catch(() => null) : null
        await writeFile(file, blocksToEpub(book.title, book.author, blocks, cover))
      }
      const readId = await indexRead(file)
      run('UPDATE reads SET source = ?, title = ?, author = ? WHERE id = ?', id, book.title, book.author, readId)
      emit('reads-changed', null)
      return readId
    })().finally(() => adding.delete(id))
    adding.set(id, job)
  }
  return job
}

// ---------------------------------------------------------------- making EPUBs

const escape = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** Plain-text books mark italics _like this_. */
const inline = (t: string) => escape(t).replace(/(?<![\p{L}\p{N}_])_([^_]{1,800}?)_(?![\p{L}\p{N}_])/gu, '<em>$1</em>')

export function chapters(blocks: Block[]): { name: string; blocks: Block[] }[] {
  const out: { name: string; blocks: Block[]; size: number; body: boolean }[] = []
  for (const block of blocks) {
    const now = out.at(-1)
    if (!now || (block[0] === 'h' && now.body && now.size > 300) || (block[0] !== 'h' && now.size > 60_000)) {
      out.push({ name: block[0] === 'h' ? '' : now ? `${now.name.replace(/ \(continued\)$/, '')} (continued)` : 'Beginning', blocks: [], size: 0, body: false })
    }
    const chapter = out.at(-1)!
    if (block[0] === 'h') chapter.name = [chapter.name, block[1].replace(/\s+/g, ' ').replace(/_/g, '')].filter(Boolean).join(', ').slice(0, 120)
    else chapter.body = true
    chapter.blocks.push(block)
    chapter.size += block[1].length
  }
  return out
}

export function blocksToEpub(title: string, author: string, blocks: Block[], cover: Uint8Array | null): Uint8Array {
  const parts = chapters(blocks)
  const file = (i: number) => `c${String(i + 1).padStart(4, '0')}.xhtml`
  const page = (name: string, body: string) => strToU8(`<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${escape(name)}</title><style>.v{white-space:pre-wrap}</style></head><body>${body}</body></html>`)
  const files: Zippable = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'content.opf': strToU8(`<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">${escape(`${title}-${Date.now()}`)}</dc:identifier><dc:title>${escape(title)}</dc:title><dc:creator>${escape(author)}</dc:creator><dc:language>en</dc:language>${cover ? '<meta name="cover" content="cover"/>' : ''}</metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>${cover ? '<item id="cover" href="cover.jpg" media-type="image/jpeg"/>' : ''}${parts.map((_, i) => `<item id="c${i}" href="${file(i)}" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine toc="ncx">${parts.map((_, i) => `<itemref idref="c${i}"/>`).join('')}</spine></package>`),
    'toc.ncx': strToU8(`<?xml version="1.0" encoding="utf-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head/><docTitle><text>${escape(title)}</text></docTitle><navMap>${parts.map((p, i) => `<navPoint id="n${i}" playOrder="${i + 1}"><navLabel><text>${escape(p.name)}</text></navLabel><content src="${file(i)}"/></navPoint>`).join('')}</navMap></ncx>`)
  }
  if (cover) files['cover.jpg'] = [cover, { level: 0 }]
  parts.forEach((p, i) => { files[file(i)] = page(p.name, p.blocks.map(([kind, t]) => (kind === 'h' ? `<h2>${inline(t).replace(/\n/g, '<br/>')}</h2>` : kind === 'v' ? `<p class="v">${inline(t)}</p>` : `<p>${inline(t)}</p>`)).join('\n')) })
  return zipSync(files, { level: 6 })
}

/** Paragraphs from a web page file, enough for reading. */
export function htmlToBlocks(html: string): { title: string; blocks: Block[] } {
  const clean = html.replace(/<(script|style|head|title|svg|noscript|template)\b[\s\S]*?<\/\1>/gi, ' ')
  const title = plain(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '')
  const blocks: Block[] = []
  for (const part of clean.replace(/<(\/?)(h[1-6]|p|div|li|tr|blockquote|section|article|pre|ul|ol|table|hr)\b[^>]*>/gi, (_all, close, tag) => `\u0000${!close && /^h/i.test(tag) && tag.toLowerCase() !== 'hr' ? 'h' : 'p'}\u0001`).split('\u0000')) {
    const [kind, body = ''] = part.includes('\u0001') ? part.split('\u0001') : ['p', part]
    const t = plain(body)
    if (t) blocks.push([kind as 'h' | 'p', t])
  }
  return { title, blocks }
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' }
const plain = (html: string) => html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '')
  .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (whole, dec, hex, name) => { if (name) return NAMED[name] ?? whole; const n = dec ? Number(dec) : parseInt(hex, 16); return n > 31 && n <= 0x10ffff ? String.fromCodePoint(n) : '' })
  .replace(/\s+/g, ' ').trim()

export async function addBookFiles(): Promise<number> {
  const options: Electron.OpenDialogOptions = { title: 'Add books', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Books', extensions: ['epub', 'pdf', 'cbz', 'txt', 'html', 'htm', 'xhtml'] }] }
  const parent = BrowserWindow.getFocusedWindow()
  const { filePaths } = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
  for (const file of filePaths) await addBookFile(file)
  if (filePaths.length) emit('reads-changed', null)
  return filePaths.length
}

export async function addBookFile(file: string): Promise<number> {
  const extension = extname(file).slice(1).toLowerCase()
  const name = basename(file, extname(file)).replace(/_/g, ' ')
  if (['epub', 'pdf', 'cbz'].includes(extension)) {
    const target = await freePath(name, '', extension)
    await copyFile(file, target)
    return indexRead(target)
  }
  const source = decodeText(await readFile(file))
  const html = extension === 'txt' ? null : htmlToBlocks(source)
  const own = /^\*\*\* ?START OF (THE|THIS) PROJECT GUTENBERG/m.test(source)
  const blocks = html ? html.blocks : text().textToBlocks(source, { gutenberg: own })
  if (!blocks.length) throw new Error(`${name} has no text in it.`)
  const title = html?.title || (own && /^Title: *(.+)$/m.exec(source)?.[1]) || name
  const author = (own && /^Author: *(.+)$/m.exec(source)?.[1]) || ''
  const target = await freePath(title, author, 'epub')
  await writeFile(target, blocksToEpub(title, author, blocks, null))
  return indexRead(target)
}

// ---------------------------------------------------------------- the old Nightstand library

const oldLibrary = () => join(app.getPath('appData'), 'Book Maker', 'library')

async function oldBooks(): Promise<string[]> {
  const names = await readdir(oldLibrary()).catch(() => [] as string[])
  const done = new Set(all(`SELECT source FROM reads WHERE source LIKE 'nightstand:%'`).map((r) => r.source))
  return names.filter((n) => /^[0-9a-f]{32}$/.test(n) && !done.has(`nightstand:${n}`))
}
export const countNightstandBooks = async (): Promise<number> => (await oldBooks()).length

/** Copies every book over with its cover and reading place. The old library isn't touched. */
export async function importNightstand(): Promise<number> {
  let count = 0
  for (const name of await oldBooks()) {
    const folder = join(oldLibrary(), name)
    try {
      const info = JSON.parse(await readFile(join(folder, 'info.json'), 'utf8'))
      const blocks: Block[] = JSON.parse(await readFile(join(folder, 'book.json'), 'utf8'))
      const cover = info.cover ? await readFile(join(folder, 'cover.jpg')).catch(() => null) : null
      const file = await freePath(info.title || 'Untitled', info.author || '', 'epub')
      await writeFile(file, blocksToEpub(info.title || 'Untitled', info.author || '', blocks, cover))
      const id = await indexRead(file)
      const { section, offset } = placeOf(blocks, Number(info.block) || 0)
      run('UPDATE reads SET source = ?, place = ?, progress = ?, last_read_at = ?, added_at = ? WHERE id = ?',
        `nightstand:${name}`, `${section}:${offset.toFixed(4)}`, Math.min(1, Number(info.progress) || 0), info.opened || null, info.added || Date.now(), id)
      count++
    } catch {
      // One damaged book shouldn't stop the rest.
    }
  }
  emit('reads-changed', null)
  return count
}

/** Turns "paragraph 1,204" into a chapter and how far down it. */
export function placeOf(blocks: Block[], block: number): { section: number; offset: number } {
  let at = 0
  const parts = chapters(blocks)
  for (const [section, part] of parts.entries()) {
    if (block < at + part.blocks.length) {
      const size = (list: Block[]) => list.reduce((n, b) => n + b[1].length, 0)
      return { section, offset: size(part.blocks.slice(0, block - at)) / Math.max(1, size(part.blocks)) }
    }
    at += part.blocks.length
  }
  return { section: 0, offset: 0 }
}

// ---------------------------------------------------------------- searching inside books

const texts = new Map<number, { blocks: Block[]; sections: number[] }>()

async function textOf(id: number): Promise<{ blocks: Block[]; sections: number[] }> {
  let known = texts.get(id)
  if (!known) {
    const [blocks, sections]: [Block[], number[]] = [[], []]
    for (const [i, html] of (await bookSections(id)).entries()) for (const block of htmlToBlocks(html).blocks) { blocks.push(block); sections.push(i) }
    known = { blocks, sections }
    texts.set(id, known)
    if (texts.size > 60) texts.delete(texts.keys().next().value!)
  }
  return known
}

async function hitsIn(id: number, query: string, limit: number): Promise<BookHits> {
  const { blocks, sections } = await textOf(id)
  const { count, close, hits } = nightstand().findPassages(blocks, query, limit)
  return { id, count, close, hits: hits.map((h) => ({ section: sections[h.block], before: h.before, match: h.match, after: h.after })) }
}

export const findInBook = (id: number, query: string): Promise<BookHits> => hitsIn(id, query, 200)

let turn = 0
export async function searchInBooks(query: string): Promise<BookHits[]> {
  const mine = ++turn
  const found: BookHits[] = []
  for (const { id } of all(`SELECT id FROM reads WHERE format = 'epub'`)) {
    if (mine !== turn) return [] // A newer search has started.
    const hits = await hitsIn(id, query, 4).catch(() => null)
    if (hits?.count) found.push(hits)
  }
  return found.sort((a, b) => Number(a.close) - Number(b.close) || b.count - a.count)
}

export async function saveBookCopy(id: number, format: 'pdf' | 'txt'): Promise<string | null> {
  const row = get('SELECT title, author FROM reads WHERE id = ?', id)!
  const options = { defaultPath: join(app.getPath('documents'), `${safeFileName(row.title)}.${format}`), filters: [{ name: format.toUpperCase(), extensions: [format] }] }
  const parent = BrowserWindow.getFocusedWindow()
  const { filePath } = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
  if (!filePath) return null
  const { blocks } = await textOf(id)
  if (format === 'txt') await writeFile(filePath, `\ufeff${[row.title, row.author].filter(Boolean).join('\n')}\n\n\n${blocks.map(([k, t]) => (k === 'h' ? `\n${t}\n` : t)).join('\n\n')}\n`.replace(/\n/g, '\r\n'))
  else {
    await writeFile(filePath, await toPdf(`<!doctype html><meta charset="utf-8"><style>@page{size:A5;margin:16mm 15mm}body{font:11pt/1.5 Georgia,serif}h1{margin:35mm 0 4mm;font-size:22pt}h2{break-before:page;margin:0 0 6mm;font-size:15pt}p{margin:0;text-indent:1.2em}h2+p{text-indent:0}</style><h1>${escape(row.title)}</h1><p>${escape(row.author)}</p>${blocks.map(([k, t]) => (k === 'h' ? `<h2>${escape(t)}</h2>` : `<p>${escape(t)}</p>`)).join('')}`))
  }
  return basename(filePath)
}

export async function epubBlocks(path: string): Promise<{ title: string; author: string; blocks: Block[] }> {
  const { title, author, sections } = await epubFile(path)
  return { title, author, blocks: sections.flatMap((html) => htmlToBlocks(html).blocks) }
}
