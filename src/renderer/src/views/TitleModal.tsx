import { useEffect, useState } from 'react'
import { Check, CircleCheck, ExternalLink, Play, SearchCheck, Trash2, X } from 'lucide-react'
import type { TitleDetail, TmdbCandidate, Video } from '@shared/types'
import { api } from '../api'
import { episodeCode, Letterboard } from '../components/Poster'
import { Art, Button, IconButton, Modal, Progress, TextInput } from '../components/ui'
import { length } from '../format'
import { fail, notify, useData } from '../state/data'
import { openTitle, watch } from '../state/nav'

const close = () => openTitle(null)

export function TitleModal({ id }: { id: number }) {
  const version = useData((s) => s.versions.video)
  const hasKey = useData((s) => !!s.settings?.tmdbKey)
  const [title, setTitle] = useState<TitleDetail | null>(null)
  const [season, setSeason] = useState<number | null>(null)
  const [fixing, setFixing] = useState(false)

  useEffect(() => {
    api.getTitle(id).then((t) => {
      if (!t) return close()
      setTitle(t)
      setSeason((s) => s ?? t.videos.find((v) => v.id === t.nextUp)?.season ?? null)
    }, fail)
  }, [id, version])

  if (!title) return null
  const up = title.videos.find((v) => v.id === title.nextUp) ?? title.videos[0]
  const seasons = [...new Set(title.videos.map((v) => v.season))]
  const show = title.kind === 'show'
  const runtime = show ? null : up.duration ? length(up.duration) : title.runtime ? `${title.runtime} min` : null
  const facts = [title.year, runtime, title.rating ? `${title.rating.toFixed(1)} out of 10` : null, title.genres.join(', ')].filter(Boolean)
  const markAll = !show || title.videos.length === 1

  return (
    <Modal title={title.name} onClose={close} className="w-[860px]">
      <div className="max-h-[86vh] overflow-y-auto">
        <div className="relative flex h-[380px] items-end">
          <div className="absolute inset-0">
            {title.backdrop ? <img src={title.backdrop} alt="" className="size-full object-cover" /> : <div className="h-full opacity-50"><Letterboard name="" wide /></div>}
            <div className="absolute inset-0 bg-linear-to-t from-card to-transparent to-80%" />
          </div>
          <IconButton icon={X} label="Close" onClick={close} className="absolute! top-4 right-4 rounded-full! bg-black/70 text-white" />
          <div className="relative flex w-full flex-col gap-4 p-8 pb-5">
            <h2 className="display text-4xl leading-tight">{title.name}</h2>
            <div className="flex flex-wrap items-center gap-2">
              <Button big tone="bulb" icon={Play} autoFocus onClick={() => watch(title.id, up.id)}>
                {up.position > 0 ? 'Resume' : 'Play'}{show && ` ${episodeCode(up.season, up.episode)}`}
              </Button>
              {markAll && <Button big icon={up.watched ? CircleCheck : Check} onClick={() => api.setWatched(up.id, !up.watched).catch(fail)}>{up.watched ? 'Watched' : 'Mark watched'}</Button>}
              <IconButton icon={ExternalLink} label="Open in another player" onClick={() => api.openExternally(up.id).catch(fail)} />
              {title.kind === 'clip' && <IconButton icon={Trash2} label="Move to Recycle Bin" onClick={() => { close(); api.deleteClip(title.id).then(() => notify(`Moved “${title.name}” to the Recycle Bin`), fail) }} />}
              {hasKey && title.kind !== 'clip' && <IconButton icon={SearchCheck} label="Fix wrong match" onClick={() => setFixing(!fixing)} active={fixing} />}
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-5 px-8 pb-8">
          {up.position > 0 && !show && <div className="flex items-center gap-3 text-dim"><Progress value={up.position / up.duration} className="w-64" />{length(up.duration - up.position)} left</div>}
          <ul className="flex flex-wrap gap-x-5 gap-y-1 text-dim">{facts.map((f) => <li key={f}>{f}</li>)}</ul>
          {title.overview && <p className="max-w-[68ch] text-[15px] leading-relaxed selectable">{title.overview}</p>}
          {fixing && <FixMatch title={title} onDone={() => setFixing(false)} />}
          {show && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-3">
                <h3 className="text-base font-bold">Episodes</h3>
                {seasons.length > 1 && (
                  <select aria-label="Season" value={season ?? 1} onChange={(e) => setSeason(Number(e.target.value))} className="h-9 rounded-md bg-raised px-3 outline-none focus-visible:outline-2 focus-visible:outline-bulb">
                    {seasons.map((s) => <option key={s} value={s ?? 1}>{s === 0 ? 'Specials' : `Season ${s ?? 1}`}</option>)}
                  </select>
                )}
              </div>
              <ul>{title.videos.filter((v) => seasons.length === 1 || v.season === season).map((v) => <EpisodeRow key={v.id} video={v} />)}</ul>
            </div>
          )}
          {!show && title.videos.length > 1 && (
            <div><h3 className="mb-2 text-base font-bold">Files</h3>
              {title.videos.map((v) => <button key={v.id} type="button" onClick={() => watch(title.id, v.id)} className="block w-full truncate rounded p-2 text-left text-dim hover:bg-raised hover:text-text">{v.fileName}</button>)}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}

const EpisodeRow = ({ video: v }: { video: Video }) => (
  <li className="flex items-center gap-4 rounded-lg p-2 hover:bg-raised">
    <button type="button" aria-label={`Play episode ${v.episode ?? v.fileName}`} onClick={() => watch(v.titleId, v.id)} className="group relative">
      <Art src={v.still} icon={Play} className="h-[74px] w-[132px] rounded" />
      {v.position > 0 && <Progress value={v.position / v.duration} className="absolute inset-x-2 bottom-2" />}
    </button>
    <button type="button" tabIndex={-1} onClick={() => watch(v.titleId, v.id)} className="min-w-0 flex-1 text-left">
      <div className="truncate font-semibold">{v.episode !== null && `${v.episode}. `}{v.name || (v.episode === null ? v.fileName : `Episode ${v.episode}`)}</div>
      {v.overview && <p className="line-clamp-2 text-dim">{v.overview}</p>}
      {v.duration > 0 && <div className="text-xs text-faint">{length(v.duration)}</div>}
    </button>
    <IconButton icon={v.watched ? CircleCheck : Check} active={v.watched} label={v.watched ? 'Mark unwatched' : 'Mark watched'} onClick={() => api.setWatched(v.id, !v.watched).catch(fail)} />
  </li>
)

function FixMatch({ title, onDone }: { title: TitleDetail; onDone: () => void }) {
  const [query, setQuery] = useState(title.name)
  const [results, setResults] = useState<TmdbCandidate[] | null>(null)
  const search = () => api.searchTmdb(title.kind, query).then(setResults, fail)
  return (
    <div className="flex flex-col gap-3 rounded-lg bg-bg p-4">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void search() }}>
        <TextInput autoFocus aria-label="Search TMDB" value={query} onChange={(e) => setQuery(e.target.value)} />
        <Button type="submit" tone="bulb">Search TMDB</Button>
      </form>
      {results?.length === 0 && <p className="text-dim">No matches. Try fewer words.</p>}
      <div className="max-h-72 overflow-y-auto">
        {results?.map((r) => (
          <button key={r.id} type="button" className="flex w-full items-center gap-3 rounded p-2 text-left hover:bg-raised"
            onClick={() => api.matchTitle(title.id, r.id).then(() => { notify(`Matched to ${r.name}`); onDone() }, fail)}>
            <Art src={r.poster} className="h-[69px] w-[46px] rounded" />
            <div className="min-w-0"><div className="font-semibold">{r.name} <span className="font-normal text-dim">{r.year}</span></div><p className="line-clamp-2 text-xs text-dim">{r.overview}</p></div>
          </button>
        ))}
      </div>
    </div>
  )
}
