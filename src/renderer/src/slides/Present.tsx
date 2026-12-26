import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { IconButton } from '../components/ui'
import { clock } from '../format'
import { fail } from '../state/data'
import { H, lookOf, W, type Look, type Show, type Slide } from './model'
import { SLIDE_CSS, SlideView, stepsIn } from './View'

const PRESENT_CSS = `${SLIDE_CSS}
@keyframes s-fade { from { opacity: 0 } } @keyframes s-push { from { transform: translateX(100%) } } @keyframes s-pushed { to { transform: translateX(-100%) } } @keyframes s-wipe { from { clip-path: inset(0 100% 0 0) } to { clip-path: inset(0) } } @keyframes s-zoom { from { opacity: 0; transform: scale(.8) } }
@keyframes s-rise { from { opacity: 0; transform: translateY(60px) } }
.go-fade, .enter-fade { animation: s-fade .45s ease-out both } .go-push { animation: s-push .5s cubic-bezier(.3,0,.2,1) both } .left-push { animation: s-pushed .5s cubic-bezier(.3,0,.2,1) both } .go-wipe, .enter-wipe { animation: s-wipe .55s ease-in-out both } .go-zoom, .enter-zoom { animation: s-zoom .4s ease-out both } .enter-rise { animation: s-rise .5s cubic-bezier(.2,.7,.2,1) both }
@media (prefers-reduced-motion: reduce) { [class^=go-], [class^=left-], [class^=enter-] { animation: none } }`

/** The slide as the audience sees it, with the one before it still underneath while it arrives. */
function Stage({ slides, at, step, look, forward, width, height }: { slides: Slide[]; at: number; step: number; look: Look; forward: boolean; width: number; height: number }) {
  const [before, setBefore] = useState<number | null>(null)
  const last = useRef(at)
  useEffect(() => {
    if (last.current === at) return
    setBefore(last.current)
    last.current = at
    const t = setTimeout(() => setBefore(null), 650)
    return () => clearTimeout(t)
  }, [at])
  const wide = Math.min(width, (height * W) / H)
  const slide = slides[at]
  const move = forward && slide ? slide.transition : 'none'
  return (
    <div className="flex size-full items-center justify-center overflow-hidden bg-black">
      <div style={{ position: 'relative', width: wide, height: (wide * H) / W, overflow: 'hidden' }}>
        {before !== null && slides[before] && move !== 'none' && <div className={move === 'push' ? 'left-push' : ''} style={{ position: 'absolute', inset: 0 }}><SlideView slide={slides[before]} look={look} width={wide} /></div>}
        {slide ? <div key={slide.id} className={move === 'none' ? '' : `go-${move}`} style={{ position: 'absolute', inset: 0 }}><SlideView slide={slide} look={look} width={wide} step={step} /></div> : <p style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#888', fontSize: 18 }}>The end. Press Esc to go back.</p>}
      </div>
    </div>
  )
}

export function Present({ show, start, notes, onClose }: { show: Show; start: number; notes: boolean; onClose: () => void }) {
  const slides = useRef(show.slides.filter((s, i) => !s.hidden || i === start)).current
  const look = lookOf(show.theme)
  const [{ at, step, forward }, setPlace] = useState({ at: Math.max(0, slides.indexOf(show.slides[start])), step: 0, forward: true })
  const [black, setBlack] = useState(false)
  const [size, setSize] = useState({ width: innerWidth, height: innerHeight })
  const [screen, setScreen] = useState<Window | null>(null)
  const [began] = useState(Date.now())
  const [now, setNow] = useState(began)
  const box = useRef<HTMLDivElement>(null)
  const quit = useRef(onClose)
  quit.current = onClose

  const move = useCallback((by: 1 | -1) => setPlace((p) => {
    setBlack(false)
    if (by > 0) return p.at >= slides.length ? p : p.step < stepsIn(slides[p.at]) ? { ...p, step: p.step + 1, forward: true } : { at: p.at + 1, step: 0, forward: true }
    if (p.step > 0) return { ...p, step: p.step - 1, forward: false }
    return p.at === 0 ? p : { at: p.at - 1, step: stepsIn(slides[p.at - 1]), forward: false }
  }), [slides])
  const onKey = useCallback((e: KeyboardEvent) => {
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) move(1)
    else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) move(-1)
    else if (e.key === 'Home') setPlace({ at: 0, step: 0, forward: false })
    else if (e.key === 'End') setPlace({ at: slides.length - 1, step: 0, forward: false })
    else if (e.key === 'b' || e.key === '.') setBlack((b) => !b)
    else if (e.key === 'Escape') quit.current()
    else return
    e.preventDefault()
    e.stopPropagation()
  }, [move, slides])

  useEffect(() => {
    window.addEventListener('keydown', onKey, true)
    const fit = () => setSize({ width: innerWidth, height: innerHeight })
    window.addEventListener('resize', fit)
    const tick = setInterval(() => setNow(Date.now()), 1000)
    let other: Window | null = null
    if (notes) {
      // The audience's window opens on the other screen, and this one shows the notes.
      other = window.open('about:blank', 'audience')
      if (other) {
        other.document.title = 'Presentation'
        const style = other.document.createElement('style')
        style.textContent = `html, body, #stage { margin: 0; height: 100%; background: #000; overflow: hidden; cursor: none } .bg-black { background: #000 } .flex { display: flex } .size-full { width: 100%; height: 100% } .items-center { align-items: center } .justify-center { justify-content: center } .overflow-hidden { overflow: hidden } ${PRESENT_CSS}`
        other.document.head.append(style)
        const root = other.document.createElement('div')
        root.id = 'stage'
        other.document.body.append(root)
        other.addEventListener('keydown', onKey)
        other.addEventListener('mousedown', () => move(1))
        setScreen(other)
      }
    } else box.current?.requestFullscreen().catch(fail)
    const left = () => !notes && !document.fullscreenElement && quit.current()
    document.addEventListener('fullscreenchange', left)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', fit)
      document.removeEventListener('fullscreenchange', left)
      clearInterval(tick)
      other?.close()
      if (document.fullscreenElement) void document.exitFullscreen()
    }
  }, [notes, onKey, move])

  const stage = (width: number, height: number) => (black ? <div style={{ width: '100%', height: '100%', background: '#000' }} /> : <Stage slides={slides} at={at} step={step} forward={forward} look={look} width={width} height={height} />)
  if (!notes) return <div ref={box} className="fixed inset-0 z-50 cursor-none bg-black" onClick={() => move(1)} onContextMenu={(e) => { e.preventDefault(); move(-1) }}><style>{PRESENT_CSS}</style>{stage(size.width, size.height)}</div>
  const next = slides[at + 1]
  const wide = Math.min(size.width * 0.58, ((size.height - 170) * W) / H)
  return (
    <div className="always-dark fixed inset-0 z-50 flex flex-col p-6">
      <style>{PRESENT_CSS}</style>
      <header className="flex items-center gap-4 pb-4"><span className="display text-3xl tabular-nums">{clock((now - began) / 1000)}</span><span className="text-dim">{new Date(now).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span><span className="ml-auto text-dim tabular-nums">Slide {Math.min(at + 1, slides.length)} of {slides.length}</span><IconButton icon={ChevronLeft} label="Back" onClick={() => move(-1)} /><IconButton icon={ChevronRight} label="Next" onClick={() => move(1)} /><IconButton icon={X} label="Stop presenting" onClick={onClose} /></header>
      <div className="flex min-h-0 flex-1 gap-6">
        <div style={{ width: wide }}><div style={{ height: (wide * H) / W }}>{stage(wide, (wide * H) / W)}</div></div>
        <div className="flex min-w-0 flex-1 flex-col gap-4"><div><p className="pb-1.5 text-dim">Next</p>{next ? <SlideView slide={next} look={look} width={Math.min(360, size.width * 0.26)} /> : <p>That’s the last slide.</p>}</div><p className="min-h-0 flex-1 overflow-y-auto text-xl leading-relaxed whitespace-pre-wrap">{slides[at]?.notes || <span className="text-dim">No notes for this slide.</span>}</p></div>
      </div>
      {!screen && <p className="text-bad">The audience window didn’t open.</p>}
      {screen && createPortal(<Audience screen={screen}>{(w, h) => stage(w, h)}</Audience>, screen.document.getElementById('stage')!)}
    </div>
  )
}

function Audience({ screen, children }: { screen: Window; children: (w: number, h: number) => React.ReactNode }) {
  const [size, setSize] = useState({ w: screen.innerWidth, h: screen.innerHeight })
  useEffect(() => { const fit = () => setSize({ w: screen.innerWidth, h: screen.innerHeight }); screen.addEventListener('resize', fit); fit(); return () => screen.removeEventListener('resize', fit) }, [screen])
  return children(size.w, size.h)
}
