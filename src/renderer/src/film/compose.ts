import { filterOf } from '../studio/engine'
import { beforeClip, endOf, tailOf, transitionOf, valueAt, type AnimName, type Clip, type Film, type TextStyle, type TransitionName } from './model'

// Draws one moment of the film. The preview and the export both use this, so
// what you see is what gets written.

export interface Picture { image: CanvasImageSource; width: number; height: number }
export type Source = (clip: Clip) => Picture | null

interface Look { alpha: number; dx: number; dy: number; zoom: number; turn: number; blur: number; reveal: number; clip?: (ctx: CanvasRenderingContext2D, w: number, h: number) => void }
const PLAIN: Look = { alpha: 1, dx: 0, dy: 0, zoom: 1, turn: 0, blur: 0, reveal: 1 }

const out = (p: number) => 1 - (1 - p) ** 3
const smooth = (p: number) => p * p * (3 - 2 * p)
const back = (p: number) => 1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2

function animate(type: AnimName, p: number): Partial<Look> {
  const q = 1 - out(p)
  switch (type) {
    case 'fade': return { alpha: p }
    case 'pop': return { alpha: Math.min(1, p * 3), zoom: Math.max(0.01, back(p)) }
    case 'up': return { alpha: out(p), dy: q * 0.25 }
    case 'down': return { alpha: out(p), dy: -q * 0.25 }
    case 'left': return { alpha: out(p), dx: q * 0.4 }
    case 'right': return { alpha: out(p), dx: -q * 0.4 }
    case 'zoom': return { alpha: out(p), zoom: 1 + q * 1.5 }
    case 'spin': return { alpha: out(p), turn: -q * 180, zoom: 1 - q * 0.6 }
    case 'blur': return { alpha: out(p), blur: q * 40 }
    case 'type': return { reveal: p }
  }
}

const mix = (a: Look, b: Partial<Look>): Look => ({
  alpha: a.alpha * (b.alpha ?? 1), dx: a.dx + (b.dx ?? 0), dy: a.dy + (b.dy ?? 0), zoom: a.zoom * (b.zoom ?? 1),
  turn: a.turn + (b.turn ?? 0), blur: a.blur + (b.blur ?? 0), reveal: Math.min(a.reveal, b.reveal ?? 1), clip: b.clip ?? a.clip
})

function transition(type: TransitionName, p: number, coming: boolean): Partial<Look> {
  const e = smooth(p)
  switch (type) {
    case 'dissolve': return coming ? { alpha: p } : {}
    case 'black': case 'white': return coming ? { alpha: p < 0.5 ? 0 : 1 } : { alpha: p < 0.5 ? 1 : 0 }
    case 'push-left': return { dx: coming ? 1 - e : -e }
    case 'push-right': return { dx: coming ? e - 1 : e }
    case 'push-up': return { dy: coming ? 1 - e : -e }
    case 'cover': return coming ? { dx: 1 - e } : { alpha: 1 - e * 0.5 }
    case 'wipe': return coming ? { clip: (ctx, w, h) => ctx.rect(0, 0, w * e, h) } : {}
    case 'wipe-down': return coming ? { clip: (ctx, w, h) => ctx.rect(0, 0, w, h * e) } : {}
    case 'circle': return coming ? { clip: (ctx, w, h) => ctx.arc(w / 2, h / 2, (Math.hypot(w, h) / 2) * e, 0, Math.PI * 2) } : {}
    case 'zoom': return coming ? { alpha: smooth(Math.max(0, p * 2 - 1)), zoom: 0.6 + 0.4 * out(p) } : { alpha: 1 - smooth(Math.max(0, p * 2 - 1)), zoom: 1 + e * 0.8 }
    case 'blur': return coming ? { alpha: smooth(Math.min(1, Math.max(0, p * 2 - 0.5))), blur: (1 - e) * 40 } : { blur: e * 40 }
    case 'spin': return coming ? { alpha: p < 0.5 ? 0 : 1, turn: -(1 - e) * 180, zoom: 0.5 + e * 0.5 } : { alpha: p < 0.5 ? 1 : 0, turn: e * 180, zoom: 1 - e * 0.5 }
    case 'glitch': {
      const step = Math.floor(p * 12)
      const jump = ((step * 7919) % 13) / 13 - 0.5
      return { alpha: coming === step % 2 > 0 || (coming && p > 0.85) ? 1 : 0, dx: jump * 0.12 * (1 - p), zoom: 1 + Math.abs(jump) * 0.15 }
    }
  }
}

function lookOf(film: Film, clip: Clip, time: number): Look {
  const local = time - clip.start
  let look = PLAIN
  if (clip.animIn && local < clip.animIn.duration) look = mix(look, animate(clip.animIn.type, Math.max(0, local / clip.animIn.duration)))
  if (clip.animOut && local > clip.duration - clip.animOut.duration) look = mix(look, animate(clip.animOut.type, Math.max(0, Math.min(1, (clip.duration - local) / clip.animOut.duration))))
  if (clip.loop === 'pulse') look = mix(look, { zoom: 1 + 0.05 * Math.sin(local * 5) })
  if (clip.loop === 'float') look = mix(look, { dy: 0.015 * Math.sin(local * 2.2) })
  if (clip.loop === 'wiggle') look = mix(look, { turn: 3 * Math.sin(local * 9) })
  if (clip.loop === 'flicker') look = mix(look, { alpha: 0.72 + 0.28 * Math.abs(Math.sin(local * 11) * Math.cos(local * 4.3)) })
  const into = transitionOf(film, clip)
  if (into && local < into.duration) look = mix(look, transition(into.type, local / into.duration, true))
  const tail = tailOf(film, clip)
  if (tail && local > clip.duration) {
    const next = film.clips.find((c) => c.track === clip.track && Math.abs(c.start - endOf(clip)) < 0.021)!
    look = mix(look, transition(next.transition!.type, (local - clip.duration) / tail, false))
  }
  return look
}

/** Clips on screen, bottom layer first. */
export function visibleAt(film: Film, time: number): Clip[] {
  return film.tracks.filter((t) => t.kind === 'visual' && !t.hidden).flatMap((track) =>
    film.clips.filter((c) => c.track === track.id && time >= c.start - 1e-6 && time < endOf(c) + tailOf(film, c) - 1e-6).sort((a, b) => a.start - b.start))
}

/** One unit is a pixel of a 1080-line picture, so sizes hold up in any shape or resolution. */
const unitOf = (film: Film) => Math.min(film.width, film.height) / 1080

// ---------------------------------------------------------------- text

let ruler: CanvasRenderingContext2D | null = null
const layouts = new WeakMap<TextStyle, { key: string; lines: string[]; width: number; height: number; pad: number }>()

export function layoutText(film: Film, style: TextStyle) {
  const key = `${film.width}x${film.height}`
  const known = layouts.get(style)
  if (known?.key === key) return known
  ruler ??= document.createElement('canvas').getContext('2d')!
  const unit = unitOf(film)
  setFont(ruler, style, unit)
  const limit = film.width * 0.9
  const lines: string[] = []
  for (const paragraph of (style.caps ? style.text.toUpperCase() : style.text).split('\n')) {
    let line = ''
    for (const word of paragraph.split(' ')) {
      const longer = line ? `${line} ${word}` : word
      if (line && ruler.measureText(longer).width > limit) { lines.push(line); line = word } else line = longer
    }
    lines.push(line)
  }
  const pad = (style.box ? style.size * 0.3 : style.outline) * unit
  const layout = { key, lines, pad, width: Math.max(1, ...lines.map((l) => ruler!.measureText(l).width)) + pad * 2, height: lines.length * style.size * style.lineHeight * unit + pad * 2 }
  layouts.set(style, layout)
  return layout
}

function setFont(ctx: CanvasRenderingContext2D, style: TextStyle, unit: number): void {
  ctx.font = `${style.italic ? 'italic ' : ''}${style.bold ? 700 : 400} ${style.size * unit}px "${style.font}", "Segoe UI Emoji", sans-serif`
  ctx.letterSpacing = `${style.spacing * unit}px`
}

function drawText(ctx: CanvasRenderingContext2D, film: Film, style: TextStyle, reveal: number): void {
  const unit = unitOf(film)
  const { lines, width, height, pad } = layoutText(film, style)
  setFont(ctx, style, unit)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.lineJoin = 'round'
  if (style.box) {
    ctx.save()
    ctx.globalAlpha *= style.box / 100
    ctx.fillStyle = style.boxColor
    ctx.beginPath()
    ctx.roundRect(-width / 2, -height / 2, width, height, style.size * 0.14 * unit)
    ctx.fill()
    ctx.restore()
  }
  let left = Math.ceil(lines.reduce((n, l) => n + l.length, 0) * reveal)
  lines.forEach((full, i) => {
    const line = full.slice(0, Math.max(0, left))
    left -= full.length
    if (!line) return
    const room = width - pad * 2 - ctx.measureText(full).width
    const x = -width / 2 + pad + (style.align === 'center' ? room / 2 : style.align === 'right' ? room : 0)
    const y = -height / 2 + pad + (i + 0.5) * style.size * style.lineHeight * unit
    if (style.shadow) {
      ctx.shadowColor = `rgb(0 0 0 / ${Math.min(0.9, style.shadow / 60)})`
      ctx.shadowBlur = style.shadow * 0.35 * unit * scaleOf(ctx)
      ctx.shadowOffsetY = style.shadow * 0.1 * unit * scaleOf(ctx)
    }
    if (style.outline) {
      ctx.strokeStyle = style.outlineColor
      ctx.lineWidth = style.outline * 2 * unit
      ctx.strokeText(line, x, y)
      ctx.shadowColor = 'transparent'
    }
    ctx.fillStyle = style.color
    ctx.fillText(line, x, y)
    ctx.shadowColor = 'transparent'
  })
}

/** Shadows and blurs are measured in screen pixels, whatever the drawing scale. */
const scaleOf = (ctx: CanvasRenderingContext2D) => { const m = ctx.getTransform(); return Math.hypot(m.a, m.b) }

// ---------------------------------------------------------------- shapes

function drawShape(ctx: CanvasRenderingContext2D, shape: NonNullable<Clip['shape']>, w: number, h: number): void {
  ctx.fillStyle = shape.color
  ctx.beginPath()
  if (shape.type === 'rect') ctx.rect(-w / 2, -h / 2, w, h)
  else if (shape.type === 'ellipse') ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2)
  else if (shape.type === 'arrow') [[-0.5, -0.16], [0.12, -0.16], [0.12, -0.5], [0.5, 0], [0.12, 0.5], [0.12, 0.16], [-0.5, 0.16]].forEach(([x, y]) => ctx.lineTo(x * w, y * h))
  else if (shape.type === 'star') for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.2 : 0.5; const a = (i * Math.PI) / 5 - Math.PI / 2; ctx.lineTo(Math.cos(a) * r * w, Math.sin(a) * r * h) }
  else {
    ctx.moveTo(0, h * 0.45)
    ctx.bezierCurveTo(-w * 0.75, -h * 0.05, -w * 0.4, -h * 0.62, 0, -h * 0.24)
    ctx.bezierCurveTo(w * 0.4, -h * 0.62, w * 0.75, -h * 0.05, 0, h * 0.45)
  }
  ctx.fill()
}

let under: HTMLCanvasElement | null = null

/** Blurs or breaks into squares whatever is already drawn beneath, so it can't be made out. */
function hide(ctx: CanvasRenderingContext2D, how: 'blur' | 'pixels', w: number, h: number, unit: number): void {
  const { canvas } = ctx
  // Coarser for bigger areas: a face stays about ten squares across.
  const m = ctx.getTransform()
  const across = Math.min(w, h) * Math.hypot(m.a, m.b)
  const cell = Math.max(2, 8 * unit, across / (how === 'blur' ? 14 : 10))
  under ??= document.createElement('canvas')
  under.width = Math.max(1, Math.ceil(canvas.width / cell))
  under.height = Math.max(1, Math.ceil(canvas.height / cell))
  const small = under.getContext('2d')!
  small.imageSmoothingQuality = 'high'
  small.drawImage(canvas, 0, 0, canvas.width / cell, canvas.height / cell)
  ctx.beginPath()
  if (how === 'blur') ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2)
  else ctx.rect(-w / 2, -h / 2, w, h)
  ctx.clip()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.filter = how === 'blur' ? `blur(${cell * 0.8}px)` : 'none'
  ctx.imageSmoothingEnabled = how === 'blur'
  ctx.drawImage(under, 0, 0, under.width * cell, under.height * cell)
}

// ---------------------------------------------------------------- green screen

let keyed: HTMLCanvasElement | null = null

function cutColor(picture: Picture, chroma: NonNullable<Clip['chroma']>, width: number, height: number): Picture {
  keyed ??= document.createElement('canvas')
  keyed.width = Math.max(1, Math.round(width))
  keyed.height = Math.max(1, Math.round(height))
  const ctx = keyed.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(picture.image, 0, 0, keyed.width, keyed.height)
  const image = ctx.getImageData(0, 0, keyed.width, keyed.height)
  const d = image.data
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(chroma.color.slice(i, i + 2), 16))
  // Compared by hue and not brightness, so shadows on the screen drop out too.
  const cb = -0.169 * r - 0.331 * g + 0.5 * b
  const cr = 0.5 * r - 0.419 * g - 0.081 * b
  const inner = 8 + chroma.tolerance * 1.1
  const outer = inner + 4 + chroma.soft * 0.8
  const green = g > r && g > b
  const blue = b > r && b > g
  for (let i = 0; i < d.length; i += 4) {
    const away = Math.hypot(-0.169 * d[i] - 0.331 * d[i + 1] + 0.5 * d[i + 2] - cb, 0.5 * d[i] - 0.419 * d[i + 1] - 0.081 * d[i + 2] - cr)
    if (away < outer) d[i + 3] = away <= inner ? 0 : (d[i + 3] * (away - inner)) / (outer - inner)
    // Takes the screen's color back out of hair and edges.
    if (green && d[i + 1] > Math.max(d[i], d[i + 2])) d[i + 1] = Math.max(d[i], d[i + 2])
    if (blue && d[i + 2] > Math.max(d[i], d[i + 1])) d[i + 2] = Math.max(d[i], d[i + 1])
  }
  ctx.putImageData(image, 0, 0)
  return { image: keyed, width: picture.width, height: picture.height }
}

// ---------------------------------------------------------------- clips

/** A clip's box in picture pixels before its own scale. */
export function naturalSize(film: Film, clip: Clip, picture: { width: number; height: number } | null): { width: number; height: number } {
  if (clip.kind === 'text') return layoutText(film, clip.text!)
  if (clip.kind === 'shape') return { width: clip.shape!.w * unitOf(film), height: clip.shape!.h * unitOf(film) }
  if (clip.kind === 'adjust' || !picture) return { width: film.width, height: film.height }
  const w = picture.width * (1 - clip.crop.l - clip.crop.r)
  const h = picture.height * (1 - clip.crop.t - clip.crop.b)
  const size = clip.fit === 'fill' ? Math.max(film.width / w, film.height / h) : Math.min(film.width / w, film.height / h)
  return { width: w * size, height: h * size }
}

export interface Box { x: number; y: number; width: number; height: number; rotation: number }
export function boxOf(film: Film, clip: Clip, time: number, picture: { width: number; height: number } | null): Box {
  const local = time - clip.start
  const { width, height } = naturalSize(film, clip, picture)
  const scale = valueAt(clip, 'scale', local)
  return { x: film.width * (0.5 + valueAt(clip, 'x', local)), y: film.height * (0.5 + valueAt(clip, 'y', local)), width: width * scale, height: height * scale, rotation: valueAt(clip, 'rotation', local) }
}

function drawClip(ctx: CanvasRenderingContext2D, film: Film, clip: Clip, time: number, source: Source, size: number): void {
  const look = lookOf(film, clip, time)
  const local = Math.min(time - clip.start, clip.duration)
  const alpha = valueAt(clip, 'opacity', local) * look.alpha
  if (alpha <= 0.001) return
  const [W, H] = [film.width, film.height]
  ctx.save()
  if (look.clip) {
    ctx.beginPath()
    look.clip(ctx, W, H)
    ctx.clip()
  }

  const adjust = { ...clip.adjust, blur: (clip.adjust.blur * unitOf(film) + look.blur * unitOf(film)) * size }
  const filter = filterOf(adjust)
  if (clip.kind === 'adjust') {
    // Works on everything already drawn underneath.
    ctx.globalAlpha = alpha
    if (filter !== 'none') {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.filter = filter
      ctx.drawImage(ctx.canvas, 0, 0)
      ctx.setTransform(size, 0, 0, size, 0, 0)
      ctx.filter = 'none'
    }
    if (clip.vignette) vignette(ctx, 0, 0, W, H, clip.vignette)
    ctx.restore()
    return
  }

  let picture = clip.kind === 'video' || clip.kind === 'image' ? source(clip) : null
  if ((clip.kind === 'video' || clip.kind === 'image') && !picture) {
    ctx.restore()
    return
  }
  // Moves made by animations and transitions carry the whole frame with them.
  ctx.translate(W / 2 + look.dx * W, H / 2 + look.dy * H)
  const scale = valueAt(clip, 'scale', local)
  const [x, y] = [valueAt(clip, 'x', local) * W, valueAt(clip, 'y', local) * H]
  ctx.translate(x, y)
  ctx.rotate(((valueAt(clip, 'rotation', local) + look.turn) * Math.PI) / 180)
  ctx.scale(scale * look.zoom, scale * look.zoom)
  ctx.globalAlpha = alpha
  ctx.globalCompositeOperation = clip.blend
  ctx.filter = filter
  const { width, height } = naturalSize(film, clip, picture)

  if (clip.kind === 'text') {
    ctx.scale(clip.flipX ? -1 : 1, clip.flipY ? -1 : 1)
    drawText(ctx, film, clip.text!, look.reveal)
  } else if (clip.kind === 'shape') {
    ctx.scale(clip.flipX ? -1 : 1, clip.flipY ? -1 : 1)
    if (clip.shape!.type === 'blur' || clip.shape!.type === 'pixels') hide(ctx, clip.shape!.type, width, height, unitOf(film) * size)
    else drawShape(ctx, clip.shape!, width, height)
  } else if (picture) {
    const { l, t, r, b } = clip.crop
    if (clip.chroma) {
      const shrink = Math.min(1, (Math.max(width, height) * scale * size) / Math.max(picture.width, picture.height))
      const cut = cutColor(picture, clip.chroma, picture.width * shrink, picture.height * shrink)
      picture = { image: cut.image, width: picture.width * shrink, height: picture.height * shrink }
    }
    const radius = (clip.corner / 100) * (Math.min(width, height) / 2)
    ctx.imageSmoothingQuality = 'high'
    ctx.save()
    if (radius) {
      ctx.beginPath()
      ctx.roundRect(-width / 2, -height / 2, width, height, radius)
      ctx.clip()
    }
    ctx.scale(clip.flipX ? -1 : 1, clip.flipY ? -1 : 1)
    ctx.drawImage(picture.image, picture.width * l, picture.height * t, picture.width * (1 - l - r), picture.height * (1 - t - b), -width / 2, -height / 2, width, height)
    ctx.filter = 'none'
    if (clip.vignette) vignette(ctx, -width / 2, -height / 2, width, height, clip.vignette)
    ctx.restore()
    if (clip.border) {
      ctx.filter = 'none'
      ctx.strokeStyle = clip.borderColor
      ctx.lineWidth = (clip.border * unitOf(film)) / scale
      ctx.beginPath()
      ctx.roundRect(-width / 2, -height / 2, width, height, radius)
      ctx.stroke()
    }
  }
  ctx.restore()
}

function vignette(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, strength: number): void {
  const reach = Math.hypot(w, h) / 2
  const shade = ctx.createRadialGradient(x + w / 2, y + h / 2, reach * 0.35, x + w / 2, y + h / 2, reach)
  shade.addColorStop(0, 'rgb(0 0 0 / 0)')
  shade.addColorStop(1, `rgb(0 0 0 / ${strength / 100})`)
  ctx.fillStyle = shade
  ctx.fillRect(x, y, w, h)
}

/** Draws the film at `time`. `size` is canvas pixels per picture pixel. */
export function compose(ctx: CanvasRenderingContext2D, film: Film, time: number, source: Source, size: number): void {
  const [W, H] = [film.width, film.height]
  ctx.setTransform(size, 0, 0, size, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.filter = 'none'
  ctx.fillStyle = film.background.color
  ctx.fillRect(0, 0, W, H)
  const clips = visibleAt(film, time)

  if (film.background.type === 'blur') {
    const lowest = clips.find((c) => c.kind === 'video' || c.kind === 'image')
    const picture = lowest && source(lowest)
    if (picture) {
      const cover = Math.max(W / picture.width, H / picture.height) * 1.15
      ctx.filter = `blur(${36 * unitOf(film) * size}px) brightness(65%)`
      ctx.drawImage(picture.image, (W - picture.width * cover) / 2, (H - picture.height * cover) / 2, picture.width * cover, picture.height * cover)
      ctx.filter = 'none'
    }
  }
  for (const clip of clips) {
    drawClip(ctx, film, clip, time, source, size)
    // Fades through a color sit over both clips of the pair.
    const into = transitionOf(film, clip)
    const p = into ? (time - clip.start) / into.duration : 1
    if (into && p < 1 && (into.type === 'black' || into.type === 'white') && beforeClip(film, clip)) {
      ctx.globalAlpha = 1 - Math.abs(p * 2 - 1)
      ctx.fillStyle = into.type
      ctx.fillRect(0, 0, W, H)
      ctx.globalAlpha = 1
    }
  }
}
