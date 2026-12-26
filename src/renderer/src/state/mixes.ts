import type { Track } from '@shared/types'

export interface Mix { id: string; name: string; about: string; tracks: Track[] }

/** The same numbers all day, new ones tomorrow. */
function dice(seed: string): () => number {
  let a = [...seed].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261)
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const DAY = 86_400_000
const primary = (artist: string) => artist.split(/,| & | feat\.? | ft\.? | x /i)[0].trim()

/** Playlists that make themselves from what's in the library and what gets played. */
export function makeMixes(tracks: Track[], playlists: number[][], now = Date.now()): Mix[] {
  const day = new Date(now).toDateString()
  now = new Date(day).getTime()
  const pick = (list: Track[], n: number, seed: string) => {
    const roll = dice(day + seed)
    return list.map((t) => [roll(), t] as const).sort((a, b) => a[0] - b[0]).slice(0, n).map(([, t]) => t)
  }
  const mixes: Mix[] = []
  const add = (id: string, name: string, about: string, list: Track[], least = 5) => { if (list.length >= least) mixes.push({ id, name, about, tracks: list }) }

  const byArtist = new Map<string, Track[]>()
  for (const t of tracks) {
    const name = primary(t.artist)
    if (name && name !== 'Unknown artist') byArtist.set(name.toLowerCase(), [...(byArtist.get(name.toLowerCase()) ?? []), t])
  }
  const love = (t: Track) => t.plays + (t.liked ? 5 : 0)
  const favorites = [...byArtist.entries()].map(([key, list]) => ({ key, name: primary(list[0].artist), list, score: list.reduce((n, t) => n + love(t), 0) }))
    .filter((a) => a.score > 0).sort((a, b) => b.score - a.score)

  // Artists belong together when their songs share playlists.
  const artistOf = new Map(tracks.map((t) => [t.id, primary(t.artist).toLowerCase()]))
  const near = new Map<string, Map<string, number>>()
  for (const list of playlists) {
    const names = [...new Set(list.map((id) => artistOf.get(id)).filter((a): a is string => !!a))]
    if (names.length > 60) continue
    for (const a of names) for (const b of names) if (a !== b) {
      const row = near.get(a) ?? near.set(a, new Map()).get(a)!
      row.set(b, (row.get(b) ?? 0) + 1)
    }
  }
  const used = new Set<string>()
  for (const favorite of favorites) {
    if (mixes.length === 4) break
    if (used.has(favorite.key)) continue
    const friends = [...(near.get(favorite.key) ?? [])].sort((a, b) => b[1] - a[1]).map(([name]) => name).filter((name) => !used.has(name)).slice(0, 5)
    // Without shared playlists, the next favorites keep it company.
    for (const other of favorites) if (friends.length < 3 && other !== favorite && !used.has(other.key) && !friends.includes(other.key)) friends.push(other.key)
    const own = pick(favorite.list, 15, favorite.key)
    const rest = pick(friends.flatMap((name) => byArtist.get(name) ?? []), 35 - own.length, `${favorite.key}+`)
    ;[favorite.key, ...friends].forEach((name) => used.add(name))
    const names = [favorite.name, ...friends.map((name) => primary(byArtist.get(name)![0].artist))]
    add(`daily-${mixes.length + 1}`, `Daily mix ${mixes.length + 1}`, names.slice(0, 3).join(', '), pick([...own, ...rest], 50, 'order'), 8)
  }

  add('repeat', 'On repeat', 'What you’ve played most lately', tracks.filter((t) => t.plays > 1 && (t.lastPlayedAt ?? 0) > now - 30 * DAY).sort((a, b) => b.plays - a.plays).slice(0, 40))
  add('rediscover', 'Rediscover', 'Favorites you haven’t heard in a month', pick(tracks.filter((t) => love(t) > 2 && (t.lastPlayedAt ?? 0) < now - 30 * DAY), 40, 'rediscover'))
  add('fresh', 'Just added', 'Everything from the last two weeks', tracks.filter((t) => t.addedAt > now - 14 * DAY).slice(0, 60))
  add('unheard', 'Never played', 'Songs waiting for a first listen', pick(tracks.filter((t) => !t.plays), 40, 'unheard'))
  add('liked', 'Liked, shuffled', 'A new order every day', pick(tracks.filter((t) => t.liked), 60, 'liked'))
  for (const a of favorites.slice(0, 4)) add(`artist-${a.key}`, `This is ${a.name}`, 'Most played first', [...a.list].sort((x, y) => love(y) - love(x)).slice(0, 50), 6)
  return mixes
}
