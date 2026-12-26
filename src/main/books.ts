import { basename, dirname, extname, resolve } from 'node:path'
import { parseFile, type ICommonTagsResult } from 'music-metadata'
import type { Book, BookDetail, Chapter } from '@shared/types'
import { all, get, run, tx, type Row } from './db'
import { emit } from './events'
import { helperPath, isReady } from './helpers'
import { saveCover } from './images'
import { exec } from './proc'
import { bookFileUrl, imageUrl } from './server'
import { getSettings } from './settings'
import { isInside, walk } from './walk'

const AUDIO = new Set(['.m4b', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.wav'])
const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

/** A folder of audio files is one book. Files loose in the library folder, and every .m4b, are books of their own. */
export function groupBooks(files: string[], roots: string[]): Map<string, string[]> {
  const rootSet = new Set(roots.map((root) => resolve(root).toLowerCase()))
  const isRoot = (folder: string) => rootSet.has(resolve(folder).toLowerCase())
  const books = new Map<string, string[]>()
  for (const file of [...files].sort(natural.compare)) {
    let folder = dirname(file)
    // "Book/CD 1/01.mp3" and "Book/Disc 2/…" belong to the same book.
    if (/^(cd|dis[ck]|part) ?\d+$/i.test(basename(folder)) && !isRoot(folder)) folder = dirname(folder)
    const alone = isRoot(folder) || extname(file).toLowerCase() === '.m4b'
    const key = alone ? file : folder
    books.set(key, [...(books.get(key) ?? []), file])
  }
  return books
}

export async function scanBooks(report: (done: number, total: number) => void): Promise<string> {
  const roots = getSettings().audiobookFolders
  const { files, unreadable } = await walk(roots, AUDIO)
  const books = groupBooks(files, roots)
  let done = 0
  for (const [path, bookFiles] of books) {
    report(done++, books.size)
    const existing = get('SELECT id, (SELECT COUNT(*) FROM book_files WHERE book_id = books.id) AS n FROM books WHERE path = ?', path)
    if (existing?.n === bookFiles.length) continue
    const parsed: { file: string; title: string; duration: number; common?: ICommonTagsResult }[] = []
    for (const file of bookFiles) {
      const tags = await parseFile(file, { duration: true, skipCovers: parsed.length > 0 }).catch(() => null)
      parsed.push({ file, title: tags?.common.title ?? basename(file, extname(file)), duration: tags?.format.duration ?? 0, common: tags?.common })
    }
    const first = parsed[0].common
    const name = basename(path, bookFiles.length === 1 && path === bookFiles[0] ? extname(path) : '')
    const [folderAuthor, folderTitle] = / - /.test(name) ? name.split(/ - (.+)/) : ['', name]
    const cover = first?.picture?.[0] ? await saveCover(first.picture[0].data) : null
    tx(() => {
      const bookId = existing?.id ?? run('INSERT INTO books (path, title, author, art, added_at) VALUES (?, ?, ?, ?, ?)',
        path, first?.album?.trim() || (bookFiles.length === 1 && first?.title?.trim()) || folderTitle,
        first?.albumArtist?.trim() || first?.artist?.trim() || folderAuthor, cover, Date.now()).id
      parsed.forEach((f, i) => run(`INSERT INTO book_files (book_id, path, sort, title, duration) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (path) DO UPDATE SET sort = excluded.sort, title = excluded.title, duration = excluded.duration, book_id = excluded.book_id`,
        bookId, f.file, i, f.title, f.duration))
    })
  }
  const found = new Set(files.map((f) => f.toLowerCase()))
  tx(() => {
    for (const row of all('SELECT id, path FROM book_files')) {
      if (!found.has(row.path.toLowerCase()) && !unreadable.some((folder) => isInside(row.path, folder))) run('DELETE FROM book_files WHERE id = ?', row.id)
    }
    run('DELETE FROM books WHERE id NOT IN (SELECT book_id FROM book_files)')
  })
  emit('books-changed', null)
  return `${books.size} ${books.size === 1 ? 'audiobook' : 'audiobooks'}`
}

const toBook = (r: Row): Book => ({
  id: r.id, title: r.title, author: r.author, art: imageUrl(r.art), duration: r.duration,
  listened: r.finished ? r.duration : r.before + r.position, finished: !!r.finished, lastPlayedAt: r.last_played_at
})

const BOOKS = `
  SELECT b.*, (SELECT SUM(duration) FROM book_files WHERE book_id = b.id) AS duration,
    COALESCE((SELECT SUM(f.duration) FROM book_files f JOIN book_files c ON c.id = b.file_id WHERE f.book_id = b.id AND f.sort < c.sort), 0) AS before
  FROM books b`

export const getBooks = (): Book[] => all(`${BOOKS} ORDER BY b.last_played_at DESC NULLS LAST, b.title COLLATE NOCASE`).map(toBook)

export async function getBook(id: number): Promise<BookDetail | null> {
  const row = get(`${BOOKS} WHERE b.id = ?`, id)
  if (!row) return null
  const files = all('SELECT * FROM book_files WHERE book_id = ? ORDER BY sort', id)
  const current = files.find((f) => f.id === row.file_id) ?? files[0]
  return {
    ...toBook(row),
    files: files.map((f) => ({ id: f.id, title: f.title, duration: f.duration, url: bookFileUrl(f.id) })),
    chapters: files.length === 1 ? await readChapters(files[0].path) : [],
    fileId: current.id,
    position: current.id === row.file_id ? row.position : 0
  }
}

async function readChapters(file: string): Promise<Chapter[]> {
  if (!isReady('ffmpeg')) return []
  try {
    const output = await exec(helperPath('ffprobe'), ['-v', 'error', '-show_chapters', '-of', 'json', file], { timeoutMs: 30_000 })
    return (JSON.parse(output).chapters ?? []).map((c: any, i: number) => ({ title: c.tags?.title ?? `Chapter ${i + 1}`, start: Number(c.start_time) }))
  } catch {
    return []
  }
}

export function saveBookProgress(id: number, fileId: number, position: number): void {
  if (!Number.isFinite(position)) return
  const last = get('SELECT id, duration FROM book_files WHERE book_id = ? ORDER BY sort DESC LIMIT 1', id)
  const finished = last?.id === fileId && last.duration > 0 && position >= last.duration - 30
  run('UPDATE books SET file_id = ?, position = ?, finished = ?, last_played_at = ? WHERE id = ?',
    finished ? null : fileId, finished ? 0 : position, finished ? 1 : 0, Date.now(), id)
}

export function setBookFinished(id: number, finished: boolean): void {
  run('UPDATE books SET finished = ?, file_id = NULL, position = 0 WHERE id = ?', finished ? 1 : 0, id)
  emit('books-changed', null)
}
