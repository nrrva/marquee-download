import { rm, stat, statfs } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { StorageItem, StorageReport } from '@shared/types'
import { all, run } from './db'
import { measure } from './files'
import { paths } from './paths'
import { removeEpisodeOffline } from './podcasts'
import { stopSpeech } from './speech'
import { getSettings } from './settings'

async function sizes(sql: string): Promise<{ bytes: number; count: number }> {
  const found = await Promise.all(all(sql).map((r) => stat(r.path).then((s) => s.size, () => null)))
  const real = found.filter((n) => n !== null)
  return { bytes: real.reduce((n, v) => n + v, 0), count: real.length }
}

/** Files the video editor made that no project uses any more. */
async function unusedFilm(): Promise<{ ids: string[]; files: string[]; bytes: number }> {
  const projects = all('SELECT content, thumb FROM films')
  const text = projects.map((r) => r.content).join('\n')
  const rows = all('SELECT id, path, play_path, strip FROM film_media')
  const keep = new Set(projects.map((r) => r.thumb))
  const ids: string[] = []
  for (const r of rows) {
    if (text.includes(r.id)) for (const p of [r.path, r.play_path, r.strip]) keep.add(p && basename(p))
    else ids.push(r.id)
  }
  // Anything from the last hour may belong to a project that hasn't saved yet.
  const files = (await measure(paths.film)).files.filter((f) => !keep.has(basename(f.path)) && Date.now() - f.changed > 3600_000)
  return { ids, files: files.map((f) => f.path), bytes: files.reduce((n, f) => n + f.bytes, 0) }
}

export async function getStorage(): Promise<StorageReport> {
  const [music, videos, photos, audiobooks, reads, podcasts, film, unused, designs, models, bin, images, temp, database] = await Promise.all([
    sizes('SELECT path FROM tracks'), sizes('SELECT path FROM videos'), sizes('SELECT path FROM photos'), sizes('SELECT path FROM book_files'), sizes('SELECT path FROM reads'),
    measure(paths.podcasts), measure(paths.film), unusedFilm(), measure(paths.designs), measure(paths.models), measure(paths.bin), measure(paths.images), measure(paths.temp),
    stat(paths.database).then((s) => s.size, () => 0)
  ])
  const disk = await statfs(getSettings().musicFolder).catch(() => statfs(paths.images))
  const items: StorageItem[] = [
    { id: 'music', label: 'Music', note: 'Songs in your music folders', ...music, clear: null },
    { id: 'videos', label: 'Movies and shows', note: 'Files in your movie and TV folders', ...videos, clear: null },
    { id: 'photos', label: 'Photos', note: 'Pictures in your photo folders', ...photos, clear: null },
    { id: 'audiobooks', label: 'Audiobooks', note: 'Files in your audiobook folders', ...audiobooks, clear: null },
    { id: 'reads', label: 'Books', note: 'EPUBs, PDFs and comics', ...reads, clear: null },
    { id: 'podcasts', label: 'Downloaded podcasts', note: 'Episodes saved to play offline', bytes: podcasts.bytes, count: podcasts.files.length, clear: podcasts.files.length ? 'Removes the downloaded copies. You can still stream every episode.' : null },
    { id: 'film', label: 'Video editor', note: 'Working copies, voiceovers and thumbnails for your projects', bytes: film.bytes - unused.bytes, count: null, clear: null },
    { id: 'unused', label: 'Leftover video files', note: 'Working copies no project uses any more', bytes: unused.bytes, count: null, clear: unused.bytes ? 'Deletes working copies that no project uses. Your original videos stay.' : null },
    { id: 'designs', label: 'Photo projects', note: 'Layers in the photo editor', bytes: designs.bytes, count: null, clear: null },
    { id: 'models', label: 'Voices and smart tools', note: 'Read-aloud voices, captions and background removal', bytes: models.bytes, count: null, clear: models.bytes ? 'Removes the voices, captions and background removal downloads. Each one downloads again when you next use it.' : null },
    { id: 'bin', label: 'Helper programs', note: 'yt-dlp, FFmpeg and Deno', bytes: bin.bytes, count: null, clear: null },
    { id: 'cache', label: 'Covers and temporary files', note: 'Album covers, posters and thumbnails', bytes: images.bytes + temp.bytes, count: null, clear: null },
    { id: 'database', label: 'Your library', note: 'Playlists, documents, notes and everything else you make', bytes: database, count: null, clear: null }
  ]
  return { free: disk.bavail * disk.bsize, total: disk.blocks * disk.bsize, items: items.sort((a, b) => b.bytes - a.bytes), averageSong: music.count ? music.bytes / music.count : 4.2e6 }
}

export async function clearStorage(id: string): Promise<void> {
  if (id === 'podcasts') for (const r of all('SELECT id FROM episodes WHERE file IS NOT NULL')) await removeEpisodeOffline(r.id)
  else if (id === 'models') { stopSpeech(); await rm(paths.models, { recursive: true, force: true, maxRetries: 3 }) }
  else if (id === 'unused') {
    const { ids, files } = await unusedFilm()
    for (const file of files) await rm(join(file), { force: true }).catch(() => {})
    for (const media of ids) run('DELETE FROM film_media WHERE id = ?', media)
  }
}
