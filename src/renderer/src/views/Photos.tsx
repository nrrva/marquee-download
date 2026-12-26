import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, FolderOpen, FolderPlus, Heart, Images, Paintbrush, RefreshCw, Trash2, X } from 'lucide-react'
import type { Photo } from '@shared/types'
import { api } from '../api'
import { Button, Empty, FormModal, IconButton, Page, Tabs } from '../components/ui'
import { count, date } from '../format'
import { fail, notify, updateSettings, useData } from '../state/data'
import { go } from '../state/nav'
import { incoming } from '../studio/incoming'

const STEP = 240

export function PhotosView() {
  const { photos, settings, scans } = useData()
  const [filter, setFilter] = useState<'all' | 'liked'>('all')
  const [limit, setLimit] = useState(STEP)
  const [open, setOpen] = useState<number | null>(null)
  const end = useRef<HTMLDivElement>(null)
  const shown = useMemo(() => (filter === 'liked' ? photos.filter((p) => p.liked) : photos), [photos, filter])

  const months = useMemo(() => {
    const groups = new Map<string, { photo: Photo; index: number }[]>()
    shown.slice(0, limit).forEach((photo, index) => {
      const month = new Date(photo.takenAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
      groups.set(month, [...(groups.get(month) ?? []), { photo, index }])
    })
    return [...groups]
  }, [shown, limit])

  // Adds more photos as the end of the page comes near.
  useEffect(() => {
    if (!end.current) return
    const watcher = new IntersectionObserver(([entry]) => entry.isIntersecting && setLimit((l) => (l < shown.length ? l + STEP : l)), { rootMargin: '1200px' })
    watcher.observe(end.current)
    return () => watcher.disconnect()
  }, [shown.length, limit])

  const add = (folder: string | null) => (folder && settings ? updateSettings({ photoFolders: [...new Set([...settings.photoFolders, folder])] }) : undefined)

  if (!photos.length) {
    return (
      <Page title="Photos">
        <Empty icon={Images} title={scans.photos?.running ? 'Looking for photos' : 'No photos yet'} actions={<>
          <Button tone="bulb" onClick={() => api.getPicturesFolder().then(add).catch(fail)}>Use my Pictures folder</Button>
          <Button icon={FolderPlus} onClick={() => api.pickFolder().then(add).catch(fail)}>Choose a folder</Button>
        </>}>See your photos by month. They stay in their folders and never leave this PC.</Empty>
      </Page>
    )
  }
  return (
    <Page title="Photos" actions={<>
      <span className="text-dim">{count(shown.length, 'photo')}</span>
      <Tabs value={filter} onChange={(f) => { setFilter(f); setLimit(STEP) }} options={[{ value: 'all', label: 'All' }, { value: 'liked', label: 'Favorites' }]} />
      <Button icon={RefreshCw} disabled={scans.photos?.running} onClick={() => api.scan('photos').catch(fail)}>Scan folders</Button>
    </>}>
      {!shown.length && <p className="py-10 text-center text-dim">Open a photo and select the heart to keep it here.</p>}
      {months.map(([month, items]) => (
        <section key={month}>
          <h2 className="mb-2 text-base font-bold">{month}</h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-1.5">
            {items.map(({ photo, index }) => (
              <button key={photo.id} type="button" aria-label={photo.name} onClick={() => setOpen(index)} className="aspect-square overflow-hidden rounded bg-card">
                <img src={photo.thumb} alt="" loading="lazy" decoding="async" draggable={false} className="size-full object-cover hover:brightness-110" />
              </button>
            ))}
          </div>
        </section>
      ))}
      <div ref={end} />
      {open !== null && shown[open] && <Lightbox photos={shown} index={open} onMove={setOpen} onClose={() => setOpen(null)} />}
    </Page>
  )
}

function Lightbox({ photos, index, onMove, onClose }: { photos: Photo[]; index: number; onMove: (i: number) => void; onClose: () => void }) {
  const photo = photos[index]
  const [deleting, setDeleting] = useState(false)
  const move = useCallback((step: number) => photos[index + step] && onMove(index + step), [photos, index, onMove])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (deleting) return
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') move(1)
      else if (e.key === 'ArrowLeft') move(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [move, onClose, deleting])

  const like = () => {
    useData.setState((s) => ({ photos: s.photos.map((p) => (p.id === photo.id ? { ...p, liked: !p.liked } : p)) }))
    api.setPhotoLiked(photo.id, !photo.liked).catch(fail)
  }
  return (
    <div role="dialog" aria-label={photo.name} className="always-dark fixed inset-0 z-30 flex flex-col bg-black!">
      <header className="drag flex h-14 shrink-0 items-center gap-1 pr-40 pl-4">
        <IconButton icon={X} label="Close" autoFocus onClick={onClose} />
        <div className="mr-auto min-w-0 truncate px-2"><span className="font-semibold">{date(photo.takenAt)}</span><span className="ml-3 text-dim">{photo.name}</span></div>
        <IconButton icon={Heart} label={photo.liked ? 'Remove from favorites' : 'Add to favorites'} active={photo.liked} filled={photo.liked} onClick={like} />
        <IconButton icon={Paintbrush} label="Edit" onClick={() => { incoming.current = { url: photo.url, name: photo.name }; go({ name: 'studio' }) }} />
        <IconButton icon={FolderOpen} label="Show in folder" onClick={() => api.showPhoto(photo.id).catch(fail)} />
        <IconButton icon={Trash2} label="Delete photo" onClick={() => setDeleting(true)} />
      </header>
      <div className="relative min-h-0 flex-1">
        <img key={photo.id} src={photo.url} alt={photo.name} draggable={false} style={{ backgroundImage: `url(${photo.thumb})` }} className="size-full bg-contain bg-center bg-no-repeat object-contain" />
        <IconButton icon={ArrowLeft} label="Previous photo" size={26} disabled={!index} onClick={() => move(-1)} className="absolute! inset-y-0 left-3 my-auto bg-black/60" />
        <IconButton icon={ArrowRight} label="Next photo" size={26} disabled={index === photos.length - 1} onClick={() => move(1)} className="absolute! inset-y-0 right-3 my-auto bg-black/60" />
      </div>
      {deleting && (
        <FormModal title="Delete this photo?" action="Delete photo" danger onClose={() => setDeleting(false)} onSubmit={() => {
          setDeleting(false)
          if (index === photos.length - 1) index ? onMove(index - 1) : onClose()
          api.deletePhoto(photo.id).then(() => notify('Moved to the Recycle Bin'), fail)
        }}><p className="text-dim">{photo.name} goes to the Recycle Bin.</p></FormModal>
      )}
    </div>
  )
}
