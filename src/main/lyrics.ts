import { readFile } from 'node:fs/promises'
import { net } from 'electron'
import { parseFile } from 'music-metadata'
import type { Lyrics } from '@shared/types'
import { get, run } from './db'

/** Lyrics saved earlier, then a .lrc file beside the song, then the song's own tags, then LRCLIB. */
export async function getLyrics(trackId: number, search: boolean): Promise<Lyrics | null> {
  const track = get('SELECT * FROM tracks WHERE id = ?', trackId)
  if (!track) return null
  const saved = get('SELECT * FROM lyrics WHERE track_id = ?', trackId)
  if (saved && !search) return { text: saved.text, source: saved.source, offset: saved.offset }

  const keep = (text: string, source: string): Lyrics => {
    run('INSERT OR REPLACE INTO lyrics (track_id, text, source, offset) VALUES (?, ?, ?, 0)', trackId, text, source)
    return { text, source, offset: 0 }
  }
  if (!search) {
    const beside = await readFile(track.path.replace(/\.[^.\\/]+$/, '.lrc'), 'utf8').catch(() => '')
    if (beside.trim()) return keep(beside, 'A lyrics file beside the song')
    const tagged = await parseFile(track.path).then(({ common }) => common.lyrics?.[0]?.text ?? '', () => '')
    if (tagged.trim()) return keep(tagged, 'The song’s own tags')
  }
  const text = await fromLrclib(track.title, track.artist, track.album, track.duration)
  return text ? keep(text, 'LRCLIB') : null
}

async function ask(path: string, params: Record<string, string>): Promise<any> {
  let response: Response
  try {
    response = await net.fetch(`${process.env.MARQUEE_LRCLIB ?? 'https://lrclib.net'}/api/${path}?${new URLSearchParams(params)}`, {
      headers: { 'user-agent': 'Marquee (desktop music player)' }, signal: AbortSignal.timeout(15_000)
    })
  } catch {
    throw new Error('Couldn’t reach the lyrics site. Check your internet connection.')
  }
  if (response.status === 404) return null
  if (!response.ok) throw new Error('The lyrics site isn’t answering right now. Try again later.')
  return response.json()
}

async function fromLrclib(title: string, artist: string, album: string, duration: number): Promise<string | null> {
  const clean = title.replace(/\s*[([](feat|ft|with)\b[^)\]]*[)\]]/i, '')
  const exact = album ? await ask('get', { track_name: clean, artist_name: artist, album_name: album, duration: String(Math.round(duration)) }) : null
  if (exact?.syncedLyrics) return exact.syncedLyrics
  const list: any[] = (await ask('search', { track_name: clean, artist_name: artist })) ?? []
  // A different length is usually a live or extended take, whose timing wouldn't fit.
  const near = list.filter((r) => Math.abs(r.duration - duration) < 6).sort((a, b) => Math.abs(a.duration - duration) - Math.abs(b.duration - duration))
  return near.find((r) => r.syncedLyrics)?.syncedLyrics ?? exact?.plainLyrics ?? near.find((r) => r.plainLyrics)?.plainLyrics ?? list.find((r) => r.plainLyrics)?.plainLyrics ?? null
}

export function saveLyrics(trackId: number, text: string, offset: number): void {
  if (!text.trim()) return void run('DELETE FROM lyrics WHERE track_id = ?', trackId)
  const source = get('SELECT text, source FROM lyrics WHERE track_id = ?', trackId)
  run('INSERT OR REPLACE INTO lyrics (track_id, text, source, offset) VALUES (?, ?, ?, ?)', trackId, text, source?.text === text ? source!.source : 'Added by you', offset)
}
