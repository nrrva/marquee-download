import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Chip, Color, Group, Pick, Row, Slide, Toggle } from '../film/controls'
import { Button, FormModal, TextInput } from '../components/ui'
import { download } from '../documents/page'
import { fail } from '../state/data'
import { curveTable, NO_ADJUST, NO_EFFECTS, NO_TONE, render, toBlob, type Adjust, type Doc, type Effects, type Layer, type Point, type TextStyle, type Tone } from './engine'
import { savePsd } from './psd'
import { autoLevels, FILTERS, histogram, runFilter, type FilterName } from './tools'

type Change = (p: Partial<Layer>, done: boolean) => void

const LOOKS: [string, Partial<Adjust>, Partial<Tone>][] = [
  ['Original', {}, {}], ['Vivid', { contrast: 108 }, { vibrance: 60 }], ['Golden', { warmth: 35 }, { shadows: 15, vignette: 20 }], ['Cool', { warmth: -40 }, { highlights: -15 }], ['Faded', { saturation: 80 }, { curves: { ...NO_TONE.curves, rgb: [{ x: 0, y: 38 }, { x: 128, y: 134 }, { x: 255, y: 232 }] } }],
  ['Noir', { grayscale: 100 }, { curves: { ...NO_TONE.curves, rgb: [{ x: 0, y: 0 }, { x: 70, y: 40 }, { x: 185, y: 215 }, { x: 255, y: 255 }] }, grain: 18, vignette: 45 }], ['Film', { saturation: 88 }, { grain: 22, curves: { rgb: [{ x: 0, y: 18 }, { x: 80, y: 74 }, { x: 180, y: 192 }, { x: 255, y: 246 }], r: NO_TONE.curves.r, g: NO_TONE.curves.g, b: [{ x: 0, y: 22 }, { x: 255, y: 235 }] } }],
  ['Portrait', { warmth: 8, brightness: 104 }, { shadows: 22, highlights: -18, vibrance: 18 }], ['Teal and orange', {}, { vibrance: 25, curves: { rgb: NO_TONE.curves.rgb, r: [{ x: 0, y: 0 }, { x: 90, y: 70 }, { x: 190, y: 212 }, { x: 255, y: 255 }], g: NO_TONE.curves.g, b: [{ x: 0, y: 26 }, { x: 90, y: 104 }, { x: 190, y: 172 }, { x: 255, y: 232 }] } }], ['Moody', { saturation: 78 }, { exposure: -18, highlights: -35, vignette: 40 }]
]

export function AdjustPanel({ layer, doc, onChange }: { layer: Layer; doc: Doc; onChange: Change }) {
  const { adjust, tone } = layer
  const a = (key: keyof Adjust, label: string, min: number, max: number, reset: number) => <Slide key={key} label={label} value={adjust[key]} min={min} max={max} reset={reset} onChange={(v, d) => onChange({ adjust: { ...adjust, [key]: v } }, d)} />
  const t = (key: Exclude<keyof Tone, 'curves'>, label: string, min: number, max: number, reset = 0, step = 1) => <Slide key={key} label={label} value={tone[key]} min={min} max={max} step={step} reset={reset} onChange={(v, d) => onChange({ tone: { ...tone, [key]: v } }, d)} />
  const bins = useMemo(() => histogram(layer.adjustment ? render({ ...doc, layers: doc.layers.slice(0, doc.layers.indexOf(layer)) }) : layer.canvas), [layer.canvas, layer.adjustment]) // eslint-disable-line
  return (
    <>
      <Group title="Looks" action={<button type="button" onClick={() => onChange({ adjust: NO_ADJUST, tone: NO_TONE }, true)} className="text-xs text-dim hover:text-text">Reset all</button>}><div className="flex flex-wrap gap-1.5">{LOOKS.map(([name, x, y]) => <Chip key={name} onClick={() => onChange({ adjust: { ...NO_ADJUST, ...x }, tone: { ...NO_TONE, ...y } }, true)}>{name}</Chip>)}</div></Group>
      <Group title="Light" action={<Chip onClick={() => onChange({ tone: { ...tone, ...autoLevels(bins) } }, true)}>Auto</Chip>}>{t('exposure', 'Exposure', -100, 100)}{a('contrast', 'Contrast', 0, 200, 100)}{t('highlights', 'Highlights', -100, 100)}{t('shadows', 'Shadows', -100, 100)}{a('brightness', 'Brightness', 0, 200, 100)}</Group>
      <Group title="Color">{a('warmth', 'Warmth', -100, 100, 0)}{t('tint', 'Tint', -100, 100)}{t('vibrance', 'Vibrance', -100, 100)}{a('saturation', 'Saturation', 0, 200, 100)}{a('hue', 'Hue', -180, 180, 0)}{a('grayscale', 'Black & white', 0, 100, 0)}</Group>
      <Curves tone={tone} bins={bins} onChange={(curves, d) => onChange({ tone: { ...tone, curves } }, d)} />
      <Group title="Levels">{t('black', 'Black point', 0, 254)}{t('gamma', 'Midtones', 0.1, 4, 1, 0.05)}{t('white', 'White point', 1, 255, 255)}</Group>
      <Group title="Detail">{t('sharpen', 'Sharpen', 0, 100)}{a('blur', 'Blur', 0, 60, 0)}{t('grain', 'Grain', 0, 100)}{t('vignette', 'Vignette', -100, 100)}</Group>
    </>
  )
}

const CHANNELS = [['rgb', 'All', '#f2f0f5'], ['r', 'Red', '#ff7b72'], ['g', 'Green', '#6bdc8b'], ['b', 'Blue', '#74a9ff']] as const

function Curves({ tone, bins, onChange }: { tone: Tone; bins: number[]; onChange: (c: Tone['curves'], done: boolean) => void }) {
  const [channel, setChannel] = useState<(typeof CHANNELS)[number][0]>('rgb')
  const svg = useRef<SVGSVGElement>(null)
  const points = tone.curves[channel]
  const color = CHANNELS.find((c) => c[0] === channel)![2]
  const table = useMemo(() => curveTable(points), [points])
  const top = Math.max(1, ...bins.slice(2, 253))
  const at = (e: { clientX: number; clientY: number }): Point => { const r = svg.current!.getBoundingClientRect(); const c = (v: number) => Math.round(Math.max(0, Math.min(255, v))); return { x: c(((e.clientX - r.left) / r.width) * 255), y: c(255 - ((e.clientY - r.top) / r.height) * 255) } }
  const put = (list: Point[], done: boolean) => onChange({ ...tone.curves, [channel]: list }, done)
  const down = (e: React.PointerEvent) => {
    e.preventDefault()
    const p = at(e)
    let list = [...points].sort((a, b) => a.x - b.x)
    let i = list.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < 14)
    if (i < 0) { list = [...list, p].sort((a, b) => a.x - b.x); i = list.indexOf(p) }
    put(list, false)
    const move = (m: PointerEvent) => { const q = at(m); const lo = i ? list[i - 1].x + 2 : 0; const hi = i < list.length - 1 ? list[i + 1].x - 2 : 255; list = list.map((o, n) => (n === i ? { x: Math.max(lo, Math.min(hi, q.x)), y: q.y } : o)); put(list, false) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', () => { window.removeEventListener('pointermove', move); put(list, true) }, { once: true })
  }
  return (
    <Group title="Curves" action={<div className="flex gap-1">{CHANNELS.map(([id, label, c]) => <button key={id} type="button" aria-label={`${label} curve`} title={label} aria-pressed={channel === id} onClick={() => setChannel(id)} className={`size-5 rounded-full border-2 ${channel === id ? 'border-bulb' : 'border-transparent'}`}><span className="block size-full rounded-full" style={{ background: c }} /></button>)}</div>}>
      <svg ref={svg} viewBox="0 0 255 255" onPointerDown={down} className="aspect-square w-full touch-none rounded bg-[#101013]" role="img" aria-label="Tone curve">
        <path d={`M0 255${bins.map((n, i) => `L${i} ${255 - Math.min(1, n / top) * 200}`).join('')}L255 255Z`} fill="#2a2a32" />
        {[64, 128, 191].map((v) => <path key={v} d={`M${v} 0V255M0 ${v}H255`} stroke="#26262d" strokeWidth={0.8} />)}<path d="M0 255L255 0" stroke="#3a3a43" strokeDasharray="4" />
        <path d={`M${[...table].map((y, x) => `${x} ${255 - y}`).join('L')}`} fill="none" stroke={color} strokeWidth={2} />
        {points.map((p, i) => <circle key={i} cx={p.x} cy={255 - p.y} r={5} fill={color} stroke="#000" onDoubleClick={() => points.length > 2 && p.x > 0 && p.x < 255 && put(points.filter((q) => q !== p), true)} />)}
      </svg>
      <p className="text-xs text-faint">Click to add a point. Double-click one to remove it.</p>
    </Group>
  )
}

export function EffectsPanel({ layer, onChange }: { layer: Layer; onChange: Change }) {
  const { effects } = layer
  const set = (e: Partial<Effects>, done = true) => onChange({ effects: { ...effects, ...e } }, done)
  const { shadow, glow, stroke } = effects
  const onOff = (on: boolean, toggle: () => void) => <Chip on={on} onClick={toggle}>{on ? 'On' : 'Off'}</Chip>
  return (
    <>
      <Group title="Drop shadow" action={onOff(!!shadow, () => set({ shadow: shadow ? null : { x: 12, y: 12, blur: 16, color: '#000000', opacity: 0.6 } }))}>{shadow && <><Slide label="Across" value={shadow.x} min={-200} max={200} onChange={(x, d) => set({ shadow: { ...shadow, x } }, d)} /><Slide label="Down" value={shadow.y} min={-200} max={200} onChange={(y, d) => set({ shadow: { ...shadow, y } }, d)} /><Slide label="Softness" value={shadow.blur} min={0} max={150} onChange={(blur, d) => set({ shadow: { ...shadow, blur } }, d)} /><Slide label="Strength" value={Math.round(shadow.opacity * 100)} min={0} max={100} onChange={(v, d) => set({ shadow: { ...shadow, opacity: v / 100 } }, d)} /><Row label="Color"><Color label="Shadow color" value={shadow.color} onChange={(color) => set({ shadow: { ...shadow, color } })} /></Row></>}</Group>
      <Group title="Outer glow" action={onOff(!!glow, () => set({ glow: glow ? null : { blur: 30, color: '#ffe08a', opacity: 0.9 } }))}>{glow && <><Slide label="Size" value={glow.blur} min={1} max={150} onChange={(blur, d) => set({ glow: { ...glow, blur } }, d)} /><Slide label="Strength" value={Math.round(glow.opacity * 100)} min={0} max={100} onChange={(v, d) => set({ glow: { ...glow, opacity: v / 100 } }, d)} /><Row label="Color"><Color label="Glow color" value={glow.color} onChange={(color) => set({ glow: { ...glow, color } })} /></Row></>}</Group>
      <Group title="Outline" action={onOff(!!stroke, () => set({ stroke: stroke ? null : { size: 8, color: '#ffffff' } }))}>{stroke && <><Slide label="Width" value={stroke.size} min={1} max={100} onChange={(size, d) => set({ stroke: { ...stroke, size } }, d)} /><Row label="Color"><Color label="Outline color" value={stroke.color} onChange={(color) => set({ stroke: { ...stroke, color } })} /></Row></>}</Group>
      {(shadow || glow || stroke) && <div className="px-4 py-3"><Button onClick={() => onChange({ effects: NO_EFFECTS }, true)}>Clear effects</Button></div>}
    </>
  )
}

export function TextPanel({ style, onChange }: { style: TextStyle; onChange: (s: TextStyle, done: boolean) => void }) {
  const set = (p: Partial<TextStyle>, done = true) => onChange({ ...style, ...p }, done)
  return (
    <Group title="Text">
      <textarea aria-label="Text" rows={3} value={style.text} onChange={(e) => set({ text: e.target.value })} className="resize-none rounded-md border border-line bg-bg p-2 outline-none focus:border-bulb" />
      <Pick label="Font" value={style.font} options={['Arial', 'Arial Black', 'Impact', 'Bahnschrift', 'Segoe UI', 'Verdana', 'Trebuchet MS', 'Georgia', 'Times New Roman', 'Garamond', 'Palatino Linotype', 'Courier New', 'Consolas', 'Comic Sans MS', 'Segoe Print', 'Segoe Script', 'Ink Free', 'Gabriola'].map((f) => [f, f] as const)} onChange={(font) => set({ font })} />
      <Slide label="Size" value={style.size} min={8} max={1200} onChange={(size, d) => set({ size }, d)} /><Slide label="Outline" value={style.outline} min={0} max={80} onChange={(outline, d) => set({ outline }, d)} />
      <Row label="Style"><Toggle label="Bold" on={style.bold} onClick={() => set({ bold: !style.bold })}><b>B</b></Toggle><Toggle label="Italic" on={style.italic} onClick={() => set({ italic: !style.italic })}><i>I</i></Toggle><Color label="Text color" value={style.color} onChange={(color) => set({ color })} />{style.outline > 0 && <Color label="Outline color" value={style.outlineColor} onChange={(outlineColor) => set({ outlineColor })} />}</Row>
    </Group>
  )
}

const show = (canvas: HTMLCanvasElement | null, max: number, box: HTMLCanvasElement) => {
  if (!canvas) return
  const s = Math.min(max / canvas.width, max / canvas.height, 1)
  box.width = canvas.width * s
  box.height = canvas.height * s
  box.getContext('2d')!.drawImage(canvas, 0, 0, box.width, box.height)
}

export function FilterDialog({ source, selection, onClose, onDone }: { source: HTMLCanvasElement; selection: HTMLCanvasElement | null; onClose: () => void; onDone: (canvas: HTMLCanvasElement, label: string) => void }) {
  const [name, setName] = useState<FilterName>('sharpen')
  const filter = FILTERS.find((f) => f.name === name)!
  const [amount, setAmount] = useState(100)
  const box = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    // Previewed on a smaller copy so moving the slider stays quick.
    const timer = setTimeout(() => {
      const s = Math.min(1, 700 / Math.max(source.width, source.height))
      const small = (c: HTMLCanvasElement) => { const o = document.createElement('canvas'); o.width = Math.round(c.width * s); o.height = Math.round(c.height * s); o.getContext('2d')!.drawImage(c, 0, 0, o.width, o.height); return o }
      const sized = ['blur', 'motion', 'pixelate', 'halftone', 'oil'].includes(name) ? Math.max(name === 'oil' ? 1 : 2, Math.round(amount * s)) : amount
      if (box.current) show(runFilter(small(source), name, sized, selection && small(selection)), 440, box.current)
    }, 60)
    return () => clearTimeout(timer)
  }, [source, selection, name, amount])
  return (
    <FormModal title="Filters" action="Apply" onClose={onClose} onSubmit={() => onDone(runFilter(source, name, amount, selection), filter.label)}>
      <div className="flex h-64 items-center justify-center rounded bg-bg"><canvas ref={box} className="max-h-full max-w-full" /></div>
      <div className="flex flex-wrap gap-1.5">{FILTERS.map((f) => <Chip key={f.name} on={f.name === name} onClick={() => { setName(f.name); setAmount(f.amount?.[2] ?? 0) }}>{f.label}</Chip>)}</div>
      {filter.amount && <Slide label="Amount" value={amount} min={filter.amount[0]} max={filter.amount[1]} onChange={setAmount} />}
      {selection && <p className="text-dim">Only the selected area changes.</p>}
    </FormModal>
  )
}

export function ExportDialog({ doc, name, onClose }: { doc: Doc; name: string; onClose: () => void }) {
  const [type, setType] = useState<'png' | 'jpeg' | 'webp' | 'psd'>('png')
  const [quality, setQuality] = useState(92)
  const [scale, setScale] = useState(100)
  const run = async () => {
    onClose()
    if (type === 'psd') return download(savePsd(doc), `${name || 'Untitled'}.psd`)
    let picture = render(doc, undefined, type === 'jpeg' ? '#ffffff' : undefined)
    if (scale !== 100) { const small = document.createElement('canvas'); small.width = Math.max(1, Math.round((doc.width * scale) / 100)); small.height = Math.max(1, Math.round((doc.height * scale) / 100)); const c = small.getContext('2d')!; c.imageSmoothingQuality = 'high'; c.drawImage(picture, 0, 0, small.width, small.height); picture = small }
    download(await toBlob(picture, `image/${type}`, quality / 100), `${name || 'Untitled'}.${type === 'jpeg' ? 'jpg' : type}`)
  }
  return (
    <FormModal title="Export picture" action="Export" onClose={onClose} onSubmit={() => void run().catch(fail)}>
      <Pick label="Format" value={type} options={[['png', 'PNG (transparent)'], ['jpeg', 'JPG (for photos)'], ['webp', 'WebP (smallest)'], ['psd', 'PSD (with layers)']] as const} onChange={setType} />
      {type !== 'psd' && <Slide label="Size" value={scale} min={5} max={200} unit="%" onChange={(v) => setScale(Math.round(v))} />}{(type === 'jpeg' || type === 'webp') && <Slide label="Quality" value={quality} min={10} max={100} onChange={setQuality} />}
      <p className="text-dim">{type === 'psd' ? 'Opens in Photoshop with its layers and masks. Text becomes pixels, and adjustment layers show only in the flat preview.' : `${Math.round((doc.width * scale) / 100)} × ${Math.round((doc.height * scale) / 100)} pixels`}</p>
    </FormModal>
  )
}

export function ResizeDialog({ doc, onClose, onDone }: { doc: Doc; onClose: () => void; onDone: (w: number, h: number, canvasOnly: boolean) => void }) {
  const [w, setW] = useState(String(doc.width))
  const [h, setH] = useState(String(doc.height))
  const [canvasOnly, setCanvasOnly] = useState(false)
  const width = (v: string) => { setW(v); if (!canvasOnly) setH(String(Math.round((Number(v) || 0) * (doc.height / doc.width)))) }
  const height = (v: string) => { setH(v); if (!canvasOnly) setW(String(Math.round((Number(v) || 0) * (doc.width / doc.height)))) }
  const field = (label: string, v: string, set: (v: string) => void): ReactNode => <label className="flex flex-1 flex-col gap-1.5 text-dim">{label}<TextInput className="w-full text-text" value={v} onChange={(e) => set(e.target.value)} /></label>
  return (
    <FormModal title="Resize" action="Resize" onClose={onClose} onSubmit={() => { const [a, b] = [Math.round(Number(w)), Math.round(Number(h))]; if (a >= 1 && b >= 1 && a <= 8000 && b <= 8000) onDone(a, b, canvasOnly); else fail(new Error('Use sizes from 1 to 8000 pixels.')) }}>
      <div className="flex gap-3">{field('Width', w, width)}{field('Height', h, height)}</div>
      <label className="flex items-center gap-2 text-dim"><input type="checkbox" checked={canvasOnly} onChange={(e) => setCanvasOnly(e.target.checked)} className="size-4 accent-bulb" />Change the canvas only, and leave the picture its size</label>
    </FormModal>
  )
}
