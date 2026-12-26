import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as Pointer } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { EditorContent, useEditor } from '@tiptap/react'
import { TextStyleKit } from '@tiptap/extension-text-style'
import { StarterKit } from '@tiptap/starter-kit'
import { AlignCenter, AlignLeft, AlignRight, ArrowDownToLine, ArrowLeft, ArrowUpToLine, Bold, ChartColumn, Copy, Eye, EyeOff, FileDown, ImagePlus, Italic, List, ListOrdered, MonitorPlay, Plus, Presentation, Redo2, Shapes, Table2, Trash2, Type, Underline, Undo2, FileText } from 'lucide-react'
import { api } from '../api'
import { Button, IconButton, Menu, Modal } from '../components/ui'
import { Group, Pick, Row, Slide as Slider, Toggle } from '../film/controls'
import { useBeforeClosing } from '../state/closing'
import { fail, notify } from '../state/data'
import { chart, copySlide, H, ink, LAYOUTS, LOOKS, lookOf, newId, picture, shape, slideFrom, table, text, W, type Ink, type Item, type Look, type ShapeName, type Show, type Slide, type Words } from './model'
import { Present } from './Present'
import { boxOf, ItemView, SLIDE_CSS, SlideView } from './View'

const SHAPES: [ShapeName, string][] = [['rect', 'Rectangle'], ['round', 'Rounded'], ['ellipse', 'Circle'], ['triangle', 'Triangle'], ['diamond', 'Diamond'], ['star', 'Star'], ['arrow', 'Arrow'], ['chevron', 'Chevron'], ['line', 'Line']]
const INKS: [Ink, string][] = [['text', 'Text'], ['dim', 'Soft text'], ['accent', 'Main color'], ['accent2', 'Second color'], ['panel', 'Panel'], ['bg', 'Background']]
let clip: Item[] = []

export function SlidesEditor({ id, onClose }: { id: number; onClose: () => void }) {
  const [title, setTitle] = useState('')
  const [show, setShow] = useState<Show | null>(null)
  const [at, setAt] = useState(0)
  const [chosen, setChosen] = useState<string[]>([])
  const [writing, setWriting] = useState<string | null>(null)
  const [saved, setSaved] = useState(true)
  const [past, setPast] = useState<Show[]>([])
  const [future, setFuture] = useState<Show[]>([])
  const [presenting, setPresenting] = useState<'plain' | 'notes' | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; what: 'shape' | 'slide' } | null>(null)
  const [data, setData] = useState(false)
  const [guides, setGuides] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] })
  const [room, setRoom] = useState({ w: 800, h: 500 })
  const latest = useRef({ show, title, dirty: false })
  latest.current.show = show
  latest.current.title = title
  const timer = useRef(0)
  const area = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLDivElement>(null)

  useEffect(() => { api.getShow(id).then((s) => { if (s) { setTitle(s.title); setShow(JSON.parse(s.content)) } }, fail) }, [id])
  const save = useCallback(async () => {
    clearTimeout(timer.current)
    const l = latest.current
    if (!l.dirty || !l.show) return
    l.dirty = false
    try { await api.saveShow(id, l.title, JSON.stringify(l.show)); if (!l.dirty) setSaved(true) } catch (e) { l.dirty = true; fail(e) }
  }, [id])
  useBeforeClosing(save)
  useEffect(() => () => void save(), [save])
  const touch = useCallback(() => { latest.current.dirty = true; setSaved(false); clearTimeout(timer.current); timer.current = window.setTimeout(() => void save(), 800) }, [save])
  useEffect(() => {
    if (!area.current) return
    const watch = new ResizeObserver(([e]) => setRoom({ w: e.contentRect.width, h: e.contentRect.height }))
    watch.observe(area.current)
    return () => watch.disconnect()
  }, [!show]) // eslint-disable-line react-hooks/exhaustive-deps

  /** `quiet` while something is being dragged, so one drag is one step to undo. */
  const change = useCallback((next: Show, quiet = false) => {
    if (!quiet) { setPast((p) => [...p.slice(-60), latest.current.show!]); setFuture([]) }
    setShow(next)
    touch()
  }, [touch])
  if (!show) return null
  const look = lookOf(show.theme)
  const slide = show.slides[Math.min(at, show.slides.length - 1)]
  const setSlide = (patch: Partial<Slide>, quiet = false) => change({ ...show, slides: show.slides.map((s) => (s === slide ? { ...s, ...patch } : s)) }, quiet)
  const setItems = (items: Item[], quiet = false) => setSlide({ items }, quiet)
  const patchItems = (p: object, quiet = false) => setItems(slide.items.map((i) => (chosen.includes(i.id) ? ({ ...i, ...p } as Item) : i)), quiet)
  const add = (item: Item) => { setItems([...slide.items, item]); setChosen([item.id]) }
  const undo = () => { const b = past.at(-1); if (b) { setPast(past.slice(0, -1)); setFuture([show, ...future]); setShow(b); setChosen([]); setWriting(null); touch() } }
  const redo = () => { const f = future[0]; if (f) { setFuture(future.slice(1)); setPast([...past, show]); setShow(f); setChosen([]); touch() } }
  const goTo = (n: number) => { setAt(Math.max(0, Math.min(show.slides.length - 1, n))); setChosen([]); setWriting(null) }
  const insertSlide = (s: Slide) => { change({ ...show, slides: [...show.slides.slice(0, at + 1), s, ...show.slides.slice(at + 1)] }); setAt(at + 1); setChosen([]) }
  const dropSlide = () => { if (show.slides.length === 1) return; change({ ...show, slides: show.slides.filter((s) => s !== slide) }); goTo(Math.max(0, at - 1)) }
  const items = slide.items.filter((i) => chosen.includes(i.id))
  const one = items.length === 1 ? items[0] : null
  const remove = () => { setItems(slide.items.filter((i) => !chosen.includes(i.id))); setChosen([]) }
  const paste = (list: Item[]) => { const made = list.map((i) => ({ ...structuredClone(i), id: newId(), x: i.x + 24, y: i.y + 24 })); setItems([...slide.items, ...made]); setChosen(made.map((i) => i.id)) }
  const addPicture = (src: string) => { const image = new Image(); image.onload = () => {
    // A big photo is stored no larger than a slide can show.
    const s = Math.min(1, 1920 / Math.max(image.naturalWidth, image.naturalHeight))
    let data = src
    if (s < 1) { const c = Object.assign(document.createElement('canvas'), { width: image.naturalWidth * s, height: image.naturalHeight * s }); c.getContext('2d')!.drawImage(image, 0, 0, c.width, c.height); data = c.toDataURL(/^data:image\/png/.test(src) ? 'image/png' : 'image/jpeg', 0.88) }
    const side = slide.items.find((i) => i.kind === 'shape' && i.html.includes('Choose Picture'))
    if (side) { setItems(slide.items.map((i) => (i === side ? { ...picture(data, 10, 10), x: i.x, y: i.y, w: i.w, h: i.h } as Item : i))); return }
    add(picture(data, image.naturalWidth, image.naturalHeight))
  }; image.src = src }
  const readPicture = (blob: Blob) => { const r = new FileReader(); r.onload = () => addPicture(r.result as string); r.readAsDataURL(blob) }
  const choosePicture = () => api.pickFiles('Choose a picture', ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'], false).then(([f]) => f && readPicture(new Blob([f.data as Uint8Array<ArrayBuffer>], { type: { png: 'image/png', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml' }[f.name.split('.').pop()!.toLowerCase()] ?? 'image/jpeg' })), fail)

  const wide = Math.max(200, Math.min(room.w - 48, ((room.h - 48) * W) / H))
  const zoom = wide / W

  const grab = (e: Pointer, item: Item, handle: string | null) => {
    if (e.button || writing === item.id) return
    e.stopPropagation()
    e.preventDefault()
    canvas.current?.focus()
    if (writing) setWriting(null)
    const ids = handle ? [item.id] : e.shiftKey ? (chosen.includes(item.id) ? chosen.filter((c) => c !== item.id) : [...chosen, item.id]) : chosen.includes(item.id) ? chosen : [item.id]
    setChosen(ids)
    const start = show
    const from = new Map(slide.items.filter((i) => ids.includes(i.id)).map((i) => [i.id, i]))
    const [x0, y0] = [e.clientX, e.clientY]
    let moved = false
    const still = slide.items.filter((i) => !ids.includes(i.id))
    const xs = [0, W / 2, W, ...still.flatMap((i) => [i.x, i.x + i.w / 2, i.x + i.w])]
    const ys = [0, H / 2, H, ...still.flatMap((i) => [i.y, i.y + i.h / 2, i.y + i.h])]
    const near = (mine: number[], theirs: number[]) => { let best: { by: number; line: number } | null = null; for (const m of mine) for (const t of theirs) if (Math.abs(t - m) < 6 / zoom && (!best || Math.abs(t - m) < Math.abs(best.by))) best = { by: t - m, line: t }; return best }
    const onMove = (ev: globalThis.PointerEvent) => {
      let [dx, dy] = [(ev.clientX - x0) / zoom, (ev.clientY - y0) / zoom]
      if (!moved && Math.hypot(dx, dy) * zoom < 3) return
      if (!moved) { moved = true; setPast((p) => [...p.slice(-60), start]); setFuture([]) }
      const lines = { x: [] as number[], y: [] as number[] }
      const next = new Map<string, Item>()
      if (!handle) {
        const list = [...from.values()]
        const [l, t, r, b] = [Math.min(...list.map((i) => i.x)), Math.min(...list.map((i) => i.y)), Math.max(...list.map((i) => i.x + i.w)), Math.max(...list.map((i) => i.y + i.h))]
        if (!ev.altKey) {
          const sx = near([l + dx, (l + r) / 2 + dx, r + dx], xs)
          const sy = near([t + dy, (t + b) / 2 + dy, b + dy], ys)
          if (sx) { dx += sx.by; lines.x.push(sx.line) }
          if (sy) { dy += sy.by; lines.y.push(sy.line) }
        }
        for (const i of list) next.set(i.id, { ...i, x: i.x + dx, y: i.y + dy })
      } else {
        const i = from.get(item.id)!
        if (handle === 'turn') {
          const box = canvas.current!.getBoundingClientRect()
          let turn = (Math.atan2(ev.clientY - box.top - (i.y + i.h / 2) * zoom, ev.clientX - box.left - (i.x + i.w / 2) * zoom) * 180) / Math.PI + 90
          turn = Math.round(turn / (ev.altKey ? 1 : 15)) * (ev.altKey ? 1 : 15)
          next.set(i.id, { ...i, turn: ((turn + 540) % 360) - 180 })
        } else {
          // Dragging happens along the item's own edges, even when it's turned.
          const a = (-i.turn * Math.PI) / 180
          const [ux, uy] = [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)]
          let w = Math.max(10, i.w + (handle.includes('e') ? ux : handle.includes('w') ? -ux : 0))
          let h = i.kind === 'shape' && i.shape === 'line' ? 0 : Math.max(10, i.h + (handle.includes('s') ? uy : handle.includes('n') ? -uy : 0))
          if (handle.length === 2 && (ev.shiftKey || i.kind === 'image')) { const s = Math.max(w / i.w, h / Math.max(1, i.h)); w = i.w * s; h = i.h * s }
          // Keep the opposite edge where it was.
          const [mx, my] = [((w - i.w) / 2) * (handle.includes('w') ? -1 : 1), ((h - i.h) / 2) * (handle.includes('n') ? -1 : 1)]
          const [cx, cy] = [i.x + i.w / 2 + mx * Math.cos(-a) - my * Math.sin(-a), i.y + i.h / 2 + mx * Math.sin(-a) + my * Math.cos(-a)]
          next.set(i.id, { ...i, x: cx - w / 2, y: cy - h / 2, w, h })
        }
      }
      setGuides(lines)
      setShow({ ...start, slides: start.slides.map((s) => (s.id === slide.id ? { ...s, items: s.items.map((i) => next.get(i.id) ?? i) } : s)) })
    }
    const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); setGuides({ x: [], y: [] }); if (moved) touch() }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const onKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement
    if (/INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable) { if (e.key === 'Escape') { setWriting(null); canvas.current?.focus() } return }
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
    const key = e.key.toLowerCase()
    if ((e.key === 'Delete' || e.key === 'Backspace') && chosen.length) remove()
    else if (e.ctrlKey && key === 'z') e.shiftKey ? redo() : undo()
    else if (e.ctrlKey && key === 'y') redo()
    else if (e.ctrlKey && key === 'c' && items.length) { clip = items; void navigator.clipboard.writeText('') }
    else if (e.ctrlKey && key === 'x' && items.length) { clip = items; void navigator.clipboard.writeText(''); remove() }
    else if (e.ctrlKey && key === 'd') items.length ? paste(items) : insertSlide(copySlide(slide))
    else if (e.ctrlKey && key === 'a') setChosen(slide.items.map((i) => i.id))
    else if (e.key === 'F5') setPresenting('plain')
    else if (e.key === 'Escape') setChosen([])
    else if (e.key === 'Enter' && one && (one.kind === 'text' || one.kind === 'shape')) setWriting(one.id)
    else if (arrows[e.key] && chosen.length) { const n = e.shiftKey ? 10 : 1; setItems(slide.items.map((i) => (chosen.includes(i.id) ? { ...i, x: i.x + arrows[e.key][0] * n, y: i.y + arrows[e.key][1] * n } : i))) }
    else if (['ArrowUp', 'PageUp'].includes(e.key)) goTo(at - 1)
    else if (['ArrowDown', 'PageDown'].includes(e.key)) goTo(at + 1)
    else return
    e.preventDefault()
  }
  const onPaste = (e: React.ClipboardEvent) => {
    const t = e.target as HTMLElement
    if (/INPUT|TEXTAREA/.test(t.tagName) || t.isContentEditable) return
    const file = [...e.clipboardData.files].find((f) => f.type.startsWith('image/'))
    const words = e.clipboardData.getData('text/plain')
    if (file) readPicture(file)
    else if (words.trim()) add({ ...text(200, 260, 880, 200, 'Type here'), html: words.split(/\r?\n/).map((l) => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`).join('') } as Item)
    else if (clip.length) paste(clip)
  }
  const name = title || 'Presentation'
  const savePptx = async () => { try { const { toPptx } = await import('./pptx'); const f = await api.saveFileAs(`${name}.pptx`, await toPptx(name, show)); if (f) notify(`Saved ${f}`) } catch (e) { fail(e) } }
  const savePdf = () => {
    const pages = show.slides.filter((s) => !s.hidden).map((s) => renderToStaticMarkup(<section><SlideView slide={s} look={look} width={W} /></section>)).join('')
    api.savePdf(name, `<!doctype html><html><head><meta charset="utf-8"><title>${name.replace(/[<&]/g, '')}</title><style>@page { size: 1280px 720px; margin: 0 } * { box-sizing: border-box; margin: 0 } section { width: 1280px; height: 720px; overflow: hidden; break-after: page } section:last-child { break-after: auto } ${SLIDE_CSS}</style></head><body>${pages}</body></html>`).then((f) => f && notify(`Saved ${f}`), fail)
  }
  const order = (where: 'front' | 'back') => { const rest = slide.items.filter((i) => !chosen.includes(i.id)); setItems(where === 'front' ? [...rest, ...items] : [...items, ...rest]) }

  return (
    <div className="flex h-full flex-col outline-none" tabIndex={-1} onKeyDown={onKey} onPaste={onPaste}>
      <style>{SLIDE_CSS}</style>
      <header className="flex items-center gap-1.5 px-5 pb-2">
        <IconButton icon={ArrowLeft} label="All presentations" onClick={() => void save().then(onClose)} />
        <input aria-label="Presentation title" value={title} placeholder="Untitled presentation" onChange={(e) => { setTitle(e.target.value); touch() }} className="min-w-0 flex-1 rounded bg-transparent px-2 py-1 text-lg font-bold outline-none placeholder:text-faint focus:bg-card" />
        <span className="px-2 text-xs text-dim">{saved ? 'Saved' : 'Saving…'}</span>
        <Button icon={FileText} onClick={() => void savePptx()}>PowerPoint</Button><Button icon={FileDown} onClick={savePdf}>PDF</Button>
        <Button icon={Presentation} onClick={() => setPresenting('notes')}>With notes</Button><Button tone="bulb" icon={MonitorPlay} onClick={() => setPresenting('plain')}>Present</Button>
      </header>
      <div className="flex items-center gap-1 border-y border-line px-5 py-1.5">
        <Button tone="ghost" icon={Plus} onClick={(e) => setMenu({ x: e.clientX, y: e.clientY + 12, what: 'slide' })}>Slide</Button><i className="mx-1 h-6 w-px bg-line" />
        <Button tone="ghost" icon={Type} onClick={() => { const t = text(320, 300, 640, 90, 'Type here'); add(t); setWriting(t.id) }}>Text</Button><Button tone="ghost" icon={ImagePlus} onClick={choosePicture}>Picture</Button><Button tone="ghost" icon={Shapes} onClick={(e) => setMenu({ x: e.clientX, y: e.clientY + 12, what: 'shape' })}>Shape</Button><Button tone="ghost" icon={ChartColumn} onClick={() => { add(chart()); setData(true) }}>Chart</Button><Button tone="ghost" icon={Table2} onClick={() => { add(table(4, 3)); setData(true) }}>Table</Button>
        <i className="mx-1 h-6 w-px bg-line" /><IconButton icon={Undo2} label="Undo" disabled={!past.length} onClick={undo} /><IconButton icon={Redo2} label="Redo" disabled={!future.length} onClick={redo} />
        <label className="ml-auto flex items-center gap-2 text-dim">Design<select value={show.theme} onChange={(e) => change({ ...show, theme: e.target.value })} className="h-8 rounded bg-raised px-2 text-text">{LOOKS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
      </div>
      <div className="flex min-h-0 flex-1">
        <SlideList show={show} at={at} look={look} onGo={goTo} onMove={(from, to) => { const list = [...show.slides]; const [s] = list.splice(from, 1); list.splice(to > from ? to - 1 : to, 0, s); change({ ...show, slides: list }); setAt(list.indexOf(s)) }} />
        <div className="flex min-w-0 flex-1 flex-col">
          <div ref={area} className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-raised" onPointerDown={() => { setChosen([]); setWriting(null) }}>
            <div ref={canvas} tabIndex={0} role="application" aria-label={`Slide ${at + 1}`} className="relative shadow-xl outline-none" style={{ width: wide, height: (wide * H) / W }}>
              <SlideView slide={{ ...slide, items: [] }} look={look} width={wide} />
              <div style={{ position: 'absolute', inset: 0, width: W, height: H, transform: `scale(${zoom})`, transformOrigin: '0 0', ['--slide-accent' as never]: look.accent }}>
                {slide.items.map((i) => (
                  <div key={i.id} data-item={i.kind} style={{ ...boxOf(i), cursor: writing === i.id ? 'text' : 'move', ...(i.kind === 'shape' && i.shape === 'line' ? { minHeight: 14, marginTop: -7 } : {}) }} onPointerDown={(e) => grab(e, i, null)} onDoubleClick={() => (i.kind === 'text' || i.kind === 'shape' ? (setChosen([i.id]), setWriting(i.id)) : i.kind === 'image' ? undefined : setData(true))}>
                    <ItemView item={i} look={look} hints editing={writing === i.id}>{writing === i.id && (i.kind === 'text' || i.kind === 'shape') && <Writer item={i} onChange={(html) => setItems(slide.items.map((x) => (x.id === i.id ? ({ ...x, html } as Item) : x)), true)} onStart={() => setPast((p) => [...p.slice(-60), show])} />}</ItemView>
                  </div>
                ))}
                {guides.x.map((x) => <i key={`x${x}`} style={{ position: 'absolute', left: x, top: 0, width: 1 / zoom, height: H, background: '#ff3d8b' }} />)}{guides.y.map((y) => <i key={`y${y}`} style={{ position: 'absolute', top: y, left: 0, height: 1 / zoom, width: W, background: '#ff3d8b' }} />)}
                {items.map((i) => <Handles key={i.id} item={i} zoom={zoom} alone={!!one} onGrab={grab} />)}
              </div>
            </div>
          </div>
          <textarea aria-label="Speaker notes" placeholder="Speaker notes. Only you see these." value={slide.notes} onFocus={() => setPast((p) => [...p.slice(-60), show])} onChange={(e) => setSlide({ notes: e.target.value }, true)} className="h-24 shrink-0 resize-none border-t border-line bg-card px-5 py-3 leading-relaxed outline-none placeholder:text-faint" />
        </div>
        <aside className="w-72 shrink-0 overflow-y-auto border-l border-line">
          {items.length ? <Inspect items={items} look={look} set={patchItems} onOrder={order} onDelete={remove} onCopy={() => paste(items)} onData={() => setData(true)} /> : (
            <>
              <Group title={`Slide ${at + 1}`} action={<div className="flex"><IconButton icon={slide.hidden ? EyeOff : Eye} size={16} label={slide.hidden ? 'Show when presenting' : 'Skip when presenting'} onClick={() => setSlide({ hidden: !slide.hidden })} /><IconButton icon={Copy} size={16} label="Duplicate slide" onClick={() => insertSlide(copySlide(slide))} /><IconButton icon={Trash2} size={16} label="Delete slide" disabled={show.slides.length === 1} onClick={dropSlide} /></div>}>
                <Pick label="Transition" value={slide.transition} options={[['none', 'None'], ['fade', 'Fade'], ['push', 'Push'], ['wipe', 'Wipe'], ['zoom', 'Zoom']]} onChange={(transition) => setSlide({ transition })} />
                <Button onClick={() => change({ ...show, slides: show.slides.map((s) => ({ ...s, transition: slide.transition })) })}>Use on every slide</Button>
              </Group>
              <Group title="Background">
                <Inks label="Color" value={slide.back === 'theme' ? null : slide.back} look={look} onChange={(back) => setSlide({ back, backImage: null })} />
                <div className="flex gap-2"><Button onClick={() => api.pickFiles('Choose a background', ['jpg', 'jpeg', 'png', 'webp'], false).then(([f]) => { if (!f) return; const r = new FileReader(); r.onload = () => setSlide({ backImage: r.result as string }); r.readAsDataURL(new Blob([f.data as Uint8Array<ArrayBuffer>], { type: /png$/i.test(f.name) ? 'image/png' : 'image/jpeg' })) }, fail)}>Picture</Button><Button onClick={() => setSlide({ back: 'theme', backImage: null })}>Reset</Button></div>
              </Group>
              <p className="p-4 leading-relaxed text-dim">Click something to change it, and double-click to type. Hold Alt while dragging to turn off snapping.</p>
            </>
          )}
        </aside>
      </div>
      {menu?.what === 'shape' && <Menu at={menu} onClose={() => setMenu(null)} items={SHAPES.map(([s, label]) => ({ label, icon: Shapes, run: () => add(shape(s)) }))} />}
      {menu?.what === 'slide' && <Modal title="New slide" onClose={() => setMenu(null)} className="w-[720px]"><div className="flex flex-col gap-4 p-6"><h2 className="display text-lg">New slide</h2><div className="grid grid-cols-3 gap-4">{LAYOUTS.map((l) => <button key={l.id} type="button" className="text-left hover:text-bulb" onClick={() => { insertSlide(slideFrom(l.id)); setMenu(null) }}><span className="block overflow-hidden rounded border border-line"><SlideView slide={slideFrom(l.id)} look={look} width={210} hints /></span><span className="mt-1.5 block font-semibold">{l.name}</span></button>)}</div></div></Modal>}
      {data && one && (one.kind === 'chart' || one.kind === 'table') && <DataDialog item={one} onClose={() => setData(false)} onSave={(p) => { patchItems(p); setData(false) }} />}
      {presenting && <Present show={show} start={at} notes={presenting === 'notes'} onClose={() => setPresenting(null)} />}
    </div>
  )
}

function SlideList({ show, at, look, onGo, onMove }: { show: Show; at: number; look: Look; onGo: (n: number) => void; onMove: (from: number, to: number) => void }) {
  const [drop, setDrop] = useState<number | null>(null)
  const from = useRef(-1)
  const here = useRef<HTMLLIElement>(null)
  useEffect(() => { void here.current?.scrollIntoView({ block: 'nearest' }) }, [at])
  return (
    <ol className="w-52 shrink-0 overflow-y-auto border-r border-line p-3" onDrop={() => { if (drop !== null && from.current >= 0) onMove(from.current, drop); setDrop(null) }} onDragOver={(e) => e.preventDefault()}>
      {show.slides.map((s, i) => (
        <li key={s.id} ref={i === at ? here : null} className="relative flex gap-2 py-1.5" onDragOver={(e) => { const b = e.currentTarget.getBoundingClientRect(); setDrop(e.clientY > b.top + b.height / 2 ? i + 1 : i) }}>
          {drop === i && <i className="absolute inset-x-0 -top-0.5 h-0.5 bg-bulb" />}{drop === i + 1 && i === show.slides.length - 1 && <i className="absolute inset-x-0 -bottom-0.5 h-0.5 bg-bulb" />}
          <span className="w-4 pt-1 text-right text-xs text-dim tabular-nums">{i + 1}</span>
          <button type="button" draggable aria-label={`Slide ${i + 1}`} aria-current={i === at || undefined} onClick={() => onGo(i)} onDragStart={() => (from.current = i)} onDragEnd={() => { from.current = -1; setDrop(null) }} className={`overflow-hidden rounded ${i === at ? 'outline-2 outline-bulb' : 'outline-1 outline-line'} ${s.hidden ? 'opacity-40' : ''}`}><SlideView slide={s} look={look} width={152} /></button>
        </li>
      ))}
    </ol>
  )
}

function Handles({ item, zoom, alone, onGrab }: { item: Item; zoom: number; alone: boolean; onGrab: (e: Pointer, item: Item, handle: string | null) => void }) {
  const s = 11 / zoom
  const line = item.kind === 'shape' && item.shape === 'line'
  const spots: [string, number, number, string][] = line ? [['w', 0, 0.5, 'ew-resize'], ['e', 1, 0.5, 'ew-resize']] : [['nw', 0, 0, 'nwse-resize'], ['n', 0.5, 0, 'ns-resize'], ['ne', 1, 0, 'nesw-resize'], ['e', 1, 0.5, 'ew-resize'], ['se', 1, 1, 'nwse-resize'], ['s', 0.5, 1, 'ns-resize'], ['sw', 0, 1, 'nesw-resize'], ['w', 0, 0.5, 'ew-resize']]
  return (
    <div style={{ ...boxOf({ ...item, opacity: 1 }), pointerEvents: 'none', outline: `${1.5 / zoom}px solid #0b84ff` }}>
      {alone && spots.map(([id, x, y, cursor]) => <i key={id} onPointerDown={(e) => onGrab(e, item, id)} style={{ position: 'absolute', left: `calc(${x * 100}% - ${s / 2}px)`, top: `calc(${y * 100}% - ${s / 2}px)`, width: s, height: s, background: '#fff', border: `${1.5 / zoom}px solid #0b84ff`, borderRadius: '50%', cursor, pointerEvents: 'auto' }} />)}
      {alone && <i onPointerDown={(e) => onGrab(e, item, 'turn')} title="Turn" style={{ position: 'absolute', left: `calc(50% - ${s / 2}px)`, top: -34 / zoom, width: s, height: s, background: '#0b84ff', borderRadius: '50%', cursor: 'grab', pointerEvents: 'auto' }} />}
    </div>
  )
}

/** Typing inside a box on the slide. */
function Writer({ item, onChange, onStart }: { item: Item & Words; onChange: (html: string) => void; onStart: () => void }) {
  const began = useRef(false)
  const editor = useEditor({
    extensions: [StarterKit.configure({ link: { openOnClick: false } }), TextStyleKit], content: item.html, autofocus: 'all',
    editorProps: { attributes: { class: 'slide-words', 'aria-label': 'Slide text' } },
    onUpdate: ({ editor: e }) => { if (!began.current) { began.current = true; onStart() } onChange(e.getHTML()) }
  })
  useEffect(() => { current = editor; return () => { if (current === editor) current = null } }, [editor])
  return <div className="slide-words" onPointerDown={(e) => e.stopPropagation()}><EditorContent editor={editor} /></div>
}
let current: ReturnType<typeof useEditor> | null = null

function Inks({ label, value, look, none, onChange }: { label: string; value: Ink | 'none' | null; look: Look; none?: boolean; onChange: (c: Ink) => void }) {
  return (
    <Row label={label}>
      {none && <button type="button" title="None" aria-label={`${label}: none`} aria-pressed={value === 'none'} onClick={() => onChange('none' as Ink)} className={`size-5 rounded-full border border-faint bg-[linear-gradient(135deg,transparent_46%,#e44_46%_54%,transparent_54%)] ${value === 'none' ? 'outline-2 outline-offset-1 outline-bulb' : ''}`} />}
      {INKS.map(([c, n]) => <button key={c} type="button" title={n} aria-label={`${label}: ${n}`} aria-pressed={value === c} onClick={() => onChange(c)} className={`size-5 rounded-full border border-faint ${value === c ? 'outline-2 outline-offset-1 outline-bulb' : ''}`} style={{ background: ink(c, look) }} />)}
      <input type="color" aria-label={`${label}: any color`} title="Any color" value={value?.startsWith('#') ? value : '#888888'} onChange={(e) => onChange(e.target.value as Ink)} className="h-6 w-7 rounded bg-transparent" />
    </Row>
  )
}

function Inspect({ items, look, set, onOrder, onDelete, onCopy, onData }: { items: Item[]; look: Look; set: (p: object, quiet?: boolean) => void; onOrder: (w: 'front' | 'back') => void; onDelete: () => void; onCopy: () => void; onData: () => void }) {
  const [i] = items
  const same = items.every((x) => x.kind === i.kind)
  const wordy = items.every((x) => x.kind === 'text' || x.kind === 'shape')
  const t = i as Item & Words
  const live = (what: 'toggleBold' | 'toggleItalic' | 'toggleUnderline' | 'toggleBulletList' | 'toggleOrderedList') => {
    if (current) return void current.chain().focus()[what]().run()
    // Not typing: change all the words in the box.
    if (what === 'toggleBold') return set({ bold: !t.bold })
    const tag = { toggleItalic: 'em', toggleUnderline: 'u', toggleBulletList: 'ul', toggleOrderedList: 'ol' }[what]
    const body = new DOMParser().parseFromString(t.html, 'text/html').body
    if (tag === 'em' || tag === 'u') {
      const on = !!body.querySelector(tag)
      if (on) body.querySelectorAll(tag).forEach((n) => n.replaceWith(...n.childNodes))
      else body.querySelectorAll('p').forEach((p) => { const w = document.createElement(tag); w.append(...p.childNodes); p.append(w) })
    } else if (body.querySelector(tag)) body.querySelectorAll(tag).forEach((l) => l.replaceWith(...[...l.querySelectorAll('p')]))
    else { const l = document.createElement(tag); body.querySelectorAll('p').forEach((p) => { const li = document.createElement('li'); li.append(p.cloneNode(true)); l.append(li) }); body.replaceChildren(l) }
    set({ html: body.innerHTML })
  }
  return (
    <>
      <Group title={items.length > 1 ? `${items.length} things` : { text: 'Text', shape: 'Shape', image: 'Picture', table: 'Table', chart: 'Chart' }[i.kind]} action={<div className="flex"><IconButton icon={ArrowUpToLine} size={16} label="Bring to front" onClick={() => onOrder('front')} /><IconButton icon={ArrowDownToLine} size={16} label="Send to back" onClick={() => onOrder('back')} /><IconButton icon={Copy} size={16} label="Duplicate" onClick={onCopy} /><IconButton icon={Trash2} size={16} label="Delete" onClick={onDelete} /></div>}>
        <Slider label="Opacity" value={i.opacity * 100} min={0} max={100} unit="%" onChange={(v, done) => set({ opacity: v / 100 }, !done)} />
        <Pick label="Appears" value={i.entrance} options={[['none', 'With the slide'], ['fade', 'Fades in on click'], ['rise', 'Rises in on click'], ['zoom', 'Zooms in on click'], ['wipe', 'Wipes in on click']]} onChange={(entrance) => set({ entrance })} />
      </Group>
      {wordy && <Group title="Words">
        <div className="flex flex-wrap gap-0.5" onMouseDown={(e) => e.preventDefault()}><Toggle label="Bold" on={t.bold} onClick={() => live('toggleBold')}><Bold size={16} /></Toggle><Toggle label="Italic" on={false} onClick={() => live('toggleItalic')}><Italic size={16} /></Toggle><Toggle label="Underline" on={false} onClick={() => live('toggleUnderline')}><Underline size={16} /></Toggle><Toggle label="Bullets" on={false} onClick={() => live('toggleBulletList')}><List size={16} /></Toggle><Toggle label="Numbers" on={false} onClick={() => live('toggleOrderedList')}><ListOrdered size={16} /></Toggle>
          {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const).map(([a, Icon]) => <Toggle key={a} label={`Align ${a}`} on={t.align === a} onClick={() => set({ align: a })}><Icon size={16} /></Toggle>)}</div>
        <Slider label="Size" value={t.size} min={8} max={240} onChange={(size, done) => set({ size }, !done)} /><Slider label="Line space" value={t.leading} min={0.8} max={2.5} step={0.05} onChange={(leading, done) => set({ leading }, !done)} />
        <Inks label="Color" value={t.color} look={look} onChange={(color) => set({ color })} />
        <Pick label="Font" value={t.font} options={[['body', `Body (${look.body})`], ['heading', `Heading (${look.heading})`]]} onChange={(font) => set({ font })} /><Pick label="Position" value={t.valign} options={[['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']]} onChange={(valign) => set({ valign })} />
      </Group>}
      {same && i.kind === 'shape' && <Group title="Fill and outline"><Inks label="Fill" none value={i.fill} look={look} onChange={(fill) => set({ fill })} /><Inks label="Outline" none value={i.stroke} look={look} onChange={(stroke) => set({ stroke })} /><Slider label="Thickness" value={i.strokeWidth} min={1} max={40} onChange={(strokeWidth, done) => set({ strokeWidth }, !done)} /><Pick label="Shape" value={i.shape} options={SHAPES} onChange={(s) => set({ shape: s, ...(s !== 'line' && i.h < 10 ? { h: 200 } : {}) })} /></Group>}
      {same && i.kind === 'image' && <Group title="Frame"><Slider label="Rounding" value={i.round} min={0} max={300} onChange={(round, done) => set({ round }, !done)} /><Pick label="Fit" value={i.fit} options={[['cover', 'Fill the frame'], ['contain', 'Show all of it']]} onChange={(fit) => set({ fit })} /></Group>}
      {items.length === 1 && (i.kind === 'chart' || i.kind === 'table') && <Group title={i.kind === 'chart' ? 'Chart' : 'Table'}>{i.kind === 'chart' ? <Pick label="Type" value={i.type} options={[['bar', 'Bars'], ['line', 'Lines'], ['area', 'Area'], ['pie', 'Pie']]} onChange={(type) => set({ type })} /> : <Pick label="Top row" value={i.header ? 'y' : 'n'} options={[['y', 'Headings'], ['n', 'Same as the rest']]} onChange={(v) => set({ header: v === 'y' })} />}<Slider label="Text size" value={i.size} min={8} max={60} onChange={(size, done) => set({ size }, !done)} /><Button onClick={onData}>Edit the {i.kind === 'chart' ? 'numbers' : 'cells'}</Button></Group>}
    </>
  )
}

/** A small grid for a table's cells or a chart's numbers. Cells copied from a spreadsheet can be pasted in. */
function DataDialog({ item, onClose, onSave }: { item: Extract<Item, { kind: 'chart' | 'table' }>; onClose: () => void; onSave: (p: object) => void }) {
  const [cells, setCells] = useState<string[][]>(() => (item.kind === 'table' ? item.cells : [['', ...item.series.map((s) => s.name)], ...item.labels.map((l, r) => [l, ...item.series.map((s) => String(s.values[r] ?? ''))])]))
  const columns = cells[0]?.length ?? 1
  const put = (r: number, c: number, v: string) => setCells(cells.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)))
  const paste = (e: React.ClipboardEvent, r: number, c: number) => {
    const text = e.clipboardData.getData('text/plain')
    if (!/[\t\n]/.test(text)) return
    e.preventDefault()
    const block = text.replace(/\r?\n$/, '').split(/\r?\n/).map((l) => l.split('\t'))
    const wide = Math.max(columns, c + Math.max(...block.map((b) => b.length)))
    setCells(Array.from({ length: Math.max(cells.length, r + block.length) }, (_, i) => Array.from({ length: wide }, (_, j) => block[i - r]?.[j - c] ?? cells[i]?.[j] ?? '')))
  }
  const number = (s: string) => Number(s.replace(/[$€£,%\s]/g, '')) || 0
  const done = () => onSave(item.kind === 'table' ? { cells } : { labels: cells.slice(1).map((r) => r[0]), series: cells[0].slice(1).map((name, i) => ({ name, values: cells.slice(1).map((r) => number(r[i + 1] ?? '')) })) })
  const width = useMemo(() => Math.max(90, Math.min(200, 700 / columns)), [columns])
  return (
    <Modal title={item.kind === 'chart' ? 'Chart numbers' : 'Table cells'} onClose={onClose} className="w-[800px]">
      <form className="flex flex-col gap-4 p-6" onSubmit={(e) => { e.preventDefault(); done() }}>
        <h2 className="display text-lg">{item.kind === 'chart' ? 'Chart numbers' : 'Table cells'}</h2>
        <div className="max-h-[52vh] overflow-auto"><table><tbody>{cells.map((row, r) => <tr key={r}>{row.map((v, c) => <td key={c} className="p-0"><input aria-label={`Row ${r + 1}, column ${c + 1}`} value={v} disabled={item.kind === 'chart' && !r && !c} onPaste={(e) => paste(e, r, c)} onChange={(e) => put(r, c, e.target.value)} style={{ width }} className={`h-9 border border-line bg-bg px-2 outline-none focus:border-bulb ${!r || (item.kind === 'chart' && !c) ? 'font-semibold' : ''}`} /></td>)}</tr>)}</tbody></table></div>
        <div className="flex flex-wrap gap-2"><Button onClick={() => setCells([...cells, Array(columns).fill('')])}>Add row</Button><Button disabled={cells.length < 3} onClick={() => setCells(cells.slice(0, -1))}>Remove row</Button><Button onClick={() => setCells(cells.map((r) => [...r, '']))}>Add column</Button><Button disabled={columns < 3} onClick={() => setCells(cells.map((r) => r.slice(0, -1)))}>Remove column</Button><span className="flex-1" /><Button tone="ghost" onClick={onClose}>Cancel</Button><Button type="submit" tone="bulb">Done</Button></div>
      </form>
    </Modal>
  )
}
