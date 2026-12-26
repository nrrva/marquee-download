import { useEffect, useMemo, useState, type RefObject } from 'react'
import { Heart, Link, ListMusic, Music2, Pencil, Play, Plus, Shuffle, Trash2 } from 'lucide-react'
import type { Track } from '@shared/types'
import { api } from '../api'
import { FindMusic } from '../components/FindMusic'
import { Mixes } from '../components/Mixes'
import { filterTracks, sortTracks, TrackList, type Sort } from '../components/TrackList'
import { Art, Button, Empty, FormModal, IconButton, Page, SearchBox, Tabs, TextInput } from '../components/ui'
import { count, length } from '../format'
import { fail, notify, useData } from '../state/data'
import { go, type View } from '../state/nav'
import { playTracks, shuffleTracks } from '../state/player'

type Tab = Extract<View, { name: 'music' }>['tab']
type Scroller = RefObject<HTMLElement | null>

export function MusicView({ tab, scroller }: { tab: Tab; scroller: Scroller }) {
  return (
    <Page title="Music" actions={
      <Tabs value={tab} onChange={(next) => go({ name: 'music', tab: next })}
        options={[{ value: 'songs', label: 'Songs' }, { value: 'mixes', label: 'Mixes' }, { value: 'playlists', label: 'Playlists' }, { value: 'liked', label: 'Liked' }, { value: 'find', label: 'Find music' }]} />
    }>
      {tab === 'songs' ? <Songs scroller={scroller} /> : tab === 'liked' ? <Songs scroller={scroller} liked /> : tab === 'mixes' ? <Mixes scroller={scroller} /> : tab === 'playlists' ? <Playlists /> : <FindMusic />}
    </Page>
  )
}

const PlayButtons = ({ tracks }: { tracks: Track[] }) => (
  <div className="flex gap-2">
    <Button tone="bulb" icon={Play} disabled={!tracks.length} onClick={() => playTracks(tracks)}>Play</Button>
    <Button icon={Shuffle} disabled={!tracks.length} onClick={() => shuffleTracks(tracks)}>Shuffle</Button>
  </div>
)

function Songs({ scroller, liked }: { scroller: Scroller; liked?: boolean }) {
  const all = useData((s) => s.tracks)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>({ key: 'addedAt', down: true })
  const source = useMemo(() => (liked ? all.filter((t) => t.liked) : all), [all, liked])
  const shown = useMemo(() => sortTracks(filterTracks(source, query), sort), [source, query, sort])

  if (!source.length) {
    return liked
      ? <Empty icon={Heart} title="No liked songs yet">Select the heart on any song and it shows up here.</Empty>
      : <Empty icon={Music2} title="No songs yet" actions={<>
          <Button tone="bulb" onClick={() => go({ name: 'music', tab: 'find' })}>Find music</Button>
          <Button onClick={() => go({ name: 'settings' })}>Add a music folder</Button>
        </>}>Search for songs and artists to download, or point Marquee at music you already have.</Empty>
  }
  return (
    <div>
      <div className="mb-3 flex items-center gap-4">
        <PlayButtons tracks={shown} />
        <span className="text-dim">{count(shown.length, 'song')}</span>
        <SearchBox value={query} onChange={setQuery} placeholder="Search songs, artists, albums" className="ml-auto w-72" />
      </div>
      {shown.length ? <TrackList tracks={shown} scroller={scroller} sort={sort} onSort={setSort} /> : <p className="py-10 text-center text-dim">No songs match “{query}”.</p>}
    </div>
  )
}

function Playlists() {
  const playlists = useData((s) => s.playlists)
  const [creating, setCreating] = useState(false)
  const [importing, setImporting] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const close = () => { setCreating(false); setImporting(false); setText('') }

  return (
    <>
      <div className="flex gap-2">
        <Button icon={Plus} tone="bulb" onClick={() => setCreating(true)}>New playlist</Button>
        <Button icon={Link} onClick={() => setImporting(true)}>Import from YouTube</Button>
      </div>
      {playlists.length ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-5">
          {playlists.map((p) => (
            <button key={p.id} type="button" onClick={() => go({ name: 'playlist', id: p.id })} className="group text-left">
              <Art src={p.art} icon={ListMusic} size={36} className="mb-2 aspect-square w-full rounded-lg ring-bulb group-hover:ring-2" />
              <div className="truncate font-semibold">{p.name}</div>
              <div className="text-xs text-dim">{count(p.count, 'song')}</div>
            </button>
          ))}
        </div>
      ) : <Empty icon={ListMusic} title="No playlists yet">Make your own, or paste a YouTube playlist link to download every song in it.</Empty>}
      {creating && (
        <FormModal title="New playlist" action="Create" onClose={close} onSubmit={() => { const name = text; close(); api.createPlaylist(name).then((id) => go({ name: 'playlist', id }), fail) }}>
          <TextInput autoFocus placeholder="Name" value={text} onChange={(e) => setText(e.target.value)} />
        </FormModal>
      )}
      {importing && (
        <FormModal title="Import a YouTube playlist" action={busy ? 'Reading playlist…' : 'Import'} onClose={close} onSubmit={() => {
          if (busy) return
          setBusy(true)
          api.importPlaylist(text).then(({ playlistId, total, name }) => {
            close()
            notify(`${name}: ${count(total, 'song')} added to downloads`)
            go({ name: 'playlist', id: playlistId })
          }, fail).finally(() => setBusy(false))
        }}>
          <TextInput autoFocus placeholder="https://www.youtube.com/playlist?list=…" value={text} onChange={(e) => setText(e.target.value)} />
          <p className="text-dim">The playlist must be public or unlisted. Songs join it as they finish downloading.</p>
        </FormModal>
      )}
    </>
  )
}

export function PlaylistView({ id, scroller }: { id: number; scroller: Scroller }) {
  const playlist = useData((s) => s.playlists.find((p) => p.id === id))
  const version = useData((s) => s.versions.music)
  const pending = useData((s) => s.downloads.filter((d) => d.playlistName === playlist?.name && ['queued', 'downloading', 'processing'].includes(d.status)).length)
  const [tracks, setTracks] = useState<Track[]>([])
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null)
  const [name, setName] = useState('')
  useEffect(() => { api.getPlaylistTracks(id).then(setTracks, fail) }, [id, version])
  const shown = useMemo(() => filterTracks(tracks, query), [tracks, query])
  if (!playlist) return null

  return (
    <div className="flex flex-col gap-6 px-8 pb-10">
      <header className="flex items-end gap-6">
        <Art src={playlist.art} icon={ListMusic} size={44} className="size-44 rounded-lg" />
        <div className="flex min-w-0 flex-col gap-3">
          <h1 className="display text-4xl leading-tight">{playlist.name}</h1>
          <p className="text-dim">
            {count(playlist.count, 'song')}{playlist.count > 0 && `, ${length(playlist.duration)}`}
            {pending > 0 && <button type="button" onClick={() => go({ name: 'downloads' })} className="ml-3 text-bulb hover:underline">{pending} still downloading</button>}
          </p>
          <div className="flex items-center gap-2">
            <PlayButtons tracks={shown} />
            <IconButton icon={Pencil} label="Rename playlist" onClick={() => { setName(playlist.name); setDialog('rename') }} />
            <IconButton icon={Trash2} label="Delete playlist" onClick={() => setDialog('delete')} />
          </div>
        </div>
        {tracks.length > 0 && <SearchBox value={query} onChange={setQuery} placeholder="Search this playlist" className="ml-auto w-56" />}
      </header>
      {tracks.length
        ? <TrackList tracks={shown} scroller={scroller} playlistId={id} onReorder={query ? undefined : (order) => { setTracks(order); api.reorderPlaylist(id, order.map((t) => t.id)).catch(fail) }} />
        : !pending && <Empty icon={ListMusic} title="Nothing here yet" actions={<Button onClick={() => go({ name: 'music', tab: 'songs' })}>Browse songs</Button>}>Open the menu on any song and choose “Add to playlist”.</Empty>}
      {dialog === 'rename' && (
        <FormModal title="Rename playlist" action="Rename" onClose={() => setDialog(null)} onSubmit={() => { setDialog(null); api.renamePlaylist(id, name).catch(fail) }}>
          <TextInput autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </FormModal>
      )}
      {dialog === 'delete' && (
        <FormModal title={`Delete “${playlist.name}”?`} action="Delete playlist" danger onClose={() => setDialog(null)} onSubmit={() => { go({ name: 'music', tab: 'playlists' }); api.deletePlaylist(id).catch(fail) }}>
          <p className="text-dim">The songs stay in your library.</p>
        </FormModal>
      )}
    </div>
  )
}
