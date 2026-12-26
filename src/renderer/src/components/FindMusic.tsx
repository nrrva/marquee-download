import { useEffect, useMemo, useState } from 'react'
import { Check, Download, LoaderCircle, Music2, RotateCcw, UserRound } from 'lucide-react'
import type { CatalogResults, CatalogSong } from '@shared/types'
import { api } from '../api'
import { clock, count } from '../format'
import { fail, notify, useData } from '../state/data'
import { go } from '../state/nav'
import { Art, Button, SearchBox } from './ui'

// Kept outside the component so results are still there after visiting another screen.
let last: { query: string; results: CatalogResults | null } = { query: '', results: null }

export function FindMusic() {
  const [query, setQuery] = useState(last.query)
  const [results, setResults] = useState(last.results)
  const [busy, setBusy] = useState(false)
  const search = () => {
    if (!query.trim()) return
    setBusy(true)
    api.searchCatalog(query).then((found) => { last = { query, results: found }; setResults(found) }, fail).finally(() => setBusy(false))
  }
  return (
    <div className="flex max-w-4xl flex-col gap-7">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); search() }}>
        <SearchBox autoFocus value={query} onChange={(v) => { setQuery(v); if (!v) { last = { query: '', results: null }; setResults(null) } }} placeholder="Artist, song or album" className="h-11! flex-1" />
        <Button type="submit" tone="bulb" className="h-11!" disabled={busy || !query.trim()}>{busy ? 'Searching…' : 'Search'}</Button>
      </form>
      {!results && !busy && <p className="leading-relaxed text-dim">Choose an artist to see and download all their songs. You get the studio recording with its album cover, never the music video.</p>}
      {results && !results.artists.length && !results.songs.length && <p className="text-dim">Nothing found for “{last.query}”.</p>}
      {results && results.artists.length > 0 && (
        <section className="flex flex-col gap-3"><h2 className="text-lg font-bold">Artists</h2>
          <div className="flex gap-5 overflow-x-auto pb-2">
            {results.artists.map((a) => (
              <button key={a.id} type="button" onClick={() => go({ name: 'artist', id: a.id, label: a.name })} className="group w-32 shrink-0 text-center">
                <Art src={a.art} icon={UserRound} size={36} className="mb-2 aspect-square w-full rounded-full ring-bulb group-hover:ring-2" />
                <div className="line-clamp-2 font-semibold">{a.name}</div><div className="truncate text-xs text-dim">{a.genre}</div>
              </button>
            ))}
          </div>
        </section>
      )}
      {results && results.songs.length > 0 && <section><h2 className="mb-2 text-lg font-bold">Songs</h2>{results.songs.map((s) => <SongRow key={s.id} song={s} showArtist />)}</section>}
    </div>
  )
}

export function SongRow({ song, showArtist, number }: { song: CatalogSong; showArtist?: boolean; number?: boolean }) {
  const owned = useData((s) => s.tracks.some((t) => t.catalogId === song.id))
  const job = useData((s) => s.downloads.find((d) => d.youtubeId === `song:${song.id}` && !['done', 'canceled'].includes(d.status)))
  return (
    <div className="flex items-center gap-4 rounded-md px-2 py-1.5 [content-visibility:auto] [contain-intrinsic-size:auto_52px] hover:bg-card">
      {number ? <span className="w-7 text-right text-faint tabular-nums">{song.number % 100 || ''}</span> : <Art src={song.art} className="size-10 rounded" />}
      <div className="min-w-0 flex-1"><div className="truncate font-semibold">{song.title}</div>{showArtist ? <button type="button" onClick={() => go({ name: 'artist', id: song.artistId, label: song.artist })} className="block max-w-full truncate text-dim hover:text-text hover:underline">{song.artist}</button> : song.artist && !number && <div className="truncate text-dim">{song.artist}</div>}</div>
      {showArtist && <span className="w-52 truncate text-dim">{song.album}</span>}
      <span className="w-12 text-right text-dim tabular-nums">{clock(song.duration)}</span>
      <div className="flex w-32 justify-end">
        {owned ? <span className="flex h-9 items-center gap-2 text-dim"><Check size={16} className="text-bulb" />In library</span>
          : job && job.status !== 'failed' ? <span className="flex h-9 items-center gap-2 text-dim tabular-nums"><LoaderCircle size={16} className="animate-spin" />{job.status === 'queued' ? 'Waiting' : job.status === 'processing' ? 'Finishing' : `${Math.round(job.progress * 100)}%`}</span>
          : <Button icon={job ? RotateCcw : Download} title={job?.error ?? undefined} aria-label={`Download ${song.title}`} onClick={() => (job ? api.retryDownload(job.id) : api.downloadSongs([song], null)).catch(fail)}>{job ? 'Retry' : 'Get'}</Button>}
      </div>
    </div>
  )
}

const VERSION = /\b(live|remix|mixed|karaoke|instrumental|acoustic|demo|edit|commentary|interview|radio|sped up|slowed|a cappella|rehearsal|outtake|take \d+)\b/i
const cache = new Map<string, CatalogSong[]>()

export function ArtistView({ id, label }: { id: string; label: string }) {
  const [songs, setSongs] = useState<CatalogSong[] | null>(cache.get(id) ?? null)
  const [problem, setProblem] = useState<string | null>(null)
  const [everything, setEverything] = useState(false)
  const [query, setQuery] = useState('')
  const tracks = useData((s) => s.tracks)
  const load = () => { setProblem(null); api.getArtistSongs(id).then((all) => { cache.set(id, all); setSongs(all) }, (e: Error) => setProblem(e.message)) }
  useEffect(() => { if (!songs) load() }, [id]) // eslint-disable-line

  const shown = useMemo(() => (songs ?? []).filter((s) => (everything || !(VERSION.test(s.title) || /\b(live|karaoke|remixes|instrumentals?)\b/i.test(s.album))) && `${s.title} ${s.album}`.toLowerCase().includes(query.trim().toLowerCase())), [songs, everything, query])
  const albums = useMemo(() => {
    const groups = new Map<string, CatalogSong[]>()
    shown.forEach((s) => groups.set(s.albumId, [...(groups.get(s.albumId) ?? []), s]))
    return [...groups.values()]
  }, [shown])
  const owned = useMemo(() => new Set(tracks.map((t) => t.catalogId)), [tracks])
  const missing = shown.filter((s) => !owned.has(s.id))
  const hidden = (songs?.length ?? 0) - shown.length
  const get = (list: CatalogSong[], playlist: string | null) => api.downloadSongs(list, playlist).then(({ queued }) => notify(`${count(queued, 'song')} added to downloads`), fail)

  return (
    <div className="flex flex-col gap-8 px-8 pb-10">
      <header className="flex items-end gap-6">
        <Art src={shown[0]?.art ?? null} icon={UserRound} size={52} className="size-44 rounded-full" />
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <h1 className="display text-4xl leading-tight">{label}</h1>
          <p className="text-dim">{songs ? `${count(shown.length, 'song')} on ${count(albums.length, 'release')}` : problem ? '' : 'Collecting every song. Long discographies take up to a minute.'}</p>
          {songs && <div className="flex flex-wrap items-center gap-2">
            <Button tone="bulb" icon={Download} disabled={!missing.length} onClick={() => get(shown, label)}>{missing.length ? `Download all ${missing.length} songs` : 'You have them all'}</Button>
            <label className="flex h-9 items-center gap-2 px-2 text-dim"><input type="checkbox" checked={everything} onChange={(e) => setEverything(e.target.checked)} className="size-4 accent-bulb" />Include live, remixes and demos</label>
            <SearchBox value={query} onChange={setQuery} placeholder="Filter songs" className="ml-auto w-56" />
          </div>}
        </div>
      </header>
      {problem && <div className="flex items-center gap-4"><p className="text-bad">{problem}</p><Button onClick={load}>Try again</Button></div>}
      {albums.map((list) => {
        const need = list.filter((s) => !owned.has(s.id))
        return (
          <section key={list[0].albumId} className="flex gap-6 [content-visibility:auto] [contain-intrinsic-size:auto_300px]">
            <div className="w-36 shrink-0"><Art src={list[0].art} icon={Music2} size={32} className="aspect-square w-full rounded-lg" /></div>
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex items-center gap-3"><h2 className="truncate text-base font-bold">{list[0].album}</h2><span className="text-dim">{list[0].year}</span>
                {need.length > 1 && <Button className="ml-auto" onClick={() => get(need, null)}>Get {need.length} songs</Button>}</div>
              {list.map((s) => <SongRow key={s.id} song={s} number />)}
            </div>
          </section>
        )
      })}
      {songs && hidden > 0 && !query && !everything && <p className="text-dim">{count(hidden, 'live or alternate version')} hidden.</p>}
    </div>
  )
}
