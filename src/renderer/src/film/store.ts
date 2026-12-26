import { create } from 'zustand'
import type { FilmMedia } from '@shared/types'
import { api } from '../api'
import { fail, notify } from '../state/data'
import { addClips, beforeClip, endOf, isTimed, lengthOf, newClip, newFilm, patchClip, remove, settle, split, tidyTracks, trackKind, type Clip, type Film } from './model'
import type { Path } from './follow'
import type { FilmPlayer } from './player'

interface State {
  film: Film
  past: Film[]
  future: Film[]
  /** The film as it was before the drag in progress. */
  before: Film | null
  selected: string[]
  media: Map<string, FilmMedia>
  /** Files added to the project, whether or not they're on the timeline. */
  bin: string[]
  time: number
  playing: boolean
  /** Timeline pixels per second. */
  zoom: number
  snap: boolean
  ripple: boolean
  saved: boolean
  /** A task that's making a new file, such as reversing. */
  working: string | null
  /** The clip on which something to follow is being picked. */
  picking: string | null
  path: Path | null
}

const blank = (): State => ({
  film: newFilm(), past: [], future: [], before: null, selected: [], media: new Map(), bin: [], time: 0, playing: false, zoom: 60, snap: true, ripple: false, saved: true, working: null, picking: null, path: null
})
export const useFilm = create<State>(blank)
export const st = useFilm.getState
const set = useFilm.setState
export const live: { player: FilmPlayer | null } = { player: null }

export const resetFilm = (film: Film, bin: string[], media: FilmMedia[]) => set({ ...blank(), film, bin, media: new Map(media.map((m) => [m.id, m])) })
export const putMedia = (list: FilmMedia[]) => set((s) => { const media = new Map(s.media); list.forEach((m) => media.set(m.id, m)); return { media } })
export const mediaLength = (clip: Clip) => (clip.mediaId && isTimed(clip) ? (st().media.get(clip.mediaId)?.duration ?? Infinity) : Infinity)

/** Shows a change without recording it, for use while dragging. */
export const preview = (film: Film) => set((s) => ({ film, before: s.before ?? s.film }))
/** Records everything since the last recorded state as one undo step. */
export function commit(film: Film = st().film): void {
  const from = st().before ?? st().film
  set({ film, before: null })
  if (film !== from) set((s) => ({ past: [...s.past.slice(-99), from], future: [], saved: false }))
}
export const edit = (how: (film: Film) => Film) => commit(how(st().film))
export const undo = () => set((s) => (s.past.length ? { film: s.past.at(-1)!, past: s.past.slice(0, -1), future: [s.film, ...s.future], saved: false, before: null } : s))
export const redo = () => set((s) => (s.future.length ? { film: s.future[0], future: s.future.slice(1), past: [...s.past, s.film], saved: false, before: null } : s))

export const chosen = () => st().film.clips.filter((c) => st().selected.includes(c.id))
export const select = (ids: string[]) => set({ selected: ids })
export const patch = (id: string, change: Partial<Clip>, record = true) => (record ? commit : preview)(patchClip(st().film, id, change))
export const change = (id: string, how: (c: Clip) => Clip, record = true) => { const f = st().film; (record ? commit : preview)({ ...f, clips: f.clips.map((c) => (c.id === id ? how(c) : c)) }) }
export const seek = (time: number) => live.player?.seek(Math.max(0, time))

// ---------------------------------------------------------------- commands

export async function importFiles(paths: string[] | null): Promise<FilmMedia[]> {
  const list = await api.importFilmMedia(paths)
  addToBin(list)
  return list
}
export function addToBin(list: FilmMedia[]): void {
  putMedia(list)
  set((s) => ({ bin: [...new Set([...s.bin, ...list.map((m) => m.id)])], saved: false }))
  // Pictures and waveforms finished during the import were announced before the project knew the file.
  void api.getFilmMedia(list.map((m) => m.id)).then((now) => putMedia(now.map((m) => ({ ...m, name: st().media.get(m.id)?.name ?? m.name }))), () => {})
}

export function clipFor(media: FilmMedia, track: string, start: number): Clip {
  return newClip(media.kind, track, start, media.kind === 'image' ? 5 : Math.max(0.1, media.duration), { mediaId: media.id, name: media.name })
}

/** Adds to the timeline: at a given spot, or after the last clip of its kind. */
export function place(list: FilmMedia[], at?: { time: number; track: string }): void {
  const f = st().film
  const first = !f.clips.length
  let film = f
  const made: string[] = []
  let time = at?.time
  for (const media of list) {
    const kind = trackKind(media.kind)
    const track = at && f.tracks.find((t) => t.id === at.track)?.kind === kind ? at.track : film.tracks.find((t) => t.kind === kind && !t.locked)?.id ?? ''
    const start = time ?? film.clips.filter((c) => c.track === track).reduce((m, c) => Math.max(m, endOf(c)), 0)
    const clip = clipFor(media, track, start)
    // The first video decides the picture's shape, as in other editors.
    if (first && !made.length && media.width) {
      const tall = media.height > media.width
      const square = Math.abs(media.width / media.height - 1) < 0.05
      film = { ...film, ...(square ? { width: 1080, height: 1080 } : tall ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 }) }
    }
    film = addClips(film, [clip])
    made.push(clip.id)
    if (time !== undefined) time += clip.duration
  }
  commit(film)
  select(made)
}

export function addAtPlayhead(kind: Clip['kind'], duration: number, extra: Partial<Clip>): void {
  const { film, time } = st()
  const top = film.tracks.filter((t) => t.kind === trackKind(kind)).at(-1)!
  const clip = newClip(kind, top.id, time, duration, extra)
  commit(addClips(film, [clip]))
  select([clip.id])
}

export function splitHere(): void {
  const { film, time, selected } = st()
  const under = film.clips.filter((c) => time > c.start && time < endOf(c) && !film.tracks.find((t) => t.id === c.track)?.locked)
  const ids = under.filter((c) => selected.includes(c.id)).map((c) => c.id)
  const result = split(film, ids.length ? ids : under.map((c) => c.id), time)
  if (!result.made.length) return notify('Move the playhead over a clip to split it')
  commit(result.film)
  select(result.made)
}
export function removeSelected(closeGap = st().ripple): void {
  const { film, selected } = st()
  if (!selected.length) return
  commit(remove(film, selected, closeGap))
  select([])
}
export function duplicateSelected(): void {
  const list = chosen()
  if (!list.length) return
  const [from, to] = [Math.min(...list.map((c) => c.start)), Math.max(...list.map(endOf))]
  const copies = list.map((c) => ({ ...c, id: crypto.randomUUID(), start: c.start + to - from }))
  commit(addClips(st().film, copies))
  select(copies.map((c) => c.id))
}
let clipboard: Clip[] = []
export const copySelected = () => { clipboard = chosen() }
export function paste(): void {
  if (!clipboard.length) return
  const from = Math.min(...clipboard.map((c) => c.start))
  const tracks = st().film.tracks
  const copies = clipboard.map((c) => ({ ...c, id: crypto.randomUUID(), start: st().time + c.start - from, track: tracks.some((t) => t.id === c.track) ? c.track : tracks.find((t) => t.kind === trackKind(c.kind))!.id }))
  commit(addClips(st().film, copies))
  select(copies.map((c) => c.id))
}
/** Copies one clip's look onto the others selected. */
export function pasteLook(): void {
  const from = clipboard[0]
  if (!from) return notify('Copy a clip first')
  const { adjust, vignette, scale, x, y, rotation, opacity, crop, corner, border, borderColor, blend, animIn, animOut, loop, chroma, keys } = from
  edit((f) => ({ ...f, clips: f.clips.map((c) => (st().selected.includes(c.id) ? { ...c, adjust, vignette, scale, x, y, rotation, opacity, crop, corner, border, borderColor, blend, animIn, animOut, loop, chroma, keys, ...(c.text && from.text ? { text: { ...from.text, text: c.text.text } } : {}) } : c)) }))
}

export function detachSound(clip: Clip): void {
  const { film } = st()
  const track = film.tracks.find((t) => t.kind === 'audio')?.id ?? ''
  const sound = newClip('audio', track, clip.start, clip.duration, { mediaId: clip.mediaId, name: clip.name, in: clip.in, speed: clip.speed, volume: clip.volume, fadeIn: clip.fadeIn, fadeOut: clip.fadeOut })
  commit(addClips(patchClip(film, clip.id, { muted: true }), [sound]))
  select([sound.id])
}

/** Swaps a clip's file for a processed copy of just the part it uses. */
export async function processClip(clip: Clip, process: 'reverse' | 'stabilize' | 'denoise' | 'loudness'): Promise<void> {
  const label = { reverse: 'Reversing', stabilize: 'Stabilizing', denoise: 'Removing noise', loudness: 'Evening out the sound' }[process]
  set({ working: `${label}…` })
  try {
    const media = await api.processFilmMedia(clip.mediaId!, process, clip.in, clip.duration * clip.speed)
    putMedia([media])
    if (st().film.clips.some((c) => c.id === clip.id)) patch(clip.id, { mediaId: media.id, in: 0, name: media.name, duration: Math.min(clip.duration, media.duration / clip.speed) })
  } finally {
    set({ working: null })
  }
}

/** Holds the frame under the playhead for two seconds. */
export async function freeze(clip: Clip): Promise<void> {
  const { time } = st()
  const at = Math.max(clip.start + 0.05, Math.min(time, endOf(clip) - 0.05))
  set({ working: 'Making a still…' })
  try {
    const media = await api.processFilmMedia(clip.mediaId!, 'frame', clip.in + (at - clip.start) * clip.speed, 0)
    putMedia([media])
    const hold = 2
    const cut = split(st().film, [clip.id], at)
    const right = cut.made[0]
    const still: Clip = { ...clip, id: crypto.randomUUID(), kind: 'image', mediaId: media.id, name: media.name, start: at, duration: hold, in: 0, speed: 1, transition: null, animIn: null, animOut: null, keys: {} }
    // Everything after it on this track moves along to make room.
    const film = { ...cut.film, clips: cut.film.clips.map((c) => (c.track === clip.track && (c.id === right || c.start >= at - 0.001) ? { ...c, start: c.start + hold } : c)) }
    commit(settle({ ...film, clips: [...film.clips, still] }, [still.id]))
    select([still.id])
  } finally {
    set({ working: null })
  }
}

export function toggleMarker(): void {
  const { time } = st()
  edit((f) => ({ ...f, markers: f.markers.some((m) => Math.abs(m - time) < 0.05) ? f.markers.filter((m) => Math.abs(m - time) >= 0.05) : [...f.markers, time].sort((a, b) => a - b) }))
}

/** Puts a transition on every joint, or on the joints beside the selected clips. */
export function applyTransition(transition: Clip['transition'], everywhere: boolean): void {
  const { film, selected } = st()
  const joints = film.clips.filter((c) => trackKind(c.kind) === 'visual' && beforeClip(film, c))
  let targets = everywhere ? joints : joints.filter((c) => selected.includes(c.id))
  // With only the first clip of a pair selected, use the joint after it.
  if (!everywhere && !targets.length) targets = joints.filter((c) => selected.includes(beforeClip(film, c)!.id))
  if (!targets.length) return notify('Transitions go between two clips that touch. Select one of them first.')
  const ids = new Set(targets.map((c) => c.id))
  commit({ ...film, clips: film.clips.map((c) => (ids.has(c.id) ? { ...c, transition } : c)) })
  const first = targets[0]
  if (transition && !everywhere) seek(Math.max(0, first.start - 0.3))
}

export const cleanTracks = () => edit(tidyTracks)
export const runTask = (task: Promise<unknown>) => void task.catch(fail)
export { lengthOf }
