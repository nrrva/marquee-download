import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Download, LoaderCircle } from 'lucide-react'
import type { ExportSpec } from '@shared/types'
import { api } from '../api'
import { Button, FormModal, IconButton, Modal, Progress } from '../components/ui'
import { length as asLength } from '../format'
import { useBeforeClosing } from '../state/closing'
import { fail, notify } from '../state/data'
import { pause as pauseMusic } from '../state/player'
import { exportFilm } from './exporter'
import { Inspector } from './Inspector'
import { Library } from './Library'
import { endOf, lengthOf, newFilm, type Film } from './model'
import { Preview } from './Preview'
import { onScreen, toCamera } from './Smart'
import { copySelected, duplicateSelected, importFiles, live, paste, pasteLook, place, putMedia, redo, removeSelected, resetFilm, seek, select, splitHere, st, toggleMarker, undo, useFilm } from './store'
import { Timeline } from './Timeline'

export function FilmEditor({ id, onClose }: { id: number; onClose: () => void }) {
  const [name, setName] = useState('')
  const [ready, setReady] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [tall, setTall] = useState(() => Number(localStorage.getItem('film-timeline')) || 290)
  const saved = useFilm((s) => s.saved)
  const working = useFilm((s) => s.working)
  const film = useFilm((s) => s.film)
  const title = useRef('')
  title.current = name

  useEffect(() => {
    pauseMusic()
    let gone = false
    api.getFilm(id).then(async (f) => {
      if (!f || gone) return
      const content = JSON.parse(f.content) as { film?: Film; bin?: string[] }
      const list = content.film ?? newFilm()
      const ids = [...new Set([...(content.bin ?? []), ...list.clips.flatMap((c) => c.mediaId ?? [])])]
      resetFilm(list, content.bin ?? [], await api.getFilmMedia(ids))
      setName(f.name)
      setReady(true)
    }, fail)
    const off = window.marquee.on('film-media', (m) => { if (st().media.has(m.id)) putMedia([{ ...m, name: st().media.get(m.id)!.name }]) })
    return () => { gone = true; off() }
  }, [id])

  const save = useCallback(async () => {
    const { film: f, bin, saved: done } = st()
    if (done || !ready) return
    // The picture for the project list: what's on screen, scaled down.
    const source = document.querySelector<HTMLCanvasElement>('[data-film-preview] canvas')
    let thumb: Uint8Array | null = null
    if (source && f.clips.length) {
      const small = document.createElement('canvas')
      small.width = 400
      small.height = Math.round((400 * f.height) / f.width)
      small.getContext('2d')!.drawImage(source, 0, 0, small.width, small.height)
      const blob = await new Promise<Blob | null>((resolve) => small.toBlob(resolve, 'image/jpeg', 0.8))
      if (blob) thumb = new Uint8Array(await blob.arrayBuffer())
    }
    await api.saveFilm(id, title.current || 'Untitled video', JSON.stringify({ film: f, bin }), lengthOf(f), thumb).then(() => { if (st().film === f && st().bin === bin) useFilm.setState({ saved: true }) }, fail)
  }, [id, ready])
  useEffect(() => { if (saved) return; const t = setTimeout(save, 1200); return () => clearTimeout(t) }, [saved, film, name, save])
  useEffect(() => () => void save(), [save])
  useBeforeClosing(save)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (/^(TEXTAREA|SELECT)$/.test(el.tagName) || (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'range') || document.querySelector('dialog[open]')) return
      const key = e.key.toLowerCase()
      const { film: f, time, playing } = st()
      const run = (a: () => void) => { e.preventDefault(); e.stopPropagation(); a() }
      const jump = (t: number) => { live.player?.pause(); seek(t) }
      if (e.ctrlKey) {
        const map: Record<string, () => void> = { z: e.shiftKey ? redo : undo, y: redo, c: copySelected, x: () => { copySelected(); removeSelected() }, v: e.shiftKey ? pasteLook : paste, d: duplicateSelected, a: () => select(f.clips.map((c) => c.id)), s: () => void save(), b: splitHere, i: () => void importFiles(null).catch(fail) }
        if (map[key]) run(map[key])
        return
      }
      const frame = 1 / f.fps
      const edges = [...new Set([0, ...f.clips.flatMap((c) => [c.start, endOf(c)])])].sort((a, b) => a - b)
      const map: Record<string, () => void> = {
        ' ': () => (playing ? live.player?.pause() : live.player?.play()), k: () => live.player?.pause(), l: () => live.player?.play(), s: splitHere, delete: () => removeSelected(e.shiftKey || st().ripple), backspace: () => removeSelected(e.shiftKey || st().ripple),
        arrowleft: () => jump(time - (e.shiftKey ? 1 : frame)), arrowright: () => jump(time + (e.shiftKey ? 1 : frame)), arrowup: () => jump(edges.filter((t) => t < time - 0.01).at(-1) ?? 0), arrowdown: () => jump(edges.find((t) => t > time + 0.01) ?? time),
        home: () => jump(0), end: () => jump(lengthOf(f)), m: toggleMarker, n: () => useFilm.setState({ snap: !st().snap }), escape: () => (st().picking ? useFilm.setState({ picking: null }) : select([])), f: () => document.querySelector<HTMLButtonElement>('[aria-label^="Full screen"]')?.click(),
        '+': () => useFilm.setState((s) => ({ zoom: Math.min(600, s.zoom * 1.4) })), '=': () => useFilm.setState((s) => ({ zoom: Math.min(600, s.zoom * 1.4) })), '-': () => useFilm.setState((s) => ({ zoom: Math.max(2, s.zoom / 1.4) }))
      }
      if (/^[1-9]$/.test(key) && onScreen(f, time)) return run(() => toCamera(Number(key) - 1))
      if (map[key]) run(map[key])
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [save])

  const resize = (e: React.PointerEvent) => {
    e.preventDefault()
    const [y0, h0] = [e.clientY, tall]
    let h = h0
    const move = (m: PointerEvent) => { h = Math.max(150, Math.min(innerHeight - 330, h0 + y0 - m.clientY)); setTall(h) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', () => { window.removeEventListener('pointermove', move); localStorage.setItem('film-timeline', String(h)) }, { once: true })
  }
  const drop = (e: React.DragEvent) => {
    e.preventDefault()
    const files = [...e.dataTransfer.files].map((x) => window.marquee.pathFor(x)).filter(Boolean)
    if (files.length) importFiles(files).then((list) => { if (!st().film.clips.length) place(list) }, fail)
  }

  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-bg" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
      <header className="drag flex h-12 shrink-0 items-center gap-2 border-b border-line pr-40 pl-3">
        <IconButton icon={ArrowLeft} label="All videos" onClick={() => void save().then(onClose)} />
        <input aria-label="Video name" value={name} onChange={(e) => { setName(e.target.value); useFilm.setState({ saved: false }) }} className="w-64 rounded bg-transparent px-2 py-1 font-bold outline-none focus:bg-card" />
        <span className="text-xs text-dim">{saved ? 'Saved' : 'Saving…'}</span>
        {working && <span className="ml-4 flex items-center gap-2 text-dim"><LoaderCircle size={15} className="animate-spin" />{working}</span>}
        <Button tone="bulb" icon={Download} className="ml-auto" disabled={!film.clips.length} onClick={() => { live.player?.pause(); setExporting(true) }}>Export</Button>
      </header>
      {ready && <>
        <div className="flex min-h-0 flex-1">
          <aside className="w-[340px] shrink-0 border-r border-line"><Library /></aside>
          <div data-film-preview className="flex min-w-0 flex-1"><Preview /></div>
          <aside aria-label="Settings for the selection" className="w-[320px] shrink-0 overflow-y-auto border-l border-line"><Inspector /></aside>
        </div>
        <div onPointerDown={resize} className="h-1.5 shrink-0 cursor-ns-resize bg-line hover:bg-bulb" />
        <div className="flex shrink-0 flex-col" style={{ height: tall }}><Timeline /></div>
      </>}
      {exporting && <ExportDialog name={name} film={film} onClose={() => setExporting(false)} />}
    </div>
  )
}

function ExportDialog({ name, film, onClose }: { name: string; film: Film; onClose: () => void }) {
  const [format, setFormat] = useState<ExportSpec['format']>('mp4')
  const short = Math.min(film.width, film.height)
  const [height, setHeight] = useState(Math.min(1080, short))
  const [fps, setFps] = useState(film.fps)
  const [quality, setQuality] = useState<ExportSpec['quality']>('high')
  const [progress, setProgress] = useState<{ share: number; began: number } | null>(null)
  const abort = useRef<AbortController | null>(null)
  const media = useFilm((s) => s.media)
  const picture = format !== 'mp3' && format !== 'wav'
  const lines = format === 'gif' ? Math.min(480, height) : height
  const size = { width: Math.round((film.width * lines) / short / 2) * 2, height: Math.round((film.height * lines) / short / 2) * 2 }
  const rate = format === 'gif' ? Math.min(15, fps) : fps
  const waiting = [...media.values()].some((m) => m.preparing !== null && film.clips.some((c) => c.mediaId === m.id))
  const lost = film.clips.filter((c) => c.mediaId && media.get(c.mediaId)?.missing).length

  const run = async () => {
    abort.current = new AbortController()
    setProgress({ share: 0, began: Date.now() })
    try {
      const file = await exportFilm(film, media, { name: name || 'Video', format, ...size, fps: rate, quality }, (share) => setProgress((p) => p && { ...p, share }), abort.current.signal)
      if (file) { notify(`Saved ${file}`); onClose() }
    } catch (error) { if ((error as Error).message === 'Canceled') notify('Export canceled'); else fail(error) } finally { setProgress(null) }
  }
  const select = 'h-9 rounded-md bg-raised px-3 text-text outline-none focus-visible:outline-2 focus-visible:outline-bulb'
  if (progress) {
    const left = progress.share > 0.03 ? ((Date.now() - progress.began) / 1000 / progress.share) * (1 - progress.share) : 0
    return <Modal title="Exporting" onClose={() => abort.current?.abort()}><div className="flex flex-col gap-4 p-6"><h2 className="display text-lg">Exporting {Math.round(progress.share * 100)}%</h2><Progress value={progress.share} /><p className="text-dim">{left > 5 ? `About ${left < 60 ? `${Math.round(left)} seconds` : asLength(left)} left` : 'Working…'}</p><Button onClick={() => { abort.current?.abort(); void api.cancelExport() }}>Cancel</Button></div></Modal>
  }
  const field = (label: string, node: React.ReactNode) => <label className="flex items-center justify-between text-dim">{label}{node}</label>
  return (
    <FormModal title="Export" action="Export" onClose={onClose} onSubmit={() => { if (!waiting) void run() }}>
      {field('Format', <select className={select} value={format} onChange={(e) => setFormat(e.target.value as typeof format)}><option value="mp4">MP4 (works everywhere)</option><option value="webm">WebM</option><option value="gif">GIF</option><option value="mp3">MP3, sound only</option><option value="wav">WAV, sound only</option></select>)}
      {picture && field('Resolution', <select className={select} value={height} onChange={(e) => setHeight(Number(e.target.value))}>{[...new Set([2160, 1440, 1080, 720, 480, short])].filter((h) => h <= Math.max(short, 2160)).sort((a, b) => b - a).map((h) => <option key={h} value={h}>{h}p</option>)}</select>)}
      {picture && field('Frame rate', <select className={select} value={fps} onChange={(e) => setFps(Number(e.target.value))}>{[24, 25, 30, 50, 60].map((n) => <option key={n} value={n}>{n} fps</option>)}</select>)}
      {picture && format !== 'gif' && field('Quality', <select className={select} value={quality} onChange={(e) => setQuality(e.target.value as typeof quality)}><option value="high">High</option><option value="medium">Medium</option><option value="small">Smallest file</option></select>)}
      <p className="text-dim">{picture ? `${size.width} × ${size.height}, ${rate} fps, ` : ''}{asLength(lengthOf(film))}</p>
      {waiting && <p className="text-bad">A clip is still being prepared. Try again when it’s done.</p>}{lost > 0 && <p className="text-bad">{lost === 1 ? 'One clip’s file is missing and will be blank.' : `${lost} clips have missing files and will be blank.`}</p>}
    </FormModal>
  )
}
