import { net } from 'electron'
import type { TitleKind, TmdbCandidate } from '@shared/types'
import { all, get, run } from './db'
import { emit, throttle } from './events'
import { cacheRemote } from './images'
import { getSettings } from './settings'

const IMAGE = 'https://image.tmdb.org/t/p'

class BadKeyError extends Error {}

/** Accepts both of TMDB's credentials: the short API key and the long read access token. */
async function tmdb(path: string, params: Record<string, string> = {}, key = getSettings().tmdbKey.trim()): Promise<any> {
  const isToken = key.length > 40
  const query = new URLSearchParams({ ...params, ...(isToken ? {} : { api_key: key }) })
  for (let attempt = 1; ; attempt++) {
    const response = await net.fetch(`https://api.themoviedb.org/3${path}?${query}`, isToken ? { headers: { Authorization: `Bearer ${key}` } } : {})
    if (response.ok) return response.json()
    if (response.status === 401) throw new BadKeyError('TMDB didn’t accept that key.')
    if (response.status !== 429 || attempt === 4) throw new Error(`TMDB answered ${response.status}.`)
    await new Promise((resolve) => setTimeout(resolve, attempt * 1500))
  }
}

const yearOf = (date?: string) => (date ? Number(date.slice(0, 4)) || null : null)
const apiKind = (kind: TitleKind) => (kind === 'movie' ? 'movie' : 'tv')

export async function searchTmdb(kind: TitleKind, query: string): Promise<TmdbCandidate[]> {
  if (!getSettings().tmdbKey) throw new Error('Add your TMDB key in Settings first.')
  const { results } = await tmdb(`/search/${apiKind(kind)}`, { query })
  return results.slice(0, 12).map((r: any) => ({
    id: r.id, name: r.title ?? r.name, year: yearOf(r.release_date ?? r.first_air_date), overview: r.overview ?? '',
    poster: r.poster_path ? `${IMAGE}/w185${r.poster_path}` : null
  }))
}

async function findMatch(kind: TitleKind, name: string, year: number | null): Promise<number | null> {
  const yearParam = kind === 'movie' ? 'year' : 'first_air_date_year'
  if (year) {
    const { results } = await tmdb(`/search/${apiKind(kind)}`, { query: name, [yearParam]: String(year) })
    if (results[0]) return results[0].id
  }
  const { results } = await tmdb(`/search/${apiKind(kind)}`, { query: name })
  return results[0]?.id ?? null
}

export async function matchTitle(titleId: number, tmdbId: number): Promise<void> {
  const title = get('SELECT kind FROM titles WHERE id = ?', titleId)
  if (!title) return
  const data = await tmdb(`/${apiKind(title.kind)}/${tmdbId}`)
  const [poster, backdrop] = await Promise.all([
    data.poster_path ? cacheRemote(`${IMAGE}/w500${data.poster_path}`, 'poster') : null,
    data.backdrop_path ? cacheRemote(`${IMAGE}/w1280${data.backdrop_path}`, 'backdrop') : null
  ])
  run(`UPDATE titles SET tmdb_id = ?, name = ?, year = ?, overview = ?, poster = ?, backdrop = ?, rating = ?, runtime = ?,
         genres = ?, fetched_at = ? WHERE id = ?`,
    tmdbId, data.title ?? data.name, yearOf(data.release_date ?? data.first_air_date), data.overview ?? '', poster, backdrop,
    data.vote_count ? data.vote_average : null, data.runtime || data.episode_run_time?.[0] || null,
    JSON.stringify((data.genres ?? []).map((g: any) => g.name)), Date.now(), titleId)
  if (title.kind === 'show') await fetchEpisodes(titleId, tmdbId)
}

async function fetchEpisodes(titleId: number, tmdbId: number): Promise<void> {
  for (const { season } of all('SELECT DISTINCT season FROM videos WHERE title_id = ? AND season IS NOT NULL', titleId)) {
    let data
    try {
      data = await tmdb(`/tv/${tmdbId}/season/${season}`)
    } catch (error) {
      if (error instanceof BadKeyError) throw error
      continue // TMDB numbers this show's seasons differently.
    }
    for (const episode of data.episodes ?? []) {
      const video = get('SELECT id FROM videos WHERE title_id = ? AND season = ? AND episode = ?', titleId, season, episode.episode_number)
      if (!video) continue
      const still = episode.still_path ? await cacheRemote(`${IMAGE}/w300${episode.still_path}`, 'still') : null
      run('UPDATE videos SET name = ?, overview = ?, still = COALESCE(?, still) WHERE title_id = ? AND season = ? AND episode = ?',
        episode.name ?? '', episode.overview ?? '', still, titleId, season, episode.episode_number)
    }
  }
}

/** Fills in titles that have no details yet. Returns a message only when something needs attention. */
export async function fetchMissingMetadata(report: (done: number, total: number) => void): Promise<string | null> {
  if (!getSettings().tmdbKey) return null
  const announce = throttle(() => emit('video-changed', null), 1500)
  const monthAgo = Date.now() - 30 * 86_400_000
  const rows = all(`SELECT id, kind, name, year FROM titles t
                    WHERE kind <> 'clip' AND (tmdb_id IS NULL AND COALESCE(fetched_at, 0) < ?)`, monthAgo)
  for (const [i, row] of rows.entries()) {
    report(i, rows.length)
    try {
      const match = await findMatch(row.kind, row.name, row.year)
      if (match) await matchTitle(row.id, match)
      else run('UPDATE titles SET fetched_at = ? WHERE id = ?', Date.now(), row.id)
      announce()
    } catch (error) {
      if (error instanceof BadKeyError) return 'TMDB didn’t accept your key. Check it in Settings.'
      if (/net::/.test(String(error))) return 'Offline, so posters will be fetched next time.'
    }
  }
  // Episodes that arrived after their show was matched.
  for (const row of all(`SELECT DISTINCT t.id, t.tmdb_id FROM titles t JOIN videos v ON v.title_id = t.id
                         WHERE t.kind = 'show' AND t.tmdb_id IS NOT NULL AND v.name = '' AND v.added_at > t.fetched_at`)) {
    await fetchEpisodes(row.id, row.tmdb_id).catch(() => {})
    run('UPDATE titles SET fetched_at = ? WHERE id = ?', Date.now(), row.id)
  }
  return null
}

export async function checkTmdbKey(key: string): Promise<{ ok: boolean; message: string }> {
  try {
    await tmdb('/configuration', {}, key.trim())
    return { ok: true, message: 'Key works.' }
  } catch (error) {
    return { ok: false, message: error instanceof BadKeyError ? error.message : 'Couldn’t reach TMDB.' }
  }
}
