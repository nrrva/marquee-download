import { net } from 'electron'
import type { CatalogArtist, CatalogResults, CatalogSong } from '@shared/types'
import { all, get } from './db'

// Apple's public music catalog says which songs exist. The audio itself is matched
// on YouTube Music at download time (see fetchSong in downloads.ts).

let nextCall = 0

async function itunes(path: string, params: Record<string, string>): Promise<any[]> {
  for (let attempt = 1; ; attempt++) {
    // The service allows about 20 requests a minute, so long discographies are paced.
    const wait = nextCall - Date.now()
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    nextCall = Date.now() + (attempt > 1 ? 3500 : 350)
    let response: Response
    try {
      response = await net.fetch(`https://itunes.apple.com/${path}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(25_000) })
    } catch {
      throw new Error('Couldn’t reach the music catalog. Check your internet connection.')
    }
    if (response.ok) return ((await response.json()) as { results: any[] }).results
    if (attempt === 5) throw new Error('The music catalog is busy. Wait a minute, then try again.')
    await new Promise((resolve) => setTimeout(resolve, attempt * 4000))
  }
}

const bigArt = (url?: string) => (url ? url.replace(/\/\d+x\d+(bb)?\.(jpg|png)$/, '/600x600bb.jpg') : null)

const toSong = (r: any): CatalogSong => ({
  id: String(r.trackId), title: r.trackName, artist: r.artistName, artistId: String(r.artistId ?? ''), album: (r.collectionName ?? '').replace(/ - (Single|EP)$/, ''),
  albumId: String(r.collectionId ?? ''), kind: / - Single$/.test(r.collectionName ?? '') ? 'single' : / - EP$/.test(r.collectionName ?? '') ? 'ep' : 'album',
  year: Number(String(r.releaseDate ?? '').slice(0, 4)) || null, number: (r.discNumber > 1 ? r.discNumber * 100 : 0) + (r.trackNumber ?? 0),
  duration: (r.trackTimeMillis ?? 0) / 1000, art: bigArt(r.artworkUrl100), clean: r.trackExplicitness === 'cleaned'
})
const isSong = (r: any) => r.wrapperType === 'track' && r.kind === 'song'

export async function searchCatalog(query: string): Promise<CatalogResults> {
  const term = query.trim()
  if (!term) return { artists: [], songs: [] }
  const [artists, songs] = await Promise.all([
    itunes('search', { term, media: 'music', entity: 'musicArtist', limit: '8' }),
    itunes('search', { term, media: 'music', entity: 'song', limit: '50' })
  ])
  const found = songs.filter(isSong)
  return {
    artists: artists.map((a): CatalogArtist => ({
      id: String(a.artistId), name: a.artistName, genre: a.primaryGenreName ?? '',
      art: bigArt(found.find((s) => s.artistId === a.artistId)?.artworkUrl100)
    })),
    songs: distinct(found.map(toSong))
  }
}

export const songKey = (title: string): string =>
  title.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[([][^)\]]*\b(feat|ft|with|remaster(ed)?|\d{4} (mix|remaster)|explicit|deluxe|bonus|album version|single version|mono|stereo)\b[^)\]]*[)\]]/g, '')
    .replace(/ - (\d{4} )?(remaster(ed)?|single version|album version|mono|stereo)( \d{4}| version)?$/g, '').replace(/[^\p{L}\p{N}]+/gu, '')

/** Keeps one copy of each song: albums before singles, uncensored before clean, then the earliest. */
export function distinct(songs: CatalogSong[]): CatalogSong[] {
  const rank = (s: CatalogSong) => (s.clean ? 10 : 0) + { album: 0, ep: 1, single: 2 }[s.kind]
  const best = new Map<string, CatalogSong>()
  for (const song of songs) {
    const key = `${songKey(song.title)}|${song.artist.toLowerCase()}`
    const other = best.get(key)
    if (!other || rank(song) < rank(other) || (rank(song) === rank(other) && (song.year ?? 9999) < (other.year ?? 9999))) best.set(key, song)
  }
  const keep = new Set(best.values())
  return songs.filter((s) => keep.has(s))
}

/** Every song by an artist, gathered album by album because one request stops at 200. */
export async function getArtistSongs(artistId: string): Promise<CatalogSong[]> {
  if (!/^\d+$/.test(artistId)) throw new Error('Unknown artist.')
  const albums = (await itunes('lookup', { id: artistId, entity: 'album', limit: '200' })).filter((r) => r.wrapperType === 'collection')
  const rows = new Map<number, any>()
  const add = (list: any[]) => list.filter(isSong).forEach((r) => rows.set(r.trackId, r))
  add(await itunes('lookup', { id: artistId, entity: 'song', limit: '200' }))

  let batch: string[] = []
  let size = 0
  const flush = async () => {
    if (batch.length) add(await itunes('lookup', { id: batch.join(','), entity: 'song', limit: '200' }))
    batch = []
    size = 0
  }
  for (const album of albums) {
    const have = [...rows.values()].filter((r) => r.collectionId === album.collectionId).length
    if (have >= album.trackCount) continue
    if (size + album.trackCount > 180) await flush()
    batch.push(String(album.collectionId))
    size += album.trackCount
  }
  await flush()

  const name = [...rows.values()].find((r) => String(r.artistId) === artistId)?.artistName?.toLowerCase()
  const mine = [...rows.values()].filter((r) => String(r.artistId) === artistId || (name && String(r.artistName).toLowerCase().includes(name))).map(toSong)
  return distinct(mine).sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.album.localeCompare(b.album) || a.number - b.number)
}

/** The song in the library this catalog entry already matches. */
export const ownedTrack = (song: Pick<CatalogSong, 'id'>): number | undefined => get('SELECT id FROM tracks WHERE catalog_id = ?', song.id)?.id

let suggestions: { day: string; songs: CatalogSong[] } | null = null

/** Up to eight songs from each favorite artist that aren't in the library yet. Worked out once a day. */
export async function getSuggestions(): Promise<CatalogSong[]> {
  const day = new Date().toDateString()
  if (suggestions?.day === day) return suggestions.songs.filter((s) => !ownedTrack(s))
  const artists = all(`SELECT artist, SUM(play_count + liked * 5 + 1) AS score FROM tracks
    WHERE artist != 'Unknown artist' GROUP BY artist COLLATE NOCASE ORDER BY score DESC LIMIT 6`)
  const have = new Set(all('SELECT title, artist FROM tracks').map((r) => `${songKey(r.title)}|${r.artist.toLowerCase()}`))
  const songs: CatalogSong[] = []
  for (const { artist } of artists) {
    const found = await searchCatalog(artist)
    songs.push(...found.songs.filter((s) => s.artist.toLowerCase().includes(artist.toLowerCase()) && !have.has(`${songKey(s.title)}|${artist.toLowerCase()}`)).slice(0, 8))
  }
  suggestions = { day, songs }
  return songs
}
