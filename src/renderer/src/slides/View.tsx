import type { CSSProperties } from 'react'
import { H, ink, seriesColors, W, type Item, type Look, type ShapeName, type Slide, type Words } from './model'

/** Shared by the editor, the presentation and the PDF. */
export const SLIDE_CSS = `
.slide-words { width: 100%; overflow-wrap: break-word; }
.slide-words p { margin: 0; min-height: 1em; } .slide-words ul, .slide-words ol { margin: 0; padding-left: 1.25em; } .slide-words ul { list-style: disc; } .slide-words ol { list-style: decimal; }
.slide-words li + li { margin-top: 0.35em; } .slide-words li::marker { color: var(--slide-accent); } .slide-words a { color: var(--slide-accent); text-decoration: underline; }
.slide-words strong { font-weight: 700; } .slide-words em { font-style: italic; } .slide-words h1, .slide-words h2, .slide-words h3 { font-size: 1.3em; font-weight: 700; margin: 0; }
.slide-words .ProseMirror { outline: none; }
.slide-table { border-collapse: collapse; width: 100%; height: 100%; table-layout: fixed; } .slide-table td { padding: 6px 14px; vertical-align: middle; overflow-wrap: break-word; }
`

export const wordStyle = (t: Words, l: Look): CSSProperties => ({ fontSize: t.size, lineHeight: t.leading, color: ink(t.color, l), fontFamily: `"${t.font === 'heading' ? l.heading : l.body}", "Segoe UI", Arial, sans-serif`, fontWeight: t.bold ? 700 : 400, textAlign: t.align })
export const JUSTIFY = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }
export const isEmpty = (html: string) => !html.replace(/<[^>]*>/g, '').trim()

const star = () => Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 0.2 : 0.5; const a = (i * Math.PI) / 5 - Math.PI / 2; return `${50 + Math.cos(a) * r * 100},${50 + Math.sin(a) * r * 100}` }).join(' ')
export const POINTS: Partial<Record<ShapeName, string>> = { triangle: '50,0 100,100 0,100', diamond: '50,0 100,50 50,100 0,50', star: star(), arrow: '0,28 62,28 62,0 100,50 62,100 62,72 0,72', chevron: '0,0 72,0 100,50 72,100 0,100 28,50' }

function Shape({ item, look }: { item: Extract<Item, { kind: 'shape' }>; look: Look }) {
  const { w, shape, strokeWidth } = item
  const h = Math.max(1, item.h)
  const paint = { fill: ink(item.fill, look), stroke: ink(item.stroke, look), strokeWidth: item.stroke === 'none' ? 0 : strokeWidth, vectorEffect: 'non-scaling-stroke' as const }
  const points = POINTS[shape]
  return (
    <svg className="absolute inset-0 size-full" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'visible' }} viewBox={points ? '0 0 100 100' : `0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden>
      {points ? <polygon points={points} {...paint} strokeLinejoin="round" /> : shape === 'ellipse' ? <ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} {...paint} /> : shape === 'line' ? <line x1={0} y1={0} x2={w} y2={0} {...paint} stroke={ink(item.stroke, look)} strokeLinecap="round" /> : <rect width={w} height={h} rx={shape === 'round' ? Math.min(w, h) * 0.16 : 0} {...paint} />}
    </svg>
  )
}

/** Round numbers for the scale beside a chart. */
export function ticks(max: number, min = 0): number[] {
  const span = max - min || 1
  const raw = span / 4
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= raw)!
  const out: number[] = []
  for (let v = Math.floor(min / step) * step; ; v += step) { out.push(+v.toFixed(10)); if (v >= max) return out }
}

function Chart({ item, look }: { item: Extract<Item, { kind: 'chart' }>; look: Look }) {
  const { w, h, labels, series, type, size } = item
  const colors = seriesColors(look)
  const font = { fontSize: size, fontFamily: `"${look.body}", Arial, sans-serif`, fill: look.dim }
  const names = type === 'pie' ? labels : series.map((s) => s.name)
  const legend = names.length > 1
  const top = legend ? size * 2.2 : size * 0.8
  const key = legend && <g>{names.map((n, i) => { const x = names.slice(0, i).reduce((a, b) => a + b.length * size * 0.56 + size * 2.6, 0); return <g key={i}><rect x={x} y={size * 0.15} width={size * 0.8} height={size * 0.8} rx={2} fill={colors[i % colors.length]} /><text x={x + size * 1.2} y={size * 0.9} style={font}>{n}</text></g> })}</g>
  if (type === 'pie') {
    const values = labels.map((_, i) => Math.max(0, series[0]?.values[i] ?? 0))
    const total = values.reduce((a, b) => a + b, 0) || 1
    const r = Math.max(10, Math.min(w, h - top) / 2 - 6)
    const [cx, cy] = [w / 2, top + (h - top) / 2]
    let at = -Math.PI / 2
    return <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>{key}{values.map((v, i) => {
      const from = at
      at += (v / total) * Math.PI * 2
      const middle = (from + at) / 2
      const whole = v / total > 0.9999
      return <g key={i}>{whole ? <circle cx={cx} cy={cy} r={r} fill={colors[i % colors.length]} /> : <path d={`M${cx} ${cy}L${cx + Math.cos(from) * r} ${cy + Math.sin(from) * r}A${r} ${r} 0 ${at - from > Math.PI ? 1 : 0} 1 ${cx + Math.cos(at) * r} ${cy + Math.sin(at) * r}Z`} fill={colors[i % colors.length]} stroke={look.bg} strokeWidth={3} />}
        {v / total > 0.05 && <text x={cx + Math.cos(middle) * r * 0.66} y={cy + Math.sin(middle) * r * 0.66 + size * 0.35} textAnchor="middle" style={{ ...font, fill: look.bg, fontWeight: 700 }}>{Math.round((v / total) * 100)}%</text>}</g>
    })}</svg>
  }
  const all = series.flatMap((s) => s.values)
  const marks = ticks(Math.max(0, ...all) || 1, Math.min(0, ...all))
  const [low, high] = [marks[0], marks.at(-1)!]
  const left = Math.max(...marks.map((m) => m.toLocaleString().length)) * size * 0.6 + 14
  const bottom = h - size * 1.8
  const y = (v: number) => bottom - ((v - low) / (high - low)) * (bottom - top)
  const step = (w - left) / Math.max(1, labels.length)
  const mid = (i: number) => left + step * (i + 0.5)
  const bar = Math.min(80, (step * 0.72) / Math.max(1, series.length))
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      {key}
      {marks.map((m) => <g key={m}><line x1={left} x2={w} y1={y(m)} y2={y(m)} stroke={look.dim} strokeOpacity={m === 0 ? 0.7 : 0.22} /><text x={left - 10} y={y(m) + size * 0.35} textAnchor="end" style={font}>{m.toLocaleString()}</text></g>)}
      {labels.map((n, i) => <text key={i} x={mid(i)} y={h - size * 0.4} textAnchor="middle" style={font}>{n}</text>)}
      {series.map((s, n) => {
        const color = colors[n % colors.length]
        if (type === 'bar') return <g key={n}>{s.values.slice(0, labels.length).map((v, i) => <rect key={i} x={mid(i) - (bar * series.length) / 2 + bar * n + 1} width={Math.max(1, bar - 2)} y={Math.min(y(v), y(0))} height={Math.abs(y(v) - y(0))} fill={color} rx={2} />)}</g>
        const points = s.values.slice(0, labels.length).map((v, i) => `${mid(i)},${y(v)}`)
        if (!points.length) return null
        return <g key={n}>{type === 'area' && <polygon points={`${mid(0)},${y(0)} ${points.join(' ')} ${mid(points.length - 1)},${y(0)}`} fill={color} fillOpacity={0.25} />}<polyline points={points.join(' ')} fill="none" stroke={color} strokeWidth={4} strokeLinejoin="round" strokeLinecap="round" />{points.map((p) => <circle key={p} cx={p.split(',')[0]} cy={p.split(',')[1]} r={5} fill={color} />)}</g>
      })}
    </svg>
  )
}

export function ItemView({ item, look, editing = false, hints = false, children }: { item: Item; look: Look; editing?: boolean; hints?: boolean; children?: React.ReactNode }) {
  if (item.kind === 'image') return <img src={item.src} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: item.fit, borderRadius: item.round, display: 'block' }} />
  if (item.kind === 'chart') return <Chart item={item} look={look} />
  if (item.kind === 'table') {
    return (
      <table className="slide-table" style={{ fontSize: item.size, color: look.text, fontFamily: `"${look.body}", Arial, sans-serif` }}><tbody>
        {item.cells.map((row, r) => <tr key={r} style={{ background: r === 0 && item.header ? look.accent : r % 2 ? 'transparent' : look.panel, color: r === 0 && item.header ? look.bg : undefined, fontWeight: r === 0 && item.header ? 700 : 400 }}>{row.map((c, i) => <td key={i} style={{ borderBottom: `1px solid ${look.dim}55` }}>{c}</td>)}</tr>)}
      </tbody></table>
    )
  }
  const empty = isEmpty(item.html)
  return (
    <>
      {item.kind === 'shape' && <Shape item={item} look={look} />}
      <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', justifyContent: JUSTIFY[item.valign], width: '100%', height: '100%', padding: item.kind === 'shape' && item.shape !== 'line' ? '8px 16px' : 0, ...wordStyle(item, look) }}>
        {editing ? children : empty && hints && item.kind === 'text' ? <div className="slide-words" style={{ opacity: 0.4 }}>{item.hint}</div> : <div className="slide-words" dangerouslySetInnerHTML={{ __html: item.html }} />}
      </div>
    </>
  )
}

export const backOf = (slide: Slide, look: Look): CSSProperties => (slide.backImage ? { background: `center / cover url("${slide.backImage}")` } : { background: slide.back === 'theme' ? look.back : ink(slide.back, look) })
export const boxOf = (i: Item): CSSProperties => ({ position: 'absolute', left: i.x, top: i.y, width: i.w, height: i.h, opacity: i.opacity, transform: i.turn ? `rotate(${i.turn}deg)` : undefined })

/** One slide, scaled to the width it's given. */
export function SlideView({ slide, look, width, step = Infinity, hints }: { slide: Slide; look: Look; width: number; step?: number; hints?: boolean }) {
  let order = 0
  return (
    <div style={{ width, height: (width * H) / W, overflow: 'hidden', position: 'relative' }}>
      <div style={{ width: W, height: H, transform: `scale(${width / W})`, transformOrigin: '0 0', position: 'relative', overflow: 'hidden', '--slide-accent': look.accent, ...backOf(slide, look) } as CSSProperties}>
        {slide.items.map((i) => {
          const turn = i.entrance === 'none' ? 0 : ++order
          return <div key={i.id} style={{ ...boxOf(i), ...(turn > step ? { visibility: 'hidden' } : {}) }}><div className={turn && turn === step ? `enter-${i.entrance}` : undefined} style={{ width: '100%', height: '100%' }}><ItemView item={i} look={look} hints={hints} /></div></div>
        })}
      </div>
    </div>
  )
}
export const stepsIn = (s: Slide) => s.items.filter((i) => i.entrance !== 'none').length
