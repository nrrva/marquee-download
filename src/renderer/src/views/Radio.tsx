import { useEffect, useState } from 'react'
import { Radio as RadioIcon, Star } from 'lucide-react'
import type { Station } from '@shared/types'
import { api } from '../api'
import { Art, Button, IconButton, Page, SearchBox } from '../components/ui'
import { messageOf } from '../format'
import { fail } from '../state/data'
import { current, playStation, toggle, usePlayer } from '../state/player'

const GENRES = ['rock', 'jazz', 'lofi', 'classical', 'country', 'metal', 'hip hop', 'electronic', 'anime', 'news', '80s', 'ambient']

export function RadioView() {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState('')
  const [found, setFound] = useState<Station[]>([])
  const [saved, setSaved] = useState<Station[]>([])
  const [state, setState] = useState<string | null>('Loading stations…')

  const load = (text: string) => {
    setActive(text)
    setState('Loading stations…')
    api.searchStations(text).then((s) => { setFound(s); setState(s.length ? null : `No stations match “${text}”.`) }, (e) => { setFound([]); setState(messageOf(e)) })
  }
  const refreshSaved = () => api.getSavedStations().then(setSaved, fail)
  useEffect(() => { load(''); void refreshSaved() }, [])

  const save = (s: Station) => {
    const next = !saved.some((x) => x.uuid === s.uuid)
    api.setStationSaved(s, next).then(refreshSaved, fail)
  }
  const list = (stations: Station[]) => (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-2">
      {stations.map((s) => <StationRow key={s.uuid} station={s} saved={saved.some((x) => x.uuid === s.uuid)} onSave={() => save(s)} />)}
    </div>
  )
  return (
    <Page title="Radio">
      <div className="flex flex-col gap-4">
        <form className="flex max-w-2xl gap-2" onSubmit={(e) => { e.preventDefault(); load(query) }}>
          <SearchBox value={query} onChange={setQuery} placeholder="Station name or genre" className="h-11! flex-1" />
          <Button type="submit" tone="bulb" className="h-11!">Search</Button>
        </form>
        <div className="flex flex-wrap gap-2">
          {GENRES.map((g) => <button key={g} type="button" aria-pressed={active === g} onClick={() => { setQuery(''); load(active === g ? '' : g) }} className={`h-8 rounded-full px-3.5 capitalize ${active === g ? 'bg-bulb font-semibold text-black' : 'bg-card text-dim hover:text-text'}`}>{g}</button>)}
        </div>
      </div>
      {saved.length > 0 && !active && <section className="flex flex-col gap-3"><h2 className="text-lg font-bold">Your stations</h2>{list(saved)}</section>}
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-bold">{active ? 'Results' : 'Popular stations'}</h2>
        {state ? <p className="text-dim">{state}</p> : list(found)}
      </section>
    </Page>
  )
}

function StationRow({ station: s, saved, onSave }: { station: Station; saved: boolean; onSave: () => void }) {
  const on = usePlayer((p) => current(p)?.key === `radio:${s.uuid}`)
  return (
    <div className={`flex items-center gap-1 rounded-lg bg-card pr-1.5 hover:bg-raised ${on ? 'ring-2 ring-bulb' : ''}`}>
      <button type="button" onClick={() => (on ? toggle() : playStation(s))} className="flex min-w-0 flex-1 items-center gap-3 p-2.5 text-left">
        <Art src={s.icon || null} icon={RadioIcon} className="size-12 rounded" />
        <span className="min-w-0"><span className="block truncate font-semibold">{s.name}</span><span className="block truncate text-xs text-dim">{s.detail}</span></span>
      </button>
      <IconButton icon={Star} label={saved ? 'Remove from your stations' : 'Save station'} active={saved} filled={saved} onClick={onSave} />
    </div>
  )
}
