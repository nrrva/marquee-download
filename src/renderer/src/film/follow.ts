import type { FilmMedia } from '@shared/types'
import { naturalSize } from './compose'
import { FrameReader } from './exporter'
import { valueAt, type Clip, type Film, type Key } from './model'

/** Where the followed thing is: seconds into the file, place as a share of its picture, and size next to the first look. */
export interface Spot { m: number; u: number; v: number; s: number }
export interface Path { clip: string; name: string; /** What was marked, as shares of the file's picture. */ w: number; h: number; spots: Spot[] }

const turn = (x: number, y: number, deg: number) => { const a = (deg * Math.PI) / 180; return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)] }

/** From a place in the clip's file to a place on the film's picture, in film pixels from the top left. */
export function toFilm(film: Film, clip: Clip, media: FilmMedia, local: number, u: number, v: number): [number, number] {
  const { width, height } = naturalSize(film, clip, media)
  const { l, t, r, b } = clip.crop
  const scale = valueAt(clip, 'scale', local)
  const [x, y] = turn(((u - l) / (1 - l - r) - 0.5) * width * scale * (clip.flipX ? -1 : 1), ((v - t) / (1 - t - b) - 0.5) * height * scale * (clip.flipY ? -1 : 1), valueAt(clip, 'rotation', local))
  return [film.width * (0.5 + valueAt(clip, 'x', local)) + x, film.height * (0.5 + valueAt(clip, 'y', local)) + y]
}
export function toSource(film: Film, clip: Clip, media: FilmMedia, local: number, x: number, y: number): [number, number] {
  const { width, height } = naturalSize(film, clip, media)
  const { l, t, r, b } = clip.crop
  const scale = valueAt(clip, 'scale', local)
  const [dx, dy] = turn(x - film.width * (0.5 + valueAt(clip, 'x', local)), y - film.height * (0.5 + valueAt(clip, 'y', local)), -valueAt(clip, 'rotation', local))
  return [l + (1 - l - r) * (0.5 + ((clip.flipX ? -1 : 1) * dx) / (width * scale)), t + (1 - t - b) * (0.5 + ((clip.flipY ? -1 : 1) * dy) / (height * scale))]
}

// ---------------------------------------------------------------- finding it again in each frame

export interface Gray { data: Uint8Array; width: number; height: number }
interface Look { values: Float32Array; norm: number }
const SIDE = 20

function sample(f: Gray, x: number, y: number): number {
  const cx = Math.max(0, Math.min(f.width - 1.001, x))
  const cy = Math.max(0, Math.min(f.height - 1.001, y))
  const [ix, iy] = [Math.floor(cx), Math.floor(cy)]
  const [fx, fy] = [cx - ix, cy - iy]
  const i = iy * f.width + ix
  const d = f.data
  return (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + f.width] * (1 - fx) + d[i + f.width + 1] * fx) * fy
}
const scratch = new Float32Array(SIDE * SIDE)
/** Reads the box around a spot as a small grid with its overall brightness taken out. */
function look(f: Gray, x: number, y: number, w: number, h: number, out: Float32Array = scratch): Look {
  let mean = 0
  for (let j = 0, k = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++, k++) mean += out[k] = sample(f, x + ((i + 0.5) / SIDE - 0.5) * w, y + ((j + 0.5) / SIDE - 0.5) * h)
  mean /= out.length
  let sum = 0
  for (let k = 0; k < out.length; k++) { out[k] -= mean; sum += out[k] * out[k] }
  return { values: out, norm: Math.sqrt(sum) }
}
function alike(a: Look, b: Look): number {
  if (a.norm < 1 || b.norm < 1) return 0
  let sum = 0
  for (let k = 0; k < a.values.length; k++) sum += a.values[k] * b.values[k]
  return sum / (a.norm * b.norm)
}

export class Tracker {
  private first: Look
  private recent: Look
  private speed = [0, 0]
  /** Frames in a row where it couldn't be found. */
  lost = 0
  s = 1

  constructor(frame: Gray, public x: number, public y: number, private w: number, private h: number) {
    this.first = look(frame, x, y, w, h, new Float32Array(SIDE * SIDE))
    this.recent = { values: this.first.values.slice(), norm: this.first.norm }
  }
  get plain(): boolean { return this.first.norm / SIDE < 3 }

  private score(f: Gray, x: number, y: number, s: number): number {
    const here = look(f, x, y, this.w * s, this.h * s)
    return Math.max(alike(this.first, here) + 0.02, alike(this.recent, here))
  }

  next(f: Gray): boolean {
    const reach = Math.max(8, f.width * (this.lost ? 0.12 : 0.05))
    const [px, py] = [this.x + this.speed[0], this.y + this.speed[1]]
    // A rough pass over everywhere it could have gone, then a closer one round the best places.
    const step = Math.max(1, Math.min(this.w, this.h) * this.s / 12)
    const near: { at: [number, number]; score: number }[] = []
    for (let dy = -reach; dy <= reach; dy += step) for (let dx = -reach; dx <= reach; dx += step) {
      const score = this.score(f, px + dx, py + dy, this.s) - (0.06 * Math.hypot(dx, dy)) / reach
      if (near.length < 4 || score > near[3].score) { near.push({ at: [px + dx, py + dy], score }); near.sort((a, b) => b.score - a.score); near.length = Math.min(4, near.length) }
    }
    let best = { x: px, y: py, s: this.s, score: -1 }
    for (const { at } of near) {
      let [x, y, s] = [at[0], at[1], this.s]
      let score = this.score(f, x, y, s)
      for (let d = step / 2, ds = 0.03; d > 0.06; d /= 2, ds /= 1.7) for (let moved = true, n = 0; moved && n < 6; n++) {
        moved = false
        for (const [mx, my, ms] of [[d, 0, 1], [-d, 0, 1], [0, d, 1], [0, -d, 1], [0, 0, 1 + ds], [0, 0, 1 - ds]]) {
          const now = this.score(f, x + mx, y + my, s * ms)
          if (now > score + 0.0005) { x += mx; y += my; s *= ms; score = now; moved = true }
        }
      }
      if (score > best.score) best = { x, y, s, score }
    }
    if (best.score < 0.55 || best.x < 0 || best.y < 0 || best.x > f.width || best.y > f.height) {
      this.lost++
      this.speed = [0, 0]
      return false
    }
    this.speed = this.lost ? [0, 0] : [(best.x - this.x) * 0.7, (best.y - this.y) * 0.7]
    this.lost = 0
    this.x = best.x
    this.y = best.y
    this.s = Math.max(0.2, Math.min(5, best.s))
    // Things turn and change light, so what it looks like now is learned, but only while it's a good match.
    if (best.score < 0.93 && best.score > 0.7) this.recent = look(f, this.x, this.y, this.w * this.s, this.h * this.s, new Float32Array(SIDE * SIDE))
    return true
  }
}

const BACK = 60
const AHEAD = 180

/** Follows what's inside the box through the clip, forward and backward from the frame it was marked on. */
export async function follow(film: Film, clip: Clip, media: FilmMedia, at: number, box: { u: number; v: number; w: number; h: number }, onProgress: (share: number) => void): Promise<{ path: Path; part: boolean }> {
  const longest = Math.max(box.w * media.width, box.h * media.height)
  const width = Math.round(Math.max(200, Math.min(640, media.width, (media.width * 40) / longest)) / 2) * 2
  const height = Math.max(2, Math.round((width * media.height) / media.width / 2) * 2)
  const fps = Math.min(30, film.fps)
  const from = Math.max(0, at - BACK)
  const to = Math.min(clip.duration, at + AHEAD)
  const total = Math.max(1, Math.floor((to - from) * fps))
  const query = new URLSearchParams({ w: String(width), h: String(height), fps: String(fps), speed: String(clip.speed), in: String(clip.in + from * clip.speed), dur: String(to - from) })
  const reader = new FrameReader(`${media.url.replace('/film/', '/frames/')}?${query}`, width, height)
  const start = Math.min(total - 1, Math.round((at - from) * fps))
  const before: Gray[] = []
  const found = new Map<number, Spot>()
  const note = (i: number, t: { x: number; y: number; s: number }) => found.set(i, { m: clip.in + (from + i / fps) * clip.speed, u: t.x / width, v: t.y / height, s: t.s })
  const size = [box.w * width, box.h * height] as const
  let tracker: Tracker | null = null
  try {
    for (let i = 0; i < total; i++) {
      const pixels = await reader.next()
      if (!pixels) break
      const data = new Uint8Array(width * height)
      for (let p = 0, q = 0; p < data.length; p++, q += 4) data[p] = (pixels[q] * 77 + pixels[q + 1] * 150 + pixels[q + 2] * 29) >> 8
      const frame = { data, width, height }
      if (i < start) before.push(frame)
      else if (i === start) {
        const mark = { x: box.u * width, y: box.v * height, s: 1 }
        tracker = new Tracker(frame, mark.x, mark.y, ...size)
        if (tracker.plain) throw new Error('There’s nothing to hold on to there. Draw the box around something with edges or detail.')
        note(i, mark)
        const back = new Tracker(frame, mark.x, mark.y, ...size)
        for (let j = before.length - 1; j >= 0 && back.lost < fps; j--) {
          if (back.next(before[j])) note(j, back)
          if (j % 12 === 0) await new Promise((r) => setTimeout(r))
        }
        before.length = 0
      } else {
        if (tracker!.next(frame)) note(i, tracker!)
        if (tracker!.lost >= fps * 1.5) break
      }
      if (i % 8 === 0) { onProgress(i / total); await new Promise((r) => setTimeout(r)) }
    }
  } finally {
    reader.close()
  }
  const spots = [...found].sort((a, b) => a[0] - b[0]).map(([, s]) => s)
  if (spots.length < 2) throw new Error('Couldn’t follow that. Try a bigger box around something that stands out.')
  const covered = (spots.at(-1)!.m - spots[0].m) / clip.speed
  return { path: { clip: clip.id, name: clip.name, w: box.w, h: box.h, spots }, part: covered < clip.duration - 0.5 }
}

// ---------------------------------------------------------------- making a clip go along

/** Keeps only the keyframes needed to stay within `slack` of every value. */
export function thin(keys: Key[], slack: number): Key[] {
  const keep = new Set([0, keys.length - 1])
  const work: [number, number][] = [[0, keys.length - 1]]
  while (work.length) {
    const [a, b] = work.pop()!
    let [far, at] = [slack, -1]
    for (let i = a + 1; i < b; i++) {
      const off = Math.abs(keys[i].v - (keys[a].v + ((keys[b].v - keys[a].v) * (keys[i].t - keys[a].t)) / (keys[b].t - keys[a].t)))
      if (off > far) { far = off; at = i }
    }
    if (at > 0) { keep.add(at); work.push([a, at], [at, b]) }
  }
  return keys.filter((_, i) => keep.has(i)).map((k) => ({ ...k, line: true }))
}

/** `rider` keeps its place beside the followed thing as it is at `time`, or sits right on it. */
export function ride(film: Film, clip: Clip, media: FilmMedia, path: Path, rider: Clip, time: number, onTop: boolean, grow: boolean): Clip {
  const places = path.spots.flatMap((s) => {
    const local = (s.m - clip.in) / clip.speed
    if (local < -0.02 || local > clip.duration + 0.02) return []
    const [x, y] = toFilm(film, clip, media, local, s.u, s.v)
    return [{ t: clip.start + local, x: x / film.width - 0.5, y: y / film.height - 0.5, s: s.s * valueAt(clip, 'scale', local) }]
  })
  if (places.length < 2) return rider
  const now = places.reduce((a, b) => (Math.abs(b.t - time) < Math.abs(a.t - time) ? b : a))
  const local = Math.max(0, Math.min(rider.duration, time - rider.start))
  const [dx, dy] = onTop ? [0, 0] : [valueAt(rider, 'x', local) - now.x, valueAt(rider, 'y', local) - now.y]
  const scale = valueAt(rider, 'scale', local)
  // One keyframe either side of the clip keeps its first and last frames right.
  const first = places.findLastIndex((p) => p.t <= rider.start)
  const last = places.findIndex((p) => p.t >= rider.start + rider.duration)
  const used = places.slice(Math.max(0, first), last < 0 ? undefined : last + 1)
  if (used.length < 2) return rider
  const keys = (how: (p: (typeof used)[number]) => number, slack: number) => thin(used.map((p) => ({ t: p.t - rider.start, v: how(p) })), slack)
  const by = (p: { s: number }) => (grow ? p.s / now.s : 1)
  return { ...rider, keys: { ...rider.keys, x: keys((p) => p.x + dx * by(p), 0.0008), y: keys((p) => p.y + dy * by(p), 0.0008), ...(grow ? { scale: keys((p) => scale * by(p), scale * 0.01) } : {}) } }
}

/** Where the followed thing is at `time` as shares from the middle, and its box in film pixels. */
export function placeAt(film: Film, clip: Clip, media: FilmMedia, path: Path, time: number): { x: number; y: number; w: number; h: number } {
  const local = time - clip.start
  const m = clip.in + local * clip.speed
  const spot = path.spots.reduce((a, b) => (Math.abs(b.m - m) < Math.abs(a.m - m) ? b : a))
  const [x, y] = toFilm(film, clip, media, local, spot.u, spot.v)
  const { width, height } = naturalSize(film, clip, media)
  const by = valueAt(clip, 'scale', local) * spot.s
  return { x: x / film.width - 0.5, y: y / film.height - 0.5, w: ((path.w * width) / (1 - clip.crop.l - clip.crop.r)) * by, h: ((path.h * height) / (1 - clip.crop.t - clip.crop.b)) * by }
}
