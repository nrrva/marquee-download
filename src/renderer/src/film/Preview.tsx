import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, ChevronFirst, ChevronLast, Expand, Pause, Play, StepBack, StepForward } from 'lucide-react'
import { IconButton } from '../components/ui'
import { download } from '../documents/page'
import { fail, notify } from '../state/data'
import { boxOf, visibleAt } from './compose'
import { lengthOf, setValue, valueAt, type Clip } from './model'
import { FilmPlayer } from './player'
import { change, commit, live, preview, seek, select, st, useFilm } from './store'
import { follow, toSource } from './follow'
import { timecode } from './Timeline'

export function Preview() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const room = useRef<HTMLDivElement>(null)
  const { film, media, playing, selected, picking } = useFilm()
  const time = useFilm((s) => s.time)
  const [size, setSize] = useState({ w: 640, h: 360 })
  const [guides, setGuides] = useState({ x: false, y: false })

  useEffect(() => {
    const player = new FilmPlayer(canvas.current!)
    live.player = player
    player.onTime = (t) => useFilm.setState({ time: t })
    player.onPlaying = (p) => useFilm.setState({ playing: p })
    return () => { live.player = null; player.destroy() }
  }, [])
  useEffect(() => live.player?.update(film, media), [film, media])

  const measure = useCallback(() => {
    const el = room.current
    if (!el) return
    const f = Math.min((el.clientWidth - 24) / film.width, (el.clientHeight - 24) / film.height)
    const w = Math.max(80, film.width * f)
    setSize({ w, h: (w * film.height) / film.width })
    // Drawn at the size it's shown, up to full HD, to stay smooth.
    const sharp = Math.min(1, (w * devicePixelRatio) / film.width, 1920 / Math.max(film.width, film.height))
    live.player?.resize(Math.round(film.width * sharp), Math.round(film.height * sharp))
  }, [film.width, film.height])
  useEffect(() => { measure(); const o = new ResizeObserver(measure); o.observe(room.current!); return () => o.disconnect() }, [measure])

  const k = size.w / film.width
  const visible = visibleAt(film, time)
  const active = selected.length === 1 ? visible.find((c) => c.id === selected[0] && c.kind !== 'adjust') : undefined
  const box = active && boxOf(film, active, time, live.player?.pictureOf(active) ?? null)

  const hit = (x: number, y: number): Clip | undefined => [...visible].reverse().find((c) => {
    if (c.kind === 'adjust' || film.tracks.find((t) => t.id === c.track)?.locked) return false
    const b = boxOf(film, c, time, live.player?.pictureOf(c) ?? null)
    const a = (-b.rotation * Math.PI) / 180
    const [dx, dy] = [x - b.x, y - b.y]
    return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= b.width / 2 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= b.height / 2
  })
  const drag = (move: (e: PointerEvent) => void) => {
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setGuides({ x: false, y: false }); commit() }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    const r = e.currentTarget.getBoundingClientRect()
    const [x, y] = [(e.clientX - r.left) / k, (e.clientY - r.top) / k]
    // A selected clip keeps the drag even when something sits on top of it.
    const inside = box && Math.hypot(x - box.x, y - box.y) < Math.min(box.width, box.height) / 2 ? active : undefined
    const clip = inside ?? hit(x, y)
    if (!clip) return select([])
    if (clip.id !== active?.id) select([clip.id])
    const local = time - clip.start
    const b = boxOf(film, clip, time, live.player?.pictureOf(clip) ?? null)
    const [x0, y0] = [b.x / film.width - 0.5, b.y / film.height - 0.5]
    drag((m) => {
      if (Math.abs(m.clientX - e.clientX) + Math.abs(m.clientY - e.clientY) < 3) return
      let nx = x0 + (m.clientX - e.clientX) / k / film.width
      let ny = y0 + (m.clientY - e.clientY) / k / film.height
      const gx = Math.abs(nx) < 0.012 && !m.altKey
      const gy = Math.abs(ny) < 0.012 && !m.altKey
      if (gx) nx = 0
      if (gy) ny = 0
      setGuides({ x: gx, y: gy })
      change(clip.id, (c) => setValue(setValue(c, 'x', local, nx), 'y', local, ny), false)
    })
  }
  const grip = (e: React.PointerEvent, how: 'scale' | 'turn') => {
    e.stopPropagation()
    if (!active || !box) return
    const r = canvas.current!.getBoundingClientRect()
    const [cx, cy] = [r.left + box.x * k, r.top + box.y * k]
    const local = time - active.start
    const [d0, a0] = [Math.hypot(e.clientX - cx, e.clientY - cy), Math.atan2(e.clientY - cy, e.clientX - cx)]
    const { film: origin } = st()
    const start = origin.clips.find((c) => c.id === active.id)!
    const base = valueAt(start, 'scale', local)
    drag((m) => {
      const next = (c: Clip) => {
        if (how === 'turn') {
          let deg = box.rotation + ((Math.atan2(m.clientY - cy, m.clientX - cx) - a0) * 180) / Math.PI
          deg = ((((deg + 180) % 360) + 360) % 360) - 180
          const near = Math.round(deg / 45) * 45
          return setValue(c, 'rotation', local, m.shiftKey ? Math.round(deg / 15) * 15 : Math.abs(deg - near) < 3 ? near : deg)
        }
        return setValue(c, 'scale', local, Math.max(0.02, (base * Math.hypot(m.clientX - cx, m.clientY - cy)) / Math.max(4, d0)))
      }
      preview({ ...origin, clips: origin.clips.map((c) => (c.id === active.id ? next(c) : c)) })
    })
  }

  const [mark, setMark] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const pick = (e: React.PointerEvent) => {
    e.stopPropagation()
    const clip = film.clips.find((c) => c.id === picking)
    const file = clip?.mediaId && media.get(clip.mediaId)
    if (e.button !== 0 || !clip || !file) return
    const r = e.currentTarget.getBoundingClientRect()
    const at = (m: { clientX: number; clientY: number }) => [Math.max(0, Math.min(film.width, (m.clientX - r.left) / k)), Math.max(0, Math.min(film.height, (m.clientY - r.top) / k))]
    const [x0, y0] = at(e)
    let area = { x: x0, y: y0, w: 0, h: 0 }
    const move = (m: PointerEvent) => { const [x, y] = at(m); area = { x: Math.min(x, x0), y: Math.min(y, y0), w: Math.abs(x - x0), h: Math.abs(y - y0) }; setMark(area) }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setMark(null)
      // A click without a drag marks a box of a sensible size there.
      const usual = film.height * 0.09
      if (area.w < 12 || area.h < 12) area = { x: x0 - usual / 2, y: y0 - usual / 2, w: usual, h: usual }
      const local = time - clip.start
      const [u, v] = toSource(film, clip, file, local, area.x + area.w / 2, area.y + area.h / 2)
      if (u < 0 || v < 0 || u > 1 || v > 1) return notify('Draw the box on the clip itself')
      // Sizes are read across the clip's own width and height, however it's turned.
      const [a, b] = [toSource(film, clip, file, local, area.x, area.y), toSource(film, clip, file, local, area.x + area.w, area.y + area.h)]
      useFilm.setState({ picking: null, working: 'Following…', path: null })
      follow(film, clip, file, local, { u, v, w: Math.max(0.01, Math.abs(b[0] - a[0])), h: Math.max(0.01, Math.abs(b[1] - a[1])) }, (p) => useFilm.setState({ working: `Following… ${Math.round(p * 100)}%` })).then(({ path, part }) => {
        useFilm.setState({ path })
        notify(part ? 'Followed it until it went out of sight' : 'Followed it through the whole clip')
      }, fail).finally(() => useFilm.setState({ working: null }))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const step = (n: number) => { live.player?.pause(); seek(Math.round(time * film.fps + n) / film.fps) }
  const snap = () => canvas.current!.toBlob((b) => (b ? download(b, `Frame ${timecode(time, film.fps).replace(/:/g, '.')}.png`) : fail(new Error('Couldn’t save the frame.'))), 'image/png')
  const length = lengthOf(film)

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref={room} className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#08080a]">
        <div className="relative [&:fullscreen]:flex [&:fullscreen]:items-center [&:fullscreen]:justify-center [&:fullscreen]:bg-black" style={{ width: size.w, height: size.h }} onPointerDown={down}>
          <canvas ref={canvas} className="size-full bg-black [:fullscreen>&]:size-auto [:fullscreen>&]:max-h-full [:fullscreen>&]:w-full [:fullscreen>&]:object-contain" />
          {guides.x && <span className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-[#6fb7ff]" />}{guides.y && <span className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-[#6fb7ff]" />}
          {picking && <div className="absolute inset-0 cursor-crosshair" onPointerDown={pick}>{mark && <span className="absolute border-2 border-bulb bg-bulb/15" style={{ left: mark.x * k, top: mark.y * k, width: mark.w * k, height: mark.h * k }} />}</div>}
          {box && !playing && !picking && (
            <div className="pointer-events-none absolute border border-bulb" style={{ left: box.x * k, top: box.y * k, width: box.width * k, height: box.height * k, transform: `translate(-50%, -50%) rotate(${box.rotation}deg)` }}>
              {['-top-1.5 -left-1.5 cursor-nwse-resize', '-top-1.5 -right-1.5 cursor-nesw-resize', '-bottom-1.5 -left-1.5 cursor-nesw-resize', '-bottom-1.5 -right-1.5 cursor-nwse-resize'].map((c) => <span key={c} aria-label="Resize" onPointerDown={(e) => grip(e, 'scale')} className={`pointer-events-auto absolute size-3 rounded-full border-2 border-black bg-bulb ${c}`} />)}
              <span aria-label="Turn" onPointerDown={(e) => grip(e, 'turn')} className="pointer-events-auto absolute -bottom-7 left-1/2 size-3.5 -translate-x-1/2 cursor-grab rounded-full border-2 border-black bg-text" />
            </div>
          )}
        </div>
      </div>
      <div className="flex h-12 shrink-0 items-center gap-1 border-t border-line px-3">
        <span className="w-44 text-dim tabular-nums"><span className="text-text">{timecode(time, film.fps)}</span> / {timecode(length, film.fps)}</span>
        <div className="mx-auto flex items-center gap-0.5"><IconButton icon={ChevronFirst} label="Start (Home)" onClick={() => seek(0)} /><IconButton icon={StepBack} size={16} label="Back one frame (←)" onClick={() => step(-1)} />
          <button type="button" aria-label={playing ? 'Pause' : 'Play'} disabled={!length} onClick={() => (playing ? live.player?.pause() : live.player?.play())} className="mx-1 flex size-9 items-center justify-center rounded-full bg-text text-page hover:bg-bulb disabled:opacity-40">{playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" className="ml-0.5" />}</button>
          <IconButton icon={StepForward} size={16} label="Forward one frame (→)" onClick={() => step(1)} /><IconButton icon={ChevronLast} label="End (End)" onClick={() => seek(length)} /></div>
        <div className="flex w-44 justify-end"><IconButton icon={Camera} label="Save this frame as a picture" disabled={!length} onClick={snap} /><IconButton icon={Expand} label="Full screen (F)" onClick={() => void canvas.current!.parentElement!.requestFullscreen().catch(() => notify('Full screen isn’t available'))} /></div>
      </div>
    </div>
  )
}
