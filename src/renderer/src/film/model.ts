import type { Cue, SoundPiece } from '@shared/types'
import type { Adjust } from '../studio/engine'

// A project is plain data. Every change makes a new one, which is what undo keeps.

export type ClipKind = 'video' | 'audio' | 'image' | 'text' | 'shape' | 'adjust'
export type Prop = 'x' | 'y' | 'scale' | 'rotation' | 'opacity'
export interface Key { t: number; v: number; /** Moves on at an even pace, as followed motion does, and doesn't ease. */ line?: boolean }
/** One of several cameras that filmed the same thing. `at` is its time when the first one's clock reads 0. */
export interface Cam { mediaId: string; name: string; at: number }

export type AnimName = 'fade' | 'pop' | 'up' | 'down' | 'left' | 'right' | 'zoom' | 'spin' | 'blur' | 'type'
export type LoopName = 'pulse' | 'float' | 'wiggle' | 'flicker'
export type TransitionName = 'dissolve' | 'black' | 'white' | 'push-left' | 'push-right' | 'push-up' | 'cover' | 'wipe' | 'wipe-down' | 'circle' | 'zoom' | 'blur' | 'spin' | 'glitch'

export interface TextStyle {
  text: string
  font: string
  size: number
  color: string
  bold: boolean
  italic: boolean
  align: 'left' | 'center' | 'right'
  spacing: number
  lineHeight: number
  outline: number
  outlineColor: string
  shadow: number
  box: number
  boxColor: string
  caps: boolean
}

export interface Clip {
  id: string
  track: string
  kind: ClipKind
  mediaId?: string
  name: string
  start: number
  duration: number
  /** Seconds into the source file. */
  in: number
  speed: number
  volume: number
  muted: boolean
  fadeIn: number
  fadeOut: number
  /** Center of the clip, as a share of the picture: 0 is the middle, 0.5 an edge. */
  x: number
  y: number
  scale: number
  rotation: number
  opacity: number
  flipX: boolean
  flipY: boolean
  crop: { l: number; t: number; r: number; b: number }
  fit: 'fit' | 'fill'
  /** 0..100: square corners to a full circle. */
  corner: number
  border: number
  borderColor: string
  blend: GlobalCompositeOperation
  adjust: Adjust
  vignette: number
  chroma: { color: string; tolerance: number; soft: number } | null
  animIn: { type: AnimName; duration: number } | null
  animOut: { type: AnimName; duration: number } | null
  loop: LoopName | null
  /** How this clip takes over from the one that touches it on the same track. */
  transition: { type: TransitionName; duration: number } | null
  keys: Partial<Record<Prop, Key[]>>
  cams?: Cam[]
  /** Made from speech, so making captions again replaces it. */
  auto?: boolean
  text?: TextStyle
  shape?: { type: 'rect' | 'ellipse' | 'arrow' | 'star' | 'heart' | 'blur' | 'pixels'; color: string; w: number; h: number }
}

export interface Track { id: string; kind: 'visual' | 'audio'; muted: boolean; hidden: boolean; locked: boolean; volume: number }

export interface Film {
  width: number
  height: number
  fps: number
  background: { type: 'color' | 'blur'; color: string }
  /** Bottom picture layer first; sound tracks follow. */
  tracks: Track[]
  clips: Clip[]
  markers: number[]
}

export const NO_ADJUST: Adjust = { brightness: 100, contrast: 100, saturation: 100, hue: 0, warmth: 0, blur: 0, grayscale: 0 }
const uid = () => crypto.randomUUID()
export const newTrack = (kind: Track['kind']): Track => ({ id: uid(), kind, muted: false, hidden: false, locked: false, volume: 1 })

export const newFilm = (width = 1920, height = 1080, fps = 30): Film => ({
  width, height, fps, background: { type: 'color', color: '#000000' }, tracks: [newTrack('visual'), newTrack('audio')], clips: [], markers: []
})

export const TEXT: TextStyle = {
  text: 'Your text', font: 'Arial', size: 90, color: '#ffffff', bold: true, italic: false, align: 'center', spacing: 0, lineHeight: 1.15,
  outline: 0, outlineColor: '#000000', shadow: 30, box: 0, boxColor: '#000000', caps: false
}

export const newClip = (kind: ClipKind, track: string, start: number, duration: number, extra: Partial<Clip> = {}): Clip => ({
  id: uid(), track, kind, name: '', start, duration, in: 0, speed: 1, volume: 1, muted: false, fadeIn: 0, fadeOut: 0, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1,
  flipX: false, flipY: false, crop: { l: 0, t: 0, r: 0, b: 0 }, fit: 'fit', corner: 0, border: 0, borderColor: '#ffffff', blend: 'source-over', adjust: NO_ADJUST, vignette: 0, chroma: null,
  animIn: null, animOut: null, loop: null, transition: null, keys: {}, ...extra
})

export const endOf = (c: Pick<Clip, 'start' | 'duration'>) => c.start + c.duration
export const lengthOf = (film: Film) => film.clips.reduce((max, c) => Math.max(max, endOf(c)), 0)
export const trackKind = (kind: ClipKind): Track['kind'] => (kind === 'audio' ? 'audio' : 'visual')
/** Clips whose length is limited by a file. */
export const isTimed = (c: Clip) => c.kind === 'video' || c.kind === 'audio'
const TOUCH = 0.021
export const MIN = 0.04

const onTrack = (film: Film, track: string) => film.clips.filter((c) => c.track === track).sort((a, b) => a.start - b.start)
/** The clip that `clip`'s transition comes from. */
export const beforeClip = (film: Film, clip: Clip) => film.clips.find((c) => c.track === clip.track && c.id !== clip.id && Math.abs(endOf(c) - clip.start) < TOUCH)
export const afterClip = (film: Film, clip: Clip) => film.clips.find((c) => c.track === clip.track && c.id !== clip.id && Math.abs(c.start - endOf(clip)) < TOUCH)

/** Seconds a clip stays on screen past its end while the next one takes over. */
export function tailOf(film: Film, clip: Clip): number {
  const next = afterClip(film, clip)
  return next?.transition ? Math.min(next.transition.duration, next.duration) : 0
}
export const transitionOf = (film: Film, clip: Clip) =>
  clip.transition && beforeClip(film, clip) ? { ...clip.transition, duration: Math.min(clip.transition.duration, clip.duration) } : null

// ---------------------------------------------------------------- changes

const overlaps = (a: Pick<Clip, 'start' | 'duration'>, b: Pick<Clip, 'start' | 'duration'>) => a.start < endOf(b) - 0.001 && b.start < endOf(a) - 0.001
const change = (film: Film, ids: Set<string>, how: (c: Clip) => Clip): Film => ({ ...film, clips: film.clips.map((c) => (ids.has(c.id) ? how(c) : c)) })
export const patchClip = (film: Film, id: string, patch: Partial<Clip>): Film => change(film, new Set([id]), (c) => ({ ...c, ...patch }))

/** Puts clips where they fit. One that would cover another goes to a free track, or a new one. */
export function settle(film: Film, ids: string[]): Film {
  let next = film
  for (const id of ids) {
    const clip = next.clips.find((c) => c.id === id)!
    const kind = trackKind(clip.kind)
    const free = (track: string) => !next.clips.some((c) => c.id !== id && c.track === track && overlaps(c, clip))
    const own = next.tracks.find((t) => t.id === clip.track && t.kind === kind && !t.locked)
    if (own && free(own.id)) continue
    const same = next.tracks.filter((t) => t.kind === kind)
    const from = own ? same.indexOf(own) : -1
    const other = same.slice(from + 1).find((t) => !t.locked && free(t.id))
    if (other) next = patchClip(next, id, { track: other.id })
    else {
      const track = newTrack(kind)
      const last = next.tracks.map((t) => t.kind).lastIndexOf(kind)
      const tracks = [...next.tracks]
      tracks.splice(last + 1, 0, track)
      next = patchClip({ ...next, tracks }, id, { track: track.id })
    }
  }
  return next
}

export const addClips = (film: Film, clips: Clip[]): Film => settle({ ...film, clips: [...film.clips, ...clips] }, clips.map((c) => c.id))

/** Drops picture and sound tracks that ended up empty, keeping one of each. */
export function tidyTracks(film: Film): Film {
  const used = new Set(film.clips.map((c) => c.track))
  const keep = (kind: Track['kind']) => film.tracks.find((t) => t.kind === kind && used.has(t.id)) ?? film.tracks.find((t) => t.kind === kind)
  const spare = [keep('visual')?.id, keep('audio')?.id]
  const tracks = film.tracks.filter((t) => used.has(t.id) || spare.includes(t.id))
  return tracks.length === film.tracks.length ? film : { ...film, tracks }
}

const shiftKeys = (keys: Clip['keys'], by: number): Clip['keys'] =>
  Object.fromEntries(Object.entries(keys).map(([prop, list]) => [prop, list!.map((k) => ({ ...k, t: k.t + by }))]))

export function split(film: Film, ids: string[], at: number): { film: Film; made: string[] } {
  const made: string[] = []
  const clips = film.clips.flatMap((c) => {
    const cut = at - c.start
    if (!ids.includes(c.id) || cut < MIN || cut > c.duration - MIN) return [c]
    const right: Clip = { ...c, id: uid(), start: at, duration: c.duration - cut, in: isTimed(c) ? c.in + cut * c.speed : c.in, transition: null, animIn: null, fadeIn: 0, keys: shiftKeys(c.keys, -cut) }
    made.push(right.id)
    return [{ ...c, duration: cut, animOut: null, fadeOut: 0 }, right]
  })
  return { film: { ...film, clips }, made }
}

/** Shows another camera for a clip's whole length, at the same moment. Leaves it alone when that camera has nothing there. */
export function switchCam(film: Film, id: string, index: number, media: Map<string, { duration: number }>, partly = false): Film {
  const clip = film.clips.find((c) => c.id === id)
  const cam = clip?.cams?.[index]
  const now = clip?.cams?.find((c) => c.mediaId === clip.mediaId)
  if (!clip || !cam || !now) return film
  const from = clip.in + cam.at - now.at
  const length = media.get(cam.mediaId)?.duration ?? 0
  const slack = 1 / film.fps
  if (from >= -slack && from + clip.duration * clip.speed <= length + slack) return patchClip(film, id, { mediaId: cam.mediaId, name: cam.name, in: Math.max(0, from) })
  // The camera covers only some of this piece: use it there and keep the old one for the rest.
  const a = clip.start + Math.max(0, -from / clip.speed)
  const b = Math.min(endOf(clip), clip.start + (length - from) / clip.speed)
  if (b - a < 0.1) return film
  if (!partly && a > clip.start + slack) return film
  const first = split(film, [id], a)
  const target = first.made[0] ?? id
  const second = split(first.film, [target], b)
  return patchClip(second.film, target, { mediaId: cam.mediaId, name: cam.name, in: Math.max(0, from + (a - clip.start) * clip.speed) })
}

export function remove(film: Film, ids: string[], closeGap: boolean): Film {
  const gone = film.clips.filter((c) => ids.includes(c.id))
  let clips = film.clips.filter((c) => !ids.includes(c.id))
  if (closeGap) {
    clips = clips.map((c) => {
      const back = gone.filter((g) => g.track === c.track && g.start < c.start).reduce((sum, g) => sum + g.duration, 0)
      return back ? { ...c, start: Math.max(0, c.start - back) } : c
    })
  }
  return tidyTracks({ ...film, clips })
}

/** Pushes everything after `id` on its track along by `by`. */
const pushAfter = (film: Film, id: string, from: number, by: number): Film => {
  const clip = film.clips.find((c) => c.id === id)!
  return { ...film, clips: film.clips.map((c) => (c.track === clip.track && c.id !== id && c.start >= from - TOUCH ? { ...c, start: Math.max(0, c.start + by) } : c)) }
}

export function trim(film: Film, id: string, edge: 'start' | 'end', to: number, mediaLength: number, ripple: boolean): Film {
  const clip = film.clips.find((c) => c.id === id)
  if (!clip) return film
  const row = onTrack(film, clip.track)
  const i = row.indexOf(clip)
  const timed = isTimed(clip)
  if (edge === 'end') {
    const file = timed ? clip.start + (mediaLength - clip.in) / clip.speed : Infinity
    const wall = ripple ? Infinity : (row[i + 1]?.start ?? Infinity)
    const end = Math.max(clip.start + MIN, Math.min(to, file, wall))
    const by = end - endOf(clip)
    const next = patchClip(film, id, { duration: end - clip.start })
    return ripple ? pushAfter(next, id, endOf(clip), by) : next
  }
  const file = timed ? clip.start - clip.in / clip.speed : -Infinity
  const wall = ripple ? -Infinity : i > 0 ? endOf(row[i - 1]) : 0
  const start = Math.min(endOf(clip) - MIN, Math.max(to, file, wall, ripple ? -Infinity : 0))
  const by = start - clip.start
  const patch: Partial<Clip> = { duration: clip.duration - by, in: timed ? Math.max(0, clip.in + by * clip.speed) : clip.in, keys: shiftKeys(clip.keys, -by) }
  // With ripple on, the clip stays put and everything after it closes up.
  return ripple ? pushAfter(patchClip(film, id, patch), id, endOf(clip), -by) : patchClip(film, id, { ...patch, start })
}

export function setSpeed(film: Film, id: string, speed: number): Film {
  const clip = film.clips.find((c) => c.id === id)
  if (!clip) return film
  const ratio = clip.speed / speed
  const duration = Math.max(MIN, clip.duration * ratio)
  const keys = Object.fromEntries(Object.entries(clip.keys).map(([p, list]) => [p, list!.map((k) => ({ ...k, t: k.t * ratio }))]))
  const next = patchClip(film, id, { speed, duration, keys })
  const following = onTrack(film, clip.track)[onTrack(film, clip.track).indexOf(clip) + 1]
  // Later clips move over when the longer clip would reach them, and stay joined if they were.
  const by = following ? Math.max(clip.start + duration - following.start, afterClip(film, clip) ? duration - clip.duration : 0) : 0
  const joined = following && afterClip(film, clip) ? duration - clip.duration : by
  return joined ? pushAfter(next, id, endOf(clip), joined) : next
}

export function closeGaps(film: Film, track: string): Film {
  let at = 0
  const moved = new Map(onTrack(film, track).map((c) => { const start = at; at += c.duration; return [c.id, start] }))
  return { ...film, clips: film.clips.map((c) => (moved.has(c.id) ? { ...c, start: moved.get(c.id)! } : c)) }
}

export function snapTo(film: Film, time: number, ignore: Set<string>, within: number, extra: number[] = []): number | null {
  let best: number | null = null
  for (const point of [0, ...extra, ...film.markers, ...film.clips.filter((c) => !ignore.has(c.id)).flatMap((c) => [c.start, endOf(c)])]) {
    if (Math.abs(point - time) <= within && (best === null || Math.abs(point - time) < Math.abs(best - time))) best = point
  }
  return best
}

export const fromCues = (film: Film, cues: Cue[], at: number, style: Partial<TextStyle> = {}): Film => {
  const track = newTrack('visual')
  const last = film.tracks.map((t) => t.kind).lastIndexOf('visual')
  const tracks = [...film.tracks]
  tracks.splice(last + 1, 0, track)
  const clips = cues.map((cue, i) => {
    const end = Math.min(cue.end, cues[i + 1]?.start ?? Infinity)
    return newClip('text', track.id, at + cue.start, Math.max(0.1, end - cue.start), { name: 'Caption', y: 0.36, text: { ...TEXT, size: 54, box: 55, shadow: 0, ...style, text: cue.text } })
  })
  return { ...film, tracks, clips: [...film.clips, ...clips] }
}

// ---------------------------------------------------------------- values over time

const ease = (p: number) => (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2)

export function valueAt(clip: Clip, prop: Prop, local: number): number {
  const keys = clip.keys[prop]
  if (!keys?.length) return clip[prop]
  if (local <= keys[0].t) return keys[0].v
  const i = keys.findIndex((k) => k.t > local)
  if (i < 0) return keys.at(-1)!.v
  const [a, b] = [keys[i - 1], keys[i]]
  const p = (local - a.t) / (b.t - a.t)
  return a.v + (b.v - a.v) * (a.line ? p : ease(p))
}

/** Sets a value now: on the keyframe here if the property moves, else for the whole clip. */
export function setValue(clip: Clip, prop: Prop, local: number, v: number): Clip {
  const keys = clip.keys[prop]
  if (!keys?.length) return { ...clip, [prop]: v }
  return { ...clip, keys: { ...clip.keys, [prop]: withKey(keys, local, v) } }
}
export const withKey = (keys: Key[], t: number, v: number): Key[] => [...keys.filter((k) => Math.abs(k.t - t) > 0.03), { t, v }].sort((a, b) => a.t - b.t)

export function toggleKey(clip: Clip, prop: Prop, local: number): Clip {
  const keys = clip.keys[prop] ?? []
  const here = keys.find((k) => Math.abs(k.t - local) <= 0.03)
  const next = here ? keys.filter((k) => k !== here) : withKey(keys, local, valueAt(clip, prop, local))
  const all = { ...clip.keys }
  if (next.length) all[prop] = next
  else delete all[prop]
  return { ...clip, keys: all, ...(next.length ? {} : { [prop]: here!.v }) }
}

/** Every sound in the film. The preview and the export both follow this list. */
export function soundsOf(film: Film, hasAudio: (mediaId: string) => boolean): SoundPiece[] {
  return film.clips.flatMap((c) => {
    const track = film.tracks.find((t) => t.id === c.track)
    if (!isTimed(c) || c.muted || !track || track.muted || !c.mediaId || !hasAudio(c.mediaId)) return []
    const gain = c.volume * track.volume
    if (gain <= 0) return []
    const tail = tailOf(film, c)
    const into = transitionOf(film, c)
    const duration = c.duration + tail
    return [{
      id: c.id, mediaId: c.mediaId, in: c.in, start: c.start, duration, speed: c.speed, gain,
      fadeIn: Math.min(duration, Math.max(c.fadeIn, into?.duration ?? 0)), fadeOut: Math.min(duration, tail + c.fadeOut)
    }]
  })
}

export function gainAt(s: SoundPiece, time: number): number {
  const t = time - s.start
  if (t < 0 || t > s.duration) return 0
  const up = s.fadeIn > 0 ? Math.min(1, t / s.fadeIn) : 1
  const down = s.fadeOut > 0 ? Math.min(1, (s.duration - t) / s.fadeOut) : 1
  return s.gain * up * down
}
