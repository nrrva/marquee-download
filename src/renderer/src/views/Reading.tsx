import { useEffect, useRef, useState } from 'react'
import { BookOpen, ExternalLink, FilePlus, FolderPlus, LoaderCircle, Plus, Star } from 'lucide-react'
import type { BookHits, BookSite, FreeBook, NewerList } from '@shared/types'
import { api } from '../api'
import { Letterboard } from '../components/Poster'
import { Button, Empty, Page, Progress, SearchBox, Tabs } from '../components/ui'
import { count } from '../format'
import { fail, notify, updateSettings, useData } from '../state/data'
import { openRead } from '../state/nav'

export function ReadingView() {
  const reads = useData((s) => s.reads)
  const [tab, setTab] = useState<'mine' | 'find'>(reads.length ? 'mine' : 'find')
  return (
    <Page title="Reading" actions={<><Tabs value={tab} onChange={setTab} options={[{ value: 'mine', label: 'Your books' }, { value: 'find', label: 'Find free books' }]} /><Button icon={FilePlus} onClick={() => api.addBookFiles().then((n) => n && notify(`Added ${count(n, 'book')}`), fail)}>Add files</Button></>}>
      <OldLibrary />
      {tab === 'mine' ? <Mine onFind={() => setTab('find')} /> : <Find />}
    </Page>
  )
}

function OldLibrary() {
  const [waiting, setWaiting] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.countNightstandBooks().then(setWaiting, () => {}) }, [])
  if (!waiting) return null
  return (
    <div className="flex items-center gap-4 rounded-lg bg-card px-5 py-4">
      <p className="flex-1">{count(waiting, 'book')} from your Nightstand library can come over, with covers and reading places. Nightstand keeps its own copies.</p>
      <Button tone="bulb" disabled={busy} onClick={() => { setBusy(true); api.importNightstand().then((n) => { notify(`Brought over ${count(n, 'book')}`); setWaiting(0) }, fail).finally(() => setBusy(false)) }}>{busy ? 'Bringing them over…' : 'Bring them over'}</Button>
    </div>
  )
}

function Mine({ onFind }: { onFind: () => void }) {
  const { reads, settings } = useData()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'books' | 'comics'>('all')
  const [inside, setInside] = useState<BookHits[] | null>(null)
  const turn = useRef(0)
  useEffect(() => {
    const mine = ++turn.current
    setInside(null)
    if (query.trim().length < 3) return
    const timer = setTimeout(() => api.searchInBooks(query).then((hits) => mine === turn.current && setInside(hits), fail), 350)
    return () => clearTimeout(timer)
  }, [query])
  const addFolder = async () => {
    const folder = await api.pickFolder()
    if (folder && settings) await updateSettings({ readingFolders: [...new Set([...settings.readingFolders, folder])] })
  }
  if (!reads.length) return <Empty icon={BookOpen} title="Your shelf is empty" actions={<><Button tone="bulb" onClick={onFind}>Find free books</Button><Button icon={FolderPlus} onClick={() => addFolder().catch(fail)}>Add a folder</Button></>}>Find a free classic, or add EPUB, PDF, TXT, HTML and CBZ files you already have.</Empty>
  const shown = reads.filter((r) => (filter === 'all' || (r.format === 'cbz') === (filter === 'comics')) && `${r.title} ${r.author}`.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <>
      <div className="flex items-center gap-3"><SearchBox value={query} onChange={setQuery} placeholder="Search your books, inside and out" className="w-96" /><Tabs value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'books', label: 'Books' }, { value: 'comics', label: 'Comics' }]} /></div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-5 gap-y-7">
        {shown.map((r) => (
          <button key={r.id} type="button" onClick={() => openRead(r.id)} className="group text-left">
            <Cover src={r.cover} title={r.title} />
            <div className="line-clamp-2 font-semibold">{r.title}</div><div className="truncate text-xs text-dim">{r.author || r.format.toUpperCase()}</div>
            {r.progress > 0 && <Progress value={r.progress} className="mt-2" />}
          </button>
        ))}
      </div>
      {query.trim().length >= 3 && (
        <section className="flex flex-col gap-5"><h2 className="text-lg font-bold">Inside your books</h2>
          {!inside ? <p className="text-dim">Reading through them…</p> : !inside.length ? <p className="text-dim">No passages match “{query}”.</p> : inside.map((b) => {
            const book = reads.find((r) => r.id === b.id)
            return book && (
              <div key={b.id} className="grid grid-cols-[220px_1fr] gap-6 border-t border-line pt-4"><div><div className="font-semibold">{book.title}</div><div className="text-dim">{b.count.toLocaleString()} {b.close ? 'close ' : ''}{b.count === 1 ? 'match' : 'matches'}</div></div>
                <div>{b.hits.map((h, i) => <Hit key={i} hit={h} onClick={() => openRead(b.id, { section: h.section, text: h.match })} />)}</div></div>
            )
          })}
        </section>
      )}
    </>
  )
}

export const Hit = ({ hit, onClick }: { hit: BookHits['hits'][number]; onClick: () => void }) => (
  <button type="button" onClick={onClick} className="block w-full rounded p-2 text-left leading-relaxed text-dim hover:bg-raised">{hit.before}<mark className="bg-transparent font-semibold text-bulb">{hit.match}</mark>{hit.after}</button>
)

function Cover({ src, title }: { src: string | null; title: string }) {
  const [broken, setBroken] = useState(false)
  return <div className="mb-2 aspect-[2/3] overflow-hidden rounded-lg bg-card ring-bulb group-hover:ring-2">{src && !broken ? <img src={src} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} className="size-full object-cover" /> : <Letterboard name={title} />}</div>
}

const PLACES: { site: BookSite; title: string; note?: string }[] = [
  { site: 'smashwords', title: 'Newer books', note: 'Free ebooks from independent authors on Smashwords. They open in your browser.' },
  { site: 'gutenberg', title: 'Classics from Project Gutenberg' },
  { site: 'standard', title: 'Classics from Standard Ebooks', note: 'Fewer books, carefully proofread.' },
  { site: 'textbooks', title: 'Textbooks', note: 'Free modern textbooks. They open in your browser.' },
  { site: 'archive', title: 'Old library scans from the Internet Archive', note: 'A computer read these pages, so expect some misspellings.' }
]
interface Shelf { books: FreeBook[]; more: boolean; page: number; state: 'busy' | 'done' | string }
let last: { query: string; shelves: Partial<Record<BookSite, Shelf>> } | null = null

function Find() {
  const [query, setQuery] = useState(last?.query ?? '')
  const [shelves, setShelves] = useState<Partial<Record<BookSite, Shelf>>>(last?.shelves ?? {})
  const [asked, setAsked] = useState(last?.query ?? '')
  const turn = useRef(0)
  const load = (site: BookSite, words: string, page: number, mine: number) => {
    const put = (how: (old?: Shelf) => Shelf) => mine === turn.current && setShelves((all) => { const next = { ...all, [site]: how(all[site]) }; last = { query: words, shelves: next }; return next })
    put((old) => ({ books: page > 1 ? (old?.books ?? []) : [], more: false, page, state: 'busy' }))
    api.findBooks(site, words, page).then((r) => put((old) => ({ books: page > 1 ? [...(old?.books ?? []), ...r.books] : r.books, more: r.more, page, state: 'done' })), (e: Error) => put((old) => ({ books: old?.books ?? [], more: false, page, state: e.message })))
  }
  const search = (words: string) => {
    const mine = ++turn.current
    setAsked(words)
    setShelves({})
    for (const { site } of PLACES) if (words || site === 'gutenberg' || site === 'smashwords') load(site, words, 1, mine)
  }
  useEffect(() => { if (!last) search('') }, []) // eslint-disable-line
  return (
    <div className="flex flex-col gap-9">
      <form className="flex max-w-2xl gap-2" onSubmit={(e) => { e.preventDefault(); search(query.trim()) }}><SearchBox value={query} onChange={setQuery} placeholder="Title, author or subject" className="h-11! flex-1" /><Button type="submit" tone="bulb" className="h-11!">Search</Button></form>
      {PLACES.map(({ site, title, note }) => {
        const shelf = shelves[site]
        if (!shelf || (shelf.state === 'done' && !shelf.books.length && site !== 'smashwords')) return null
        return (
          <section key={site}>
            <h2 className="text-lg font-bold">{!asked && site === 'gutenberg' ? 'Most read on Project Gutenberg' : title}</h2>{note && <p className="text-dim">{note}</p>}
            {site === 'smashwords' && <Newer onReady={() => load('smashwords', asked, 1, turn.current)} />}
            {shelf.state !== 'done' && shelf.state !== 'busy' && <p className="mt-2 text-bad">{shelf.state}</p>}
            <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-5 gap-y-7">{shelf.books.map((b) => <Card key={b.id} book={b} />)}</div>
            {shelf.state === 'busy' ? <p className="mt-4 text-dim">Looking…</p> : shelf.more && <Button className="mt-5" onClick={() => load(site, asked, shelf.page + 1, turn.current)}>Show more</Button>}
          </section>
        )
      })}
      {asked && PLACES.every(({ site }) => shelves[site]?.state === 'done' && !shelves[site]!.books.length) && <p className="text-dim">No free copy of “{asked}” turned up. Books from the last 95 years usually aren’t free.</p>}
    </div>
  )
}

function Card({ book: b }: { book: FreeBook }) {
  const owned = useData((s) => s.reads.find((r) => r.source === b.id)?.id)
  const [busy, setBusy] = useState(false)
  return (
    <div className="flex flex-col"><Cover src={b.cover} title={b.title} />
      <div className="line-clamp-2 font-semibold">{b.title}</div><div className="mb-2 text-xs text-dim"><div className="truncate">{b.author}{b.year ? `, ${b.year}` : ''}</div>{b.rating && <div className="flex items-center gap-1"><Star size={11} className="text-bulb" fill="currentColor" />{b.rating} from {b.ratings.toLocaleString()}</div>}</div>
      {b.page ? <a href={b.page} target="_blank" rel="noreferrer" className="mt-auto flex h-9 items-center justify-center gap-2 rounded-md bg-raised font-semibold hover:bg-[#2a2a32]"><ExternalLink size={15} />Get it online</a>
        : owned ? <Button tone="bulb" className="mt-auto" onClick={() => openRead(owned)}>Read</Button>
        : <Button className="mt-auto" icon={busy ? LoaderCircle : Plus} disabled={busy} onClick={() => { setBusy(true); api.addFreeBook(b.id).then(() => notify(`Added “${b.title}”`), fail).finally(() => setBusy(false)) }}>{busy ? 'Adding…' : 'Add'}</Button>}
    </div>
  )
}

function Newer({ onReady }: { onReady: () => void }) {
  const [list, setList] = useState<NewerList | null>(null)
  const working = !!list?.working
  useEffect(() => {
    let was = false
    const check = () => api.getNewerList().then((s) => { setList(s); if (was && !s.working && s.ready) onReady(); was = !!s.working }, () => {})
    void check()
    const timer = setInterval(check, 1000)
    return () => clearInterval(timer)
  }, []) // eslint-disable-line
  if (!list || (list.ready && !working)) return null
  const w = list.working
  return (
    <div className="mt-3 flex max-w-2xl flex-col gap-3 rounded-lg bg-card p-5">
      {w ? <><p>{w.phase === 'downloading' ? `Downloading the book list${w.total ? `, ${Math.round((w.done / w.total) * 100)}%` : ''}` : `Picking out the free books, ${w.seen.toLocaleString()} checked`}</p><Progress value={w.phase === 'downloading' && w.total ? w.done / w.total : 1} /></>
        : <><p className="leading-relaxed text-dim">Smashwords shares one big list of its books, about 1 GB. Marquee downloads it once and keeps only the free ones.</p>{list.problem && <p className="text-bad">{list.problem}</p>}<Button className="self-start" onClick={() => api.fetchNewerList().then(() => api.getNewerList()).then(setList, fail)}>Get the list</Button></>}
    </div>
  )
}
