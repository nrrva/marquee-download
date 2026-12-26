import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { net } from 'electron'
import type { CatalogSong, Download, YtResult } from '@shared/types'
import { ownedTrack, songKey } from './catalog'
import { all, get, run, tx } from './db'
import { emit, throttle } from './events'
import { helperPath, isReady, onHelpersReady, requireHelper } from './helpers'
import { addToPlaylist, createPlaylist, indexTrack } from './music'
import { parseSong, safeFileName, stripJunk } from './parse'
import { paths } from './paths'
import { exec } from './proc'
import { ensureMusicFolder, getSettings } from './settings'

const AT_ONCE = 2
const VIDEO_ID = /^[\w-]{11}$/

interface Live {
  youtubeId: string
  abort: AbortController
  progress: number
  speed: number
  eta: number
}
const live = new Map<number, Live>()
const announce = throttle(() => emit('downloads', getDownloads()), 250)

const ytDlp = (args: string[], options: Parameters<typeof exec>[2] = {}) =>
  exec(helperPath('yt-dlp'), [
    ...(process.platform === 'win32' ? ['--ffmpeg-location', paths.bin] : []),
    '--ignore-config', '--no-warnings', '--encoding', 'utf-8',
    ...(isReady('deno') && process.platform === 'win32' ? ['--js-runtimes', `deno:${helperPath('deno')}`] : []),
    ...args
  ], options)

export function explain(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  const line = text.split('\n').map((l) => l.trim()).filter(Boolean).reverse().find((l) => l.startsWith('ERROR:')) ?? text.split('\n').at(-1)!
  const message = line.replace(/^ERROR:\s*/, '').replace(/^\[[^\]]+\]\s*(?:[\w-]{11}:\s*)?/, '')
  if (/private video/i.test(message)) return 'This video is private.'
  if (/sign in to confirm your age|age-restricted/i.test(message)) return 'This video is age-restricted, so it needs a YouTube sign-in.'
  if (/not a bot/i.test(message)) return 'YouTube is asking for a sign-in check right now. Wait a while, then retry.'
  if (/video (is )?unavailable|removed by/i.test(message)) return 'This video is no longer available.'
  if (/getaddrinfo|resolve host|timed out|Unable to download webpage/i.test(message)) return 'Couldn’t reach YouTube. Check your internet connection.'
  if (/HTTP Error 403|nsig|requested format is not available|unable to extract/i.test(message)) return 'YouTube changed something. Choose “Update yt-dlp” in Settings, then retry.'
  return message.slice(0, 300)
}

// ---------------------------------------------------------------- YouTube lookups

const thumbnailFor = (id: string) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`

const toResult = (entry: any): YtResult => ({
  id: entry.id,
  title: entry.title ?? 'Untitled',
  channel: entry.channel ?? entry.uploader ?? '',
  duration: entry.duration ?? 0,
  thumbnail: thumbnailFor(entry.id)
})

export function playlistUrl(input: string): string {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    throw new Error('Paste a full YouTube playlist link.')
  }
  const list = url.searchParams.get('list')
  if (!/(^|\.)(youtube\.com|youtu\.be)$/.test(url.hostname) || !list || !/^[\w-]+$/.test(list)) {
    throw new Error('That link isn’t a YouTube playlist. It should contain “list=”.')
  }
  return `https://www.youtube.com/playlist?list=${list}`
}

export async function importPlaylist(input: string): Promise<{ playlistId: number; name: string; total: number }> {
  const url = playlistUrl(input)
  requireHelper('yt-dlp')
  let data
  try {
    data = JSON.parse(await ytDlp(['--dump-single-json', '--flat-playlist', '--', url], { timeoutMs: 180_000 }))
  } catch (error) {
    throw new Error(explain(error))
  }
  const entries: any[] = (data.entries ?? []).filter((e: any) => e && VIDEO_ID.test(e.id) && !/^\[(private|deleted) video\]$/i.test(e.title ?? ''))
  if (!entries.length) throw new Error('That playlist is empty or private.')
  const name = data.title ?? 'YouTube playlist'
  const playlistId = tx(() => {
    const id = createPlaylist(name, url)
    entries.forEach((entry, i) => enqueue(toResult(entry), id, i + 1))
    return id
  })
  changed()
  return { playlistId, name, total: entries.length }
}

// ---------------------------------------------------------------- queue

function enqueue(result: YtResult, playlistId: number | null, position: number | null): void {
  if (!VIDEO_ID.test(result.id)) throw new Error('That isn’t a YouTube video.')
  const owned = get('SELECT id FROM tracks WHERE youtube_id = ?', result.id)
  if (owned) {
    if (playlistId) addToPlaylist(playlistId, [owned.id], position ?? undefined)
    return
  }
  if (!playlistId && get(`SELECT id FROM downloads WHERE youtube_id = ? AND status IN ('queued', 'downloading', 'processing')`, result.id)) return
  run('INSERT INTO downloads (youtube_id, title, channel, thumbnail, playlist_id, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    result.id, stripJunk(result.title), result.channel, thumbnailFor(result.id), playlistId, position, Date.now())
}

export function downloadSongs(songs: CatalogSong[], playlistName: string | null): { queued: number; playlistId: number | null } {
  requireHelper('yt-dlp')
  requireHelper('ffmpeg')
  const result = tx(() => {
    const playlistId = playlistName ? createPlaylist(playlistName) : null
    let queued = 0
    songs.forEach((song, i) => {
      const owned = ownedTrack(song)
      if (owned) {
        if (playlistId) addToPlaylist(playlistId, [owned], i + 1)
        return
      }
      const key = `song:${song.id}`
      if (!playlistId && get(`SELECT id FROM downloads WHERE youtube_id = ? AND status IN ('queued', 'downloading', 'processing')`, key)) return
      run('INSERT INTO downloads (youtube_id, title, channel, thumbnail, playlist_id, position, song, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        key, song.title, song.artist, song.art ?? '', playlistId, i + 1, JSON.stringify(song), Date.now())
      queued++
    })
    return { queued, playlistId }
  })
  changed()
  return result
}

export function getDownloads(): Download[] {
  return all(`SELECT d.*, p.name AS playlist_name FROM downloads d LEFT JOIN playlists p ON p.id = d.playlist_id
              ORDER BY CASE d.status WHEN 'downloading' THEN 0 WHEN 'processing' THEN 0 WHEN 'queued' THEN 1 WHEN 'failed' THEN 2 ELSE 3 END, d.id`)
    .map((r) => {
      const job = live.get(r.id)
      return {
        id: r.id, youtubeId: r.youtube_id, title: r.title, channel: r.channel, thumbnail: r.thumbnail, playlistName: r.playlist_name,
        status: r.status, error: r.error, progress: job?.progress ?? (r.status === 'done' ? 1 : 0), speed: job?.speed ?? 0, eta: job?.eta ?? 0
      }
    })
}

function changed(): void {
  announce()
  pump()
}

function pump(): void {
  if (!isReady('yt-dlp') || !isReady('ffmpeg')) return
  const busy = new Set([...live.values()].map((job) => job.youtubeId))
  if (live.size >= AT_ONCE) return
  for (const row of all(`SELECT * FROM downloads WHERE status = 'queued' ORDER BY id LIMIT 50`)) {
    if (live.size >= AT_ONCE) return
    if (busy.has(row.youtube_id)) continue
    busy.add(row.youtube_id)
    const job: Live = { youtubeId: row.youtube_id, abort: new AbortController(), progress: 0, speed: 0, eta: 0 }
    live.set(row.id, job)
    void work(row.id, job).finally(() => {
      live.delete(row.id)
      changed()
    })
  }
}

const setStatus = (id: number, status: string, error: string | null = null) => {
  run('UPDATE downloads SET status = ?, error = ? WHERE id = ?', status, error, id)
  announce()
}

async function work(id: number, job: Live): Promise<void> {
  const folder = join(paths.temp, String(id))
  try {
    const song: CatalogSong | null = JSON.parse(get('SELECT song FROM downloads WHERE id = ?', id)?.song ?? 'null')
    let trackId: number | undefined = song ? ownedTrack(song) : get('SELECT id FROM tracks WHERE youtube_id = ?', job.youtubeId)?.id
    if (!trackId) {
      setStatus(id, 'downloading')
      await mkdir(folder, { recursive: true })
      const source = song ? await fetchSong(job, folder, song) : await fetchAudio(job, folder, [`https://www.youtube.com/watch?v=${job.youtubeId}`])
      setStatus(id, 'processing')
      trackId = await finish(job, folder, source, song)
    }
    // Read these now: the playlist may have been deleted while this was downloading.
    const row = get('SELECT playlist_id, position FROM downloads WHERE id = ?', id)
    if (row?.playlist_id) addToPlaylist(row.playlist_id, [trackId], row.position ?? undefined)
    setStatus(id, 'done')
    await rm(folder, { recursive: true, force: true })
    emit('music-changed', null)
  } catch (error) {
    if (job.abort.signal.aborted) {
      await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {})
    } else {
      // Keep the folder: a retry continues from the part already downloaded.
      setStatus(id, 'failed', explain(error))
    }
  }
}

const COMMON = [
  '--no-playlist', '--newline', '--progress-delta', '0.25',
  '--progress-template', 'download:MQ|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s',
  '--retries', '10', '--fragment-retries', '10'
]

export function parseProgress(line: string): { progress: number; speed: number; eta: number } | null {
  if (!line.startsWith('MQ|')) return null
  const [, done, total, estimate, speed, eta] = line.split('|').map((v) => Number(v) || 0)
  const size = total || estimate
  return { progress: size ? Math.min(1, done / size) : 0, speed, eta }
}

function freeName(folder: string, stem: string, extension: string): string {
  let target = join(folder, `${stem}${extension}`)
  for (let n = 2; existsSync(target); n++) target = join(folder, `${stem} (${n})${extension}`)
  return target
}

const plain = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Whether a YouTube result is the song that was asked for, by name. */
export function isSameSong(song: Pick<CatalogSong, 'title' | 'artist'>, info: { title?: string; track?: string; channel?: string; artist?: string; uploader?: string }): boolean {
  const wanted = songKey(song.title)
  const name = songKey(stripJunk(info.track ?? info.title ?? ''))
  if (!wanted || !name || !(name.includes(wanted) || wanted.includes(name))) return false
  const who = plain([info.artist, info.channel, info.uploader, info.title].join(' '))
  return plain(song.artist).split(/ and | feat | x /).some((artist) => who.includes(artist.trim()) || who.replace(/ /g, '').includes(artist.replace(/ /g, '')))
}

/** Words that mean "not the studio recording", unless the song itself has them. */
export function unwanted(title: string): string {
  const words = ['official (music )?video', 'music video', 'm/v', 'live', 'cover', 'karaoke', 'instrumental', 'reaction', 'remix', 'sped up', 'slowed', 'nightcore', '8d', 'tutorial']
  const has = title.toLowerCase()
  return words.filter((w) => !new RegExp(w).test(has)).join('|')
}

/**
 * Finds a catalog song's audio. YouTube Music's "songs" shelf holds the label's own
 * recordings with no video; ordinary search is only a fallback. Length must match, which
 * rules out music videos with intros, live takes and edits.
 */
async function fetchSong(job: Live, folder: string, song: CatalogSong): Promise<string> {
  const query = `${song.artist} ${song.title}`
  const near = song.duration ? `duration>=${Math.floor(song.duration - 7)} & duration<=${Math.ceil(song.duration + 7)}` : 'duration<900'
  const attempts = [
    { target: `https://music.youtube.com/search?q=${encodeURIComponent(query)}#songs`, filter: near },
    { target: `ytsearch8:${query} audio`, filter: `${near} & title!~='(?i)\\b(${unwanted(song.title)})\\b'` }
  ]
  let problem: unknown = null
  for (const { target, filter } of attempts) {
    for (const first of [1, 3]) {
      await rm(folder, { recursive: true, force: true })
      await mkdir(folder, { recursive: true })
      try {
        const file = await fetchAudio(job, folder, [target], ['--playlist-items', `${first}:${first + 5}`, '--match-filters', filter, '--max-downloads', '1', '--no-write-playlist-metafiles', '--ignore-errors'])
        if (!existsSync(file)) break
        const info = JSON.parse(await readFile(join(folder, 'audio.info.json'), 'utf8'))
        if (isSameSong(song, info)) return file
      } catch (error) {
        if (job.abort.signal.aborted) throw error
        problem = error
        break
      }
    }
  }
  throw problem ?? new Error('No matching recording was found on YouTube Music.')
}

async function fetchAudio(job: Live, folder: string, targets: string[], extra: string[] = []): Promise<string> {
  const format = getSettings().audioFormat
  await ytDlp([
    ...COMMON, ...extra,
    '-f', 'bestaudio[ext=m4a]/bestaudio/best', '-x', '--audio-format', format, '--audio-quality', '0',
    '--write-info-json', '--write-thumbnail', '--convert-thumbnails', 'jpg',
    '-P', folder, '-o', 'audio.%(ext)s',
    '--', ...targets
  ], {
    signal: job.abort.signal,
    okCodes: extra.length ? [1, 101] : [], // 101: stopped after the one download it was asked for.
    onLine: (line) => {
      const update = parseProgress(line)
      if (!update) return
      Object.assign(job, update)
      announce()
    }
  })
  return join(folder, `audio.${format}`)
}

/** Squares the cover, writes clean tags and moves the song into the music folder. */
export async function finish(job: Pick<Live, 'youtubeId' | 'abort'>, folder: string, source: string, song: CatalogSong | null = null): Promise<number> {
  const format = source.endsWith('.mp3') ? 'mp3' : 'm4a'
  const info = JSON.parse(await readFile(join(folder, 'audio.info.json'), 'utf8'))
  const guess = parseSong(info.title ?? '', info.channel ?? info.uploader ?? '')
  const youtubeId: string = info.id ?? job.youtubeId
  const title = song ? song.title : info.track ? stripJunk(info.track) : guess.title
  const artist = song ? song.artist : info.track && info.artist ? String(info.artist).split(/,\s*/)[0] : guess.artist
  // The album's own cover when it's known, else the thumbnail.
  if (song?.art && (await fetchPicture(song.art, join(folder, 'album.cover')))) await rename(join(folder, 'album.cover'), join(folder, 'audio.jpg'))
  const cover = (await readdir(folder)).find((name) => name.endsWith('.jpg'))
  const output = join(folder, `tagged.${format}`)

  await exec(helperPath('ffmpeg'), [
    '-y', '-v', 'error', '-nostdin', '-i', source, ...(cover ? ['-i', join(folder, cover)] : []),
    '-map', '0:a:0', ...(cover ? ['-map', '1:v:0', '-c:v', 'mjpeg', '-q:v', '3', '-vf', "crop='min(iw,ih)':'min(iw,ih)',format=yuvj420p", '-disposition:v:0', 'attached_pic'] : []),
    '-c:a', 'copy', '-map_metadata', '-1',
    '-metadata', `title=${title}`, '-metadata', `artist=${artist}`, '-metadata', `album=${song?.album ?? info.album ?? ''}`,
    ...(song?.year ? ['-metadata', `date=${song.year}`] : []), ...(song?.number ? ['-metadata', `track=${song.number % 100}`] : []),
    '-metadata', `comment=https://youtu.be/${youtubeId}`,
    ...(format === 'mp3' ? ['-id3v2_version', '3'] : ['-movflags', '+faststart']),
    output
  ], { signal: job.abort.signal })

  const music = ensureMusicFolder()
  const target = freeName(music, safeFileName(`${artist} - ${title}`), `.${format}`)
  await rename(output, target).catch(() => copyFile(output, target)) // Music may be on another drive.
  const trackId = await indexTrack(target, { youtubeId })
  if (song) run('UPDATE tracks SET catalog_id = ? WHERE id = ?', song.id, trackId)
  return trackId
}

async function fetchPicture(url: string, file: string): Promise<boolean> {
  try {
    const response = await net.fetch(url, { signal: AbortSignal.timeout(20_000) })
    if (!response.ok) return false
    await writeFile(file, Buffer.from(await response.arrayBuffer()))
    return true
  } catch {
    return false
  }
}

export function cancelDownload(id: number): void {
  run(`UPDATE downloads SET status = 'canceled', error = NULL WHERE id = ? AND status IN ('queued', 'downloading', 'processing')`, id)
  live.get(id)?.abort.abort()
  changed()
}

export function cancelAllDownloads(): void {
  run(`UPDATE downloads SET status = 'canceled', error = NULL WHERE status IN ('queued', 'downloading', 'processing')`)
  for (const job of live.values()) job.abort.abort()
  changed()
}

export function retryDownload(id: number): void {
  if (live.has(id)) throw new Error('Still stopping. Try again in a second.')
  run(`UPDATE downloads SET status = 'queued', error = NULL WHERE id = ? AND status IN ('failed', 'canceled')`, id)
  changed()
}

export function retryFailedDownloads(): void {
  run(`UPDATE downloads SET status = 'queued', error = NULL WHERE status = 'failed'`)
  changed()
}

export function clearFinishedDownloads(): void {
  run(`DELETE FROM downloads WHERE status IN ('done', 'failed', 'canceled')`)
  changed()
}

/** Picks up whatever was unfinished when the app last closed. */
export async function resumeDownloads(): Promise<void> {
  run(`UPDATE downloads SET status = 'queued' WHERE status IN ('downloading', 'processing')`)
  run(`DELETE FROM downloads WHERE status = 'done'`)
  const keep = new Set(all(`SELECT id FROM downloads WHERE status IN ('queued', 'failed')`).map((r) => String(r.id)))
  for (const name of await readdir(paths.temp).catch(() => [])) {
    if (!keep.has(name)) await rm(join(paths.temp, name), { recursive: true, force: true }).catch(() => {})
  }
  onHelpersReady(changed)
  pump()
}
