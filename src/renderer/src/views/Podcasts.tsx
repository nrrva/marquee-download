import { useEffect, useState } from 'react'
import { Check, CircleCheck, CloudDownload, LoaderCircle, Pause, Play, Podcast as PodcastIcon, Trash2 } from 'lucide-react'
import type { Episode, PodcastResult } from '@shared/types'
import { api } from '../api'
import { Art, Button, Empty, IconButton, Page, Progress, SearchBox } from '../components/ui'
import { date, length } from '../format'
import { fail, notify, useData } from '../state/data'
import { go } from '../state/nav'
import { current, playEpisode, toggle, usePlayer } from '../state/player'

export function PodcastsView() {
  const { podcasts, versions } = useData()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<PodcastResult[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [latest, setLatest] = useState<Episode[]>([])
  useEffect(() => { api.getRecentEpisodes().then(setLatest, fail) }, [versions.podcasts])

  const follow = (feedUrl: string) => {
    setBusy(feedUrl)
    api.followPodcast(feedUrl).then((id) => { setResults(null); setQuery(''); go({ name: 'podcast', id }) }, fail).finally(() => setBusy(null))
  }
  const search = () => {
    const text = query.trim()
    if (/^https?:\/\//i.test(text)) return follow(text)
    if (!text) return setResults(null)
    setBusy('search')
    api.searchPodcasts(text).then(setResults, fail).finally(() => setBusy(null))
  }

  return (
    <Page title="Podcasts">
      <form className="flex max-w-2xl gap-2" onSubmit={(e) => { e.preventDefault(); search() }}>
        <SearchBox value={query} onChange={(v) => { setQuery(v); if (!v) setResults(null) }} placeholder="Search podcasts, or paste a feed address" className="h-11! flex-1" />
        <Button type="submit" tone="bulb" className="h-11!" disabled={!query.trim() || busy !== null}>{busy === 'search' ? 'Searching…' : 'Search'}</Button>
      </form>
      {results ? (
        results.length ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-5">
            {results.map((r) => {
              const mine = podcasts.find((p) => p.feedUrl === r.feedUrl)
              return (
                <div key={r.feedUrl} className="flex flex-col gap-2">
                  <Art src={r.art} icon={PodcastIcon} size={36} className="aspect-square w-full rounded-lg" />
                  <div className="flex-1"><div className="line-clamp-2 font-semibold">{r.title}</div><div className="truncate text-xs text-dim">{r.author}</div></div>
                  {mine ? <Button onClick={() => go({ name: 'podcast', id: mine.id })}>Open</Button> : <Button disabled={busy !== null} onClick={() => follow(r.feedUrl)}>{busy === r.feedUrl ? 'Following…' : 'Follow'}</Button>}
                </div>
              )
            })}
          </div>
        ) : <p className="text-dim">No podcasts match “{query}”.</p>
      ) : podcasts.length ? <>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-5">
          {podcasts.map((p) => (
            <button key={p.id} type="button" onClick={() => go({ name: 'podcast', id: p.id })} className="group text-left">
              <Art src={p.art} icon={PodcastIcon} size={36} className="mb-2 aspect-square w-full rounded-lg ring-bulb group-hover:ring-2" />
              <div className="truncate font-semibold">{p.title}</div><div className="text-xs text-dim">{date(p.latestAt)}</div>
            </button>
          ))}
        </div>
        <section><h2 className="mb-2 text-lg font-bold">Latest episodes</h2>{latest.map((e) => <EpisodeRow key={e.id} episode={e} showPodcast />)}</section>
      </> : <Empty icon={PodcastIcon} title="Follow your first podcast">Search by name above. Marquee checks for new episodes each time it opens and remembers where you stopped.</Empty>}
    </Page>
  )
}

export function PodcastView({ id }: { id: number }) {
  const podcast = useData((s) => s.podcasts.find((p) => p.id === id))
  const version = useData((s) => s.versions.podcasts)
  const [episodes, setEpisodes] = useState<Episode[]>([])
  const [query, setQuery] = useState('')
  useEffect(() => { api.getEpisodes(id).then(setEpisodes, fail) }, [id, version])
  if (!podcast) return null
  const shown = episodes.filter((e) => e.title.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <div className="flex flex-col gap-7 px-8 pb-10">
      <header className="flex gap-6">
        <Art src={podcast.art} icon={PodcastIcon} size={44} className="size-44 rounded-lg" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <h1 className="display text-3xl leading-tight">{podcast.title}</h1>
          <p className="text-dim">{podcast.author}</p>
          <p className="line-clamp-3 max-w-[70ch] leading-relaxed text-dim">{podcast.description}</p>
          <div className="mt-auto flex items-center gap-2">
            <SearchBox value={query} onChange={setQuery} placeholder="Search episodes" className="w-60" />
            <Button onClick={() => { api.unfollowPodcast(id).then(() => notify(`Unfollowed ${podcast.title}`), fail); go({ name: 'podcasts' }) }}>Unfollow</Button>
          </div>
        </div>
      </header>
      <div>{shown.map((e) => <EpisodeRow key={e.id} episode={e} />)}</div>
    </div>
  )
}

function EpisodeRow({ episode: e, showPodcast }: { episode: Episode; showPodcast?: boolean }) {
  const on = usePlayer((s) => current(s)?.key === `episode:${e.id}`)
  const playing = usePlayer((s) => s.playing) && on
  const [open, setOpen] = useState(false)
  return (
    <article className="flex gap-4 rounded-lg p-3 [contain-intrinsic-size:auto_96px] [content-visibility:auto] hover:bg-card">
      <button type="button" aria-label={playing ? 'Pause' : `Play ${e.title}`} onClick={() => (on ? toggle() : playEpisode(e))}
        className="flex size-11 shrink-0 items-center justify-center rounded-full bg-raised hover:bg-bulb hover:text-black">
        {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" className="ml-0.5" />}
      </button>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="min-w-0 flex-1 text-left">
        <div className={`font-semibold ${on ? 'text-bulb' : e.finished ? 'text-dim' : ''}`}>{e.title}</div>
        <p className={`leading-relaxed text-dim ${open ? 'max-w-[75ch] whitespace-pre-line' : 'line-clamp-1'}`}>{e.description}</p>
        <div className="mt-1 flex items-center gap-4 text-xs text-faint">
          {showPodcast && <span className="truncate">{e.podcastTitle}</span>}<span>{date(e.publishedAt)}</span>
          {e.duration > 0 && <span>{e.position > 0 ? `${length(e.duration - e.position)} left` : length(e.duration)}</span>}
          {e.position > 0 && e.duration > 0 && <Progress value={e.position / e.duration} className="w-24" />}
        </div>
      </button>
      {typeof e.offline === 'number' ? <span className="flex items-center gap-2 text-xs text-dim tabular-nums"><LoaderCircle size={16} className="animate-spin" />{Math.round(e.offline * 100)}%</span>
        : e.offline === 'saved' ? <IconButton icon={Trash2} label="Remove offline copy" onClick={() => api.removeEpisodeOffline(e.id).catch(fail)} />
        : <IconButton icon={CloudDownload} label="Save for offline" onClick={() => api.saveEpisodeOffline(e.id).catch(fail)} />}
      <IconButton icon={e.finished ? CircleCheck : Check} active={e.finished} label={e.finished ? 'Mark unplayed' : 'Mark played'} onClick={() => api.setEpisodeFinished(e.id, !e.finished).catch(fail)} />
    </article>
  )
}
