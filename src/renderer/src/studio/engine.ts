import type { DesignContent } from '@shared/types'
import { api } from '../api'

// A small layered image editor on plain canvases.
//
// Undo works by keeping old states. Layers are replaced, never changed in place,
// and a layer's pixels are copied before the first stroke touches them, so states
// share every canvas that didn't change between them.

export interface Adjust {
  brightness: number
  contrast: number
  saturation: number
  hue: number
  warmth: number
  blur: number
  grayscale: number
}
export const NO_ADJUST: Adjust = { brightness: 100, contrast: 100, saturation: 100, hue: 0, warmth: 0, blur: 0, grayscale: 0 }

/** Changes worked out pixel by pixel. Everything at 0, and no curve, means unchanged. */
export interface Tone {
  exposure: number
  highlights: number
  shadows: number
  tint: number
  vibrance: number
  sharpen: number
  grain: number
  vignette: number
  black: number
  white: number
  gamma: number
  /** Points from 0 to 255, always including both ends. */
  curves: { rgb: Point[]; r: Point[]; g: Point[]; b: Point[] }
}
const straight = (): Point[] => [{ x: 0, y: 0 }, { x: 255, y: 255 }]
export const NO_TONE: Tone = { exposure: 0, highlights: 0, shadows: 0, tint: 0, vibrance: 0, sharpen: 0, grain: 0, vignette: 0, black: 0, white: 255, gamma: 1, curves: { rgb: straight(), r: straight(), g: straight(), b: straight() } }

export interface Effects {
  shadow: { x: number; y: number; blur: number; color: string; opacity: number } | null
  glow: { blur: number; color: string; opacity: number } | null
  stroke: { size: number; color: string } | null
}
export const NO_EFFECTS: Effects = { shadow: null, glow: null, stroke: null }

export interface TextStyle {
  text: string
  font: string
  size: number
  color: string
  bold: boolean
  italic: boolean
  outline: number
  outlineColor: string
}

export interface Layer {
  id: string
  name: string
  canvas: HTMLCanvasElement
  x: number
  y: number
  scale: number
  rotation: number
  opacity: number
  blend: GlobalCompositeOperation
  visible: boolean
  adjust: Adjust
  /** Text layers stay editable until something is painted on them. */
  text?: TextStyle
  tone: Tone
  effects: Effects
  /** White shows the layer, transparent hides it. Same size as the layer's pixels. */
  mask: HTMLCanvasElement | null
  maskOn: boolean
  /** Shows only where the layer below has something. */
  clipped: boolean
  locked: boolean
  /** An adjustment layer has no pixels: its settings change everything beneath it. */
  adjustment: boolean
}

export interface Doc {
  width: number
  height: number
  layers: Layer[]
}

export type Point = { x: number; y: number }

export const BLENDS: [GlobalCompositeOperation, string][] = [
  ['source-over', 'Normal'], ['multiply', 'Multiply'], ['screen', 'Screen'], ['overlay', 'Overlay'], ['darken', 'Darken'], ['lighten', 'Lighten'],
  ['color-dodge', 'Color dodge'], ['color-burn', 'Color burn'], ['hard-light', 'Hard light'], ['soft-light', 'Soft light'], ['difference', 'Difference'],
  ['exclusion', 'Exclusion'], ['hue', 'Hue'], ['saturation', 'Saturation'], ['color', 'Color'], ['luminosity', 'Luminosity']
]

export function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  return canvas
}
export const pen = (canvas: HTMLCanvasElement) => canvas.getContext('2d', { willReadFrequently: true })!

export function copyCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = makeCanvas(source.width, source.height)
  pen(canvas).drawImage(source, 0, 0)
  return canvas
}

export const newLayer = (name: string, canvas: HTMLCanvasElement, extra: Partial<Layer> = {}): Layer => ({
  id: crypto.randomUUID(), name, canvas, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, blend: 'source-over', visible: true, adjust: NO_ADJUST, tone: NO_TONE, effects: NO_EFFECTS, mask: null, maskOn: true, clipped: false, locked: false, adjustment: false, ...extra
})

export function filterOf(a: Adjust): string {
  const parts = [
    a.brightness !== 100 && `brightness(${a.brightness}%)`, a.contrast !== 100 && `contrast(${a.contrast}%)`,
    a.saturation !== 100 && `saturate(${a.saturation}%)`, a.hue && `hue-rotate(${a.hue}deg)`,
    a.warmth > 0 && `sepia(${a.warmth * 0.6}%) saturate(${100 + a.warmth * 0.4}%)`,
    a.warmth < 0 && `sepia(${-a.warmth * 0.35}%) hue-rotate(180deg) saturate(${100 - a.warmth * 0.2}%)`,
    a.grayscale && `grayscale(${a.grayscale}%)`, a.blur && `blur(${a.blur}px)`
  ].filter(Boolean)
  return parts.length ? parts.join(' ') : 'none'
}

/** Layer position to picture position. Layers turn and scale around their centers. */
export function matrixOf(layer: Layer): DOMMatrix {
  const { width, height } = layer.canvas
  return new DOMMatrix()
    .translate(layer.x + width / 2, layer.y + height / 2)
    .rotate(layer.rotation).scale(layer.scale)
    .translate(-width / 2, -height / 2)
}

export function toLayer(layer: Layer, point: Point): Point {
  const { x, y } = matrixOf(layer).inverse().transformPoint(point)
  return { x, y }
}

// ---------------------------------------------------------------- tone

/** A smooth curve through the points that never overshoots between them. */
export function curveTable(points: Point[]): Uint8ClampedArray {
  const p = [...points].sort((a, b) => a.x - b.x)
  const table = new Uint8ClampedArray(256)
  const n = p.length
  const slope = p.slice(0, -1).map((a, i) => (p[i + 1].y - a.y) / Math.max(1e-6, p[i + 1].x - a.x))
  const m = p.map((_, i) => (i === 0 ? slope[0] : i === n - 1 ? slope[n - 2] : slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2))
  slope.forEach((s, i) => {
    if (!s) { m[i] = m[i + 1] = 0; return }
    const h = Math.hypot(m[i] / s, m[i + 1] / s)
    if (h > 3) { m[i] = (3 * m[i]) / h; m[i + 1] = (3 * m[i + 1]) / h }
  })
  for (let x = 0, i = 0; x < 256; x++) {
    if (x <= p[0].x) { table[x] = p[0].y; continue }
    if (x >= p[n - 1].x) { table[x] = p[n - 1].y; continue }
    while (x > p[i + 1].x) i++
    const w = p[i + 1].x - p[i].x
    const t = (x - p[i].x) / w
    table[x] = p[i].y * (1 + 2 * t) * (1 - t) ** 2 + m[i] * w * t * (1 - t) ** 2 + p[i + 1].y * t * t * (3 - 2 * t) + m[i + 1] * w * t * t * (t - 1)
  }
  return table
}

const isStraight = (p: Point[]) => p.length === 2 && p[0].x === 0 && p[0].y === 0 && p[1].x === 255 && p[1].y === 255
const pixelWork = (t: Tone) => !!(t.exposure || t.highlights || t.shadows || t.tint || t.vibrance || t.sharpen || t.grain || t.vignette || t.black || t.white !== 255 || t.gamma !== 1) || Object.values(t.curves).some((c) => !isStraight(c))

/** Changes a picture's pixels in place. */
export function applyTone(image: ImageData, tone: Tone): void {
  const { width, height, data } = image
  const gain = 2 ** (tone.exposure / 50)
  const all = curveTable(tone.curves.rgb)
  const tables = [tone.curves.r, tone.curves.g, tone.curves.b].map((curve) => {
    const own = curveTable(curve)
    const out = new Uint8ClampedArray(256)
    for (let i = 0; i < 256; i++) {
      const level = Math.max(0, Math.min(1, (i * gain - tone.black) / Math.max(1, tone.white - tone.black)))
      out[i] = own[all[Math.round(255 * level ** (1 / tone.gamma))]]
    }
    return out
  })
  const [hi, lo, tint, vib, grain, vig] = [tone.highlights / 100, tone.shadows / 100, tone.tint * 0.35, tone.vibrance / 100, tone.grain * 0.6, tone.vignette / 100]
  const far = Math.hypot(width, height) / 2
  let seed = 1234567
  const [tr, tg, tb] = tables
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) {
    if (!data[i + 3]) continue
    let [r, g, b] = [tr[data[i]], tg[data[i + 1]], tb[data[i + 2]]]
    if (hi || lo) {
      const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255
      const add = (hi * l * l * (hi > 0 ? 1 - l * 0.6 : 1) + lo * (1 - l) ** 2 * (lo > 0 ? 0.3 + l * 1.4 : l * 2.2)) * 130
      r += add; g += add; b += add
    }
    if (tint) { r += tint; g -= tint; b += tint }
    if (vib) { // Lifts dull colors more than ones that are already strong.
      const max = Math.max(r, g, b)
      const avg = (r + g + b) / 3
      const k = 1 + vib * (1 - (max - Math.min(r, g, b)) / Math.max(1, max)) * 1.4
      r = avg + (r - avg) * k; g = avg + (g - avg) * k; b = avg + (b - avg) * k
    }
    if (grain) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      const n = ((seed >> 8) % 256 / 128 - 1) * grain
      r += n; g += n; b += n
    }
    if (vig) {
      const d = Math.max(0, Math.hypot(x - width / 2, y - height / 2) / far - 0.35) / 0.65
      const k = vig > 0 ? 1 - vig * d * d : 1
      const plus = vig < 0 ? -vig * d * d * 255 : 0
      r = r * k + plus; g = g * k + plus; b = b * k + plus
    }
    data[i] = r; data[i + 1] = g; data[i + 2] = b
  }
  if (tone.sharpen) sharpen(image, tone.sharpen / 50)
}

function sharpen(image: ImageData, amount: number): void {
  const { width: w, height: h, data } = image
  const from = new Uint8ClampedArray(data)
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = (y * w + x) * 4
    for (let c = 0; c < 3; c++) {
      const j = i + c
      const soft = (from[j] * 4 + (from[j - 4] + from[j + 4] + from[j - w * 4] + from[j + w * 4]) * 2 + from[j - w * 4 - 4] + from[j - w * 4 + 4] + from[j + w * 4 - 4] + from[j + w * 4 + 4]) / 16
      data[j] = from[j] + (from[j] - soft) * amount * 2
    }
  }
}

const toned = new WeakMap<HTMLCanvasElement, { tone: Tone; canvas: HTMLCanvasElement }>()
const masked = new WeakMap<HTMLCanvasElement, { mask: HTMLCanvasElement; canvas: HTMLCanvasElement }>()

/** The layer's pixels with tone and mask applied. Kept until one of them changes. */
export function pixelsOf(layer: Layer): HTMLCanvasElement {
  let { canvas } = layer
  if (pixelWork(layer.tone)) {
    let known = toned.get(canvas)
    if (known?.tone !== layer.tone) {
      const out = copyCanvas(canvas)
      const image = pen(out).getImageData(0, 0, out.width, out.height)
      applyTone(image, layer.tone)
      pen(out).putImageData(image, 0, 0)
      toned.set(canvas, (known = { tone: layer.tone, canvas: out }))
    }
    canvas = known.canvas
  }
  if (layer.mask && layer.maskOn) {
    let known = masked.get(canvas)
    if (known?.mask !== layer.mask) {
      const out = copyCanvas(canvas)
      const ctx = pen(out)
      ctx.globalCompositeOperation = 'destination-in'
      ctx.drawImage(layer.mask, 0, 0, out.width, out.height)
      masked.set(canvas, (known = { mask: layer.mask, canvas: out }))
    }
    canvas = known.canvas
  }
  return canvas
}

// ---------------------------------------------------------------- drawing

function silhouette(source: HTMLCanvasElement, color: string, pad: number): HTMLCanvasElement {
  const out = makeCanvas(source.width + pad * 2, source.height + pad * 2)
  const ctx = pen(out)
  if (pad) for (let i = 0; i < 32; i++) { const a = (i / 32) * Math.PI * 2; ctx.drawImage(source, pad + Math.cos(a) * pad, pad + Math.sin(a) * pad) }
  ctx.drawImage(source, pad, pad)
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = color
  ctx.fillRect(0, 0, out.width, out.height)
  return out
}
const outlines = new WeakMap<HTMLCanvasElement, { key: string; canvas: HTMLCanvasElement }>()

export function drawLayer(ctx: CanvasRenderingContext2D, layer: Layer): void {
  const pixels = pixelsOf(layer)
  const { shadow, glow, stroke } = layer.effects
  ctx.save()
  ctx.setTransform(ctx.getTransform().multiply(matrixOf(layer)))
  ctx.globalAlpha = layer.opacity
  ctx.globalCompositeOperation = layer.blend
  ctx.imageSmoothingQuality = 'high'
  const shape = shadow || glow ? silhouette(pixels, '#000', 0) : null
  // The caster is drawn far away so that only its shadow lands on the picture.
  const cast = (color: string, blur: number, x: number, y: number, opacity: number) => {
    const m = ctx.getTransform()
    const size = Math.hypot(m.a, m.b)
    const away = 40_000
    ctx.save()
    ctx.shadowColor = color
    ctx.shadowBlur = blur * 2 * size
    ctx.shadowOffsetX = away + x * size
    ctx.shadowOffsetY = y * size
    ctx.globalAlpha = layer.opacity * opacity
    ctx.setTransform(new DOMMatrix().translate(-away, 0).multiply(m))
    ctx.drawImage(shape!, 0, 0)
    ctx.restore()
  }
  if (shadow) cast(shadow.color, shadow.blur, shadow.x, shadow.y, shadow.opacity)
  if (glow) { cast(glow.color, glow.blur, 0, 0, glow.opacity); cast(glow.color, glow.blur / 2, 0, 0, glow.opacity) }
  if (stroke?.size) {
    const key = `${stroke.size}${stroke.color}`
    let known = outlines.get(pixels)
    if (known?.key !== key) outlines.set(pixels, (known = { key, canvas: silhouette(pixels, stroke.color, stroke.size) }))
    ctx.drawImage(known.canvas, -stroke.size, -stroke.size)
  }
  ctx.filter = filterOf(layer.adjust)
  ctx.drawImage(pixels, 0, 0)
  ctx.restore()
}

function applyAdjustment(target: HTMLCanvasElement, layer: Layer): void {
  const ctx = target.getContext('2d')!
  const changed = makeCanvas(target.width, target.height)
  const c = pen(changed)
  c.filter = filterOf(layer.adjust)
  c.drawImage(target, 0, 0)
  c.filter = 'none'
  if (pixelWork(layer.tone)) {
    const image = c.getImageData(0, 0, changed.width, changed.height)
    applyTone(image, layer.tone)
    c.putImageData(image, 0, 0)
  }
  if (layer.mask && layer.maskOn) {
    c.globalCompositeOperation = 'destination-in'
    c.drawImage(layer.mask, 0, 0)
  }
  ctx.save()
  ctx.globalAlpha = layer.opacity
  ctx.globalCompositeOperation = layer.blend
  ctx.drawImage(changed, 0, 0)
  ctx.restore()
}

export function render(doc: Doc, target = makeCanvas(doc.width, doc.height), background?: string): HTMLCanvasElement {
  const ctx = target.getContext('2d')!
  ctx.clearRect(0, 0, target.width, target.height)
  if (background) {
    ctx.fillStyle = background
    ctx.fillRect(0, 0, target.width, target.height)
  }
  let below: Layer | null = null
  for (const layer of doc.layers) {
    const base: Layer | null = layer.clipped ? below : null
    if (!layer.clipped) below = layer
    if (!layer.visible || (base && !base.visible)) continue
    if (layer.adjustment) applyAdjustment(target, layer)
    else if (base) {
      const own = makeCanvas(doc.width, doc.height)
      const c = pen(own)
      drawLayer(c, { ...layer, opacity: 1, blend: 'source-over' })
      c.globalCompositeOperation = 'destination-in'
      drawLayer(c, { ...base, opacity: 1, blend: 'destination-in' })
      ctx.save()
      ctx.globalAlpha = layer.opacity
      ctx.globalCompositeOperation = layer.blend
      ctx.drawImage(own, 0, 0)
      ctx.restore()
    } else drawLayer(ctx, layer)
  }
  return target
}

/** Bakes a layer's position, turn and adjustments into pixels the size of the picture. */
export function flatten(doc: Doc, layer: Layer): Layer {
  const canvas = makeCanvas(doc.width, doc.height)
  drawLayer(pen(canvas), { ...layer, opacity: 1, blend: 'source-over' })
  return { ...layer, canvas, x: 0, y: 0, scale: 1, rotation: 0, adjust: NO_ADJUST, tone: NO_TONE, effects: NO_EFFECTS, mask: null, text: undefined }
}

/** Painting needs a layer that covers the picture and isn't turned. Others are baked first. */
export function paintable(doc: Doc, layer: Layer): Layer {
  const plain = !layer.text && layer.scale === 1 && layer.rotation === 0 && layer.x === 0 && layer.y === 0 &&
    layer.canvas.width === doc.width && layer.canvas.height === doc.height
  if (plain) return { ...layer, canvas: copyCanvas(layer.canvas) }
  const { adjust, tone, effects } = layer
  const flat = flatten(doc, { ...layer, adjust: NO_ADJUST, tone: NO_TONE, effects: NO_EFFECTS, mask: null })
  return { ...flat, adjust, tone, effects, mask: layer.mask && placeMask(doc, layer), maskOn: layer.maskOn }
}

/** A layer's mask redrawn at the picture's size and position. Outside the old layer it hides nothing. */
function placeMask(doc: Doc, layer: Layer): HTMLCanvasElement {
  const canvas = makeCanvas(doc.width, doc.height)
  const ctx = pen(canvas)
  ctx.setTransform(matrixOf(layer))
  ctx.drawImage(layer.mask!, 0, 0, layer.canvas.width, layer.canvas.height)
  return canvas
}

export function drawText(style: TextStyle): HTMLCanvasElement {
  const font = `${style.italic ? 'italic ' : ''}${style.bold ? 700 : 400} ${style.size}px "${style.font}", sans-serif`
  const measure = pen(makeCanvas(1, 1))
  measure.font = font
  const lines = (style.text || ' ').split('\n')
  const pad = Math.ceil(style.size * 0.25 + style.outline)
  const canvas = makeCanvas(Math.max(...lines.map((l) => measure.measureText(l).width)) + pad * 2, lines.length * style.size * 1.2 + pad * 2)
  const ctx = pen(canvas)
  ctx.font = font
  ctx.textBaseline = 'top'
  ctx.lineJoin = 'round'
  lines.forEach((line, i) => {
    const y = pad + i * style.size * 1.2
    if (style.outline) {
      ctx.strokeStyle = style.outlineColor
      ctx.lineWidth = style.outline * 2
      ctx.strokeText(line, pad, y)
    }
    ctx.fillStyle = style.color
    ctx.fillText(line, pad, y)
  })
  return canvas
}

// ---------------------------------------------------------------- brushes

export interface Brush {
  size: number
  /** 0..1 */
  hardness: number
  opacity: number
  color: string
}

export function brushTip({ size, hardness, color }: Brush): HTMLCanvasElement {
  const tip = makeCanvas(Math.max(2, size + 2), Math.max(2, size + 2))
  const ctx = pen(tip)
  const c = tip.width / 2
  const solid = ctx.createRadialGradient(c, c, 0, c, c, size / 2)
  solid.addColorStop(0, '#000')
  solid.addColorStop(Math.min(0.98, hardness), '#000')
  solid.addColorStop(1, 'transparent')
  ctx.fillStyle = solid
  ctx.fillRect(0, 0, tip.width, tip.height)
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = color
  ctx.fillRect(0, 0, tip.width, tip.height)
  return tip
}

/** Stamps the tip evenly from one point to the next. Returns the unused distance. */
export function stampLine(ctx: CanvasRenderingContext2D, tip: HTMLCanvasElement, from: Point, to: Point, carry: number): number {
  const spacing = Math.max(1, tip.width * 0.12)
  const distance = Math.hypot(to.x - from.x, to.y - from.y)
  let at = spacing - carry
  for (; at <= distance; at += spacing) {
    const t = at / distance
    ctx.drawImage(tip, from.x + (to.x - from.x) * t - tip.width / 2, from.y + (to.y - from.y) * t - tip.height / 2)
  }
  return distance - (at - spacing)
}

// ---------------------------------------------------------------- selections and fills

/** Pixels matching the one at (x, y). `connected` stops at edges, like a paint bucket. */
export function matchMask(image: ImageData, x: number, y: number, tolerance: number, connected: boolean): Uint8Array {
  const { width, height, data } = image
  const mask = new Uint8Array(width * height)
  const px = Math.floor(x)
  const py = Math.floor(y)
  if (px < 0 || py < 0 || px >= width || py >= height) return mask
  const o = (py * width + px) * 4
  const [r, g, b, a] = [data[o], data[o + 1], data[o + 2], data[o + 3]]
  const limit = (tolerance / 100) * 255
  const same = (i: number) => {
    const p = i * 4
    if (data[p + 3] < 8 && a < 8) return true
    return Math.abs(data[p] - r) <= limit && Math.abs(data[p + 1] - g) <= limit && Math.abs(data[p + 2] - b) <= limit && Math.abs(data[p + 3] - a) <= limit
  }
  if (!connected) {
    for (let i = 0; i < mask.length; i++) if (same(i)) mask[i] = 1
    return mask
  }
  const stack = [py * width + px]
  while (stack.length) {
    const i = stack.pop()!
    if (mask[i]) continue
    const row = Math.floor(i / width) * width
    let left = i
    while (left > row && !mask[left - 1] && same(left - 1)) left--
    let up = false
    let down = false
    for (let j = left; j < row + width && !mask[j] && same(j); j++) {
      mask[j] = 1
      if (j >= width) {
        const open = !mask[j - width] && same(j - width)
        if (open && !up) stack.push(j - width)
        up = open
      }
      if (j + width < mask.length) {
        const open = !mask[j + width] && same(j + width)
        if (open && !down) stack.push(j + width)
        down = open
      }
    }
  }
  return mask
}

/** A selection is a canvas: opaque where selected. */
export function maskCanvas(mask: Uint8Array, width: number, height: number): HTMLCanvasElement {
  const canvas = makeCanvas(width, height)
  const image = new ImageData(width, height)
  for (let i = 0; i < mask.length; i++) if (mask[i]) image.data[i * 4 + 3] = 255
  pen(canvas).putImageData(image, 0, 0)
  return canvas
}

export function invert(selection: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = makeCanvas(selection.width, selection.height)
  const ctx = pen(canvas)
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.globalCompositeOperation = 'destination-out'
  ctx.drawImage(selection, 0, 0)
  return canvas
}

/** The selection's outline as a thin line, for drawing over the picture. */
export function outlineOf(selection: HTMLCanvasElement): HTMLCanvasElement {
  const edge = makeCanvas(selection.width, selection.height)
  const ctx = pen(edge)
  const width = Math.max(1, Math.round(selection.width / 900))
  for (const [dx, dy] of [[-width, 0], [width, 0], [0, -width], [0, width]]) ctx.drawImage(selection, dx, dy)
  ctx.globalCompositeOperation = 'destination-out'
  ctx.drawImage(selection, 0, 0)
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = '#ffbf47'
  ctx.fillRect(0, 0, edge.width, edge.height)
  return edge
}

/** Limits `paint` to the selection. */
export function clipTo(paint: HTMLCanvasElement, selection: HTMLCanvasElement | null): HTMLCanvasElement {
  if (!selection) return paint
  const canvas = copyCanvas(paint)
  const ctx = pen(canvas)
  ctx.globalCompositeOperation = 'destination-in'
  ctx.drawImage(selection, 0, 0)
  return canvas
}

// ---------------------------------------------------------------- whole-picture changes

export const cropDoc = (doc: Doc, x: number, y: number, width: number, height: number): Doc =>
  ({ width: Math.round(width), height: Math.round(height), layers: doc.layers.map((l) => ({ ...l, x: l.x - x, y: l.y - y })) })

const scaleEffects = ({ shadow, glow, stroke }: Effects, by: number): Effects => ({
  shadow: shadow && { ...shadow, x: shadow.x * by, y: shadow.y * by, blur: shadow.blur * by }, glow: glow && { ...glow, blur: glow.blur * by }, stroke: stroke && { ...stroke, size: Math.max(1, Math.round(stroke.size * by)) }
})

export function resizeDoc(doc: Doc, width: number, height: number): Doc {
  const [sx, sy] = [width / doc.width, height / doc.height]
  return {
    width, height,
    layers: doc.layers.map((layer) => {
      if (layer.adjustment) {
        const mask = layer.mask && makeCanvas(width, height)
        if (mask) pen(mask).drawImage(layer.mask!, 0, 0, width, height)
        return { ...layer, mask }
      }
      const flat = flatten(doc, { ...layer, adjust: NO_ADJUST, effects: NO_EFFECTS })
      const canvas = makeCanvas(width, height)
      const ctx = pen(canvas)
      ctx.imageSmoothingQuality = 'high'
      ctx.scale(sx, sy)
      ctx.drawImage(flat.canvas, 0, 0)
      return { ...flat, canvas, effects: scaleEffects(layer.effects, sx), adjust: { ...layer.adjust, blur: layer.adjust.blur * sx } }
    })
  }
}

export function rotateDoc(doc: Doc): Doc {
  return {
    width: doc.height, height: doc.width,
    layers: doc.layers.map((l) => {
      const { width: w, height: h } = l.canvas
      const [cx, cy] = [l.x + w / 2, l.y + h / 2]
      return { ...l, x: doc.height - cy - w / 2, y: cx - h / 2, rotation: (l.rotation + 90) % 360 }
    })
  }
}

export function flipLayer(layer: Layer, vertical = false): Layer {
  const canvas = makeCanvas(layer.canvas.width, layer.canvas.height)
  const ctx = pen(canvas)
  ctx.translate(vertical ? 0 : canvas.width, vertical ? canvas.height : 0)
  ctx.scale(vertical ? 1 : -1, vertical ? -1 : 1)
  ctx.drawImage(layer.canvas, 0, 0)
  let { mask } = layer
  if (mask) {
    const turned = makeCanvas(mask.width, mask.height)
    const m = pen(turned)
    m.translate(vertical ? 0 : mask.width, vertical ? mask.height : 0)
    m.scale(vertical ? 1 : -1, vertical ? -1 : 1)
    m.drawImage(mask, 0, 0)
    mask = turned
  }
  return { ...layer, canvas, mask, text: undefined }
}

// ---------------------------------------------------------------- files

export const toBlob = (canvas: HTMLCanvasElement, type = 'image/png', quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture is too large to save.'))), type, quality))

export async function imageToCanvas(source: Blob | string): Promise<HTMLCanvasElement> {
  const image = new Image()
  image.crossOrigin = 'anonymous'
  const url = typeof source === 'string' ? source : URL.createObjectURL(source)
  image.src = url
  try {
    await image.decode()
  } catch {
    throw new Error('That picture couldn’t be opened.')
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(url)
  }
  // Very large pictures are brought down to a size that stays quick to edit.
  const shrink = Math.min(1, 6000 / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = makeCanvas(image.naturalWidth * shrink, image.naturalHeight * shrink)
  const ctx = pen(canvas)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas
}

/** Which file already holds a canvas's pixels, so unchanged layers aren't written again. */
const files = new WeakMap<HTMLCanvasElement, string>()

export async function saveDoc(id: number, name: string, doc: Doc): Promise<void> {
  const images: { name: string; data: Uint8Array }[] = []
  const layers: DesignContent['layers'] = []
  const store = async (canvas: HTMLCanvasElement) => {
    let image = files.get(canvas)
    if (!image) {
      image = `${crypto.randomUUID()}.png`
      images.push({ name: image, data: new Uint8Array(await (await toBlob(canvas)).arrayBuffer()) })
    }
    return image
  }
  for (const { canvas, mask, ...settings } of doc.layers) layers.push({ ...settings, image: await store(canvas), ...(mask ? { maskImage: await store(mask) } : {}) })
  const small = Math.min(1, 480 / Math.max(doc.width, doc.height))
  const thumb = makeCanvas(doc.width * small, doc.height * small)
  const ctx = thumb.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, thumb.width, thumb.height)
  ctx.drawImage(render(doc), 0, 0, thumb.width, thumb.height)
  await api.saveDesign(id, name, { width: doc.width, height: doc.height, layers }, images, new Uint8Array(await (await toBlob(thumb, 'image/jpeg', 0.85)).arrayBuffer()))
  doc.layers.forEach((layer, i) => {
    files.set(layer.canvas, layers[i].image)
    if (layer.mask) files.set(layer.mask, layers[i].maskImage as string)
  })
}

export async function loadDoc(id: number): Promise<{ name: string; doc: Doc }> {
  const design = await api.getDesign(id)
  if (!design) throw new Error('That project no longer exists.')
  const layers = await Promise.all(design.content.layers.map(async ({ image, maskImage, ...settings }) => {
    const open = async (name: string) => { const canvas = await imageToCanvas(`${design.imageBase}/${name}`); files.set(canvas, name); return canvas }
    const canvas = await open(image)
    const mask = maskImage ? await open(maskImage as string) : null
    // Defaults first: projects from older versions don't have the newer settings.
    return { ...newLayer('', canvas), ...(settings as Partial<Layer>), canvas, mask }
  }))
  return { name: design.name, doc: { width: design.content.width, height: design.content.height, layers } }
}
