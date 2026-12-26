import { expect, it } from 'vitest'
import { addClips, closeGaps, fromCues, gainAt, newClip, newFilm, remove, setSpeed, setValue, snapTo, soundsOf, split, tailOf, toggleKey, trim, valueAt, type Film } from '../src/renderer/src/film/model'

const base = (): Film => {
  const f = newFilm()
  const v = f.tracks[0].id
  return { ...f, clips: [newClip('video', v, 0, 4, { id: 'a', mediaId: 'm' }), newClip('video', v, 4, 4, { id: 'b', mediaId: 'm', in: 10 }), newClip('video', v, 8, 2, { id: 'c', mediaId: 'm' })] }
}
const get = (f: Film, id: string) => f.clips.find((c) => c.id === id)!

it('splits keeping source time, keyframes and speed', () => {
  let f = setSpeed(base(), 'b', 2)
  expect([get(f, 'b').duration, get(f, 'c').start]).toEqual([2, 6])
  f = { ...f, clips: f.clips.map((c) => (c.id === 'b' ? { ...c, keys: { scale: [{ t: 0, v: 1 }, { t: 2, v: 3 }] } } : c)) }
  const { film, made } = split(f, ['b'], 5)
  const right = get(film, made[0])
  expect([get(film, 'b').duration, right.start, right.duration, right.in]).toEqual([1, 5, 1, 12])
  expect(valueAt(right, 'scale', 0)).toBeCloseTo(valueAt(get(f, 'b'), 'scale', 1))
})
it('trims against neighbors, file ends and with ripple', () => {
  expect(get(trim(base(), 'a', 'end', 9, 100, false), 'a').duration).toBe(4)
  expect(get(trim(base(), 'c', 'end', 99, 5, false), 'c').duration).toBe(5)
  const f = trim(base(), 'a', 'end', 3, 100, true)
  expect([get(f, 'b').start, get(f, 'c').start]).toEqual([3, 7])
  const g = trim(base(), 'b', 'start', 5, 100, false)
  expect([get(g, 'b').start, get(g, 'b').in, get(g, 'b').duration]).toEqual([5, 11, 3])
  const h = trim(base(), 'b', 'start', 5, 100, true)
  expect([get(h, 'b').start, get(h, 'b').in, get(h, 'b').duration, get(h, 'c').start]).toEqual([4, 11, 3, 7])
  expect(get(trim(base(), 'a', 'start', -3, 100, false), 'a').start).toBe(0)
})
it('moves clips that would overlap to a new layer', () => {
  const f = base()
  const g = addClips(f, [newClip('text', f.tracks[0].id, 1, 2, { id: 't' })])
  expect(g.tracks.map((t) => t.kind)).toEqual(['visual', 'visual', 'audio'])
  expect(get(g, 't').track).toBe(g.tracks[1].id)
})
it('deletes and closes gaps', () => {
  expect(get(remove(base(), ['b'], false), 'c').start).toBe(8)
  expect(get(remove(base(), ['b'], true), 'c').start).toBe(4)
  const f = remove(base(), ['a'], false)
  expect(closeGaps(f, f.tracks[0].id).clips.map((c) => c.start)).toEqual([0, 4])
})
it('animates between keyframes', () => {
  let c = newClip('image', 't', 0, 4)
  c = toggleKey(c, 'x', 0)
  c = setValue(c, 'x', 2, 0.4)
  expect(c.keys.x).toHaveLength(2)
  expect(valueAt(c, 'x', 1)).toBeCloseTo(0.2)
  expect(valueAt(c, 'x', 9)).toBe(0.4)
  expect(toggleKey(toggleKey(c, 'x', 0), 'x', 2).keys.x).toBeUndefined()
})
it('crossfades sound under a transition', () => {
  const f = base()
  f.clips[1].transition = { type: 'dissolve', duration: 1 }
  expect(tailOf(f, f.clips[0])).toBe(1)
  const [a, b] = soundsOf(f, () => true)
  expect([a.duration, a.fadeOut, b.fadeIn]).toEqual([5, 1, 1])
  expect(gainAt(a, 4.5) + gainAt(b, 4.5)).toBeCloseTo(1)
})
it('snaps and lays out captions', () => {
  expect(snapTo(base(), 4.1, new Set(), 0.2)).toBe(4)
  expect(snapTo(base(), 5, new Set(), 0.2)).toBeNull()
  const f = fromCues(newFilm(), [{ start: 0, end: 3, text: 'a' }, { start: 2, end: 4, text: 'b' }], 1)
  expect(f.clips.map((c) => [c.start, c.duration])).toEqual([[1, 2], [3, 2]])
})
