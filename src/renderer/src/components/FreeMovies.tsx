import { useEffect, useState } from 'react'
import { Clapperboard, ExternalLink, Search } from 'lucide-react'
import type { FreeMovie } from '@shared/types'
import { api } from '../api'
import { fail } from '../state/data'
import { pause } from '../state/player'
import { Art, Button, Modal, TextInput } from './ui'

const GENRES = ['Action', 'Comedy', 'Horror', 'Sci-fi', 'Drama', 'Thriller', 'Romance', 'Family', 'Animation', 'Documentary', 'Western', 'Crime']
let last: { query: string; movies: FreeMovie[] } | null = null

export function FreeMovies() {
  const [query, setQuery] = useState(last?.query ?? '')
  const [found, setFound] = useState(last)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [open, setOpen] = useState<FreeMovie | null>(null)
  const search = async (q: string) => {
    setQuery(q)
    setBusy(true)
    setProblem('')
    try { last = { query: q, movies: await api.findFreeMovies(q) }; setFound(last) } catch (e) { setProblem((e as Error).message) } finally { setBusy(false) }
  }
  useEffect(() => { if (!last) void search('') }, []) // eslint-disable-line
  const watch = (m: FreeMovie) => { pause(); setOpen(null); api.openFreeMovie(m.id).catch(fail) }
  return (
    <div className="flex flex-col gap-6">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void search(query) }}><TextInput autoFocus className="h-11! w-full max-w-xl text-base" placeholder="Search by title, actor or genre" value={query} onChange={(e) => setQuery(e.target.value)} /><Button big type="submit" tone="bulb" icon={Search} disabled={busy}>Search</Button></form>
      <div className="flex flex-wrap gap-1.5">{GENRES.map((g) => <button key={g} type="button" aria-pressed={found?.query === g} onClick={() => void search(g)} className={`h-8 rounded-full px-4 ${found?.query === g ? 'bg-bulb font-semibold text-black' : 'bg-card text-dim hover:text-text'}`}>{g}</button>)}</div>
      <p className="text-dim">Only movies from YouTube’s own Movies & TV channel, never random uploads. They’re free with ads and open on YouTube.</p>
      {busy ? <p role="status" className="py-12 text-center text-dim">Looking on YouTube…</p> : problem ? <p className="py-12 text-center text-bad">{problem}</p> : found && !found.movies.length ? <p className="py-12 text-center text-dim">{found.query ? `YouTube isn’t offering a free movie for “${found.query}” right now. The list changes every month.` : 'Search for a title, or pick a genre.'}</p> : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(164px,1fr))] gap-x-5 gap-y-7">
          {found?.movies.map((m) => <button key={m.id} type="button" onClick={() => setOpen(m)} className="group text-left"><Art src={m.art} icon={Clapperboard} size={34} className="mb-2 aspect-[2/3] w-full rounded-lg ring-bulb group-hover:ring-2" /><div className="truncate font-semibold">{m.title}</div><div className="truncate text-xs text-dim">{[m.year, m.genre, m.length].filter(Boolean).join(', ')}</div></button>)}
        </div>
      )}
      {open && <Modal title={open.title} onClose={() => setOpen(null)} className="w-[620px]"><div className="flex gap-6 p-6"><Art src={open.art} icon={Clapperboard} size={34} className="aspect-[2/3] w-44 rounded-lg" /><div className="flex min-w-0 flex-1 flex-col gap-3"><h2 className="display text-2xl">{open.title}</h2><p className="text-dim">{[open.year, open.genre, open.length].filter(Boolean).join(', ')}</p><p className="leading-relaxed">{open.about}</p>{open.cast && <p className="text-dim">With {open.cast}</p>}<div className="mt-auto flex gap-2 pt-3"><Button big tone="bulb" icon={ExternalLink} onClick={() => watch(open)}>Watch free</Button></div></div></div></Modal>}
    </div>
  )
}
