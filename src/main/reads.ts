import { existsSync } from 'node:fs'
import { basename, extname, posix } from 'node:path'
import { XMLParser } from 'fast-xml-parser'
import type { Read, ReadDetail } from '@shared/types'
import { all, get, run, tx, type Row } from './db'
import { emit } from './events'
import { saveImage } from './images'
import { entryUrl, imageUrl, readUrl } from './server'
import { getSettings } from './settings'
import { isInside, walk } from './walk'
import { closeArchive, listEntries, readEntry } from './zip'

const FORMATS = new Set(['.epub', '.pdf', '.cbz'])
const IMAGE = /\.(jpe?g|png|webp|gif|avif)$/i
const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

const parser = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: '@', textNodeName: '#', removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false
})
const list = (value: any): any[] => (value === undefined || value === '' ? [] : [value].flat())
const text = (value: any): string => String((typeof list(value)[0] === 'object' ? list(value)[0]?.['#'] : list(value)[0]) ?? '').trim()

interface Epub {
  title: string
  author: string
  cover: string | null
  spine: string[]
  contents: string | null
  contentsKind: 'nav' | 'ncx'
}

async function readEpub(file: string): Promise<Epub> {
  const container = parser.parse((await readEntry(file, 'META-INF/container.xml')).toString('utf8'))
  const opf: string = list(container.container.rootfiles.rootfile)[0]['@full-path']
  const { metadata, manifest, spine } = parser.parse((await readEntry(file, opf)).toString('utf8')).package
  const resolve = (href: string) => posix.normalize(posix.join(posix.dirname(opf), decodeURIComponent(href)))
  const items = list(manifest.item)
  const byId = new Map(items.map((i) => [i['@id'], i]))
  const coverId = list(metadata.meta).find((m) => m['@name'] === 'cover')?.['@content']
  const cover = items.find((i) => /\bcover-image\b/.test(i['@properties'] ?? '')) ?? byId.get(coverId) ??
    items.find((i) => /cover/i.test(i['@id'] ?? '') && /^image\//.test(i['@media-type'] ?? ''))
  const nav = items.find((i) => /\bnav\b/.test(i['@properties'] ?? ''))
  const ncx = byId.get(spine['@toc']) ?? items.find((i) => i['@media-type'] === 'application/x-dtbncx+xml')
  return {
    title: text(metadata.title), author: list(metadata.creator).map(text).filter(Boolean).join(', '),
    cover: cover && /^image\//.test(cover['@media-type'] ?? '') ? resolve(cover['@href']) : null,
    spine: list(spine.itemref).map((ref) => byId.get(ref['@idref'])).filter(Boolean).map((i) => resolve(i['@href'])),
    contents: ncx ? resolve(ncx['@href']) : nav ? resolve(nav['@href']) : null, contentsKind: ncx ? 'ncx' : 'nav'
  }
}

async function readContents(file: string, epub: Epub): Promise<ReadDetail['contents']> {
  if (!epub.contents) return []
  const source = (await readEntry(file, epub.contents)).toString('utf8')
  const found: { label: string; href: string }[] = []
  if (epub.contentsKind === 'ncx') {
    const visit = (points: any[]) => points.forEach((p) => {
      found.push({ label: text(p.navLabel?.text), href: p.content?.['@src'] ?? '' })
      visit(list(p.navPoint))
    })
    visit(list(parser.parse(source).ncx?.navMap?.navPoint))
  } else {
    const toc = /<nav[^>]*type="toc"[\s\S]*?<\/nav>/i.exec(source)?.[0] ?? source
    for (const m of toc.matchAll(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
      found.push({ label: m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').replace(/&amp;/g, '&').trim(), href: m[1] })
    }
  }
  return found.flatMap(({ label, href }) => {
    const [path, anchor = ''] = href.split('#')
    const section = epub.spine.indexOf(posix.normalize(posix.join(posix.dirname(epub.contents!), decodeURIComponent(path))))
    return label && section >= 0 ? [{ label, section, anchor }] : []
  })
}

const pages = async (file: string) =>
  (await listEntries(file)).filter((name) => IMAGE.test(name) && !/(^|\/)(__MACOSX|\.)/.test(name)).sort(natural.compare)

/** Adds one file to the library, or returns the entry it already has. */
export async function indexRead(file: string): Promise<number> {
  const known = get('SELECT id FROM reads WHERE path = ?', file)
  if (known) return known.id
  const format = extname(file).slice(1).toLowerCase()
  let [title, author] = [basename(file, extname(file)).replace(/_/g, ' '), '']
  let cover: string | null = null
  try {
    if (format === 'epub') {
      const epub = await readEpub(file)
      title = epub.title || title
      author = epub.author
      if (epub.cover) cover = await readEntry(file, epub.cover).then((data) => saveImage(data, 'read', extname(epub.cover!))).catch(() => null)
    } else if (format === 'cbz') {
      const [first] = await pages(file)
      if (!first) throw new Error('That comic has no pages.')
      cover = await saveImage(await readEntry(file, first), 'read', extname(first))
    }
  } finally {
    closeArchive(file)
  }
  return run('INSERT INTO reads (path, format, title, author, cover, added_at) VALUES (?, ?, ?, ?, ?, ?)', file, format, title, author, cover, Date.now()).id
}

export async function scanReads(report: (done: number, total: number) => void): Promise<string> {
  const { readingFolders, bookFolder } = getSettings()
  const { files, unreadable } = await walk([...readingFolders, ...(existsSync(bookFolder) ? [bookFolder] : [])], FORMATS)
  for (const [i, file] of files.entries()) {
    report(i, files.length)
    await indexRead(file).catch(() => {}) // Damaged or locked; there would be nothing to open.
    if (i % 25 === 24) emit('reads-changed', null)
  }
  const found = new Set(files.map((f) => f.toLowerCase()))
  tx(() => {
    for (const row of all('SELECT id, path FROM reads')) {
      if (!found.has(row.path.toLowerCase()) && !unreadable.some((folder) => isInside(row.path, folder))) run('DELETE FROM reads WHERE id = ?', row.id)
    }
  })
  emit('reads-changed', null)
  return `${files.length} ${files.length === 1 ? 'book' : 'books'}`
}

const toRead = (r: Row): Read => ({ id: r.id, format: r.format, title: r.title, author: r.author, cover: imageUrl(r.cover), progress: r.progress, lastReadAt: r.last_read_at, source: r.source })

export const getReads = (): Read[] => all('SELECT * FROM reads ORDER BY last_read_at DESC NULLS LAST, title COLLATE NOCASE').map(toRead)

export async function getRead(id: number): Promise<ReadDetail | null> {
  const row = get('SELECT * FROM reads WHERE id = ?', id)
  if (!row) return null
  const [section, offset] = row.place ? row.place.split(':').map(Number) : [0, 0]
  const base = { ...toRead(row), section, offset }
  run('UPDATE reads SET last_read_at = ? WHERE id = ?', Date.now(), id)
  if (row.format === 'pdf') return { ...base, sections: [readUrl(id)], contents: [] }
  if (row.format === 'cbz') return { ...base, sections: (await pages(row.path)).map((name) => entryUrl(id, name)), contents: [] }
  const epub = await readEpub(row.path)
  return { ...base, sections: epub.spine, contents: await readContents(row.path, epub).catch(() => []) }
}

const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i

/** EPUB chapters are XHTML. Browsers read them as HTML, where `<title/>` would swallow the page. */
export const toHtml = (xhtml: string): string =>
  xhtml.replace(/<\?xml[\s\S]*?\?>/, '').replace(/<script[\s\S]*?(?:<\/script>|\/>)/gi, '')
    .replace(/<([a-z][\w:-]*)((?:\s[^<>]*?)?)\/>/gi, (whole, tag, rest) => (VOID.test(tag) ? whole : `<${tag}${rest}></${tag}>`))

export async function getChapter(id: number, section: number): Promise<string> {
  const row = get('SELECT path FROM reads WHERE id = ?', id)
  if (!row) throw new Error('That book is no longer in the library.')
  const name = (await readEpub(row.path)).spine[section]
  const html = toHtml((await readEntry(row.path, name)).toString('utf8'))
  const base = `<base href="${entryUrl(id, name)}">`
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (head) => head + base) : base + html
}

export function saveReadPlace(id: number, section: number, offset: number, progress: number): void {
  if (![section, offset, progress].every(Number.isFinite)) return
  run('UPDATE reads SET place = ?, progress = ?, last_read_at = ? WHERE id = ?', `${section}:${offset.toFixed(4)}`, Math.min(1, progress), Date.now(), id)
}

/** Every chapter's HTML in order, for searching and saving copies. */
export async function bookSections(id: number): Promise<string[]> {
  const row = get(`SELECT path FROM reads WHERE id = ? AND format = 'epub'`, id)
  if (!row) return []
  const { spine } = await readEpub(row.path)
  const out: string[] = []
  for (const name of spine) out.push((await readEntry(row.path, name)).toString('utf8'))
  return out
}

/** The same for a book that isn't in the library. */
export async function epubFile(path: string): Promise<{ title: string; author: string; sections: string[] }> {
  const { spine, title, author } = await readEpub(path)
  const sections: string[] = []
  for (const name of spine) sections.push((await readEntry(path, name)).toString('utf8'))
  closeArchive(path)
  return { title, author, sections }
}
