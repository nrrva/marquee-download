import { clipTo, copyCanvas, makeCanvas, pen, type Point } from './engine'

// Work that changes pixels for good, each step undoable.

const boundsOf = (image: ImageData): { x: number; y: number; w: number; h: number } | null => {
  let [x0, y0, x1, y1] = [image.width, image.height, -1, -1]
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) if (image.data[(y * image.width + x) * 4 + 3] > 10) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

/**
 * Covers a painted spot with matching texture from nearby. Tries many places around it,
 * keeps the one whose edges fit best, then blends its colors into the surroundings.
 */
export function heal(canvas: HTMLCanvasElement, paint: HTMLCanvasElement): HTMLCanvasElement {
  const marks = pen(paint).getImageData(0, 0, paint.width, paint.height)
  const spot = boundsOf(marks)
  if (!spot) return canvas
  const edge = Math.max(3, Math.round(Math.min(spot.w, spot.h) * 0.12))
  const box = { x: spot.x - edge, y: spot.y - edge, w: spot.w + edge * 2, h: spot.h + edge * 2 }
  const reach = Math.max(box.w, box.h) * 2 + 20
  const area = { x: Math.max(0, Math.floor(box.x - reach)), y: Math.max(0, Math.floor(box.y - reach)), w: 0, h: 0 }
  area.w = Math.min(canvas.width, Math.ceil(box.x + box.w + reach)) - area.x
  area.h = Math.min(canvas.height, Math.ceil(box.y + box.h + reach)) - area.y
  const out = copyCanvas(canvas)
  const image = pen(out).getImageData(area.x, area.y, area.w, area.h)
  const from = new Uint8ClampedArray(image.data)
  const hole = (x: number, y: number) => { const [px, py] = [x + area.x, y + area.y]; return px >= 0 && py >= 0 && px < marks.width && py < marks.height ? marks.data[(py * marks.width + px) * 4 + 3] : 0 }

  // Pixels just outside the spot: what the patch has to agree with.
  const [bx, by] = [box.x - area.x, box.y - area.y]
  const ring: number[] = []
  const stride = Math.max(1, Math.floor(Math.min(box.w, box.h) / 40))
  for (let y = 0; y < box.h; y += stride) for (let x = 0; x < box.w; x += stride) {
    const [ax, ay] = [bx + x, by + y]
    if (ax < 0 || ay < 0 || ax >= area.w || ay >= area.h || hole(ax, ay)) continue
    ring.push(ax, ay)
  }
  let best = { dx: 0, dy: 0, cost: Infinity }
  const check = (dx: number, dy: number) => {
    if (Math.abs(dx) < box.w * 0.9 && Math.abs(dy) < box.h * 0.9) return
    if (bx + dx < 0 || by + dy < 0 || bx + dx + box.w > area.w || by + dy + box.h > area.h) return
    let cost = 0
    for (let i = 0; i < ring.length && cost < best.cost; i += 2) {
      const a = (ring[i + 1] * area.w + ring[i]) * 4
      const b = ((ring[i + 1] + dy) * area.w + ring[i] + dx) * 4
      if (from[b + 3] < 200) return
      cost += (from[a] - from[b]) ** 2 + (from[a + 1] - from[b + 1]) ** 2 + (from[a + 2] - from[b + 2]) ** 2
    }
    if (cost < best.cost) best = { dx, dy, cost }
  }
  for (let ring = 1; ring <= 8; ring++) for (let k = 0; k < 36; k++) {
    const a = (k / 36) * Math.PI * 2 + ring * 0.13
    check(Math.round(Math.cos(a) * box.w * (0.9 + ring * 0.25)), Math.round(Math.sin(a) * box.h * (0.9 + ring * 0.25)))
  }
  for (let step = 8; step >= 1; step = step >> 1) { const { dx, dy } = best; for (const [x, y] of [[step, 0], [-step, 0], [0, step], [0, -step], [step, step], [-step, -step]]) check(dx + x, dy + y) }
  if (best.cost === Infinity) return canvas

  // How far the patch is off along the edge, spread smoothly across the inside.
  const samples: { x: number; y: number; d: number[] }[] = []
  const skip = Math.max(1, Math.floor(ring.length / 2 / 48))
  for (let i = 0; i < ring.length; i += 2 * skip) {
    const a = (ring[i + 1] * area.w + ring[i]) * 4
    const b = ((ring[i + 1] + best.dy) * area.w + ring[i] + best.dx) * 4
    samples.push({ x: ring[i], y: ring[i + 1], d: [0, 1, 2].map((c) => from[a + c] - from[b + c]) })
  }
  for (let y = Math.max(0, by); y < Math.min(area.h, by + box.h); y++) for (let x = Math.max(0, bx); x < Math.min(area.w, bx + box.w); x++) {
    const amount = hole(x, y) / 255
    if (!amount) continue
    const o = (y * area.w + x) * 4
    const b = ((y + best.dy) * area.w + x + best.dx) * 4
    let total = 0
    const off = [0, 0, 0]
    for (const s of samples) { const w = 1 / ((s.x - x) ** 2 + (s.y - y) ** 2 + 1); total += w; for (let c = 0; c < 3; c++) off[c] += s.d[c] * w }
    for (let c = 0; c < 3; c++) image.data[o + c] = from[o + c] * (1 - amount) + (from[b + c] + off[c] / total) * amount
  }
  pen(out).putImageData(image, area.x, area.y)
  return out
}

export type FilterName = 'sharpen' | 'blur' | 'motion' | 'noise' | 'pixelate' | 'posterize' | 'invert' | 'threshold' | 'edges' | 'emboss' | 'oil' | 'halftone'
export const FILTERS: { name: FilterName; label: string; amount?: [number, number, number] }[] = [
  { name: 'sharpen', label: 'Sharpen', amount: [1, 300, 100] }, { name: 'blur', label: 'Blur', amount: [1, 100, 8] }, { name: 'motion', label: 'Motion blur', amount: [2, 120, 24] }, { name: 'noise', label: 'Add noise', amount: [1, 100, 20] },
  { name: 'pixelate', label: 'Pixelate', amount: [2, 120, 16] }, { name: 'posterize', label: 'Posterize', amount: [2, 16, 5] }, { name: 'threshold', label: 'Black or white', amount: [1, 254, 128] }, { name: 'halftone', label: 'Halftone dots', amount: [4, 40, 10] },
  { name: 'oil', label: 'Oil paint', amount: [1, 6, 3] }, { name: 'edges', label: 'Find edges' }, { name: 'emboss', label: 'Emboss' }, { name: 'invert', label: 'Invert colors' }
]

export function runFilter(source: HTMLCanvasElement, name: FilterName, amount: number, selection: HTMLCanvasElement | null): HTMLCanvasElement {
  const { width: w, height: h } = source
  let out = makeCanvas(w, h)
  const ctx = pen(out)
  if (name === 'blur') { ctx.filter = `blur(${amount}px)`; ctx.drawImage(source, 0, 0) } else if (name === 'motion') {
    const n = Math.min(64, Math.max(4, Math.round(amount)))
    for (let i = 0; i < n; i++) { ctx.globalAlpha = 1 / (i + 1); ctx.drawImage(source, (i / (n - 1) - 0.5) * amount, 0) }
  } else if (name === 'pixelate') {
    const small = makeCanvas(w / amount, h / amount)
    pen(small).drawImage(source, 0, 0, small.width, small.height)
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(small, 0, 0, w, h)
  } else {
    ctx.drawImage(source, 0, 0)
    const image = ctx.getImageData(0, 0, w, h)
    const from = new Uint8ClampedArray(image.data)
    const d = image.data
    const at = (x: number, y: number) => (Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) * 4
    const light = (i: number) => 0.299 * from[i] + 0.587 * from[i + 1] + 0.114 * from[i + 2]
    if (name === 'halftone') {
      ctx.globalCompositeOperation = 'source-atop'
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, w, h)
      ctx.fillStyle = '#111'
      for (let y = 0; y < h; y += amount) for (let x = 0; x < w; x += amount) { ctx.beginPath(); ctx.arc(x + amount / 2, y + amount / 2, (1 - light(at(x + (amount >> 1), y + (amount >> 1))) / 255) * amount * 0.72, 0, 7); ctx.fill() }
    } else {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4
        if (!from[i + 3]) continue
        if (name === 'invert') { d[i] = 255 - from[i]; d[i + 1] = 255 - from[i + 1]; d[i + 2] = 255 - from[i + 2] } else if (name === 'threshold') d[i] = d[i + 1] = d[i + 2] = light(i) >= amount ? 255 : 0
        else if (name === 'posterize') for (let c = 0; c < 3; c++) d[i + c] = Math.round((from[i + c] / 255) * (amount - 1)) * (255 / (amount - 1))
        else if (name === 'noise') { const n = (Math.random() - 0.5) * amount * 2.2; d[i] = from[i] + n; d[i + 1] = from[i + 1] + n; d[i + 2] = from[i + 2] + n } else if (name === 'sharpen') {
          const [l, r, u, b] = [at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)]
          for (let c = 0; c < 3; c++) d[i + c] = from[i + c] + (from[i + c] - (from[l + c] + from[r + c] + from[u + c] + from[b + c]) / 4) * (amount / 100)
        } else if (name === 'edges') {
          const gx = light(at(x + 1, y - 1)) + 2 * light(at(x + 1, y)) + light(at(x + 1, y + 1)) - light(at(x - 1, y - 1)) - 2 * light(at(x - 1, y)) - light(at(x - 1, y + 1))
          const gy = light(at(x - 1, y + 1)) + 2 * light(at(x, y + 1)) + light(at(x + 1, y + 1)) - light(at(x - 1, y - 1)) - 2 * light(at(x, y - 1)) - light(at(x + 1, y - 1))
          d[i] = d[i + 1] = d[i + 2] = 255 - Math.hypot(gx, gy)
        } else if (name === 'emboss') d[i] = d[i + 1] = d[i + 2] = 128 + (light(at(x + 1, y + 1)) - light(at(x - 1, y - 1))) * 1.4
        else if (name === 'oil') {
          // The most common brightness nearby sets each dab's color.
          const [n, r, g, b] = [new Uint16Array(12), new Uint32Array(12), new Uint32Array(12), new Uint32Array(12)]
          for (let oy = -amount; oy <= amount; oy++) for (let ox = -amount; ox <= amount; ox++) { const j = at(x + ox, y + oy); const k = Math.min(11, Math.floor(light(j) / 21.3)); n[k]++; r[k] += from[j]; g[k] += from[j + 1]; b[k] += from[j + 2] }
          let k = 0
          for (let q = 1; q < 12; q++) if (n[q] > n[k]) k = q
          d[i] = r[k] / n[k]; d[i + 1] = g[k] / n[k]; d[i + 2] = b[k] / n[k]
        }
      }
      ctx.putImageData(image, 0, 0)
    }
  }
  if (selection) {
    const mixed = copyCanvas(source)
    const c = pen(mixed)
    c.globalCompositeOperation = 'destination-out'
    c.drawImage(selection, 0, 0)
    c.globalCompositeOperation = 'lighter'
    c.drawImage(clipTo(out, selection), 0, 0)
    out = mixed
  }
  return out
}

/** Softens, grows or shrinks a selection. */
export function reshape(selection: HTMLCanvasElement, how: 'feather' | 'grow' | 'shrink', by: number): HTMLCanvasElement {
  const { width, height } = selection
  const out = makeCanvas(width, height)
  const ctx = pen(out)
  if (how === 'feather') { ctx.filter = `blur(${by}px)`; ctx.drawImage(selection, 0, 0); return out }
  const grow = (from: HTMLCanvasElement, c: CanvasRenderingContext2D) => { for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; c.drawImage(from, Math.cos(a) * by, Math.sin(a) * by) } c.drawImage(from, 0, 0) }
  if (how === 'grow') { grow(selection, ctx); return out }
  const outside = makeCanvas(width, height)
  const o = pen(outside)
  o.fillRect(0, 0, width, height)
  o.globalCompositeOperation = 'destination-out'
  o.drawImage(selection, 0, 0)
  ctx.drawImage(selection, 0, 0)
  ctx.globalCompositeOperation = 'destination-out'
  grow(outside, ctx)
  return out
}

export function gradient(width: number, height: number, from: Point, to: Point, kind: 'linear' | 'radial', start: string, end: string): HTMLCanvasElement {
  const canvas = makeCanvas(width, height)
  const ctx = pen(canvas)
  const paint = kind === 'linear' ? ctx.createLinearGradient(from.x, from.y, to.x, to.y) : ctx.createRadialGradient(from.x, from.y, 0, from.x, from.y, Math.max(1, Math.hypot(to.x - from.x, to.y - from.y)))
  paint.addColorStop(0, start)
  paint.addColorStop(1, end)
  ctx.fillStyle = paint
  ctx.fillRect(0, 0, width, height)
  return canvas
}

export function histogram(canvas: HTMLCanvasElement): number[] {
  const small = makeCanvas(Math.min(300, canvas.width), Math.min(300, canvas.height))
  const ctx = pen(small)
  ctx.drawImage(canvas, 0, 0, small.width, small.height)
  const { data } = ctx.getImageData(0, 0, small.width, small.height)
  const bins = new Array<number>(256).fill(0)
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 20) bins[Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])]++
  return bins
}

/** Black and white points that leave half a percent of pixels at each end. */
export function autoLevels(bins: number[]): { black: number; white: number } {
  const total = bins.reduce((a, b) => a + b, 0)
  const edge = (from: number, step: number) => { let sum = 0; for (let i = from; i >= 0 && i < 256; i += step) { sum += bins[i]; if (sum > total * 0.005) return i } return from }
  const [black, white] = [edge(0, 1), edge(255, -1)]
  return white - black > 20 ? { black, white } : { black: 0, white: 255 }
}
