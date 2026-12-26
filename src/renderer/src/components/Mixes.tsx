import { useEffect, useMemo, useState } from 'react'
import { ListPlus, Play, Shuffle, Sparkles } from 'lucide-react'
import type { CatalogSong } from '@shared/types'
import { api } from '../api'
import { count } from '../format'
import { fail, notify, useData } from '../state/data'
import { makeMixes, type Mix } from '../state/mixes'
import { playTracks, shuffleTracks } from '../state/player'
import { SongRow } from './FindMusic'
import { TrackList } from './TrackList'
import { Art, Button, Empty } from './ui'
import type { RefObject } from 'react'

export function Mixes({ scroller }: { scroller: RefObject<HTMLElement | null> }) {
  const tracks = useData((s) => s.tracks)
  const playlists = useData((s) => s.playlists)
  const [members, setMembers] = useState<number[][]>([])
  const [open, setOpen] = useState<string | null>(null)
  useEffect(() => { Promise.all(playlists.slice(0, 40).map((p) => api.getPlaylistTracks(p.id))).then((lists) => setMembers(lists.map((l) => l.map((t) => t.id))), fail) }, [playlists])
  const mixes = useMemo(() => makeMixes(tracks, members), [tracks, members])
  const mix = mixes.find((m) => m.id === open)

  if (mix) return <OpenMix mix={mix} scroller={scroller} onBack={() => setOpen(null)} />
  return (
    <div className="flex flex-col gap-9">
      {mixes.length ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-5">
          {mixes.map((m) => (
            <div key={m.id} className="group relative">
              <button type="button" onClick={() => setOpen(m.id)} className="w-full text-left"><Cover mix={m} />
                <div className="truncate font-semibold">{m.name}</div><div className="line-clamp-2 text-xs text-dim">{m.about}</div></button>
              <button type="button" aria-label={`Play ${m.name}`} onClick={() => playTracks(m.tracks)}
                className="absolute top-2 right-2 flex size-10 items-center justify-center rounded-full bg-bulb text-black opacity-0 group-hover:opacity-100 focus-visible:opacity-100"><Play size={18} fill="currentColor" className="ml-0.5" /></button>
            </div>
          ))}
        </div>
      ) : <Empty icon={Sparkles} title="Mixes make themselves">Play a few songs and like the ones you love. Mixes appear here and change every day.</Empty>}
      <Suggestions />
    </div>
  )
}

function Cover({ mix }: { mix: Mix }) {
  const arts = [...new Set(mix.tracks.map((t) => t.art).filter(Boolean))].slice(0, 4)
  if (arts.length < 4) return <Art src={arts[0] ?? null} size={36} className="mb-2 aspect-square w-full rounded-lg ring-bulb group-hover:ring-2" />
  return <div className="mb-2 grid aspect-square w-full grid-cols-2 overflow-hidden rounded-lg ring-bulb group-hover:ring-2">{arts.map((art) => <Art key={art} src={art} className="size-full" />)}</div>
}

function OpenMix({ mix, scroller, onBack }: { mix: Mix; scroller: RefObject<HTMLElement | null>; onBack: () => void }) {
  return (
    <div>
      <button type="button" onClick={onBack} className="mb-3 text-dim hover:text-text hover:underline">All mixes</button>
      <h2 className="display text-2xl">{mix.name}</h2>
      <p className="mt-1 mb-4 text-dim">{mix.about}. {count(mix.tracks.length, 'song')}.</p>
      <div className="mb-3 flex gap-2">
        <Button tone="bulb" icon={Play} onClick={() => playTracks(mix.tracks)}>Play</Button>
        <Button icon={Shuffle} onClick={() => shuffleTracks(mix.tracks)}>Shuffle</Button>
        <Button icon={ListPlus} onClick={() => api.createPlaylist(mix.name).then((id) => api.addToPlaylist(id, mix.tracks.map((t) => t.id))).then(() => notify('Saved to your playlists'), fail)}>Keep as playlist</Button>
      </div>
      <TrackList tracks={mix.tracks} scroller={scroller} />
    </div>
  )
}

function Suggestions() {
  const [songs, setSongs] = useState<CatalogSong[] | null>(null)
  const [busy, setBusy] = useState(false)
  const has = useData((s) => s.tracks.length > 0)
  if (!has) return null
  const find = () => { setBusy(true); api.getSuggestions().then(setSongs, fail).finally(() => setBusy(false)) }
  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-4"><div><h2 className="text-lg font-bold">Songs you’re missing</h2><p className="text-dim">More from the artists you play most.</p></div>
        <Button icon={Sparkles} onClick={find} disabled={busy}>{busy ? 'Looking…' : songs ? 'Look again' : 'Find songs'}</Button></div>
      {songs?.map((s) => <SongRow key={s.id} song={s} showArtist />)}
      {songs && !songs.length && <p className="text-dim">You already have everything we found.</p>}
    </section>
  )
}
