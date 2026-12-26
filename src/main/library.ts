import { existsSync } from 'node:fs'
import { basename, extname } from 'node:path'
import type { ContinueItem, Title, TitleDetail, Video } from '@shared/types'
import { all, get, run, tx, type Row } from './db'
import { emit, throttle } from './events'
import { isReady } from './helpers'
import { grabFrame } from './images'
import { matchKey, parseVideo } from './parse'
import { imageUrl } from './server'
import { getSettings } from './settings'
import { probe } from './stream'
import { fetchMissingMetadata } from './tmdb'
import { isInside, walk } from './walk'

const VIDEO = new Set(['.mp4', '.mkv', '.avi', '.mov', '.m4v', '.webm'])
const EXTRAS = /[\\/](samples?|extras?|featurettes?|trailers?|behind the scenes|deleted scenes)[\\/]|[ ._-](sample|trailer)\.\w+$/i

const TITLE_COLUMNS = `t.*, (SELECT still FROM videos WHERE title_id = t.id AND still IS NOT NULL ORDER BY season, episode LIMIT 1) AS frame, COUNT(v.id) AS video_count, COALESCE(SUM(v.watched), 0) AS watched_count`

const toTitle = (r: Row): Title => ({
  id: r.id, kind: r.kind, name: r.name, year: r.year, overview: r.overview, poster: imageUrl(r.poster),
  backdrop: imageUrl(r.backdrop ?? r.frame), rating: r.rating, runtime: r.runtime, genres: JSON.parse(r.genres),
  addedAt: r.added_at, videoCount: r.video_count, watchedCount: r.watched_count
})

const toVideo = (r: Row): Video => ({
  id: r.id, titleId: r.title_id, season: r.season, episode: r.episode, name: r.name, overview: r.overview,
  still: imageUrl(r.still), duration: r.duration, position: r.position, watched: !!r.watched, fileName: basename(r.path)
})

export const getTitles = (): Title[] =>
  all(`SELECT ${TITLE_COLUMNS} FROM titles t JOIN videos v ON v.title_id = t.id GROUP BY t.id ORDER BY t.added_at DESC, t.id DESC`).map(toTitle)

/** The most recent unfinished episode, else the one after the last watched, else the first. */
export function pickNextUp(videos: (Video & { lastWatchedAt: number | null })[]): number | null {
  if (!videos.length) return null
  const seen = videos.filter((v) => v.lastWatchedAt).sort((a, b) => b.lastWatchedAt! - a.lastWatchedAt!)
  const latest = seen[0]
  if (latest && !latest.watched) return latest.id
  if (latest) {
    const next = videos.slice(videos.indexOf(latest) + 1).find((v) => !v.watched)
    if (next) return next.id
  }
  return (videos.find((v) => !v.watched) ?? videos[0]).id
}

export function getTitle(id: number): TitleDetail | null {
  const row = get(`SELECT ${TITLE_COLUMNS} FROM titles t JOIN videos v ON v.title_id = t.id WHERE t.id = ? GROUP BY t.id`, id)
  if (!row) return null
  const rows = all('SELECT * FROM videos WHERE title_id = ? ORDER BY season = 0, season, episode, path', id)
  const videos = rows.map((r) => ({ ...toVideo(r), lastWatchedAt: r.last_watched_at }))
  return { ...toTitle(row), videos: rows.map(toVideo), nextUp: pickNextUp(videos) }
}

/** One card per title: what's half-finished, or the next episode of a show. */
export function getContinueWatching(): ContinueItem[] {
  const recent = all(`SELECT title_id, MAX(last_watched_at) AS at FROM videos WHERE last_watched_at IS NOT NULL
                      GROUP BY title_id ORDER BY at DESC LIMIT 40`)
  const items: ContinueItem[] = []
  for (const { title_id } of recent) {
    const { videos, nextUp, ...title } = getTitle(title_id)!
    const video = videos.find((v) => v.id === nextUp)
    if (video && !video.watched) items.push({ video, title })
  }
  return items.slice(0, 20)
}

export const videoPath = (id: number): string => {
  const row = get('SELECT path FROM videos WHERE id = ?', id)
  if (!row) throw new Error('That video is no longer in the library.')
  return row.path
}

export function saveProgress(id: number, position: number, duration: number): void {
  if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) return
  // The last 5% is credits. Finished videos start over next time.
  const finished = position >= duration * 0.95
  run('UPDATE videos SET position = ?, duration = ?, watched = CASE WHEN ? THEN 1 ELSE 0 END, last_watched_at = ? WHERE id = ?',
    finished ? 0 : position, duration, finished ? 1 : 0, Date.now(), id)
}

export function setWatched(id: number, watched: boolean): void {
  run('UPDATE videos SET watched = ?, position = 0, last_watched_at = ? WHERE id = ?', watched ? 1 : 0, watched ? Date.now() : null, id)
  emit('video-changed', null)
}

export async function scanVideos(report: (done: number, total: number, message?: string) => void): Promise<string> {
  const { movieFolders, tvFolders, clipFolder } = getSettings()
  const roots = [...tvFolders.map((path) => ({ path, kind: 'show' as const })), ...movieFolders.map((path) => ({ path, kind: 'movie' as const })),
    ...(existsSync(clipFolder) ? [{ path: clipFolder, kind: 'clip' as const }] : [])]
  const seen = new Set<string>()
  const unreadable: string[] = []
  let added = 0

  for (const root of roots) {
    const result = await walk([root.path], VIDEO)
    unreadable.push(...result.unreadable)
    tx(() => {
      for (const file of result.files) {
        const key = file.toLowerCase()
        if (seen.has(key) || EXTRAS.test(file)) continue
        seen.add(key)
        if (get('SELECT id FROM videos WHERE path = ?', file)) continue
        const parsed = root.kind === 'clip'
          ? { kind: 'clip', name: basename(file, extname(file)), year: null, season: null, episode: null }
          : parseVideo(file, root.path, root.kind)
        const match = root.kind === 'clip' ? key : matchKey(parsed.name, parsed.kind === 'movie' ? parsed.year : null)
        run('INSERT OR IGNORE INTO titles (kind, match_key, name, year, added_at) VALUES (?, ?, ?, ?, ?)',
          parsed.kind, match, parsed.name, parsed.year, Date.now())
        const title = get('SELECT id FROM titles WHERE kind = ? AND match_key = ?', parsed.kind, match)!
        run('INSERT INTO videos (title_id, path, season, episode, added_at) VALUES (?, ?, ?, ?, ?)',
          title.id, file, parsed.season, parsed.episode, Date.now())
        added++
      }
    })
  }

  tx(() => {
    for (const row of all('SELECT id, path FROM videos')) {
      if (!seen.has(row.path.toLowerCase()) && !unreadable.some((folder) => isInside(row.path, folder))) run('DELETE FROM videos WHERE id = ?', row.id)
    }
    run('DELETE FROM titles WHERE id NOT IN (SELECT title_id FROM videos)')
  })
  emit('video-changed', null)

  await readDurations(report)
  const note = await fetchMissingMetadata((done, total) => report(done, total, 'Fetching posters and details'))
  emit('video-changed', null)
  return note ?? `${seen.size} ${seen.size === 1 ? 'video' : 'videos'}, ${added} new`
}

async function readDurations(report: (done: number, total: number, message?: string) => void): Promise<void> {
  if (!isReady('ffmpeg')) return
  const announce = throttle(() => emit('video-changed', null), 2000)
  const rows = all('SELECT id, path FROM videos WHERE duration = 0 OR still IS NULL')
  for (const [i, row] of rows.entries()) {
    report(i, rows.length, 'Reading videos')
    const { duration } = await probe(row.path).catch(() => ({ duration: 0 }))
    if (!duration) continue
    const still = await grabFrame(row.path, duration * 0.2)
    run('UPDATE videos SET duration = ?, still = COALESCE(still, ?) WHERE id = ?', duration, still, row.id)
    announce()
  }
}
