import { stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { parseFile } from 'music-metadata'
import type { Playlist, Track } from '@shared/types'
import { all, get, run, tx, type Row } from './db'
import { emit } from './events'
import { saveCover } from './images'
import { parseSong } from './parse'
import { imageUrl, trackUrl } from './server'
import { ensureMusicFolder, getSettings } from './settings'
import { isInside, walk } from './walk'

const AUDIO = new Set(['.mp3', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.wav'])

const toTrack = (r: Row): Track => ({
  id: r.id, title: r.title, artist: r.artist, album: r.album, duration: r.duration, liked: !!r.liked,
  addedAt: r.added_at, lastPlayedAt: r.last_played_at, plays: r.play_count, youtubeId: r.youtube_id, catalogId: r.catalog_id, url: trackUrl(r.id), art: imageUrl(r.art)
})

export const getTracks = (): Track[] => all('SELECT * FROM tracks ORDER BY added_at DESC, id DESC').map(toTrack)

export const trackPath = (id: number): string => {
  const row = get('SELECT path FROM tracks WHERE id = ?', id)
  if (!row) throw new Error('That track is no longer in the library.')
  return row.path
}

/** Reads one audio file's tags and adds or refreshes it in the library. */
export async function indexTrack(file: string, known: Partial<{ youtubeId: string }> = {}): Promise<number> {
  const { mtimeMs } = await stat(file)
  let title = '', artist = '', album = '', duration = 0, art: string | null = null
  let youtubeId = known.youtubeId ?? null
  try {
    const { common, format } = await parseFile(file, { duration: true })
    title = common.title?.trim() ?? ''
    artist = common.artist?.trim() ?? ''
    album = common.album?.trim() ?? ''
    duration = format.duration ?? 0
    const comments = (common.comments ?? []).map((c) => c.text ?? '').join(' ')
    youtubeId ??= /youtu\.be\/([\w-]{11})/.exec(comments)?.[1] ?? null
    if (common.picture?.[0]) art = await saveCover(common.picture[0].data)
  } catch {
    // Unreadable tags: the file name still says what it is.
  }
  if (!title) {
    const guess = parseSong(basename(file, extname(file)).replace(/^\d{1,3}[ ._-]+/, ''))
    title = guess.title
    artist ||= guess.artist
  }
  run(`INSERT INTO tracks (path, mtime, title, artist, album, duration, art, youtube_id, added_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (path) DO UPDATE SET mtime = excluded.mtime, title = excluded.title, artist = excluded.artist,
         album = excluded.album, duration = excluded.duration, art = excluded.art,
         youtube_id = COALESCE(excluded.youtube_id, youtube_id)`,
    file, mtimeMs, title, artist || 'Unknown artist', album, duration, art, youtubeId, Date.now())
  return get('SELECT id FROM tracks WHERE path = ?', file)!.id
}

export async function scanMusic(report: (done: number, total: number) => void): Promise<string> {
  const roots = [ensureMusicFolder(), ...getSettings().extraMusicFolders]
  const { files, unreadable } = await walk(roots, AUDIO)
  const key = (path: string) => path.toLowerCase()
  const known = new Map(all('SELECT id, path, mtime FROM tracks').map((r) => [key(r.path), r]))
  const found = new Set(files.map(key))
  let added = 0
  for (const [i, file] of files.entries()) {
    const row = known.get(key(file))
    const { mtimeMs } = await stat(file).catch(() => ({ mtimeMs: -1 }))
    if (mtimeMs >= 0 && row?.mtime !== mtimeMs) {
      await indexTrack(file)
      if (!row) added++
    }
    if (i % 10 === 0) report(i, files.length)
    if (added && added % 100 === 0) emit('music-changed', null)
  }
  // A file on an unplugged drive is unavailable, not deleted: keep it.
  const gone = [...known.values()].filter((r) => !found.has(key(r.path)) &&
    !unreadable.some((folder) => isInside(r.path, folder)))
  tx(() => gone.forEach((r) => run('DELETE FROM tracks WHERE id = ?', r.id)))
  emit('music-changed', null)
  return `${files.length} ${files.length === 1 ? 'song' : 'songs'}, ${added} new`
}

// ---------------------------------------------------------------- playlists

export function getPlaylists(): Playlist[] {
  return all(`
    SELECT p.id, p.name, COUNT(t.id) AS count, COALESCE(SUM(t.duration), 0) AS duration,
      (SELECT t2.art FROM playlist_tracks pt2 JOIN tracks t2 ON t2.id = pt2.track_id
       WHERE pt2.playlist_id = p.id AND t2.art IS NOT NULL ORDER BY pt2.position LIMIT 1) AS art
    FROM playlists p
    LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
    LEFT JOIN tracks t ON t.id = pt.track_id
    GROUP BY p.id ORDER BY p.created_at DESC, p.id DESC`)
    .map((r) => ({ id: r.id, name: r.name, count: r.count, duration: r.duration, art: imageUrl(r.art) }))
}

export const getPlaylistTracks = (id: number): Track[] =>
  all('SELECT t.* FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id WHERE pt.playlist_id = ? ORDER BY pt.position', id).map(toTrack)

export const createPlaylist = (name: string, sourceUrl: string | null = null): number =>
  run('INSERT INTO playlists (name, source_url, created_at) VALUES (?, ?, ?)', name.trim() || 'New playlist', sourceUrl, Date.now()).id

export function addToPlaylist(playlistId: number, trackIds: number[], position?: number): void {
  const last = get('SELECT COALESCE(MAX(position), 0) AS p FROM playlist_tracks WHERE playlist_id = ?', playlistId)!.p
  trackIds.forEach((trackId, i) =>
    run('INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)',
      playlistId, trackId, position ?? last + i + 1))
}

export function reorderPlaylist(playlistId: number, trackIds: number[]): void {
  tx(() => trackIds.forEach((trackId, i) =>
    run('UPDATE playlist_tracks SET position = ? WHERE playlist_id = ? AND track_id = ?', i + 1, playlistId, trackId)))
}
