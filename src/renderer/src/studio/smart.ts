import type { RawLook, RawPhoto } from '@shared/types'
import { api } from '../api'
import { copyCanvas, makeCanvas, pen, type Point } from './engine'

export const RAW_TYPES = ['arw', 'cr2', 'cr3', 'crw', 'dng', 'nef', 'nrw', 'orf', 'raf', 'rw2', 'pef', 'srw', 'raw', 'rwl', 'iiq', '3fr', 'erf', 'kdc', 'mrw', 'x3f']
export const isRaw = (name: string) => RAW_TYPES.includes(name.split('.').pop()!.toLowerCase())
export const RAW_LOOK: RawLook = { bright: 1, whiteBalance: 'camera', highlights: true, denoise: 0 }

export function rawToCanvas({ width, height, data }: RawPhoto): HTMLCanvasElement {
  const canvas = makeCanvas(width, height)
  const image = pen(canvas).createImageData(width, height)
  for (let i = 0, o = 0; i < width * height * 3; i += 3, o += 4) { image.data[o] = data[i]; image.data[o + 1] = data[i + 1]; image.data[o + 2] = data[i + 2]; image.data[o + 3] = 255 }
  pen(canvas).putImageData(image, 0, 0)
  const shrink = Math.min(1, 6000 / Math.max(width, height))
  if (shrink === 1) return canvas
  const small = makeCanvas(width * shrink, height * shrink)
  pen(small).imageSmoothingQuality = 'high'
  pen(small).drawImage(canvas, 0, 0, small.width, small.height)
  return small
}

/** What stands out in the picture, as a selection the same size as it. */
export async function subjectOf(picture: HTMLCanvasElement, quality: 'fast' | 'best'): Promise<HTMLCanvasElement> {
  const n = quality === 'fast' ? 320 : 1024
  const square = makeCanvas(n, n)
  const ctx = pen(square)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(picture, 0, 0, n, n)
  const { data } = ctx.getImageData(0, 0, n, n)
  const found = await api.findSubject(quality, new Uint8Array(data.buffer))
  const image = ctx.createImageData(n, n)
  // Nearly in is in and nearly out is out, which leaves a cleaner edge.
  for (let i = 0; i < found.length; i++) image.data[i * 4 + 3] = Math.max(0, Math.min(255, (found[i] - 20) * 1.2))
  ctx.putImageData(image, 0, 0)
  const out = makeCanvas(picture.width, picture.height)
  const o = pen(out)
  o.imageSmoothingQuality = 'high'
  o.drawImage(square, 0, 0, out.width, out.height)
  // Nothing can be selected where the layer is already empty.
  o.globalCompositeOperation = 'destination-in'
  o.drawImage(picture, 0, 0)
  return out
}

/** Paints over the selected part with texture from around it. */
export async function fillFromAround(picture: HTMLCanvasElement, selection: HTMLCanvasElement): Promise<HTMLCanvasElement> {
  const marks = pen(selection).getImageData(0, 0, selection.width, selection.height)
  const { width: W, height: H } = marks
  let [x0, y0, x1, y1] = [W, H, -1, -1]
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (marks.data[(y * W + x) * 4 + 3] > 20) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  if (x1 < 0) return picture
  const room = Math.max(60, Math.max(x1 - x0, y1 - y0) * 0.9)
  const [ax, ay] = [Math.max(0, Math.floor(x0 - room)), Math.max(0, Math.floor(y0 - room))]
  const [aw, ah] = [Math.min(W, Math.ceil(x1 + room)) - ax, Math.min(H, Math.ceil(y1 + room)) - ay]
  // Big areas are worked out smaller, so this takes seconds instead of minutes.
  const s = Math.min(1, 1400 / Math.max(aw, ah))
  const part = (source: HTMLCanvasElement) => { const c = makeCanvas(aw * s, ah * s); pen(c).imageSmoothingQuality = 'high'; pen(c).drawImage(source, ax, ay, aw, ah, 0, 0, c.width, c.height); return c }
  const small = part(picture)
  const { width: w, height: h } = small
  const wide = makeCanvas(w, h)
  const grow = part(selection)
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; pen(wide).drawImage(grow, Math.cos(a) * 3, Math.sin(a) * 3) }
  pen(wide).drawImage(grow, 0, 0)
  const mask = pen(wide).getImageData(0, 0, w, h).data
  const hole = new Uint8Array(w * h).map((_, i) => mask[i * 4 + 3])
  const filled = await api.fillHole(w, h, new Uint8Array(pen(small).getImageData(0, 0, w, h).data.buffer), hole)
  pen(small).putImageData(new ImageData(new Uint8ClampedArray(filled), w, h), 0, 0)
  // Only the selected part changes, with a soft seam.
  const patch = makeCanvas(aw, ah)
  const p = pen(patch)
  p.filter = `blur(${1.2 / s}px)`
  p.drawImage(wide, 0, 0, aw, ah)
  p.filter = 'none'
  p.globalCompositeOperation = 'source-in'
  p.imageSmoothingQuality = 'high'
  p.drawImage(small, 0, 0, aw, ah)
  const out = copyCanvas(picture)
  pen(out).drawImage(patch, ax, ay)
  return out
}

/** A point on a pen path. The handles bend the line going in and coming out; both sit on the point for a sharp corner. */
export interface Anchor { x: number; y: number; in: Point; out: Point }
export const corner = (p: Point): Anchor => ({ ...p, in: { ...p }, out: { ...p } })
export function pathData(anchors: Anchor[], closed: boolean): string {
  if (!anchors.length) return ''
  const list = closed ? [...anchors.slice(1), anchors[0]] : anchors.slice(1)
  let from = anchors[0]
  return `M${from.x} ${from.y}${list.map((a) => { const c = `C${from.out.x} ${from.out.y} ${a.in.x} ${a.in.y} ${a.x} ${a.y}`; from = a; return c }).join('')}${closed ? 'Z' : ''}`
}
