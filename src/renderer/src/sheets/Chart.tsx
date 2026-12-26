import { useRef, useState } from 'react'
import { ImageDown, Table2, X } from 'lucide-react'
import { IconButton } from '../components/ui'
import { download } from '../documents/page'
import { fail } from '../state/data'
import { cellKey, type SheetError, type Value } from './formula'
import type { ChartKind, ChartSpec } from './book'

export const COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#8c8c94']
const [CARD, INK, SOFT, HAIR] = ['#141418', '#f2f0f5', '#a5a3ad', '#2e2e36']
export const KINDS: readonly (readonly [ChartKind, string])[] = [['bar', 'Columns'], ['stack', 'Stacked columns'], ['line', 'Line'], ['area', 'Area'], ['pie', 'Pie'], ['scatter', 'Scatter']]

interface Data { labels: string[]; series: { name: string; values: (number | null)[]; text: string[] }[]; xs: number[] | null; /** Where it all came from on the sheet. */ body: number[]; names: number | null; used: number[]; head: number | null }

export function readChart(spec: ChartSpec, value: (key: string) => Value | SheetError, show: (key: string) => string, rows: number, cols: number): Data {
  const [r2, c2] = [Math.min(spec.r2, rows - 1), Math.min(spec.c2, cols - 1)]
  const isNumber = (r: number, c: number) => typeof value(cellKey(r, c)) === 'number'
  const all = Array.from({ length: Math.max(0, r2 - spec.r1 + 1) }, (_, i) => spec.r1 + i)
  const columns = Array.from({ length: Math.max(0, c2 - spec.c1 + 1) }, (_, i) => spec.c1 + i)
  const heads = all.length > 1 && columns.some((c) => !isNumber(all[0], c) && show(cellKey(all[0], c)) && isNumber(all[1], c))
  const body = (heads ? all.slice(1) : all).filter((r) => columns.some((c) => isNumber(r, c))).slice(0, 400)
  const names = columns.length > 1 && (spec.kind === 'scatter' || body.some((r) => !isNumber(r, spec.c1)) || /^\d{1,2}\/|^(19|20)\d\d$/.test(show(cellKey(body[0] ?? 0, spec.c1)))) ? spec.c1 : null
  const used = columns.filter((c) => c !== names && body.some((r) => isNumber(r, c))).slice(0, 8)
  return {
    body, names, used, head: heads ? all[0] : null,
    labels: body.map((r, i) => (names === null ? String(i + 1) : show(cellKey(r, names)))),
    xs: names !== null && body.every((r) => isNumber(r, names)) ? body.map((r) => value(cellKey(r, names)) as number) : null,
    series: used.map((c, i) => ({ name: (heads && show(cellKey(all[0], c))) || `Series ${i + 1}`, values: body.map((r) => (isNumber(r, c) ? (value(cellKey(r, c)) as number) : null)), text: body.map((r) => show(cellKey(r, c))) }))
  }
}

function ticks(low: number, high: number): number[] {
  const rough = (high - low || Math.abs(high) || 1) / 4
  const unit = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map((n) => n * unit).find((n) => n >= rough)!
  const out = []
  for (let v = Math.floor(low / step + 1e-9) * step; v <= high + step * 0.999; v += step) out.push(Number(v.toPrecision(12)))
  return out
}
const brief = (n: number, big: boolean) => (big ? n.toLocaleString(undefined, { notation: 'compact', maximumFractionDigits: 1 }) : n.toLocaleString(undefined, { maximumFractionDigits: 6 }))

export function Plot({ spec, data }: { spec: ChartSpec; data: Data }) {
  const [over, setOver] = useState<{ i: number; x: number; y: number } | null>(null)
  const [W, H] = [spec.w, spec.h - 44]
  const { series, labels, kind } = { ...data, kind: spec.kind }
  if (!series.length || !labels.length) return <p className="p-6 text-center text-dim">These cells have no numbers in them.</p>
  const legend = (series.length > 1 || kind === 'pie') && (
    <div className="flex max-h-12 flex-wrap justify-center gap-x-4 gap-y-1 overflow-y-auto px-3 text-xs text-dim">
      {(kind === 'pie' ? labels.slice(0, 8) : series.map((s) => s.name)).map((name, i) => <span key={i} className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: COLORS[i] }} />{kind === 'pie' && i === 7 && labels.length > 8 ? 'Other' : name}</span>)}
    </div>
  )
  const tip = (lines: [string, string, string][], title: string) => over && (
    <div className="pointer-events-none absolute z-10 rounded-md border border-line bg-raised px-3 py-2 text-xs shadow-xl" style={{ left: Math.min(over.x + 12, W - 150), top: Math.max(0, over.y - 20) }}>
      <div className="mb-1 font-semibold">{title}</div>{lines.map(([c, n, t]) => <div key={n} className="flex items-center gap-2 text-dim"><span className="size-2 rounded-sm" style={{ background: c }} />{n}<span className="ml-auto pl-3 text-text tabular-nums">{t}</span></div>)}
    </div>
  )
  const spot = (e: React.PointerEvent, i: number) => { const box = e.currentTarget.closest('.plot')!.getBoundingClientRect(); setOver({ i, x: e.clientX - box.left, y: e.clientY - box.top }) }
  const h = H - (legend ? 34 : 6)

  if (kind === 'pie') {
    let parts = labels.map((label, i) => ({ label, v: Math.max(0, series[0].values[i] ?? 0) }))
    if (parts.length > 8) parts = [...parts.slice(0, 7), { label: 'Other', v: parts.slice(7).reduce((a, p) => a + p.v, 0) }]
    const total = parts.reduce((a, p) => a + p.v, 0) || 1
    const r = Math.min(W, h) / 2 - 14
    let turn = -Math.PI / 2
    return (
      <div className="plot relative" onPointerLeave={() => setOver(null)}>
        <svg width={W} height={h} viewBox={`0 0 ${W} ${h}`} role="img" aria-label={parts.map((p) => `${p.label}: ${Math.round((p.v / total) * 100)}%`).join(', ')}>
          {parts.map((p, i) => {
            const [from, to] = [turn, (turn += (p.v / total) * Math.PI * 2)]
            const at = (a: number, d = r) => `${W / 2 + Math.cos(a) * d} ${h / 2 + Math.sin(a) * d}`
            const mid = (from + to) / 2
            return <g key={i} onPointerMove={(e) => spot(e, i)}>{p.v === total ? <circle cx={W / 2} cy={h / 2} r={r} fill={COLORS[i]} /> : <path d={`M${W / 2} ${h / 2}L${at(from)}A${r} ${r} 0 ${to - from > Math.PI ? 1 : 0} 1 ${at(to)}Z`} fill={COLORS[i]} stroke={CARD} strokeWidth={2} />}
              {p.v / total > 0.07 && <text x={W / 2 + Math.cos(mid) * r * 0.68} y={h / 2 + Math.sin(mid) * r * 0.68 + 4} textAnchor="middle" fontSize={12} fontWeight={600} fill="#101013">{Math.round((p.v / total) * 100)}%</text>}</g>
          })}
        </svg>
        {legend}{over && tip([[COLORS[over.i], 'Share', `${((parts[over.i].v / total) * 100).toFixed(1)}%`], ['transparent', series[0].name, parts[over.i].v.toLocaleString()]], parts[over.i].label)}
      </div>
    )
  }

  const columns = kind === 'bar' || kind === 'stack'
  const flat = kind === 'stack'
    ? labels.flatMap((_, i) => { const v = series.map((s) => s.values[i] ?? 0); return [v.filter((n) => n > 0).reduce((a, b) => a + b, 0), v.filter((n) => n < 0).reduce((a, b) => a + b, 0)] })
    : series.flatMap((s) => s.values.filter((v): v is number => v !== null))
  const marks = ticks(columns || kind === 'area' ? Math.min(0, ...flat) : Math.min(...flat), Math.max(columns || kind === 'area' ? 0 : -Infinity, ...flat))
  const [low, high] = [marks[0], marks.at(-1)!]
  const big = Math.max(Math.abs(low), Math.abs(high)) >= 10000
  const L = 14 + Math.max(...marks.map((m) => brief(m, big).length)) * 7
  const [R, T, B] = [14, 12, 26]
  const y = (n: number) => T + (h - T - B) * (1 - (n - low) / (high - low || 1))
  const xMarks = kind === 'scatter' && data.xs ? ticks(Math.min(...data.xs), Math.max(...data.xs)) : null
  const band = (W - L - R) / labels.length
  const x = (i: number) => (xMarks ? L + ((data.xs![i] - xMarks[0]) / (xMarks.at(-1)! - xMarks[0] || 1)) * (W - L - R) : columns ? L + band * (i + 0.5) : L + 6 + ((W - L - R - 12) * i) / Math.max(1, labels.length - 1))
  const every = Math.ceil(labels.length / Math.max(2, Math.floor((W - L) / 62)))
  const wide = Math.min(24, kind === 'stack' ? band * 0.7 : (band * 0.8) / series.length - (series.length > 1 ? 2 : 0))
  const base = y(Math.max(low, Math.min(high, 0)))
  const bar = (bx: number, from: number, to: number, w: number, round: boolean) => { const r = round ? Math.min(4, w / 2, Math.abs(to - from)) : 0; const d = to < from ? 1 : -1; return `M${bx} ${from}V${to + d * r}Q${bx} ${to} ${bx + r} ${to}H${bx + w - r}Q${bx + w} ${to} ${bx + w} ${to + d * r}V${from}Z` }
  return (
    <div className="plot relative" onPointerLeave={() => setOver(null)}>
      <svg width={W} height={h} viewBox={`0 0 ${W} ${h}`} role="img" aria-label={`${spec.title || 'Chart'}: ${series.map((s) => s.name).join(', ')}`} onPointerMove={(e) => {
        const at = e.clientX - e.currentTarget.getBoundingClientRect().left
        const i = labels.reduce((best, _, n) => (Math.abs(x(n) - at) < Math.abs(x(best) - at) ? n : best), 0)
        spot(e, i)
      }}>
        {marks.map((m) => <g key={m}><line x1={L} x2={W - R} y1={y(m)} y2={y(m)} stroke={HAIR} /><text x={L - 7} y={y(m) + 4} textAnchor="end" fontSize={11} fill={SOFT}>{brief(m, big)}</text></g>)}
        {over && !columns && <line x1={x(over.i)} x2={x(over.i)} y1={T} y2={h - B} stroke={SOFT} strokeWidth={1} />}
        {over && columns && <rect x={L + band * over.i} y={T} width={band} height={h - T - B} fill="#ffffff" opacity={0.05} />}
        {series.map((s, n) => {
          if (kind === 'bar') return <g key={n} fill={COLORS[n]}>{s.values.map((v, i) => v !== null && <path key={i} d={bar(x(i) - (series.length * (wide + 2) - 2) / 2 + n * (wide + 2), base, y(v), Math.max(1, wide), true)} />)}</g>
          if (kind === 'stack') return <g key={n} fill={COLORS[n]}>{s.values.map((v, i) => { if (!v) return null; const under = series.slice(0, n).reduce((a, q) => a + ((q.values[i] ?? 0) * v > 0 ? q.values[i]! : 0), 0); const last = !series.slice(n + 1).some((q) => (q.values[i] ?? 0) * v > 0); const gap = under ? 2 * Math.sign(v) : 0; return <path key={i} d={bar(x(i) - wide / 2, y(under) - gap, y(under + v), Math.max(1, wide), last)} /> })}</g>
          const points = s.values.map((v, i) => (v === null ? null : [x(i), y(v)]))
          const line = points.reduce((d, p, i) => (p ? `${d}${points[i - 1] ? 'L' : 'M'}${p[0]} ${p[1]}` : d), '')
          if (kind === 'scatter') return <g key={n} fill={COLORS[n]} stroke={CARD} strokeWidth={2}>{points.map((p, i) => p && <circle key={i} cx={p[0]} cy={p[1]} r={5} />)}</g>
          const solid = points.filter((p) => p !== null)
          return <g key={n}>{kind === 'area' && solid.length > 1 && <path d={`M${solid.map((p) => p.join(' ')).join('L')}L${solid.at(-1)![0]} ${base}L${solid[0][0]} ${base}Z`} fill={COLORS[n]} opacity={0.14} />}<path d={line} fill="none" stroke={COLORS[n]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {points.map((p, i) => p && (i === over?.i || labels.length <= 12) && <circle key={i} cx={p[0]} cy={p[1]} r={4.5} fill={COLORS[n]} stroke={CARD} strokeWidth={2} />)}</g>
        })}
        {xMarks ? xMarks.map((m) => <text key={m} x={L + ((m - xMarks[0]) / (xMarks.at(-1)! - xMarks[0] || 1)) * (W - L - R)} y={h - 8} textAnchor="middle" fontSize={11} fill={SOFT}>{brief(m, false)}</text>)
          : labels.map((l, i) => i % every === 0 && <text key={i} x={x(i)} y={h - 8} textAnchor={!columns && i === 0 ? 'start' : !columns && i === labels.length - 1 ? 'end' : 'middle'} fontSize={11} fill={SOFT}>{l.length > (columns ? (band * every) / 6.5 : 11) ? `${l.slice(0, Math.max(2, Math.floor(columns ? (band * every) / 7 : 10)))}…` : l}</text>)}
      </svg>
      {legend}{over && tip(series.map((s, n) => [COLORS[n], s.name, s.values[over.i] === null ? '' : s.text[over.i]]), labels[over.i])}
    </div>
  )
}

export function ChartCard({ spec, data, at, onChange, onRemove, onShowData }: { spec: ChartSpec; data: Data; at: { left: number; top: number }; onChange: (c: Partial<ChartSpec>, done: boolean) => void; onRemove: () => void; onShowData: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const drag = (how: 'move' | 'size') => (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button,select,input')) return
    e.preventDefault()
    const from = { px: e.clientX, py: e.clientY, ...spec }
    const to = (m: PointerEvent) => { const [dx, dy] = [m.clientX - from.px, m.clientY - from.py]; return how === 'move' ? { x: Math.max(0, from.x + dx), y: Math.max(0, from.y + dy) } : { w: Math.max(280, from.w + dx), h: Math.max(200, from.h + dy) } }
    const move = (m: PointerEvent) => onChange(to(m), false)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', (m) => { window.removeEventListener('pointermove', move); onChange(to(m), true) }, { once: true })
  }
  const savePicture = async () => {
    const svg = box.current!.querySelector('svg.recharts, .plot > svg') as SVGSVGElement | null
    if (!svg) return
    const names = spec.kind === 'pie' ? data.labels.slice(0, 8) : data.series.length > 1 ? data.series.map((s) => s.name) : []
    const [w, h] = [spec.w, Number(svg.getAttribute('height')) + 76]
    const image = new Image()
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = w * 2
    canvas.height = h * 2
    const c = canvas.getContext('2d')!
    c.scale(2, 2)
    c.fillStyle = CARD
    c.fillRect(0, 0, w, h)
    c.fillStyle = INK
    c.font = '600 15px "Archivo Variable", sans-serif'
    c.fillText(spec.title || 'Chart', 16, 27)
    c.drawImage(image, 0, 40)
    c.font = '12px "Archivo Variable", sans-serif'
    let x = 16
    names.forEach((n, i) => { c.fillStyle = COLORS[i]; c.fillRect(x, h - 24, 10, 10); c.fillStyle = SOFT; c.fillText(n, x + 15, h - 15); x += c.measureText(n).width + 34 })
    canvas.toBlob((b) => b && download(b, `${spec.title || 'Chart'}.png`))
  }
  return (
    <div ref={box} className="absolute z-[8] overflow-hidden rounded-lg border border-line bg-card shadow-2xl" style={{ ...at, width: spec.w, height: spec.h }} onKeyDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
      <div className="flex h-10 cursor-move items-center gap-1 pr-1 pl-3" onPointerDown={drag('move')}>
        <input aria-label="Chart title" placeholder="Chart title" value={spec.title} onChange={(e) => onChange({ title: e.target.value }, true)} className="min-w-0 flex-1 bg-transparent font-semibold outline-none placeholder:text-faint" />
        <select aria-label="Chart type" value={spec.kind} onChange={(e) => onChange({ kind: e.target.value as ChartKind }, true)} className="h-7 rounded bg-raised px-1.5 text-xs outline-none">{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <IconButton icon={Table2} size={15} label="Select its cells" onClick={onShowData} className="size-7!" /><IconButton icon={ImageDown} size={15} label="Save chart as a picture" onClick={() => void savePicture().catch(fail)} className="size-7!" /><IconButton icon={X} size={15} label="Remove chart" onClick={onRemove} className="size-7!" />
      </div>
      <Plot spec={spec} data={data} />
      <span onPointerDown={drag('size')} className="absolute right-0 bottom-0 size-4 cursor-nwse-resize border-r-2 border-b-2 border-faint" />
    </div>
  )
}
