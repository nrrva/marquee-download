import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ArrowDown, ArrowUp, Ellipsis, FolderOpen, Heart, ListEnd, ListMinus, ListPlus, Pencil, Trash2 } from 'lucide-react'
import type { Track } from '@shared/types'
import { api } from '../api'
import { clock } from '../format'
import { fail, notify, useData } from '../state/data'
import { current, forget, playNext, playTracks, toggle, usePlayer } from '../state/player'
import { Art, Button, FormModal, IconButton, Menu, Modal, TextInput, type MenuItem } from './ui'

export type SortKey = 'title' | 'artist' | 'album' | 'duration' | 'addedAt'
export interface Sort { key: SortKey; down: boolean }

const ROW = 56
const GRID = 'grid grid-cols-[44px_minmax(0,2fr)_minmax(0,1.3fr)_64px_84px] items-center gap-4 px-3'

export function sortTracks(tracks: Track[], { key, down }: Sort): Track[] {
  const order = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })
  const sorted = [...tracks].sort((a, b) => {
    const [x, y] = [a[key], b[key]]
    return typeof x === 'number' ? x - (y as number) : order.compare(x, y as string)
  })
  return down ? sorted.reverse() : sorted
}

export function filterTracks(tracks: Track[], query: string): Track[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return tracks
  return tracks.filter((t) => {
    const text = `${t.title} ${t.artist} ${t.album}`.toLowerCase()
    return words.every((w) => text.includes(w))
  })
}

/** Draws only the rows on screen, so a library of thousands scrolls smoothly. */
export function TrackList({ tracks, scroller, playlistId, sort, onSort, onReorder }: {
  tracks: Track[]
  scroller: RefObject<HTMLElement | null>
  playlistId?: number
  sort?: Sort
  onSort?: (sort: Sort) => void
  onReorder?: (tracks: Track[]) => void
}) {
  const list = useRef<HTMLDivElement>(null)
  const playingKey = usePlayer((s) => current(s)?.key)
  const playing = usePlayer((s) => s.playing)
  const [menu, setMenu] = useState<{ track: Track; x: number; y: number } | null>(null)
  const [dialog, setDialog] = useState<{ kind: 'edit' | 'add' | 'delete'; track: Track } | null>(null)
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null)

  const [margin, setMargin] = useState(0)
  useLayoutEffect(() => setMargin(list.current?.offsetTop ?? 0), [])

  const rows = useVirtualizer({
    count: tracks.length, getScrollElement: () => scroller.current, estimateSize: () => ROW, overscan: 8,
    scrollMargin: margin
  })

  const itemsFor = (track: Track): MenuItem[] => [
    { label: 'Play next', icon: ListEnd, run: () => playNext(track) },
    { label: 'Add to playlist', icon: ListPlus, run: () => setDialog({ kind: 'add', track }) },
    ...(playlistId ? [{ label: 'Remove from playlist', icon: ListMinus, run: () => void api.removeFromPlaylist(playlistId, track.id).catch(fail) }] : []),
    { label: 'Edit details', icon: Pencil, run: () => setDialog({ kind: 'edit', track }) },
    { label: 'Show in folder', icon: FolderOpen, run: () => void api.showTrack(track.id).catch(fail) },
    { label: 'Delete file', icon: Trash2, bad: true, run: () => setDialog({ kind: 'delete', track }) }
  ]

  const header = (key: SortKey, label: string, className = '') =>
    onSort ? (
      <button type="button" onClick={() => onSort({ key, down: sort?.key === key ? !sort.down : key === 'addedAt' })}
        className={`flex items-center gap-1 hover:text-text ${sort?.key === key ? 'text-text' : ''} ${className}`}>
        {label}{sort?.key === key && (sort.down ? <ArrowDown size={13} /> : <ArrowUp size={13} />)}
      </button>
    ) : <span className={className}>{label}</span>

  return (
    <div>
      <div className={`${GRID} h-9 border-b border-line text-xs text-faint`}>
        <span />
        <div className="flex gap-4">{header('title', 'Title')}{onSort && header('artist', 'Artist')}{onSort && header('addedAt', 'Date added')}</div>
        {header('album', 'Album')}
        {header('duration', 'Length', 'justify-end text-right')}
        <span />
      </div>
      <div ref={list} role="list" className="relative" style={{ height: rows.getTotalSize() }}>
        {rows.getVirtualItems().map((row) => {
          const track = tracks[row.index]
          const on = playingKey === `track:${track.id}`
          const dropLine = drag && drag.to === row.index && drag.to !== drag.from
          return (
            <div key={track.id} role="listitem" tabIndex={0} draggable={!!onReorder}
              onDoubleClick={() => (on ? toggle() : playTracks(tracks, row.index))}
              onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) on ? toggle() : playTracks(tracks, row.index) }}
              onContextMenu={(e) => { e.preventDefault(); setMenu({ track, x: e.clientX, y: e.clientY }) }}
              onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; setDrag({ from: row.index, to: row.index }) }}
              onDragOver={(e) => { if (drag) { e.preventDefault(); if (drag.to !== row.index) setDrag({ ...drag, to: row.index }) } }}
              onDragEnd={() => {
                if (drag && drag.from !== drag.to) {
                  const order = [...tracks]
                  order.splice(drag.to, 0, ...order.splice(drag.from, 1))
                  onReorder?.(order)
                }
                setDrag(null)
              }}
              className={`group ${GRID} absolute inset-x-0 top-0 rounded-md hover:bg-card ${dropLine ? (drag.to > drag.from ? 'border-b-2 border-bulb' : 'border-t-2 border-bulb') : ''}`}
              style={{ height: ROW, transform: `translateY(${row.start - rows.options.scrollMargin}px)` }}>
              <button type="button" tabIndex={-1} aria-label={`Play ${track.title}`} onClick={() => (on ? toggle() : playTracks(tracks, row.index))}>
                <Art src={track.art} className="size-11 rounded" />
              </button>
              <div className="min-w-0">
                <div className={`truncate font-semibold ${on ? 'text-bulb' : ''}`}>{track.title}{on && !playing && <span className="font-normal text-faint"> (paused)</span>}</div>
                <div className="truncate text-dim">{track.artist}</div>
              </div>
              <div className="truncate text-dim">{track.album}</div>
              <div className="text-right text-dim tabular-nums">{clock(track.duration)}</div>
              <div className="flex justify-end">
                <IconButton icon={Heart} label={track.liked ? 'Unlike' : 'Like'} active={track.liked} filled={track.liked} size={16}
                  className={track.liked ? '' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'} onClick={() => api.setLiked(track.id, !track.liked).catch(fail)} />
                <IconButton icon={Ellipsis} label={`More for ${track.title}`} size={16} onClick={(e) => {
                  const box = e.currentTarget.getBoundingClientRect()
                  setMenu({ track, x: box.right - 224, y: box.bottom })
                }} />
              </div>
            </div>
          )
        })}
      </div>
      {menu && <Menu at={menu} items={itemsFor(menu.track)} onClose={() => setMenu(null)} />}
      {dialog?.kind === 'edit' && <EditTrack track={dialog.track} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'add' && <AddToPlaylist track={dialog.track} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'delete' && (
        <FormModal title="Delete this song?" action="Delete file" danger onClose={() => setDialog(null)} onSubmit={() => {
          const { track } = dialog
          setDialog(null)
          forget('track', track.id)
          api.deleteTrack(track.id).then(() => notify(`Moved “${track.title}” to the Recycle Bin`), fail)
        }}>
          <p className="leading-relaxed text-dim">“{dialog.track.title}” leaves your library and playlists. The file goes to the Recycle Bin.</p>
        </FormModal>
      )}
    </div>
  )
}

function EditTrack({ track, onClose }: { track: Track; onClose: () => void }) {
  const [fields, setFields] = useState({ title: track.title, artist: track.artist, album: track.album })
  return (
    <FormModal title="Edit details" action="Save" onClose={onClose} onSubmit={() => { onClose(); api.updateTrack(track.id, fields).catch(fail) }}>
      {(['title', 'artist', 'album'] as const).map((key) => (
        <label key={key} className="flex flex-col gap-1.5 text-dim capitalize">{key}
          <TextInput className="w-full text-text" autoFocus={key === 'title'} value={fields[key]} onChange={(e) => setFields({ ...fields, [key]: e.target.value })} />
        </label>
      ))}
    </FormModal>
  )
}

function AddToPlaylist({ track, onClose }: { track: Track; onClose: () => void }) {
  const playlists = useData((s) => s.playlists)
  const [name, setName] = useState('')
  const add = async (id: number, playlist: string) => {
    onClose()
    await api.addToPlaylist(id, [track.id])
    notify(`Added to ${playlist}`)
  }
  return (
    <Modal title="Add to playlist" onClose={onClose}>
      <div className="flex flex-col gap-4 p-6">
        <h2 className="display text-lg">Add to playlist</h2>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) api.createPlaylist(name).then((id) => add(id, name)).catch(fail) }}>
          <TextInput autoFocus placeholder="New playlist name" value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" tone="bulb" disabled={!name.trim()}>Create</Button>
        </form>
        <div className="-mx-2 max-h-72 overflow-y-auto">
          {playlists.map((p) => (
            <button key={p.id} type="button" onClick={() => add(p.id, p.name).catch(fail)} className="flex w-full items-center gap-3 rounded-md p-2 text-left hover:bg-raised">
              <Art src={p.art} className="size-10 rounded" /><span className="truncate font-semibold">{p.name}</span>
            </button>
          ))}
        </div>
      </div>
    </Modal>
  )
}
