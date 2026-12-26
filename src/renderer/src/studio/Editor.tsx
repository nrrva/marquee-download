import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import {
  ArrowDown, ArrowLeft, ArrowRightLeft, ArrowUp, Bandage, Blend, Brush as BrushIcon, Circle, CircleDashed, Contrast, Copy, CornerDownRight, Crop, Download, Droplet, Eraser, Eye, EyeOff, FlipHorizontal2, FlipVertical2, Grid3x3, Hand, ImagePlus, Lasso,
  Layers2, Lock, LockOpen, Minus, Moon, Move, PaintBucket, PenTool, Pipette, Plus, Redo2, RotateCw, Scaling, Sparkles, Square, SquareDashed, Stamp, Sun, SwatchBook, Trash2, Triangle, Type, Undo2, UserRound, WandSparkles, type LucideIcon
} from 'lucide-react'
import { Button, IconButton, Tabs } from '../components/ui'
import { Group, Pick, Slide } from '../film/controls'
import { useBeforeClosing } from '../state/closing'
import { fail, notify } from '../state/data'
import {
  BLENDS, brushTip, clipTo, copyCanvas, cropDoc, drawText, flatten, flipLayer, imageToCanvas, invert, makeCanvas, maskCanvas, matchMask, matrixOf, newLayer,
  NO_ADJUST, NO_EFFECTS, NO_TONE, outlineOf, paintable, pen, pixelsOf, render, resizeDoc, rotateDoc, saveDoc, stampLine, toLayer, type Doc, type Layer, type Point, type TextStyle
} from './engine'
import { AdjustPanel, EffectsPanel, ExportDialog, FilterDialog, ResizeDialog, TextPanel } from './Panels'
import { openPsd } from './psd'
import { corner, fillFromAround, isRaw, pathData, RAW_TYPES, type Anchor } from './smart'
import { RawDialog, SubjectDialog, type SubjectUse } from './SmartDialogs'
import { gradient, heal, reshape } from './tools'

type Tool = 'move' | 'select' | 'oval' | 'lasso' | 'wand' | 'crop' | 'brush' | 'eraser' | 'clone' | 'heal' | 'soften' | 'crisp' | 'dodge' | 'burn' | 'fill' | 'gradient' | 'text' | 'rect' | 'ellipse' | 'line' | 'pick' | 'hand' | 'pen'
interface State { doc: Doc; activeId: string; label: string }

const TOOLS: { tool: Tool; icon: LucideIcon; label: string; key?: string }[] = [
  { tool: 'move', icon: Move, label: 'Move', key: 'v' }, { tool: 'hand', icon: Hand, label: 'Pan', key: 'h' }, { tool: 'select', icon: SquareDashed, label: 'Select box', key: 'm' }, { tool: 'oval', icon: CircleDashed, label: 'Select oval' }, { tool: 'lasso', icon: Lasso, label: 'Lasso', key: 'l' }, { tool: 'wand', icon: WandSparkles, label: 'Magic wand', key: 'w' },
  { tool: 'crop', icon: Crop, label: 'Crop', key: 'c' }, { tool: 'pick', icon: Pipette, label: 'Pick a color', key: 'i' }, { tool: 'brush', icon: BrushIcon, label: 'Brush', key: 'b' }, { tool: 'eraser', icon: Eraser, label: 'Eraser', key: 'e' }, { tool: 'heal', icon: Bandage, label: 'Spot healing', key: 'j' }, { tool: 'clone', icon: Stamp, label: 'Clone stamp', key: 's' },
  { tool: 'soften', icon: Droplet, label: 'Blur brush' }, { tool: 'crisp', icon: Triangle, label: 'Sharpen brush' }, { tool: 'dodge', icon: Sun, label: 'Lighten brush', key: 'o' }, { tool: 'burn', icon: Moon, label: 'Darken brush' }, { tool: 'fill', icon: PaintBucket, label: 'Fill', key: 'g' }, { tool: 'gradient', icon: SwatchBook, label: 'Gradient', key: 'd' },
  { tool: 'text', icon: Type, label: 'Text', key: 't' }, { tool: 'rect', icon: Square, label: 'Rectangle', key: 'u' }, { tool: 'ellipse', icon: Circle, label: 'Ellipse' }, { tool: 'line', icon: Minus, label: 'Line' }, { tool: 'pen', icon: PenTool, label: 'Pen', key: 'p' }
]
const PAINTERS: Tool[] = ['brush', 'eraser', 'clone', 'heal', 'soften', 'crisp', 'dodge', 'burn']
const SHAPES: Tool[] = ['rect', 'ellipse', 'line']
const RATIOS: [string, number][] = [['Free', 0], ['1:1', 1], ['4:3', 4 / 3], ['3:2', 1.5], ['16:9', 16 / 9], ['4:5', 0.8], ['9:16', 9 / 16]]
const labelOf = (tool: Tool) => TOOLS.find((t) => t.tool === tool)!.label

export function StudioEditor({ id, name: firstName, doc: firstDoc, onClose }: { id: number; name: string; doc: Doc; onClose: () => void }) {
  const view = useRef<HTMLCanvasElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<State>({ doc: firstDoc, activeId: firstDoc.layers.at(-1)!.id, label: 'Opened' })
  const [past, setPast] = useState<State[]>([])
  const [future, setFuture] = useState<State[]>([])
  const [name, setName] = useState(firstName)
  const [tool, setTool] = useState<Tool>('move')
  const [zoom, setZoom] = useState(1)
  const [color, setColor] = useState('#ffbf47')
  const [brush, setBrush] = useState({ size: Math.max(8, Math.round(firstDoc.width / 50)), hardness: 0.7, opacity: 1 })
  const [tolerance, setTolerance] = useState(15)
  const [connected, setConnected] = useState(true)
  const [filled, setFilled] = useState(true)
  const [selection, setSelection] = useState<HTMLCanvasElement | null>(null)
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [trail, setTrail] = useState<Point[]>([])
  const [cursor, setCursor] = useState<Point | null>(null)
  const [saved, setSaved] = useState(true)
  const [dialog, setDialog] = useState<'export' | 'resize' | 'filter' | 'subject' | null>(null)
  const [path, setPath] = useState<{ anchors: Anchor[]; closed: boolean }>({ anchors: [], closed: false })
  const grab = useRef<{ i: number; what: 'point' | 'in' | 'out' | 'new'; from: Point } | null>(null)
  const [raw, setRaw] = useState<{ file: File; done: (c: HTMLCanvasElement) => void } | null>(null)
  const [busy, setBusy] = useState('')
  const [color2, setColor2] = useState('#101013')
  const [panel, setPanel] = useState<'layers' | 'adjust' | 'effects' | 'history'>('layers')
  const [onMask, setOnMask] = useState(false)
  const [grid, setGrid] = useState(false)
  const [ratio, setRatio] = useState(0)
  const [radial, setRadial] = useState(false)
  const [reach, setReach] = useState(6)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [held, setHeld] = useState<Tool | null>(null)
  const [cloneFrom, setCloneFrom] = useState<Point | null>(null)

  const now = useRef(state)
  now.current = state
  const { doc } = state
  const active = doc.layers.find((l) => l.id === state.activeId) ?? doc.layers.at(-1)!
  /** Brushes and fills go to the layer's mask instead of its picture. */
  const masking = !!active.mask && (onMask || active.adjustment)
  const edge = useMemo(() => selection && outlineOf(selection), [selection])

  // ---- history

  const before = useRef<State | null>(null)
  /** Shows a change without recording it: used while dragging. */
  const preview = (next: Partial<State>) => {
    before.current ??= now.current
    now.current = { ...now.current, ...next }
    setState(now.current)
  }
  /** Records everything since the last recorded state as one undo step. */
  const commit = (next: Partial<State> = {}, label = 'Edit') => {
    const from = before.current ?? now.current
    before.current = null
    now.current = { ...now.current, ...next, label }
    if (now.current.doc === from.doc) return
    setPast((p) => [...p.slice(-59), from])
    setFuture([])
    setState(now.current)
    setSaved(false)
  }
  const undo = () => { const last = past.at(-1); if (!last) return; setFuture((f) => [state, ...f]); setPast(past.slice(0, -1)); setState(last); setSelection((s) => (s && (s.width !== last.doc.width || s.height !== last.doc.height) ? null : s)); setSaved(false) }
  const redo = () => { const next = future[0]; if (!next) return; setPast((p) => [...p, state]); setFuture(future.slice(1)); setState(next); setSelection((s) => (s && (s.width !== next.doc.width || s.height !== next.doc.height) ? null : s)); setSaved(false) }

  const withLayer = (layerId: string, change: (l: Layer) => Layer): Doc => ({ ...now.current.doc, layers: now.current.doc.layers.map((l) => (l.id === layerId ? change(l) : l)) })
  const patch = (change: Partial<Layer>, record = true, label = 'Change layer') => { const next = { doc: withLayer(active.id, (l) => ({ ...l, ...change })) }; if (record) commit(next, label); else preview(next) }
  const goTo = (n: number) => { // Jumps to a step in the history list.
    const all = [...past, state, ...future]
    setPast(all.slice(0, n)); setState(all[n]); setFuture(all.slice(n + 1)); setSaved(false); setSelection(null)
  }
  const addLayer = (layer: Layer, label = `Add ${layer.name.toLowerCase()}`) => {
    const layers = [...now.current.doc.layers]
    layers.splice(layers.findIndex((l) => l.id === now.current.activeId) + 1 || layers.length, 0, layer)
    commit({ doc: { ...now.current.doc, layers }, activeId: layer.id }, label)
    setOnMask(false)
  }

  // ---- drawing the picture

  useEffect(() => {
    const canvas = view.current!
    if (canvas.width !== doc.width || canvas.height !== doc.height) { canvas.width = doc.width; canvas.height = doc.height }
    render(doc, canvas)
  }, [doc])

  const fit = useCallback(() => {
    const el = stage.current
    if (el) setZoom(Math.min(1, (el.clientWidth - 64) / now.current.doc.width, (el.clientHeight - 64) / now.current.doc.height))
  }, [])
  useEffect(fit, [fit, doc.width, doc.height])

  // ---- saving

  const saving = useRef<Promise<void> | null>(null)
  const latestName = useRef(name)
  latestName.current = name
  const save = useCallback(async () => {
    await saving.current
    const what = now.current.doc
    saving.current = saveDoc(id, latestName.current || 'Untitled', what).then(() => { if (now.current.doc === what) setSaved(true) }, fail)
    await saving.current
  }, [id])
  useEffect(() => { void save() }, [save]) // A new project exists on disk straight away.
  useEffect(() => {
    if (saved) return
    const timer = setTimeout(save, 2500)
    return () => clearTimeout(timer)
  }, [saved, doc, name, save])
  const dirty = useRef(false)
  dirty.current = !saved
  useEffect(() => () => { if (dirty.current) void save() }, [save])
  useBeforeClosing(useCallback(() => (dirty.current ? save() : undefined), [save]))

  // ---- pointer tools

  const stroke = useRef<{ paint: HTMLCanvasElement; base: Layer; tip: HTMLCanvasElement; last: Point; carry: number; source?: HTMLCanvasElement; shift?: Point; mask?: HTMLCanvasElement } | null>(null)
  const drag = useRef<{ start: Point; layer: Layer } | null>(null)

  const at = (e: { clientX: number; clientY: number }): Point => {
    const r = view.current!.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * doc.width, y: ((e.clientY - r.top) / r.height) * doc.height }
  }

  const applyStroke = () => {
    const s = stroke.current!
    const paint = clipTo(s.paint, selection)
    if (s.mask) { // White paint shows the layer, black or the eraser hides it.
      const mask = copyCanvas(s.mask)
      const m = pen(mask)
      m.globalAlpha = brush.opacity
      m.globalCompositeOperation = tool === 'eraser' || lightOf(color) < 128 ? 'destination-out' : 'source-over'
      m.drawImage(paint, 0, 0, mask.width, mask.height)
      return preview({ doc: withLayer(s.base.id, () => ({ ...s.base, mask })) })
    }
    const canvas = copyCanvas(s.base.canvas)
    const ctx = pen(canvas)
    ctx.globalAlpha = brush.opacity
    if (tool === 'heal') { // Shown as a tint until the stroke ends, then healed.
      ctx.globalAlpha = 0.45
      ctx.drawImage(paint, 0, 0)
    } else if (s.source) {
      const copy = copyCanvas(paint)
      const c = pen(copy)
      c.globalCompositeOperation = 'source-in'
      c.drawImage(s.source, s.shift!.x, s.shift!.y)
      ctx.drawImage(copy, 0, 0)
    } else {
      ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over'
      ctx.drawImage(paint, 0, 0)
    }
    preview({ doc: withLayer(s.base.id, () => ({ ...s.base, canvas })) })
  }

  /** What the blur, sharpen, lighten and darken brushes reveal: the whole layer, already changed. */
  const treated = (base: HTMLCanvasElement): HTMLCanvasElement => {
    const out = makeCanvas(base.width, base.height)
    const ctx = pen(out)
    if (tool === 'soften') ctx.filter = `blur(${Math.max(1, brush.size / 12)}px)`
    if (tool === 'dodge') ctx.filter = 'brightness(122%)'
    if (tool === 'burn') ctx.filter = 'brightness(80%)'
    ctx.drawImage(base, 0, 0)
    return tool === 'crisp' ? pixelsOf(newLayer('', base, { tone: { ...NO_TONE, sharpen: 60 } })) : out
  }

  const combine = (added: HTMLCanvasElement, e: { shiftKey: boolean; altKey: boolean }) => {
    if (!selection || (!e.shiftKey && !e.altKey)) return setSelection(added)
    const canvas = copyCanvas(selection)
    const ctx = pen(canvas)
    ctx.globalCompositeOperation = e.altKey ? 'destination-out' : 'source-over'
    ctx.drawImage(added, 0, 0)
    setSelection(canvas)
  }

  // ---- the pen: click for corners, drag for curves

  const penDown = (p: Point) => {
    const near = (q: Point) => Math.hypot(q.x - p.x, q.y - p.y) < 9 / zoom
    const { anchors, closed } = path
    for (const [i, a] of anchors.entries()) for (const what of ['in', 'out'] as const) if ((a[what].x !== a.x || a[what].y !== a.y) && near(a[what])) { grab.current = { i, what, from: p }; return }
    if (!closed && anchors.length > 1 && near(anchors[0])) return setPath({ anchors, closed: true })
    const hit = anchors.findIndex(near)
    if (hit >= 0) { grab.current = { i: hit, what: 'point', from: p }; return }
    const start = closed ? [] : anchors
    grab.current = { i: start.length, what: 'new', from: p }
    setPath({ anchors: [...start, corner(p)], closed: false })
  }
  const penMove = (p: Point, alt: boolean) => {
    const { i, what, from } = grab.current!
    setPath((now) => ({ ...now, anchors: now.anchors.map((a, n) => {
      if (n !== i) return a
      const mirror = { x: a.x * 2 - p.x, y: a.y * 2 - p.y }
      if (what === 'new') return { ...a, out: p, in: mirror }
      if (what === 'out') return { ...a, out: p, in: alt || (a.in.x === a.x && a.in.y === a.y) ? a.in : mirror }
      if (what === 'in') return { ...a, in: p, out: alt || (a.out.x === a.x && a.out.y === a.y) ? a.out : mirror }
      const [dx, dy] = [p.x - from.x, p.y - from.y]
      const shift = (q: Point) => ({ x: q.x + dx, y: q.y + dy })
      return { ...shift(a), in: shift(a.in), out: shift(a.out) }
    }) }))
    if (what === 'point') grab.current = { i, what, from: p }
  }
  const usePath = (how: 'select' | 'fill' | 'line') => {
    const shape = new Path2D(pathData(path.anchors, path.closed || how !== 'line'))
    const canvas = makeCanvas(doc.width, doc.height)
    const ctx = pen(canvas)
    if (how !== 'select') ctx.fillStyle = ctx.strokeStyle = color
    if (how === 'line') { ctx.lineWidth = Math.max(1, brush.size / 4); ctx.lineCap = ctx.lineJoin = 'round'; ctx.stroke(shape) } else ctx.fill(shape)
    if (how === 'select') setSelection(canvas)
    else addLayer(newLayer(how === 'line' ? 'Pen line' : 'Pen shape', canvas))
    setPath({ anchors: [], closed: false })
  }

  const down = (e: ReactPointerEvent) => {
    if (e.button !== 0) return
    const p = at(e)
    e.currentTarget.setPointerCapture(e.pointerId)
    if (using === 'pen') return penDown(p)
    if (using === 'hand') { pan.current = { x: e.clientX, y: e.clientY, left: stage.current!.scrollLeft, top: stage.current!.scrollTop }; return }
    if (active.locked && !['pick', 'wand', 'select', 'oval', 'lasso', 'crop'].includes(tool)) return notify(`“${active.name}” is locked`)
    if (tool === 'move' && e.altKey) return pickLayer(p)
    if (PAINTERS.includes(tool)) {
      if (tool === 'clone' && e.altKey) return setCloneFrom(p)
      if (tool === 'clone' && !cloneFrom) return notify('Hold Alt and click the spot to copy from first')
      if (masking && tool !== 'brush' && tool !== 'eraser') return notify('Masks are painted with the brush and eraser')
      if (active.adjustment && !masking) return notify('Add a mask to paint where this adjustment applies')
      const base = active.adjustment ? active : paintable(doc, active)
      const tip = brushTip({ ...brush, color: tool === 'brush' && !masking ? color : tool === 'heal' ? '#ffbf47' : '#000000' })
      const paint = makeCanvas(doc.width, doc.height)
      pen(paint).drawImage(tip, p.x - tip.width / 2, p.y - tip.height / 2)
      const source = tool === 'clone' ? { source: base.canvas, shift: { x: p.x - cloneFrom!.x, y: p.y - cloneFrom!.y } } : ['soften', 'crisp', 'dodge', 'burn'].includes(tool) ? { source: treated(base.canvas), shift: { x: 0, y: 0 } } : {}
      stroke.current = { paint, base, tip, last: p, carry: 0, ...source, ...(masking ? { mask: base.mask! } : {}) }
      return applyStroke()
    }
    if (tool === 'pick') return pickColor(p)
    if (tool === 'fill' && active.adjustment) return notify('Adjustment layers have no pixels to fill')
    if (tool === 'wand' || tool === 'fill') {
      const picture = pen(tool === 'wand' ? render(doc) : flatten(doc, { ...active, adjust: NO_ADJUST }).canvas).getImageData(0, 0, doc.width, doc.height)
      const mask = maskCanvas(matchMask(picture, p.x, p.y, tolerance, connected), doc.width, doc.height)
      if (tool === 'wand') return combine(mask, e)
      const ctx = pen(mask)
      ctx.globalCompositeOperation = 'source-in'
      ctx.fillStyle = color
      ctx.fillRect(0, 0, mask.width, mask.height)
      return paintOver(clipTo(mask, selection), 'Fill')
    }
    if (tool === 'text') {
      const hit = [...doc.layers].reverse().find((l) => { if (!l.text || !l.visible) return false; const q = toLayer(l, p); return q.x > 0 && q.y > 0 && q.x < l.canvas.width && q.y < l.canvas.height })
      if (hit) return setState({ ...state, activeId: hit.id })
      const text: TextStyle = { text: 'Your text', font: 'Arial', size: Math.max(16, Math.round(doc.width / 14)), color, bold: true, italic: false, outline: 0, outlineColor: '#000000' }
      const canvas = drawText(text)
      return addLayer(newLayer('Text', canvas, { text, x: p.x - canvas.width / 2, y: p.y - canvas.height / 2 }))
    }
    if (tool === 'move') { if (!active.adjustment) drag.current = { start: p, layer: active }; return }
    if (tool === 'lasso') { setTrail([p]); return }
    drag.current = { start: p, layer: active }
    setBox({ x: p.x, y: p.y, w: 0, h: 0 })
  }

  const moved = (e: ReactPointerEvent) => {
    if (pan.current) { stage.current!.scrollLeft = pan.current.left + pan.current.x - e.clientX; stage.current!.scrollTop = pan.current.top + pan.current.y - e.clientY; return }
    const p = at(e)
    setCursor(p)
    if (grab.current) return penMove(p, e.altKey)
    if (stroke.current) {
      const s = stroke.current
      const ctx = pen(s.paint)
      for (const event of e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]) {
        const q = at(event)
        s.carry = stampLine(ctx, s.tip, s.last, q, s.carry)
        s.last = q
      }
      return applyStroke()
    }
    if (trail.length && e.buttons) return setTrail((t) => [...t, p])
    const d = drag.current
    if (!d) return
    if (tool === 'move') return preview({ doc: withLayer(d.layer.id, (l) => ({ ...l, x: d.layer.x + p.x - d.start.x, y: d.layer.y + p.y - d.start.y })) })
    let [w, h] = [p.x - d.start.x, p.y - d.start.y]
    if (tool === 'crop' && ratio) h = Math.abs(w / ratio) * (Math.sign(h) || 1)
    if (e.shiftKey && tool !== 'line' && tool !== 'crop' && tool !== 'gradient') { const side = Math.max(Math.abs(w), Math.abs(h)); w = side * (Math.sign(w) || 1); h = side * (Math.sign(h) || 1) }
    setBox({ x: d.start.x, y: d.start.y, w, h })
  }

  const up = (e: ReactPointerEvent) => {
    if (pan.current) { pan.current = null; return }
    if (grab.current) { grab.current = null; return }
    if (stroke.current) {
      const s = stroke.current
      stroke.current = null
      if (tool === 'heal') return commit({ doc: withLayer(s.base.id, () => ({ ...s.base, canvas: heal(s.base.canvas, clipTo(s.paint, selection)) })) }, 'Heal')
      return commit({}, s.mask ? 'Paint mask' : labelOf(tool))
    }
    if (trail.length) {
      if (trail.length > 3) {
        const mask = makeCanvas(doc.width, doc.height)
        const ctx = pen(mask)
        ctx.beginPath(); trail.forEach((q) => ctx.lineTo(q.x, q.y)); ctx.fill()
        combine(mask, e)
      } else setSelection(null)
      return setTrail([])
    }
    const d = drag.current
    drag.current = null
    if (!d) return
    if (tool === 'move') return commit({}, 'Move')
    const b = box
    if (tool !== 'crop') setBox(null)
    if (!b || (Math.abs(b.w) < 2 && Math.abs(b.h) < 2)) { if (tool === 'select' || tool === 'oval') setSelection(null); if (tool === 'crop') setBox(null); return }
    if (tool === 'gradient') return paintOver(clipTo(gradient(doc.width, doc.height, d.start, { x: b.x + b.w, y: b.y + b.h }, radial ? 'radial' : 'linear', color, color2), selection), 'Gradient')
    const rect = { x: Math.min(b.x, b.x + b.w), y: Math.min(b.y, b.y + b.h), w: Math.abs(b.w), h: Math.abs(b.h) }
    if (tool === 'crop') {
      const [x, y] = [Math.max(0, rect.x), Math.max(0, rect.y)]
      return setBox({ x, y, w: Math.min(doc.width, rect.x + rect.w) - x, h: Math.min(doc.height, rect.y + rect.h) - y })
    }
    if (tool === 'select' || tool === 'oval') {
      const mask = makeCanvas(doc.width, doc.height)
      if (tool === 'select') pen(mask).fillRect(rect.x, rect.y, rect.w, rect.h)
      else { const c = pen(mask); c.ellipse(rect.x + rect.w / 2, rect.y + rect.h / 2, rect.w / 2, rect.h / 2, 0, 0, Math.PI * 2); c.fill() }
      return combine(mask, e)
    }
    if (SHAPES.includes(tool)) {
      const line = Math.max(1, brush.size / 4)
      const pad = line * 2
      const canvas = makeCanvas(rect.w + pad * 2, rect.h + pad * 2)
      const ctx = pen(canvas)
      ctx.fillStyle = ctx.strokeStyle = color
      ctx.lineWidth = line
      ctx.lineCap = 'round'
      ctx.beginPath()
      if (tool === 'line') { ctx.moveTo(b.x - rect.x + pad, b.y - rect.y + pad); ctx.lineTo(b.x + b.w - rect.x + pad, b.y + b.h - rect.y + pad); ctx.stroke() } else {
        if (tool === 'rect') ctx.rect(pad, pad, rect.w, rect.h)
        else ctx.ellipse(pad + rect.w / 2, pad + rect.h / 2, rect.w / 2, rect.h / 2, 0, 0, Math.PI * 2)
        filled ? ctx.fill() : ctx.stroke()
      }
      addLayer(newLayer(labelOf(tool), canvas, { x: rect.x - pad, y: rect.y - pad }))
      setTool('move')
    }
  }

  const pickColor = (p: Point) => {
    const [r, g, b, a] = pen(render(doc)).getImageData(Math.floor(p.x), Math.floor(p.y), 1, 1).data
    if (a) setColor(`#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`)
  }

  const lightOf = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return 0.299 * r + 0.587 * g + 0.114 * b }
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const using = held ?? tool

  /** Alt-click with the move tool selects the layer under the pointer. */
  const pickLayer = (p: Point) => {
    const hit = [...doc.layers].reverse().find((l) => {
      if (!l.visible || l.adjustment) return false
      const q = toLayer(l, p)
      return q.x >= 0 && q.y >= 0 && q.x < l.canvas.width && q.y < l.canvas.height && pen(pixelsOf(l)).getImageData(Math.floor(q.x), Math.floor(q.y), 1, 1).data[3] > 20
    })
    if (hit) setState({ ...state, activeId: hit.id })
  }

  /** Lays finished paint over the layer, or over its mask. */
  const paintOver = (paint: HTMLCanvasElement, label: string) => {
    if (masking) {
      const base = active.adjustment ? active : paintable(doc, active)
      const mask = copyCanvas(base.mask!)
      const m = pen(mask)
      // A gradient or fill on a mask goes by how light its colors are.
      const image = pen(paint).getImageData(0, 0, paint.width, paint.height)
      const old = m.getImageData(0, 0, mask.width, mask.height)
      for (let i = 0; i < image.data.length; i += 4) { const k = image.data[i + 3] / 255; const light = 0.299 * image.data[i] + 0.587 * image.data[i + 1] + 0.114 * image.data[i + 2]; old.data[i] = old.data[i + 1] = old.data[i + 2] = 255; old.data[i + 3] = old.data[i + 3] * (1 - k) + light * k }
      m.putImageData(old, 0, 0)
      return commit({ doc: withLayer(active.id, () => ({ ...base, mask })) }, label)
    }
    if (active.adjustment) return notify('Adjustment layers have no pixels')
    const base = paintable(doc, active)
    pen(base.canvas).drawImage(paint, 0, 0)
    commit({ doc: withLayer(active.id, () => base) }, label)
  }

  const addMask = () => {
    const [w, h] = active.adjustment ? [doc.width, doc.height] : [active.canvas.width, active.canvas.height]
    const mask = makeCanvas(w, h)
    const ctx = pen(mask)
    ctx.fillStyle = '#fff'
    if (selection) { ctx.save(); if (!active.adjustment) ctx.setTransform(matrixOf(active).inverse()); ctx.drawImage(selection, 0, 0); ctx.restore(); ctx.globalCompositeOperation = 'source-in'; ctx.fillRect(0, 0, w, h) } else ctx.fillRect(0, 0, w, h)
    patch({ mask, maskOn: true }, true, 'Add mask')
    setOnMask(true)
    setSelection(null)
  }
  const applyMask = () => { patch({ canvas: pixelsOf({ ...active, tone: NO_TONE }), mask: null }, true, 'Apply mask'); setOnMask(false) }
  const addAdjustment = () => {
    let mask: HTMLCanvasElement | null = null
    if (selection) { mask = makeCanvas(doc.width, doc.height); const c = pen(mask); c.drawImage(selection, 0, 0); c.globalCompositeOperation = 'source-in'; c.fillStyle = '#fff'; c.fillRect(0, 0, doc.width, doc.height) }
    addLayer(newLayer('Adjustment', makeCanvas(1, 1), { adjustment: true, mask }), 'Add adjustment layer')
    setSelection(null)
    setPanel('adjust')
  }

  const gripping = (e: ReactPointerEvent, how: 'scale' | 'turn') => {
    e.stopPropagation()
    e.preventDefault()
    const r = view.current!.getBoundingClientRect()
    const center = matrixOf(active).transformPoint({ x: active.canvas.width / 2, y: active.canvas.height / 2 })
    const [cx, cy] = [r.left + center.x * zoom, r.top + center.y * zoom]
    const [d0, a0] = [Math.hypot(e.clientX - cx, e.clientY - cy), Math.atan2(e.clientY - cy, e.clientX - cx)]
    const from = active
    const move = (m: PointerEvent) => {
      if (how === 'scale') return patch({ scale: Math.max(0.01, (from.scale * Math.hypot(m.clientX - cx, m.clientY - cy)) / Math.max(4, d0)) }, false)
      const deg = from.rotation + ((Math.atan2(m.clientY - cy, m.clientX - cx) - a0) * 180) / Math.PI
      const near = Math.round(deg / 45) * 45
      patch({ rotation: m.shiftKey ? Math.round(deg / 15) * 15 : Math.abs(deg - near) < 2 ? near : deg }, false)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', () => { window.removeEventListener('pointermove', move); commit({}, how === 'scale' ? 'Resize layer' : 'Turn layer') }, { once: true })
  }

  // ---- commands

  const applyCrop = () => {
    if (box && box.w >= 1 && box.h >= 1) { commit({ doc: cropDocMasked(doc, box.x, box.y, box.w, box.h) }, 'Crop'); setSelection(null) }
    setBox(null)
    setTool('move')
  }
  const cutSelection = () => {
    if (!selection || active.adjustment) return
    const base = paintable(doc, active)
    const ctx = pen(base.canvas)
    ctx.globalCompositeOperation = 'destination-out'
    ctx.drawImage(selection, 0, 0)
    commit({ doc: withLayer(active.id, () => base) }, 'Erase selection')
  }
  const copyToLayer = () => {
    if (!selection || active.adjustment) return addLayer({ ...active, id: crypto.randomUUID(), name: `${active.name} copy` }, 'Duplicate layer')
    addLayer(newLayer('Cutout', clipTo(flatten(doc, { ...active, adjust: NO_ADJUST, tone: NO_TONE, effects: NO_EFFECTS }).canvas, selection), { adjust: active.adjust, tone: active.tone }), 'Copy to new layer')
    setSelection(null)
  }
  const useSubject = (subject: HTMLCanvasElement, how: SubjectUse) => {
    setDialog(null)
    const white = copyCanvas(subject)
    const ctx = pen(white)
    ctx.globalCompositeOperation = 'source-in'
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, white.width, white.height)
    if (how === 'hide') return patch({ mask: white, maskOn: true, text: undefined }, true, 'Remove background')
    if (how === 'layer') return addLayer({ ...active, id: crypto.randomUUID(), name: 'Subject', text: undefined, mask: null, canvas: clipTo(copyCanvas(active.canvas), subject) }, 'Copy subject')
    const placed = makeCanvas(doc.width, doc.height)
    pen(placed).setTransform(matrixOf(active))
    pen(placed).drawImage(white, 0, 0)
    setSelection(placed)
  }
  /** Removes whatever is selected and carries on the scene behind it. */
  const fillSelection = async () => {
    if (!selection || active.adjustment) return
    const base = paintable(doc, active)
    setBusy('Filling…')
    try {
      const canvas = await fillFromAround(base.canvas, selection)
      if (now.current.doc.layers.find((l) => l.id === active.id) !== active) return notify('The picture changed while it was filling. Try again.')
      commit({ doc: withLayer(active.id, () => ({ ...base, canvas })) }, 'Remove and fill')
      setSelection(null)
    } finally { setBusy('') }
  }
  const removeLayer = () => {
    if (doc.layers.length === 1) return notify('A picture needs at least one layer')
    const i = doc.layers.indexOf(active)
    const layers = doc.layers.filter((l) => l !== active)
    commit({ doc: { ...doc, layers }, activeId: layers[Math.max(0, i - 1)].id }, 'Delete layer')
  }
  const moveLayer = (step: 1 | -1) => {
    const layers = [...doc.layers]
    const i = layers.indexOf(active)
    if (!layers[i + step]) return
    ;[layers[i], layers[i + step]] = [layers[i + step], layers[i]]
    commit({ doc: { ...doc, layers } }, 'Reorder layers')
  }
  const mergeDown = () => {
    const i = doc.layers.indexOf(active)
    if (i < 1) return
    const below = doc.layers[i - 1]
    if (below.adjustment) return notify('The layer below is an adjustment. Move it first.')
    const canvas = render({ ...doc, layers: [{ ...below, visible: true, opacity: 1, blend: 'source-over', clipped: false }, { ...active, visible: true }] })
    const merged = newLayer(below.name, canvas, { id: below.id, opacity: below.opacity, blend: below.blend, visible: below.visible, clipped: below.clipped })
    commit({ doc: { ...doc, layers: doc.layers.flatMap((l, j) => (j === i ? [] : j === i - 1 ? [merged] : [l])) }, activeId: below.id }, 'Merge layers')
  }
  const flattenAll = () => { const layer = newLayer('Background', render(doc)); commit({ doc: { ...doc, layers: [layer] }, activeId: layer.id }, 'Flatten picture') }
  const stampVisible = () => addLayer(newLayer('Merged copy', render(doc)), 'Merged copy')
  const addPicture = async (file: File | Blob, label = 'Picture') => {
    if (isRaw((file as File).name ?? '')) return setRaw({ file: file as File, done: (canvas) => placePicture(canvas, label) })
    if (/\.psd$/i.test((file as File).name ?? '')) { const { layers } = openPsd(await file.arrayBuffer()); const all = [...now.current.doc.layers, ...layers]; return commit({ doc: { ...now.current.doc, layers: all }, activeId: layers.at(-1)!.id }, 'Add PSD layers') }
    placePicture(await imageToCanvas(file), label)
  }
  const placePicture = (canvas: HTMLCanvasElement, label: string) => {
    const { width, height } = now.current.doc
    addLayer(newLayer(label, canvas, { x: (width - canvas.width) / 2, y: (height - canvas.height) / 2, scale: Math.min(1, width / canvas.width, height / canvas.height) }))
    setTool('move')
  }
  const picker = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName) && (e.target as HTMLInputElement).type !== 'range') return
      const key = e.key.toLowerCase()
      const run = (action: () => void) => { e.preventDefault(); action() }
      if (e.ctrlKey) {
        if (key === 'z') run(e.shiftKey ? redo : undo)
        else if (key === 'y') run(redo)
        else if (key === 'a') run(() => { const all = makeCanvas(doc.width, doc.height); pen(all).fillRect(0, 0, all.width, all.height); setSelection(all) })
        else if (key === 'd') run(() => setSelection(null))
        else if (key === 'i' && e.shiftKey) run(() => selection && setSelection(invert(selection)))
        else if (key === 'j') run(copyToLayer)
        else if (key === 'e') run(e.shiftKey ? stampVisible : mergeDown)
        else if (key === '1') run(() => setZoom(1))
        else if (key === "'") run(() => setGrid(!grid))
        else if (key === 's') run(() => void save())
        else if (key === '0') run(fit)
        else if (key === '=' || key === '+') run(() => setZoom((z) => Math.min(8, z * 1.25)))
        else if (key === '-') run(() => setZoom((z) => Math.max(0.05, z / 1.25)))
        return
      }
      if (key === ' ') return run(() => setHeld('hand'))
      if (key === 'x') return run(() => { setColor(color2); setColor2(color) })
      if (/^[0-9]$/.test(key) && PAINTERS.includes(tool)) return run(() => setBrush({ ...brush, opacity: key === '0' ? 1 : Number(key) / 10 }))
      if (key === 'escape') run(() => { setBox(null); setTrail([]); setSelection(null); setPath({ anchors: [], closed: false }) })
      else if (key === 'enter' && tool === 'pen' && path.anchors.length > 1) run(() => usePath('select'))
      else if ((key === 'delete' || key === 'backspace') && tool === 'pen' && path.anchors.length) run(() => setPath({ anchors: path.anchors.slice(0, -1), closed: false }))
      else if (key === 'enter' && tool === 'crop' && box) run(applyCrop)
      else if (key === 'delete' || key === 'backspace') run(selection ? cutSelection : removeLayer)
      else if (key === '[') run(() => setBrush((b) => ({ ...b, size: Math.max(1, Math.round(b.size * 0.8)) })))
      else if (key === ']') run(() => setBrush((b) => ({ ...b, size: Math.min(1000, Math.ceil(b.size * 1.25)) })))
      else if (key.startsWith('arrow') && tool === 'move') {
        const n = e.shiftKey ? 10 : 1
        run(() => patch({ x: active.x + (key === 'arrowleft' ? -n : key === 'arrowright' ? n : 0), y: active.y + (key === 'arrowup' ? -n : key === 'arrowdown' ? n : 0) }))
      } else {
        const next = TOOLS.find((t) => t.key === key)
        if (next?.key) run(() => { setTool(next.tool); setBox(null) })
      }
    }
    const onKeyUp = (e: KeyboardEvent) => e.key === ' ' && setHeld(null)
    const onPaste = (e: ClipboardEvent) => { const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/')); if (file) void addPicture(file, 'Pasted').catch(fail) }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('paste', onPaste)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKeyUp); window.removeEventListener('paste', onPaste) }
  })

  const m = matrixOf(active)
  const { width: lw, height: lh } = active.canvas
  const frame = [[0, 0], [lw, 0], [lw, lh], [0, lh]].map(([x, y]) => { const q = m.transformPoint({ x, y }); return `${q.x},${q.y}` }).join(' ')
  const thin = 1.5 / zoom
  const corners = [[0, 0], [lw, 0], [lw, lh], [0, lh]].map(([x, y]) => m.transformPoint({ x, y }))
  const top = m.transformPoint({ x: lw / 2, y: lh })
  const away = 26 / zoom
  const turn = (active.rotation * Math.PI) / 180
  const handle = { fromX: top.x, fromY: top.y, x: top.x - Math.sin(turn) * away, y: top.y + Math.cos(turn) * away }
  const steps = [...past, state, ...future]
  const act = (icon: LucideIcon, label: string, run: () => void, on?: boolean, off?: boolean) => <IconButton icon={icon} label={label} size={16} active={on} disabled={off} onClick={run} className="size-8!" />

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-1 border-b border-line px-4 pb-2">
        <IconButton icon={ArrowLeft} label="All projects" onClick={() => void save().then(onClose)} />
        <input aria-label="Project name" value={name} onChange={(e) => { setName(e.target.value); setSaved(false) }} className="w-48 rounded bg-transparent px-2 py-1 text-lg font-bold outline-none focus:bg-card" />
        <span className="w-16 text-xs text-dim">{saved ? 'Saved' : 'Not saved'}</span>
        <IconButton icon={Undo2} label="Undo (Ctrl+Z)" disabled={!past.length} onClick={undo} /><IconButton icon={Redo2} label="Redo (Ctrl+Y)" disabled={!future.length} onClick={redo} />
        <div className="ml-auto flex items-center gap-1">
          <Button icon={Sparkles} onClick={() => (active.adjustment ? notify('Choose a layer with a picture on it first') : setDialog('filter'))}>Filters</Button>
          <Button icon={UserRound} onClick={() => (active.adjustment ? notify('Choose a layer with a picture on it first') : setDialog('subject'))}>Remove background</Button>
          <IconButton icon={Grid3x3} label="Grid (Ctrl+')" active={grid} onClick={() => setGrid(!grid)} />
          <IconButton icon={RotateCw} label="Rotate picture" onClick={() => { commit({ doc: rotateDoc(fitMasks(doc)) }, 'Rotate picture'); setSelection(null) }} />
          <IconButton icon={Scaling} label="Resize picture" onClick={() => setDialog('resize')} />
          <button type="button" onClick={fit} title="Fit to window (Ctrl+0)" className="w-14 text-dim tabular-nums hover:text-text">{Math.round(zoom * 100)}%</button>
          <Button tone="bulb" icon={Download} onClick={() => setDialog('export')}>Export</Button>
        </div>
      </header>

      <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-b border-line px-4 py-1.5 text-dim">
        <div className="flex items-center gap-1"><input type="color" aria-label="Main color" title="Main color" value={color} onChange={(e) => setColor(e.target.value)} className="h-7 w-9 bg-transparent" /><button type="button" aria-label="Swap colors" title="Swap colors (X)" onClick={() => { setColor(color2); setColor2(color) }} className="hover:text-text"><ArrowRightLeft size={13} /></button><input type="color" aria-label="Second color" title="Second color" value={color2} onChange={(e) => setColor2(e.target.value)} className="h-6 w-7 bg-transparent" /></div>
        {(PAINTERS.includes(tool) || SHAPES.includes(tool)) && <Bar label={PAINTERS.includes(tool) ? 'Size' : 'Line'} value={brush.size} min={1} max={600} onChange={(size) => setBrush({ ...brush, size })} />}
        {PAINTERS.includes(tool) && <><Bar label="Hardness" value={Math.round(brush.hardness * 100)} min={0} max={100} onChange={(v) => setBrush({ ...brush, hardness: v / 100 })} />{tool !== 'heal' && <Bar label="Strength" value={Math.round(brush.opacity * 100)} min={1} max={100} onChange={(v) => setBrush({ ...brush, opacity: v / 100 })} />}</>}
        {(tool === 'wand' || tool === 'fill') && <><Bar label="Tolerance" value={tolerance} min={0} max={100} onChange={setTolerance} /><Check label="Touching areas only" on={connected} set={setConnected} /></>}
        {(tool === 'rect' || tool === 'ellipse') && <Check label="Filled" on={filled} set={setFilled} />}
        {tool === 'gradient' && <><Check label="Round" on={radial} set={setRadial} /><span>Drag from the first color to the second</span></>}
        {tool === 'crop' && <><span className="flex gap-1">{RATIOS.map(([l, v]) => <button key={l} type="button" aria-pressed={ratio === v} onClick={() => { setRatio(v); setBox(null) }} className={`h-7 rounded px-2 ${ratio === v ? 'bg-raised text-text' : 'hover:text-text'}`}>{l}</button>)}</span>{box ? <><Button tone="bulb" onClick={applyCrop}>Crop to {Math.round(box.w)} × {Math.round(box.h)}</Button><Button onClick={() => setBox(null)}>Cancel</Button></> : <span>Drag over the part to keep</span>}</>}
        {tool === 'pen' && (path.anchors.length > 1 ? <><Button tone="bulb" onClick={() => usePath('select')}>Make selection</Button><Button onClick={() => usePath('fill')}>Fill shape</Button><Button onClick={() => usePath('line')}>Draw line</Button><Bar label="Line" value={brush.size} min={1} max={600} onChange={(size) => setBrush({ ...brush, size })} /><Button tone="ghost" onClick={() => setPath({ anchors: [], closed: false })}>Clear</Button></> : <span>Click for corners, drag for curves. Click the first point to close the shape.</span>)}
        {busy && <span role="status">{busy}</span>}
        {tool === 'clone' && <span>{cloneFrom ? 'Paint to copy. Alt-click to choose a new spot.' : 'Alt-click the spot to copy from'}</span>}
        {tool === 'heal' && <span>Paint over a blemish or something small to remove it</span>}
        {tool === 'move' && !selection && <span>Drag to move “{active.name}”. Alt-click picks the layer under the pointer.</span>}
        {tool === 'text' && <span>Click where the text should go</span>}
        {masking && (tool === 'brush' || tool === 'eraser') && <span className="font-semibold text-bulb">Painting the mask: light colors show, dark colors hide</span>}
        {selection && <span className="ml-auto flex flex-wrap items-center gap-1.5">
          <Button onClick={cutSelection}>Erase selection</Button><Button disabled={!!busy} onClick={() => void fillSelection().catch(fail)}>Remove and fill</Button><Button onClick={copyToLayer}>Copy to new layer</Button><Button onClick={addMask} disabled={!!active.mask}>Mask layer</Button><Button onClick={() => setSelection(invert(selection))}>Invert</Button>
          <span className="flex items-center gap-1 rounded bg-card px-1.5"><input aria-label="Edge size in pixels" value={reach} onChange={(e) => setReach(Math.max(1, Math.min(200, Number(e.target.value) || 1)))} className="w-9 bg-transparent text-right text-text outline-none" />px{(['feather', 'grow', 'shrink'] as const).map((h) => <button key={h} type="button" onClick={() => setSelection(reshape(selection, h, reach))} className="h-8 px-1.5 capitalize hover:text-text">{h}</button>)}</span><Button onClick={() => setSelection(null)}>Deselect</Button>
        </span>}
      </div>

      <div className="flex min-h-0 flex-1">
        <div role="toolbar" aria-label="Tools" className="grid w-[76px] shrink-0 auto-rows-min grid-cols-2 gap-0.5 overflow-y-auto border-r border-line p-1">
          {TOOLS.map((t) => <IconButton key={t.tool} icon={t.icon} label={t.key ? `${t.label} (${t.key.toUpperCase()})` : t.label} active={tool === t.tool} onClick={() => { setTool(t.tool); setBox(null) }} className={`size-8! ${tool === t.tool ? 'bg-raised' : ''}`} />)}
        </div>

        <div ref={stage} className="grid min-w-0 flex-1 overflow-auto bg-raised p-8" onPointerLeave={() => setCursor(null)}
          onWheel={(e) => { if (e.ctrlKey || e.altKey) setZoom((z) => Math.min(16, Math.max(0.03, z * (e.deltaY < 0 ? 1.15 : 1 / 1.15)))) }}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/') || /\.psd$/i.test(f.name) || isRaw(f.name)).forEach((f) => void addPicture(f, f.name).catch(fail)) }}>
          <div className="relative m-auto touch-none shadow-2xl" style={{ width: doc.width * zoom, height: doc.height * zoom, cursor: using === 'hand' ? 'grab' : PAINTERS.includes(tool) ? 'none' : tool === 'move' ? 'move' : 'crosshair', background: 'repeating-conic-gradient(#8c8c94 0 25%, #b4b4bb 0 50%) 0 0 / 20px 20px' }}
            onPointerDown={down} onPointerMove={moved} onPointerUp={up} onPointerCancel={up}>
            <canvas ref={view} className="block size-full" style={{ imageRendering: zoom > 2 ? 'pixelated' : 'auto' }} />
            {edge && <Overlay image={edge} />}
            {grid && <div aria-hidden className="pointer-events-none absolute inset-0" style={{ backgroundImage: 'linear-gradient(to right, rgb(255 255 255 / .35) 1px, transparent 1px), linear-gradient(to bottom, rgb(255 255 255 / .35) 1px, transparent 1px)', backgroundSize: '33.333% 33.333%', mixBlendMode: 'difference' }} />}
            <svg aria-hidden viewBox={`0 0 ${doc.width} ${doc.height}`} className="pointer-events-none absolute inset-0 size-full overflow-visible" fill="none" stroke="#ffbf47" strokeWidth={thin}>
              {tool === 'move' && !active.adjustment && <><polygon points={frame} strokeDasharray={`${5 / zoom}`} />{!active.locked && corners.map((c, i) => <circle key={i} cx={c.x} cy={c.y} r={6 / zoom} fill="#ffbf47" stroke="#000" className="pointer-events-auto cursor-nwse-resize" onPointerDown={(e) => gripping(e, 'scale')} />)}{!active.locked && <><line x1={handle.x} y1={handle.y} x2={handle.fromX} y2={handle.fromY} /><circle cx={handle.x} cy={handle.y} r={6 / zoom} fill="#f2f0f5" stroke="#000" className="pointer-events-auto cursor-grab" onPointerDown={(e) => gripping(e, 'turn')} /></>}</>}
              {path.anchors.length > 0 && <g>
                <path d={pathData(path.anchors, path.closed)} strokeWidth={thin * 1.4} />
                {!path.closed && !grab.current && cursor && tool === 'pen' && (() => { const a = path.anchors.at(-1)!; return <path strokeWidth={thin * 0.7} strokeDasharray={`${4 / zoom}`} d={`M${a.x} ${a.y}C${a.out.x} ${a.out.y} ${cursor.x} ${cursor.y} ${cursor.x} ${cursor.y}`} /> })()}
                {path.anchors.map((a, i) => <g key={i}>
                  <path strokeWidth={thin * 0.7} d={`M${a.in.x} ${a.in.y}L${a.x} ${a.y}L${a.out.x} ${a.out.y}`} />
                  {(['in', 'out'] as const).map((k) => (a[k].x !== a.x || a[k].y !== a.y) && <circle key={k} cx={a[k].x} cy={a[k].y} r={4 / zoom} fill="#ffbf47" stroke="#000" strokeWidth={thin * 0.6} />)}
                  <rect x={a.x - 4.5 / zoom} y={a.y - 4.5 / zoom} width={9 / zoom} height={9 / zoom} fill={i ? '#fff' : '#ffbf47'} stroke="#000" strokeWidth={thin * 0.6} />
                </g>)}
              </g>}
              {trail.length > 1 && <polyline points={trail.map((p) => `${p.x},${p.y}`).join(' ')} />}
              {box && tool === 'crop' && <><path fill="rgb(0 0 0 / 0.55)" stroke="none" fillRule="evenodd" d={`M0 0H${doc.width}V${doc.height}H0ZM${box.x} ${box.y}h${box.w}v${box.h}h${-box.w}Z`} /><path strokeWidth={thin / 2} d={`M${box.x + box.w / 3} ${box.y}v${box.h}M${box.x + (box.w * 2) / 3} ${box.y}v${box.h}M${box.x} ${box.y + box.h / 3}h${box.w}M${box.x} ${box.y + (box.h * 2) / 3}h${box.w}`} /></>}
              {box && (tool === 'line' || tool === 'gradient' ? <line x1={box.x} y1={box.y} x2={box.x + box.w} y2={box.y + box.h} />
                : tool === 'ellipse' || tool === 'oval' ? <ellipse cx={box.x + box.w / 2} cy={box.y + box.h / 2} rx={Math.abs(box.w / 2)} ry={Math.abs(box.h / 2)} />
                : <rect x={Math.min(box.x, box.x + box.w)} y={Math.min(box.y, box.y + box.h)} width={Math.abs(box.w)} height={Math.abs(box.h)} />)}
              {tool === 'clone' && cloneFrom && <path d={`M${cloneFrom.x - 8 / zoom} ${cloneFrom.y}h${16 / zoom}M${cloneFrom.x} ${cloneFrom.y - 8 / zoom}v${16 / zoom}`} />}
              {cursor && PAINTERS.includes(using) && <><circle cx={cursor.x} cy={cursor.y} r={brush.size / 2} stroke="#000" strokeWidth={thin * 2} /><circle cx={cursor.x} cy={cursor.y} r={brush.size / 2} stroke="#fff" /></>}
            </svg>
          </div>
        </div>

        <aside className="flex w-80 shrink-0 flex-col border-l border-line">
          <div className="border-b border-line px-2 py-1.5 [&_button]:px-2.5"><Tabs value={panel} onChange={setPanel} options={[{ value: 'layers', label: 'Layers' }, { value: 'adjust', label: 'Adjust' }, { value: 'effects', label: 'Effects' }, { value: 'history', label: 'History' }]} /></div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {panel === 'layers' && <>
              <div className="flex flex-wrap border-b border-line px-2 py-1">
                {act(Plus, 'New empty layer', () => addLayer(newLayer(`Layer ${doc.layers.length + 1}`, makeCanvas(doc.width, doc.height))))}{act(ImagePlus, 'Add a picture or PSD', () => picker.current?.click())}{act(Contrast, 'Adjustment layer: changes everything below it', addAdjustment)}{act(Copy, 'Duplicate layer (Ctrl+J)', () => addLayer({ ...active, id: crypto.randomUUID(), name: `${active.name} copy` }, 'Duplicate layer'))}
                {act(Blend, active.mask ? 'This layer has a mask' : 'Add mask', addMask, false, !!active.mask)}{act(CornerDownRight, 'Clip to the layer below', () => patch({ clipped: !active.clipped }, true, 'Clip layer'), active.clipped, doc.layers[0] === active)}{act(active.locked ? Lock : LockOpen, active.locked ? 'Unlock layer' : 'Lock layer', () => patch({ locked: !active.locked }, true, active.locked ? 'Unlock layer' : 'Lock layer'), active.locked)}{act(Trash2, 'Delete layer', removeLayer)}
              </div>
              <ul className="flex flex-col gap-0.5 p-2">
                {[...doc.layers].reverse().map((l) => (
                  <li key={l.id} draggable={renaming !== l.id} onDragStart={(e) => e.dataTransfer.setData('text/layer', l.id)} onDragOver={(e) => e.dataTransfer.types.includes('text/layer') && e.preventDefault()} onDrop={(e) => { const from = doc.layers.find((x) => x.id === e.dataTransfer.getData('text/layer')); if (!from || from === l) return; e.preventDefault(); e.stopPropagation(); const rest = doc.layers.filter((x) => x !== from); const up = doc.layers.indexOf(from) < doc.layers.indexOf(l); rest.splice(rest.indexOf(l) + (up ? 1 : 0), 0, from); commit({ doc: { ...doc, layers: rest } }, 'Reorder layers') }}
                    className={`flex items-center gap-1 rounded-md pr-2 ${l === active ? 'bg-raised' : 'hover:bg-card'} ${l.clipped ? 'ml-4' : ''}`}>
                    <IconButton icon={l.visible ? Eye : EyeOff} label={l.visible ? `Hide ${l.name}` : `Show ${l.name}`} size={15} onClick={() => commit({ doc: withLayer(l.id, (x) => ({ ...x, visible: !x.visible })) }, l.visible ? 'Hide layer' : 'Show layer')} />
                    <div className={`flex min-w-0 flex-1 items-center gap-2 py-1.5 ${l.visible ? '' : 'opacity-50'}`}>
                      <button type="button" aria-label={`Edit ${l.name}`} onClick={() => { setState({ ...state, activeId: l.id }); setOnMask(false) }} className={`rounded ${l === active && !masking ? 'outline-2 outline-bulb' : ''}`}>{l.adjustment ? <span className="flex size-9 items-center justify-center rounded bg-[#55555e]"><Contrast size={17} /></span> : <Thumb canvas={l.canvas} />}</button>
                      {l.mask && <button type="button" aria-label={`Edit the mask of ${l.name}`} title="Mask. Shift-click turns it off." onClick={(e) => { if (e.shiftKey) return commit({ doc: withLayer(l.id, (x) => ({ ...x, maskOn: !x.maskOn })) }, 'Toggle mask'); setState({ ...state, activeId: l.id }); setOnMask(true); setTool('brush') }} className={`rounded ${l === active && masking ? 'outline-2 outline-bulb' : ''} ${l.maskOn ? '' : 'opacity-30'}`}><Thumb canvas={l.mask} mask /></button>}
                      {renaming === l.id ? <input autoFocus aria-label="Layer name" defaultValue={l.name} onBlur={(e) => { commit({ doc: withLayer(l.id, (x) => ({ ...x, name: e.target.value || x.name })) }, 'Rename layer'); setRenaming(null) }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur() }} className="min-w-0 flex-1 rounded bg-bg px-1 outline-none" />
                        : <button type="button" onClick={() => setState({ ...state, activeId: l.id })} onDoubleClick={() => setRenaming(l.id)} className="min-w-0 flex-1 truncate text-left">{l.text ? l.text.text.split('\n')[0] || 'Text' : l.name}</button>}
                      {l.locked && <Lock size={12} className="text-faint" />}
                    </div>
                  </li>
                ))}
              </ul>
              {active.text && <TextPanel style={active.text} onChange={(text, done) => { const canvas = drawText(text); patch({ text, canvas, x: active.x + (active.canvas.width - canvas.width) / 2, y: active.y + (active.canvas.height - canvas.height) / 2 }, done, 'Edit text') }} />}
              <Group title="Layer">
                <Pick label="Blend" value={active.blend} options={BLENDS} onChange={(blend) => patch({ blend }, true, 'Blend mode')} />
                <Slide label="Opacity" value={Math.round(active.opacity * 100)} min={0} max={100} reset={100} onChange={(v, d) => patch({ opacity: v / 100 }, d, 'Opacity')} />
                {!active.adjustment && <><Slide label="Size" value={Math.round(active.scale * 100)} min={1} max={400} reset={100} onChange={(v, d) => patch({ scale: Math.max(0.01, v / 100) }, d, 'Resize layer')} /><Slide label="Turn" value={Math.round(active.rotation)} min={-180} max={180} reset={0} onChange={(v, d) => patch({ rotation: v }, d, 'Turn layer')} /></>}
                <div className="flex flex-wrap pt-1">{act(ArrowUp, 'Move layer up', () => moveLayer(1))}{act(ArrowDown, 'Move layer down', () => moveLayer(-1))}{act(Layers2, 'Merge down (Ctrl+E)', mergeDown, false, doc.layers[0] === active)}{act(FlipHorizontal2, 'Flip left to right', () => patch(flipLayer(active), true, 'Flip layer'), false, active.adjustment)}{act(FlipVertical2, 'Flip upside down', () => patch(flipLayer(active, true), true, 'Flip layer'), false, active.adjustment)}</div>
                <div className="flex flex-wrap gap-1.5 pt-1">{active.mask && !active.adjustment && <Button onClick={applyMask}>Apply mask</Button>}{active.mask && <Button onClick={() => { patch({ mask: null }, true, 'Delete mask'); setOnMask(false) }}>Delete mask</Button>}{active.mask && <Button onClick={() => patch({ mask: invert(active.mask!) }, true, 'Invert mask')}>Invert mask</Button>}<Button onClick={flattenAll}>Flatten all</Button></div>
              </Group>
            </>}
            {panel === 'adjust' && <AdjustPanel layer={active} doc={doc} onChange={(p, done) => patch(p, done, 'Adjust')} />}
            {panel === 'effects' && (active.adjustment ? <p className="p-4 text-dim">Choose a layer with a picture, text or shape on it.</p> : <EffectsPanel layer={active} onChange={(p, done) => patch(p, done, 'Effects')} />)}
            {panel === 'history' && <ol className="p-2">{steps.map((s, i) => <li key={i}><button type="button" aria-current={i === past.length} onClick={() => i !== past.length && goTo(i)} className={`h-8 w-full rounded px-3 text-left ${i === past.length ? 'bg-raised font-semibold' : i > past.length ? 'text-faint hover:bg-card' : 'text-dim hover:bg-card'}`}>{s.label}</button></li>)}</ol>}
          </div>
        </aside>
      </div>
      <input ref={picker} type="file" hidden accept={`image/*,.psd,${RAW_TYPES.map((t) => `.${t}`).join(',')}`} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void addPicture(f, f.name.replace(/\.\w+$/, '')).catch(fail) }} />
      {dialog === 'export' && <ExportDialog doc={doc} name={name} onClose={() => setDialog(null)} />}
      {dialog === 'subject' && <SubjectDialog picture={active.canvas} onClose={() => setDialog(null)} onDone={useSubject} />}
      {raw && <RawDialog file={raw.file} onClose={() => setRaw(null)} onDone={(c) => { raw.done(c); setRaw(null) }} />}
      {dialog === 'filter' && <FilterDialog source={paintable(doc, active).canvas} selection={selection} onClose={() => setDialog(null)} onDone={(canvas, label) => { setDialog(null); commit({ doc: withLayer(active.id, () => ({ ...paintable(doc, active), canvas })) }, label) }} />}
      {dialog === 'resize' && <ResizeDialog doc={doc} onClose={() => setDialog(null)} onDone={(w, h, canvasOnly) => { setDialog(null); setSelection(null); commit({ doc: canvasOnly ? cropDocMasked(doc, (doc.width - w) / 2, (doc.height - h) / 2, w, h) : resizeDoc(doc, w, h) }, 'Resize') }} />}
    </div>
  )
}

/** Adjustment masks belong to the picture, not to a layer that moves, so they're cut to match. */
function cropDocMasked(doc: Doc, x: number, y: number, width: number, height: number): Doc {
  const next = cropDoc(doc, x, y, width, height)
  return { ...next, layers: next.layers.map((l) => {
    if (!l.adjustment || !l.mask) return l
    const mask = makeCanvas(next.width, next.height)
    pen(mask).drawImage(l.mask, -x, -y)
    return { ...l, x: 0, y: 0, mask }
  }) }
}

/** Turns adjustment masks a quarter ahead of the picture doing so. */
function fitMasks(doc: Doc): Doc {
  return { ...doc, layers: doc.layers.map((l) => {
    if (!l.adjustment || !l.mask) return l
    const mask = makeCanvas(doc.height, doc.width)
    const c = pen(mask)
    c.translate(doc.height, 0)
    c.rotate(Math.PI / 2)
    c.drawImage(l.mask, 0, 0)
    return { ...l, mask }
  }) }
}

function Overlay({ image }: { image: HTMLCanvasElement }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => { const c = ref.current!; c.width = image.width; c.height = image.height; c.getContext('2d')!.drawImage(image, 0, 0) }, [image])
  return <canvas ref={ref} aria-hidden className="pointer-events-none absolute inset-0 size-full" />
}

function Thumb({ canvas, mask }: { canvas: HTMLCanvasElement; mask?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const timer = setTimeout(() => {
      const ctx = ref.current?.getContext('2d')
      if (!ctx) return
      const s = Math.min(36 / canvas.width, 36 / canvas.height)
      ctx.clearRect(0, 0, 36, 36)
      ctx.drawImage(canvas, (36 - canvas.width * s) / 2, (36 - canvas.height * s) / 2, canvas.width * s, canvas.height * s)
    }, 120)
    return () => clearTimeout(timer)
  }, [canvas])
  return <canvas ref={ref} width={36} height={36} className={`block size-9 shrink-0 rounded ${mask ? 'bg-black' : 'bg-[#55555e]'}`} />
}

const Bar = ({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) => (
  <label className="flex items-center gap-2">{label}<input type="range" className="range w-24" min={min} max={max} value={value} style={{ '--fill': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} onChange={(e) => onChange(Number(e.target.value))} /><span className="w-8 text-text tabular-nums">{value}</span></label>
)
const Check = ({ label, on, set }: { label: string; on: boolean; set: (b: boolean) => void }): ReactNode => <label className="flex items-center gap-2"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="accent-bulb" />{label}</label>
