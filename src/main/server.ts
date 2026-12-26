import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { basename, extname, join } from 'node:path'
import { get } from './db'
import { designImage } from './designs'
import { filmPath, pipeFrames } from './film'
import { paths } from './paths'
import { thumbnail } from './photos'
import { mediaPath } from './tools'
import { pipeLive } from './stream'
import { readEntry } from './zip'

// Files are addressed by database id, never by path, and every address carries a
// random token. Other programs and web pages on this PC can't browse the library.

const MIME: Record<string, string> = {
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.m4b': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4',
  '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.avif': 'image/avif',
  '.svg': 'image/svg+xml', '.css': 'text/css', '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.pdf': 'application/pdf'
}

const token = randomBytes(18).toString('base64url')
let server: Server
let base = ''

export const trackUrl = (id: number) => `${base}/track/${id}`
export const videoUrl = (id: number) => `${base}/video/${id}`
export const episodeUrl = (id: number) => `${base}/episode/${id}`
export const bookFileUrl = (id: number) => `${base}/book/${id}`
export const photoUrl = (id: number) => `${base}/photo/${id}`
export const thumbUrl = (id: number) => `${base}/thumb/${id}`
export const readUrl = (id: number) => `${base}/read/${id}`
/** A file inside an EPUB or CBZ. */
export const entryUrl = (id: number, entry: string) => `${base}/entry/${id}/${entry.split('/').map(encodeURIComponent).join('/')}`
export const designUrl = (id: number) => `${base}/design/${id}`
export const toolUrl = (id: string) => `${base}/tool/${id}`
export const filmUrl = (id: string) => `${base}/film/${id}`
export const filmFileUrl = (name: string | null) => (name ? `${base}/filmfile/${name}` : null)
export const backdropUrl = (name: string) => `${base}/backdrop/${name}`
export const modelUrl = (name: string) => `${base}/model/${name}`
export const imageUrl = (name: string | null) => (name ? `${base}/image/${name}` : null)
export const liveUrl = (id: number, params: Record<string, string | number>) =>
  `${base}/live/${id}?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}`

export type RangeResult = { start: number; end: number } | 'whole' | 'invalid'

export function parseRange(header: string | undefined, size: number): RangeResult {
  if (!header) return 'whole'
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match || (!match[1] && !match[2])) return 'whole'
  let start: number
  let end = size - 1
  if (!match[1]) start = Math.max(0, size - Number(match[2]))
  else {
    start = Number(match[1])
    if (match[2]) end = Math.min(end, Number(match[2]))
  }
  return start > end || start >= size ? 'invalid' : { start, end }
}

export async function sendFile(file: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const { size } = await stat(file)
  const range = parseRange(request.headers.range, size)
  if (range === 'invalid') {
    response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end()
    return
  }
  const { start, end } = range === 'whole' ? { start: 0, end: size - 1 } : range
  response.writeHead(range === 'whole' ? 200 : 206, {
    'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': size === 0 ? 0 : end - start + 1,
    'Accept-Ranges': 'bytes',
    // Lets the photo editor read a picture's pixels. Every address is already behind the token.
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': extname(file) === '.jpg' ? 'max-age=31536000, immutable' : 'no-store',
    ...(range === 'whole' ? {} : { 'Content-Range': `bytes ${start}-${end}/${size}` })
  })
  if (request.method === 'HEAD' || size === 0) {
    response.end()
    return
  }
  const stream = createReadStream(file, { start, end, highWaterMark: 256 * 1024 })
  stream.on('error', () => response.destroy())
  response.on('close', () => stream.destroy())
  stream.pipe(response)
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1')
  const [, key, kind, item] = url.pathname.split('/')
  if (key !== token || !item || !['GET', 'HEAD'].includes(request.method ?? '')) {
    response.writeHead(404).end()
    return
  }
  if (kind === 'image') return sendFile(join(paths.images, basename(item)), request, response)
  if (kind === 'backdrop') return sendFile(join(paths.backdrop, basename(item)), request, response)
  if (kind === 'model') return sendFile(join(paths.models, basename(item)), request, response)
  if (kind === 'film') return sendFile(filmPath(item), request, response)
  if (kind === 'filmfile') return sendFile(join(paths.film, basename(item)), request, response)
  if (kind === 'frames') return pipeFrames(item, url.searchParams, response)
  if (kind === 'tool') return sendFile(mediaPath(item), request, response)
  if (kind === 'design') return sendFile(designImage(item, url.pathname.split('/')[4] ?? ''), request, response)
  const id = Number(item)
  if (kind === 'thumb') return sendFile(await thumbnail(id), request, response)
  if (kind === 'entry') {
    const name = decodeURIComponent(url.pathname.split('/').slice(4).join('/'))
    const data = await readEntry(get('SELECT path FROM reads WHERE id = ?', id)!.path, name)
    // Books can't run scripts: only pictures, fonts and styles are ever served from them.
    const type = MIME[extname(name).toLowerCase()]
    response.writeHead(type ? 200 : 404, { 'Content-Type': type ?? 'text/plain', 'Cache-Control': 'max-age=3600', 'Access-Control-Allow-Origin': '*', 'Content-Security-Policy': "script-src 'none'" })
    response.end(type ? data : undefined)
    return
  }
  const row =
    kind === 'track' ? get('SELECT path FROM tracks WHERE id = ?', id)
    : kind === 'video' || kind === 'live' ? get('SELECT path FROM videos WHERE id = ?', id)
    : kind === 'episode' ? get('SELECT file AS path FROM episodes WHERE id = ? AND file IS NOT NULL', id)
    : kind === 'photo' ? get('SELECT path FROM photos WHERE id = ?', id)
    : kind === 'read' ? get('SELECT path FROM reads WHERE id = ?', id)
    : kind === 'book' ? get('SELECT path FROM book_files WHERE id = ?', id)
    : undefined
  if (!row) {
    response.writeHead(404).end()
    return
  }
  if (kind === 'live') return pipeLive(row.path, url.searchParams, request, response)
  return sendFile(row.path, request, response)
}

export function startServer(): Promise<void> {
  server = createServer((request, response) => {
    handle(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(404)
      response.end()
    })
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/${token}`
      resolve()
    })
  })
}

export function stopServer(): void {
  server?.closeAllConnections()
  server?.close()
}
