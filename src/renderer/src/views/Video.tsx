import { useMemo, useState, type ReactNode } from 'react'
import { Clapperboard, FolderPlus, RefreshCw } from 'lucide-react'
import { api } from '../api'
import { FreeMovies } from '../components/FreeMovies'
import { Poster } from '../components/Poster'
import { Button, Empty, Page, SearchBox, Tabs } from '../components/ui'
import { fail, updateSettings, useData } from '../state/data'
import { go } from '../state/nav'

type Filter = 'all' | 'movie' | 'show' | 'clip' | 'unwatched'
const selectClass = 'h-9 rounded-md bg-card px-3 outline-none focus-visible:outline-2 focus-visible:outline-bulb'

export function VideoView() {
  const [tab, setTab] = useState<'mine' | 'free'>('mine')
  const tabs = <Tabs value={tab} onChange={setTab} options={[{ value: 'mine', label: 'My movies & TV' }, { value: 'free', label: 'Free on YouTube' }]} />
  return tab === 'free' ? <Page title="Movies & TV" actions={tabs}><FreeMovies /></Page> : <MyVideos tabs={tabs} onFree={() => setTab('free')} />
}

function MyVideos({ tabs, onFree }: { tabs: ReactNode; onFree: () => void }) {
  const { titles: everything, settings, scans } = useData()
  const titles = useMemo(() => everything, [everything])
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [genre, setGenre] = useState('')
  const [sort, setSort] = useState<'added' | 'name' | 'year' | 'rating'>('added')
  const scan = scans.video

  const genres = useMemo(() => [...new Set(titles.flatMap((t) => t.genres))].sort(), [titles])
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return titles
      .filter((t) => (filter === 'all' || (filter === 'unwatched' ? t.watchedCount < t.videoCount : t.kind === filter)) && (!genre || t.genres.includes(genre)) && (!q || t.name.toLowerCase().includes(q)))
      .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'year' ? (b.year ?? 0) - (a.year ?? 0) : sort === 'rating' ? (b.rating ?? 0) - (a.rating ?? 0) : b.addedAt - a.addedAt || b.id - a.id)
  }, [titles, filter, query, genre, sort])

  const addFolder = async (key: 'movieFolders' | 'tvFolders') => {
    const folder = await api.pickFolder()
    if (folder && settings) await updateSettings({ [key]: [...new Set([...settings[key], folder])] })
  }

  if (!titles.length) {
    return (
      <Page title="Movies & TV" actions={tabs}>
        <Empty icon={Clapperboard} title={scan?.running ? 'Looking through your folders' : 'No movies or shows yet'} actions={<>
          <Button icon={FolderPlus} tone="bulb" onClick={() => addFolder('movieFolders').catch(fail)}>Add movies folder</Button>
          <Button icon={FolderPlus} onClick={() => addFolder('tvFolders').catch(fail)}>Add TV folder</Button>
          <Button onClick={onFree}>Find free movies</Button>
        </>}>Choose the folders where you keep video files. Marquee reads the names and sorts everything into movies, seasons and episodes.</Empty>
      </Page>
    )
  }
  return (
    <Page title="Movies & TV" actions={<>
      {tabs}<SearchBox value={query} onChange={setQuery} placeholder="Search titles" className="w-60" />
      <Button icon={RefreshCw} disabled={scan?.running} onClick={() => api.scan('video').catch(fail)}>{scan?.running ? 'Scanning…' : 'Scan folders'}</Button>
    </>}>
      <div className="flex flex-wrap items-center gap-3">
        <Tabs value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'movie', label: 'Movies' }, { value: 'show', label: 'TV shows' }, ...(titles.some((t) => t.kind === 'clip') ? [{ value: 'clip' as const, label: 'Saved videos' }] : []), { value: 'unwatched', label: 'Unwatched' }]} />
        <div className="ml-auto flex gap-2">
          {genres.length > 0 && <select aria-label="Genre" value={genre} onChange={(e) => setGenre(e.target.value)} className={selectClass}><option value="">All genres</option>{genres.map((g) => <option key={g}>{g}</option>)}</select>}
          <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className={selectClass}>
            <option value="added">Newest added</option><option value="name">Name</option><option value="year">Release year</option><option value="rating">Rating</option>
          </select>
        </div>
      </div>
      {!settings?.tmdbKey && <p className="text-dim">Want posters and descriptions? <button type="button" onClick={() => go({ name: 'settings' })} className="font-semibold text-bulb hover:underline">Add a free TMDB key in Settings</button></p>}
      {shown.length ? <div className="grid grid-cols-[repeat(auto-fill,minmax(164px,1fr))] gap-x-5 gap-y-7">{shown.map((t) => <Poster key={t.id} title={t} />)}</div>
        : <p className="py-10 text-center text-dim">Nothing matches those filters.</p>}
    </Page>
  )
}
