import { existsSync } from 'node:fs'
import { open, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { nativeImage } from 'electron'
import type { Photo } from '@shared/types'
import { all, get, run, tx } from './db'
import { emit } from './events'
import { paths } from './paths'
import { photoUrl, thumbUrl } from './server'
import { getSettings } from './settings'
import { isInside, walk } from './walk'

const PHOTOS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif'])

/** Cameras write "2024:07:04 18:22:10" near the start of the file. */
export function exifDate(head: Buffer): number | null {
  const exif = head.indexOf('Exif\0\0', 0, 'latin1')
  if (exif < 0) return null
  const dates = [...head.subarray(exif).toString('latin1').matchAll(/((?:19|20)\d\d):([01]\d):([0-3]\d) ([0-2]\d):([0-5]\d):([0-5]\d)/g)]
    .map(([, y, mo, d, h, mi, s]) => new Date(+y, +mo - 1, +d, +h, +mi, +s).getTime())
    .filter((t) => t > 0)
  return dates.length ? Math.min(...dates) : null // The earliest is when it was taken, later ones are edits.
}

async function takenAt(file: string, fallback: number): Promise<number> {
  if (!/\.jpe?g$/i.test(file)) return fallback
  const handle = await open(file)
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(65_536), 0, 65_536, 0)
    return exifDate(buffer.subarray(0, bytesRead)) ?? fallback
  } finally {
    await handle.close()
  }
}

export async function scanPhotos(report: (done: number, total: number) => void): Promise<string> {
  const { files, unreadable } = await walk(getSettings().photoFolders, PHOTOS)
  const known = new Map(all('SELECT id, path, mtime FROM photos').map((r) => [r.path.toLowerCase(), r]))
  const found = new Set<string>()
  for (const [i, file] of files.entries()) {
    found.add(file.toLowerCase())
    if (i % 50 === 0) report(i, files.length)
    const info = await stat(file).catch(() => null)
    if (!info || known.get(file.toLowerCase())?.mtime === info.mtimeMs) continue
    const taken = await takenAt(file, info.mtimeMs).catch(() => info.mtimeMs)
    run('INSERT INTO photos (path, mtime, taken_at) VALUES (?, ?, ?) ON CONFLICT (path) DO UPDATE SET mtime = excluded.mtime, taken_at = excluded.taken_at',
      file, info.mtimeMs, Math.round(taken))
    if (i % 500 === 499) emit('photos-changed', null)
  }
  tx(() => {
    for (const row of known.values()) {
      if (!found.has(row.path.toLowerCase()) && !unreadable.some((folder) => isInside(row.path, folder))) run('DELETE FROM photos WHERE id = ?', row.id)
    }
  })
  emit('photos-changed', null)
  return `${files.length} ${files.length === 1 ? 'photo' : 'photos'}`
}

export const getPhotos = (): Photo[] =>
  all('SELECT * FROM photos ORDER BY taken_at DESC, id DESC')
    .map((r) => ({ id: r.id, takenAt: r.taken_at, liked: !!r.liked, name: basename(r.path), url: photoUrl(r.id), thumb: thumbUrl(r.id) }))

export function photoPath(id: number): string {
  const row = get('SELECT path FROM photos WHERE id = ?', id)
  if (!row) throw new Error('That photo is no longer in the library.')
  return row.path
}

// A few at a time: scrolling asks for dozens at once.
let active = 0
const waiting: (() => void)[] = []

/** Path of a small version, made the first time it's needed. */
export async function thumbnail(id: number): Promise<string> {
  const row = get('SELECT path, mtime FROM photos WHERE id = ?', id)
  if (!row) throw new Error('No such photo.')
  const file = join(paths.images, `thumb-${id}-${Math.round(row.mtime)}.jpg`)
  if (existsSync(file)) return file
  if (active >= 4) await new Promise<void>((resolve) => waiting.push(resolve))
  active++
  try {
    let image = nativeImage.createEmpty()
    try {
      // Windows makes these quickly and turns sideways photos upright. Linux has no equivalent.
      image = await nativeImage.createThumbnailFromPath(row.path, { width: 480, height: 480 })
    } catch {
      // Handled below.
    }
    if (image.isEmpty()) {
      image = nativeImage.createFromPath(row.path)
      const { width, height } = image.getSize()
      if (Math.max(width, height) > 480) image = image.resize(width > height ? { width: 480 } : { height: 480 })
    }
    if (image.isEmpty()) return row.path // Chromium can still draw it at full size.
    await writeFile(file, image.toJPEG(82))
    return file
  } finally {
    active--
    waiting.shift()?.()
  }
}
