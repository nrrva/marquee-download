import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import { basename, extname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { app } from 'electron'
import QRCode from 'qrcode'
import type { NowPlaying, PhoneStatus, RemoteAction } from '@shared/types'
import { getBook, getBooks, saveBookProgress } from './books'
import { get } from './db'
import { emit } from './events'
import { ensure } from './files'
import { getContinueWatching, getTitle, getTitles, saveProgress, videoPath } from './library'
import { getPlaylists, getPlaylistTracks, getTracks } from './music'
import { safeFileName } from './parse'
import { PAGE } from './phonePage'
import { getPhotos, thumbnail } from './photos'
import { paths } from './paths'
import { getSecret, setSecret } from './secrets'
import { sendFile } from './server'
import { saveSettings } from './settings'
import { pipeLive, prepareStream } from './stream'

// Marquee on a phone, over the home Wi-Fi only. The phone opens a page served from this
// PC and types the PIN once. Nothing goes through the internet.

const PORT = 4949
let server: Server | null = null
let port = 0
let problem: string | null = null
let now: NowPlaying | null = null
let tries = 0
let resting: NodeJS.Timeout | undefined

/** Only fingerprints of the sign-in cookies are kept. */
const known = (): string[] => JSON.parse(getSecret('phones') ?? '[]')
const mark = (token: string) => createHash('sha256').update(token).digest('hex')
const pin = (): string => {
  let value = getSecret('phone-pin')
  if (!value) setSecret('phone-pin', (value = String(randomInt(0, 1_000_000)).padStart(6, '0')))
  return value
}

/** The address other devices on the home network can reach. Virtual adapters come last. */
export function homeAddress(all_ = networkInterfaces()): string | null {
  const found = Object.entries(all_).flatMap(([name, list]) => (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254')).map((a) => ({
    address: a.address,
    score: (/virtual|vethernet|vmware|vbox|wsl|docker|tailscale|vpn|tun|tap/i.test(name) ? -10 : 0) + (/^192\.168\./.test(a.address) ? 3 : /^10\./.test(a.address) ? 2 : /^172\.(1[6-9]|2\d|3[01])\./.test(a.address) ? 1 : -5) + (/wi-?fi|wlan|ethernet|^en|^eth/i.test(name) ? 1 : 0)
  })))
  return found.sort((a, b) => b.score - a.score)[0]?.address ?? null
}

export async function getPhone(): Promise<PhoneStatus> {
  const address = server ? homeAddress() : null
  const url = address ? `http://${address}:${port}` : null
  return {
    on: !!server, url, pin: server ? pin() : '', phones: server ? known().length : 0,
    qr: url ? await QRCode.toDataURL(url, { margin: 1, width: 320 }) : null,
    error: problem ?? (server && !url ? 'This PC isn’t on a home network.' : null)
  }
}

export async function setPhone(on: boolean): Promise<PhoneStatus> {
  saveSettings({ phoneAccess: on })
  await stopPhone()
  if (on) await startPhone()
  return getPhone()
}

export function forgetPhones(): Promise<PhoneStatus> {
  setSecret('phones', null)
  setSecret('phone-pin', null)
  return getPhone()
}

export const setNowPlaying = (next: NowPlaying | null): void => { now = next }

export async function startPhone(): Promise<void> {
  problem = null
  const mine = createServer((request, response) => {
    handle(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500)
      response.end()
    })
  })
  mine.requestTimeout = 0
  const listen = (at: number) => new Promise<void>((resolve, reject) => { mine.once('error', reject); mine.listen(at, '0.0.0.0', () => { mine.off('error', reject); resolve() }) })
  try {
    await listen(PORT).catch(() => listen(0))
    port = (mine.address() as { port: number }).port
    server = mine
  } catch (error) { problem = `Phone access couldn’t start: ${(error as Error).message}` }
}

export async function stopPhone(): Promise<void> {
  server?.closeAllConnections()
  server?.close()
  server = null
}

const json = (response: ServerResponse, value: unknown, status = 200) => void response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(value))

async function body(request: IncomingMessage): Promise<any> {
  let text = ''
  for await (const chunk of request) { text += chunk; if (text.length > 10_000) throw new Error('Too much') }
  return JSON.parse(text || '{}')
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://phone')
  const post = request.method === 'POST'
  if (!post && !['GET', 'HEAD'].includes(request.method ?? '')) return void response.writeHead(405).end()
  // Other websites can't send this header here, so they can't act through a signed-in phone.
  if (post && request.headers['x-marquee'] !== '1') return void response.writeHead(403).end()
  const [, root, item, more] = url.pathname.split('/')
  if (!root) {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' })
    return void response.end(PAGE)
  }
  if (root === 'signin' && post) {
    const given = Buffer.from(String((await body(request)).pin ?? '').padEnd(6).slice(0, 6))
    if (tries >= 10) return json(response, { error: 'Too many wrong PINs. A new PIN is on your PC. Try again in 10 minutes.' }, 429)
    if (!timingSafeEqual(given, Buffer.from(pin()))) {
      if (++tries >= 10) {
        setSecret('phone-pin', null)
        clearTimeout(resting)
        resting = setTimeout(() => (tries = 0), 600_000)
        resting.unref()
      }
      return json(response, { error: 'That’s not the PIN.' }, 401)
    }
    tries = 0
    const token = randomBytes(24).toString('base64url')
    setSecret('phones', JSON.stringify([...known(), mark(token)].slice(-20)))
    response.setHeader('Set-Cookie', `marquee=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`)
    return json(response, { ok: true })
  }
  const cookie = /(?:^|;\s*)marquee=([\w-]+)/.exec(request.headers.cookie ?? '')?.[1]
  if (!cookie || !known().includes(mark(cookie))) return json(response, { error: 'signin' }, 401)

  if (root === 'data') {
    const local = (link: string | null) => link && link.replace(/^http:\/\/127\.0\.0\.1:\d+\/[^/]+\//, '/file/')
    if (item === 'music') return json(response, { songs: getTracks().map((t) => ({ id: t.id, title: t.title, artist: t.artist, album: t.album, art: local(t.art), duration: t.duration, liked: t.liked })), playlists: getPlaylists().map((p) => ({ id: p.id, name: p.name })) })
    if (item === 'playlist') return json(response, getPlaylistTracks(Number(more)).map((t) => t.id))
    if (item === 'video') return json(response, { titles: getTitles().map((t) => ({ id: t.id, name: t.name, year: t.year, kind: t.kind, poster: local(t.poster ?? t.backdrop) })), next: getContinueWatching().map((c) => c.title.id) })
    if (item === 'title') { const t = getTitle(Number(more)); return json(response, t && { ...t, poster: local(t.poster), backdrop: local(t.backdrop), videos: t.videos.map((v) => ({ id: v.id, season: v.season, episode: v.episode, name: v.name, duration: v.duration, position: v.position, watched: v.watched })) }) }
    if (item === 'play') {
      const at = Number(url.searchParams.get('at')) || 0
      const info = await prepareStream(Number(more), videoPath(Number(more)), { audio: 0, start: at, hevc: false, forceTranscode: false })
      return json(response, { url: local(info.url), offset: info.offset, duration: info.duration, direct: info.mode === 'direct' })
    }
    if (item === 'photos') return json(response, getPhotos().map((p) => p.id))
    if (item === 'books') return json(response, getBooks().map((b) => ({ id: b.id, title: b.title, author: b.author, art: local(b.art) })))
    if (item === 'book') { const b = await getBook(Number(more)); return json(response, b && { id: b.id, title: b.title, author: b.author, fileId: b.fileId, position: b.position, files: b.files.map((f) => ({ id: f.id, title: f.title, duration: f.duration })) }) }
    if (item === 'now') return json(response, now)
    return void response.writeHead(404).end()
  }

  if (root === 'file') {
    // The same addresses the app uses, looked up by id, so a phone can't ask for any other file.
    if (item === 'image' && more) return sendFile(join(paths.images, basename(more)), request, response)
    if (item === 'thumb') return sendFile(await thumbnail(Number(more)), request, response)
    if (item === 'live') return pipeLive(videoPath(Number(more)), url.searchParams, request, response)
    const table = { track: 'tracks', video: 'videos', photo: 'photos', book: 'book_files' }[item]
    const row = table && get(`SELECT path FROM ${table} WHERE id = ?`, Number(more))
    return row ? sendFile(row.path, request, response) : void response.writeHead(404).end()
  }

  if (root === 'save' && post) {
    const { position, duration, file } = await body(request)
    if (![position, duration ?? 0].every(Number.isFinite)) return void response.writeHead(400).end()
    if (item === 'video') saveProgress(Number(more), position, duration)
    if (item === 'book') saveBookProgress(Number(more), Number(file), position)
    return json(response, { ok: true })
  }

  if (root === 'remote' && post) {
    const action = await body(request)
    if (['toggle', 'next', 'previous'].includes(action.do) || (action.do === 'volume' && action.value >= 0 && action.value <= 1) || (action.do === 'play' && Number.isInteger(action.trackId))) emit('remote', action as RemoteAction)
    return json(response, { ok: true })
  }

  if (root === 'send' && post) {
    const name = safeFileName(decodeURIComponent(url.searchParams.get('name') ?? '') || 'File')
    const folder = join(app.getPath('downloads'), 'From phone')
    await ensure(folder)
    let target = ''
    for (let n = 1; !target || existsSync(target); n++) target = join(folder, `${basename(name, extname(name))}${n > 1 ? ` (${n})` : ''}${extname(name)}`)
    try { await pipeline(request, createWriteStream(target, { flags: 'wx' })) } catch (error) {
      // A phone that lost its connection leaves no half file behind.
      await rm(target, { force: true }).catch(() => {})
      throw error
    }
    return json(response, { ok: true })
  }
  response.writeHead(404).end()
}
