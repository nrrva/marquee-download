import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Eye, EyeOff, Flag, Lock, LockOpen, Magnet, Minus, Plus, Redo2, Scissors, Trash2, Undo2, Volume2, VolumeX, WandSparkles, ArrowLeftToLine } from 'lucide-react'
import type { FilmMedia } from '@shared/types'
import { IconButton } from '../components/ui'
import { fail } from '../state/data'
import { beforeClip, closeGaps, endOf, lengthOf, newTrack, settle, snapTo, tidyTracks, trackKind, trim, type Clip, type Film, type Track } from './model'
import { commit, duplicateSelected, edit, importFiles, mediaLength, place, preview, redo, removeSelected, seek, select, splitHere, st, toggleMarker, undo, useFilm } from './store'

const HEAD = 116
const heightOf = (t: Track) => (t.kind === 'visual' ? 58 : 46)
const COLORS: Record<Clip['kind'], string> = { video: '#2b4a6b', image: '#4a3f73', text: '#8a5a12', shape: '#7a3d55', adjust: '#3d5f52', audio: '#1f5c4c' }

export const timecode = (t: number, fps: number) => {
  const f = Math.floor(t * fps + 0.001)
  const s = Math.floor(f / fps)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}:${p(f % fps)}`
}

export function Timeline() {
  const { film, zoom, snap, ripple, selected, past, future, media } = useFilm()
  const scroller = useRef<HTMLDivElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const [guide, setGuide] = useState<number | null>(null)
  const [lasso, setLasso] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const length = lengthOf(film)
  const width = Math.max(length + 30, 60) * zoom
  // Upper picture layers are shown on top, the way they're stacked.
  const rows = useMemo(() => [...film.tracks.filter((t) => t.kind === 'visual').reverse(), ...film.tracks.filter((t) => t.kind === 'audio')], [film.tracks])
  const tops = useMemo(() => { let y = 0; return rows.map((t) => { const top = y; y += heightOf(t) + 3; return top }) }, [rows])
  const total = (tops.at(-1) ?? 0) + (rows.length ? heightOf(rows.at(-1)!) : 0)

  const setZoom = (next: number, atX?: number) => {
    const el = scroller.current!
    const z = Math.max(2, Math.min(600, next))
    const x = atX ?? st().time * zoom - el.scrollLeft
    const time = (el.scrollLeft + x) / zoom
    useFilm.setState({ zoom: z })
    requestAnimationFrame(() => (el.scrollLeft = time * z - x))
  }
  const fit = () => { const el = scroller.current!; useFilm.setState({ zoom: Math.max(2, Math.min(200, (el.clientWidth - HEAD - 40) / Math.max(5, length))) }); el.scrollLeft = 0 }

  // Keep the playhead on screen while playing.
  useEffect(() => useFilm.subscribe((s, before) => {
    if (s.time === before.time || !s.playing) return
    const el = scroller.current
    if (!el) return
    const x = s.time * s.zoom - el.scrollLeft
    if (x > el.clientWidth - HEAD - 60 || x < 0) el.scrollLeft = s.time * s.zoom - 60
  }), [])

  const timeAt = (clientX: number) => Math.max(0, (clientX - area.current!.getBoundingClientRect().left) / zoom)
  const rowAt = (clientY: number) => {
    const y = clientY - area.current!.getBoundingClientRect().top
    if (y < 0) return -1
    const i = tops.findIndex((top, n) => y < top + heightOf(rows[n]) + 3)
    return i < 0 ? rows.length : i
  }

  const scrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    const move = (m: { clientX: number }) => {
      const t = timeAt(m.clientX)
      seek(snap ? (snapTo(st().film, t, new Set(), 7 / zoom) ?? t) : t)
    }
    move(e)
    follow(move)
  }

  const follow = (move: (e: PointerEvent) => void, up?: (e: PointerEvent) => void) => {
    let latest: PointerEvent | null = null
    // Dragging near an edge scrolls the timeline.
    const timer = setInterval(() => {
      const el = scroller.current
      if (!latest || !el) return
      const box = el.getBoundingClientRect()
      const push = latest.clientX > box.right - 40 ? 14 : latest.clientX < box.left + HEAD + 30 ? -14 : 0
      if (push && latest.clientY > box.top) { el.scrollLeft += push; move(latest) }
    }, 30)
    const onMove = (e: PointerEvent) => { latest = e; move(e) }
    const onUp = (e: PointerEvent) => { clearInterval(timer); window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); up?.(e) }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const dragClip = (clip: Clip, e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const picked = selected.includes(clip.id)
    if (e.shiftKey || e.ctrlKey) return select(picked ? selected.filter((i) => i !== clip.id) : [...selected, clip.id])
    const ids = picked ? selected : [clip.id]
    if (!picked) select(ids)
    if (film.tracks.find((t) => t.id === clip.track)?.locked) return
    let origin = film
    let group = film.clips.filter((c) => ids.includes(c.id))
    if (e.altKey) { // Alt-drag leaves the original and moves a copy.
      group = group.map((c) => ({ ...c, id: crypto.randomUUID() }))
      origin = { ...film, clips: [...film.clips, ...group] }
      select(group.map((c) => c.id))
    }
    const lead = e.altKey ? group.find((c) => c.name === clip.name && c.start === clip.start)! : clip
    const moving = new Set(group.map((c) => c.id))
    const [x0, scroll0, fromRow] = [e.clientX, scroller.current!.scrollLeft, rows.findIndex((t) => t.id === clip.track)]
    const first = Math.min(...group.map((c) => c.start))
    let moved = false
    follow((m) => {
      const px = m.clientX - x0 + scroller.current!.scrollLeft - scroll0
      const row = rowAt(m.clientY)
      if (!moved && Math.abs(px) < 4 && row === fromRow) return
      moved = true
      let by = Math.max(-first, px / zoom)
      let line: number | null = null
      if (st().snap) {
        const within = 9 / zoom
        const extra = [st().time]
        const a = snapTo(origin, lead.start + by, moving, within, extra)
        const b = snapTo(origin, endOf(lead) + by, moving, within, extra)
        if (a !== null && (b === null || Math.abs(a - lead.start - by) <= Math.abs(b - endOf(lead) - by))) { by = a - lead.start; line = a } else if (b !== null) { by = b - endOf(lead); line = b }
      }
      setGuide(line)
      let next = origin
      const target = rows[row]
      let track: string | null = null
      if (group.length === 1 && row !== fromRow) {
        if (target?.kind === trackKind(clip.kind) && !target.locked) track = target.id
        else if (row < 0 && trackKind(clip.kind) === 'visual') { // Above everything: a new layer.
          const extraTrack = newTrack('visual')
          const last = origin.tracks.map((t) => t.kind).lastIndexOf('visual')
          const tracks = [...origin.tracks]
          tracks.splice(last + 1, 0, extraTrack)
          next = { ...origin, tracks }
          track = extraTrack.id
        }
      }
      preview({ ...next, clips: next.clips.map((c) => (moving.has(c.id) ? { ...c, start: Math.max(0, c.start + by), track: track ?? c.track } : c)) })
    }, () => {
      setGuide(null)
      if (moved) commit(tidyTracks(settle(st().film, [...moving])))
      else if (!picked || selected.length > 1) select([clip.id])
    })
  }

  const dragEdge = (clip: Clip, edge: 'start' | 'end', e: React.PointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
    select([clip.id])
    const origin = film
    follow((m) => {
      let to = timeAt(m.clientX)
      const near = st().snap ? snapTo(origin, to, new Set([clip.id]), 8 / zoom, [st().time]) : null
      if (near !== null) to = near
      setGuide(near)
      const next = trim(origin, clip.id, edge, to, mediaLength(clip), st().ripple)
      preview(next)
      // Show the frame being cut to.
      const now = next.clips.find((c) => c.id === clip.id)!
      seek(edge === 'start' ? now.start : Math.max(now.start, endOf(now) - 0.5 / next.fps))
    }, () => { setGuide(null); commit() })
  }

  const dragFade = (clip: Clip, edge: 'fadeIn' | 'fadeOut', e: React.PointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
    follow((m) => {
      const t = timeAt(m.clientX)
      const v = Math.max(0, Math.min(clip.duration, edge === 'fadeIn' ? t - clip.start : endOf(clip) - t))
      preview({ ...film, clips: film.clips.map((c) => (c.id === clip.id ? { ...c, [edge]: v < 0.05 ? 0 : v } : c)) })
    }, () => commit())
  }

  const background = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    if (!e.shiftKey) select([])
    const box = area.current!.getBoundingClientRect()
    const [x0, y0] = [e.clientX - box.left, e.clientY - box.top]
    const keep = e.shiftKey ? selected : []
    let moved = false
    follow((m) => {
      const now = area.current!.getBoundingClientRect()
      const [x, y] = [m.clientX - now.left, m.clientY - now.top]
      const r = { x: Math.min(x0, x), y: Math.min(y0, y), w: Math.abs(x - x0), h: Math.abs(y - y0) }
      if (r.w + r.h < 6) return
      moved = true
      setLasso(r)
      select([...new Set([...keep, ...film.clips.filter((c) => { const i = rows.findIndex((t) => t.id === c.track); return c.start * zoom < r.x + r.w && endOf(c) * zoom > r.x && tops[i] < r.y + r.h && tops[i] + heightOf(rows[i]) > r.y }).map((c) => c.id)])])
    }, (m) => { setLasso(null); if (!moved) seek(timeAt(m.clientX)) })
  }

  const drop = (e: React.DragEvent) => {
    e.preventDefault()
    const at = { time: timeAt(e.clientX), track: rows[rowAt(e.clientY)]?.id ?? '' }
    const near = snap ? snapTo(film, at.time, new Set(), 10 / zoom, [st().time]) : null
    if (near !== null) at.time = near
    const id = e.dataTransfer.getData('text/film-media')
    if (id && media.get(id)) return place([media.get(id)!], at)
    const files = [...e.dataTransfer.files].map((f) => window.marquee.pathFor(f)).filter(Boolean)
    if (files.length) importFiles(files).then((list) => place(list, at), fail)
  }

  const patchTrack = (id: string, p: Partial<Track>) => edit((f) => ({ ...f, tracks: f.tracks.map((t) => (t.id === id ? { ...t, ...p } : t)) }))

  return (
    <section aria-label="Timeline" className="flex min-h-0 flex-1 flex-col">
      <div role="toolbar" aria-label="Timeline tools" className="flex h-11 shrink-0 items-center gap-0.5 border-b border-line px-3">
        <IconButton icon={Undo2} size={17} label="Undo (Ctrl+Z)" disabled={!past.length} onClick={undo} /><IconButton icon={Redo2} size={17} label="Redo (Ctrl+Y)" disabled={!future.length} onClick={redo} /><Gap />
        <IconButton icon={Scissors} size={17} label="Split at playhead (S)" onClick={splitHere} /><IconButton icon={Trash2} size={17} label="Delete (Del)" disabled={!selected.length} onClick={() => removeSelected()} />
        <IconButton icon={ArrowLeftToLine} size={17} label="Delete and close the gap (Shift+Del)" disabled={!selected.length} onClick={() => removeSelected(true)} /><IconButton icon={Copy} size={17} label="Duplicate (Ctrl+D)" disabled={!selected.length} onClick={duplicateSelected} /><IconButton icon={Flag} size={17} label="Marker (M)" onClick={toggleMarker} /><Gap />
        <IconButton icon={Magnet} size={17} label="Snap to edges (N)" active={snap} onClick={() => useFilm.setState({ snap: !snap })} />
        <button type="button" aria-pressed={ripple} title="When on, trimming and deleting move later clips along" onClick={() => useFilm.setState({ ripple: !ripple })} className={`h-8 rounded px-2.5 text-xs font-semibold ${ripple ? 'text-bulb' : 'text-dim hover:text-text'}`}>Ripple</button>
        <div className="ml-auto flex items-center"><IconButton icon={Minus} size={16} label="Zoom out (-)" onClick={() => setZoom(zoom / 1.4)} /><input type="range" aria-label="Timeline zoom" min={Math.log(2)} max={Math.log(600)} step={0.01} value={Math.log(zoom)} onChange={(e) => setZoom(Math.exp(Number(e.target.value)))} className="range w-28" style={{ '--fill': `${((Math.log(zoom) - Math.log(2)) / (Math.log(600) - Math.log(2))) * 100}%` } as React.CSSProperties} /><IconButton icon={Plus} size={16} label="Zoom in (+)" onClick={() => setZoom(zoom * 1.4)} /><button type="button" onClick={fit} className="h-8 rounded px-2.5 text-xs text-dim hover:text-text">Fit</button></div>
      </div>

      <div ref={scroller} className="relative min-h-0 flex-1 overflow-auto bg-[#0e0e11]" onWheel={(e) => { if (e.ctrlKey) { setZoom(zoom * (e.deltaY < 0 ? 1.18 : 1 / 1.18), e.clientX - scroller.current!.getBoundingClientRect().left - HEAD) } else if (e.shiftKey) scroller.current!.scrollLeft += e.deltaY }}
        onDragOver={(e) => e.preventDefault()} onDrop={drop}>
        <div className="relative" style={{ width: width + HEAD, minHeight: '100%' }}>
          <div className="sticky top-0 z-20 flex h-7 border-b border-line bg-[#0e0e11]">
            <div className="sticky left-0 z-10 shrink-0 border-r border-line bg-[#0e0e11]" style={{ width: HEAD }} />
            <Ruler zoom={zoom} width={width} fps={film.fps} markers={film.markers} onPointerDown={scrub} />
          </div>
          <div className="flex">
            <div className="sticky left-0 z-10 shrink-0 border-r border-line bg-[#0e0e11] pt-2" style={{ width: HEAD }}>
              {rows.map((t, i) => (
                <div key={t.id} className="absolute flex w-full items-center gap-0.5 bg-card pl-2.5" style={{ top: tops[i] + 8, height: heightOf(t) }}>
                  <span className="mr-auto text-xs font-semibold text-dim">{t.kind === 'visual' ? `V${rows.filter((r) => r.kind === 'visual').length - i}` : `A${i - rows.findIndex((r) => r.kind === 'audio') + 1}`}</span>
                  {t.kind === 'visual' && <Small icon={t.hidden ? EyeOff : Eye} label={t.hidden ? 'Show layer' : 'Hide layer'} on={t.hidden} onClick={() => patchTrack(t.id, { hidden: !t.hidden })} />}
                  <Small icon={t.muted ? VolumeX : Volume2} label={t.muted ? 'Unmute track' : 'Mute track'} on={t.muted} onClick={() => patchTrack(t.id, { muted: !t.muted })} />
                  <Small icon={t.locked ? Lock : LockOpen} label={t.locked ? 'Unlock track' : 'Lock track'} on={t.locked} onClick={() => patchTrack(t.id, { locked: !t.locked })} />
                </div>
              ))}
            </div>
            <div ref={area} className="relative mt-2 flex-1" style={{ height: total + 60 }} onPointerDown={background}>
              {rows.map((t, i) => <div key={t.id} onDoubleClick={() => edit((f) => closeGaps(f, t.id))} title="Double-click an empty spot to close this track's gaps" className={`absolute inset-x-0 rounded-sm ${t.locked ? 'bg-[#131317]' : 'bg-[#17171b]'}`} style={{ top: tops[i], height: heightOf(t) }} />)}
              {film.clips.map((c) => { const i = rows.findIndex((t) => t.id === c.track); return i < 0 ? null : (
                <ClipBlock key={c.id} clip={c} film={film} media={c.mediaId ? media.get(c.mediaId) : undefined} zoom={zoom} top={tops[i]} height={heightOf(rows[i])} selected={selected.includes(c.id)} dim={rows[i].hidden || rows[i].locked || (rows[i].kind === 'audio' && rows[i].muted)} on={{ dragClip, dragEdge, dragFade }} />
              ) })}
              {!film.clips.length && <p className="pointer-events-none absolute top-5 left-6 text-dim">Drop videos, pictures and music here</p>}
              {lasso && <div className="pointer-events-none absolute border border-bulb bg-bulb/10" style={{ left: lasso.x, top: lasso.y, width: lasso.w, height: lasso.h }} />}
              {guide !== null && <div className="pointer-events-none absolute -top-2 bottom-0 z-10 w-px bg-bulb" style={{ left: guide * zoom }} />}
              {film.markers.map((m) => <div key={m} className="pointer-events-none absolute -top-2 bottom-0 w-px bg-[#6fb7ff]/50" style={{ left: m * zoom }} />)}
              <Playhead zoom={zoom} />
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

const Gap = () => <span className="mx-1.5 h-5 w-px bg-line" />
const Small = ({ icon: Icon, label, on, onClick }: { icon: typeof Eye; label: string; on: boolean; onClick: () => void }) => (
  <button type="button" aria-label={label} title={label} aria-pressed={on} onClick={onClick} className={`flex size-6 items-center justify-center rounded ${on ? 'text-bulb' : 'text-faint hover:text-text'}`}><Icon size={13} /></button>
)

function Playhead({ zoom }: { zoom: number }) {
  const time = useFilm((s) => s.time)
  return <div className="pointer-events-none absolute -top-2 bottom-0 z-10 w-0.5 -translate-x-1/2 bg-text" style={{ left: time * zoom }}><span className="absolute -top-3 -left-[5px] h-3 w-3 rounded-t-sm bg-text [clip-path:polygon(0_0,100%_0,100%_50%,50%_100%,0_50%)]" /></div>
}

const Ruler = memo(function Ruler({ zoom, width, fps, markers, onPointerDown }: { zoom: number; width: number; fps: number; markers: number[]; onPointerDown: (e: React.PointerEvent) => void }) {
  const step = [1 / fps, 5 / fps, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => s * zoom >= 74) ?? 1200
  return (
    <div onPointerDown={onPointerDown} className="relative h-7 flex-1 cursor-ew-resize overflow-hidden text-[10px] text-faint tabular-nums"
      style={{ backgroundImage: `linear-gradient(to right, #3a3a43 1px, transparent 1px), linear-gradient(to right, #26262d 1px, transparent 1px)`, backgroundSize: `${step * zoom}px 9px, ${(step * zoom) / 5}px 5px`, backgroundPosition: '0 bottom', backgroundRepeat: 'repeat-x' }}>
      {Array.from({ length: Math.min(2000, Math.ceil(width / (step * zoom))) }, (_, i) => <span key={i} className="absolute top-1 pl-1" style={{ left: i * step * zoom }}>{step < 0.5 ? timecode(i * step, fps) : timecode(i * step, fps).slice(0, -3)}</span>)}
      {markers.map((m) => <span key={m} className="absolute bottom-0 -ml-1 size-2 rounded-full bg-[#6fb7ff]" style={{ left: m * zoom }} />)}
    </div>
  )
})

interface Handlers { dragClip: (c: Clip, e: React.PointerEvent) => void; dragEdge: (c: Clip, edge: 'start' | 'end', e: React.PointerEvent) => void; dragFade: (c: Clip, edge: 'fadeIn' | 'fadeOut', e: React.PointerEvent) => void }

function ClipBlock({ clip, film, media, zoom, top, height, selected, dim, on }: { clip: Clip; film: Film; media?: FilmMedia; zoom: number; top: number; height: number; selected: boolean; dim: boolean; on: Handlers }) {
  const width = Math.max(3, clip.duration * zoom)
  const joint = clip.transition && beforeClip(film, clip)
  const keys = [...new Set(Object.values(clip.keys).flatMap((list) => list!.map((k) => k.t)))]
  const label = clip.text ? clip.text.text.replace(/\n/g, ' ') : clip.name || { shape: 'Shape', adjust: 'Adjustment', text: 'Text', video: 'Video', image: 'Picture', audio: 'Sound' }[clip.kind]
  return (
    <div role="button" tabIndex={-1} aria-label={`${label}, ${clip.duration.toFixed(1)} seconds`} aria-pressed={selected} onPointerDown={(e) => on.dragClip(clip, e)} onDoubleClick={(e) => e.stopPropagation()}
      className={`group absolute overflow-hidden rounded ${selected ? 'z-[5] outline-2 outline-bulb' : 'outline-1 outline-black/60'} ${dim ? 'opacity-45' : ''}`} style={{ left: clip.start * zoom, width, top, height, background: COLORS[clip.kind] }}>
      {clip.kind === 'video' && media?.strip && <Strip media={media} clip={clip} zoom={zoom} width={width} height={height} />}
      {clip.kind === 'image' && media && <div className="absolute inset-0 opacity-80" style={{ backgroundImage: `url("${media.url}")`, backgroundSize: 'auto 100%', backgroundRepeat: 'repeat-x' }} />}
      {(clip.kind === 'audio' || (clip.kind === 'video' && media?.hasAudio && !clip.muted)) && media?.peaks && <Wave peaks={media.peaks} clip={clip} width={width} height={clip.kind === 'audio' ? height : 18} />}
      {width > 34 && <div className="absolute inset-x-1.5 top-0.5 flex items-center gap-1 truncate text-[11px] font-semibold text-white [text-shadow:0_1px_2px_#000]">
        {clip.speed !== 1 && <span className="rounded bg-black/55 px-1">{+clip.speed.toFixed(2)}×</span>}{media?.missing && <span className="rounded bg-bad px-1 text-black [text-shadow:none]">Missing</span>}{media?.preparing != null && <span className="rounded bg-black/70 px-1">Preparing {Math.round(media.preparing * 100)}%</span>}<span className="truncate">{label}</span>
      </div>}
      {clip.kind === 'audio' || clip.kind === 'video' ? <>
        {clip.fadeIn > 0 && <svg className="pointer-events-none absolute inset-y-0 left-0" width={clip.fadeIn * zoom} height={height} preserveAspectRatio="none" viewBox="0 0 1 1"><path d="M0 0H1L0 1Z" fill="rgb(0 0 0 / .55)" /></svg>}
        {clip.fadeOut > 0 && <svg className="pointer-events-none absolute inset-y-0 right-0" width={clip.fadeOut * zoom} height={height} preserveAspectRatio="none" viewBox="0 0 1 1"><path d="M0 0H1V1Z" fill="rgb(0 0 0 / .55)" /></svg>}
        {width > 60 && !clip.muted && media?.hasAudio && (['fadeIn', 'fadeOut'] as const).map((f) => <span key={f} title={f === 'fadeIn' ? 'Drag to fade in the sound' : 'Drag to fade out the sound'} onPointerDown={(e) => on.dragFade(clip, f, e)} className="absolute top-0 z-[2] -ml-1.5 hidden size-3 cursor-ew-resize rounded-full border-2 border-black bg-white group-hover:block" style={{ left: f === 'fadeIn' ? Math.max(12, clip.fadeIn * zoom) : Math.min(width - 12, width - clip.fadeOut * zoom) }} />)}
      </> : null}
      {keys.map((t) => <span key={t} className="pointer-events-none absolute bottom-1 -ml-1 size-2 rotate-45 bg-bulb" style={{ left: t * zoom }} />)}
      {joint && <span title="Transition" className="pointer-events-none absolute inset-y-0 left-0 flex items-center justify-center overflow-hidden border-r border-white/60 bg-white/25" style={{ width: Math.min(clip.transition!.duration, clip.duration) * zoom }}>{clip.transition!.duration * zoom > 18 && <WandSparkles size={12} />}</span>}
      <span onPointerDown={(e) => on.dragEdge(clip, 'start', e)} className={`absolute inset-y-0 left-0 cursor-ew-resize ${width > 24 ? 'w-2' : 'w-1'} ${selected ? 'bg-bulb' : 'group-hover:bg-white/50'}`} />
      <span onPointerDown={(e) => on.dragEdge(clip, 'end', e)} className={`absolute inset-y-0 right-0 cursor-ew-resize ${width > 24 ? 'w-2' : 'w-1'} ${selected ? 'bg-bulb' : 'group-hover:bg-white/50'}`} />
    </div>
  )
}

function Strip({ media, clip, zoom, width, height }: { media: FilmMedia; clip: Clip; zoom: number; width: number; height: number }) {
  const tile = (height * media.width) / media.height
  const count = Math.min(400, Math.ceil(width / tile))
  return (
    <div className="absolute inset-0 flex overflow-hidden opacity-85">
      {Array.from({ length: count }, (_, i) => {
        const at = clip.in + ((i * tile) / zoom) * clip.speed
        const n = Math.max(0, Math.min(media.stripCount - 1, Math.floor((at / media.duration) * media.stripCount)))
        return <span key={i} className="h-full shrink-0" style={{ width: tile, backgroundImage: `url("${media.strip}")`, backgroundSize: `${tile * media.stripCount}px 100%`, backgroundPosition: `${-n * tile}px 0` }} />
      })}
    </div>
  )
}

const Wave = memo(function Wave({ peaks, clip, width, height }: { peaks: Uint8Array; clip: Clip; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const { in: from, duration, speed, volume } = clip
  const pixels = Math.min(3000, Math.max(1, Math.round(width)))
  useEffect(() => {
    const ctx = ref.current!.getContext('2d')!
    ctx.clearRect(0, 0, pixels, height)
    ctx.fillStyle = 'rgb(180 255 225 / .75)'
    const per = (duration * speed * 50) / pixels
    for (let x = 0; x < pixels; x++) {
      let high = 0
      const a = Math.floor(from * 50 + x * per)
      for (let i = a; i <= a + per && i < peaks.length; i++) high = Math.max(high, peaks[i])
      const h = Math.max(1, Math.min(1, (high / 255) * volume) * (height - 2))
      ctx.fillRect(x, height - h, 1, h)
    }
  }, [peaks, from, duration, speed, volume, pixels, height])
  return <canvas ref={ref} width={pixels} height={height} className="pointer-events-none absolute inset-x-0 bottom-0 w-full" style={{ height }} />
})
