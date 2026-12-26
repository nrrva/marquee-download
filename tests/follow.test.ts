import { describe, expect, it } from 'vitest'
import { thin, Tracker, type Gray } from '../src/renderer/src/film/follow'
import { endOf, newClip, newFilm, switchCam } from '../src/renderer/src/film/model'
import { alignSound } from '../src/renderer/src/film/sync'

let seed = 7
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }

describe('lining recordings up by sound', () => {
  // Something like speech: bursts of different loudness with rests.
  const talk: number[] = []
  while (talk.length < 50 * 240) { const loud = 40 + random() * 200; const n = 3 + Math.floor(random() * 14); for (let i = 0; i < n; i++) talk.push(loud * Math.exp(-i / 6)); for (let i = random() * 12; i > 0; i--) talk.push(2) }
  const heard = (from: number, to: number, gain: number, noise: number) => talk.slice(from * 50, to * 50).map((v) => Math.min(255, v * gain + random() * noise))
  it('finds where a second recording starts', () => {
    const { offset, sure } = alignSound(heard(0, 200, 1, 4), heard(63.4, 180, 0.4, 14))
    expect(sure).toBe(true)
    expect(offset).toBeCloseTo(63.4, 1)
  })
  it('finds one that started first', () => {
    const { offset, sure } = alignSound(heard(12.5, 230, 0.7, 8), heard(0, 60, 1, 8))
    expect(sure).toBe(true)
    expect(offset).toBeCloseTo(-12.5, 1)
  })
  it('says when two have nothing in common', () => {
    expect(alignSound(heard(0, 60, 1, 4), heard(120, 200, 1, 4)).sure).toBe(false)
  })
})

describe('following', () => {
  const noise = (n: number) => Array.from({ length: n }, random)
  const [ground, thing] = [noise(48 * 28), noise(36)]
  const at = (list: number[], w: number, x: number, y: number) => list[Math.floor(y) * w + Math.floor(x)]
  const frame = (x: number, y: number, size: number): Gray => {
    const [width, height] = [320, 180]
    const data = new Uint8Array(width * height)
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
      const [u, v] = [(i - x) / size + 0.5, (j - y) / size + 0.5]
      data[j * width + i] = u >= 0 && v >= 0 && u < 1 && v < 1 ? 40 + 200 * at(thing, 6, u * 6, v * 6) : 60 + 90 * at(ground, 48, i / 7, j / 7)
    }
    return { data, width, height }
  }
  it('stays on something that moves and grows', () => {
    const where = (i: number) => [60 + i * 2.2, 90 + Math.sin(i / 12) * 45, 30 * (1 + i / 130)] as const
    const t = new Tracker(frame(...where(0)), 60, 90, 30, 30)
    for (let i = 1; i < 90; i++) {
      expect(t.next(frame(...where(i)))).toBe(true)
      const [x, y, size] = where(i)
      expect(Math.hypot(t.x - x, t.y - y)).toBeLessThan(2.5)
      expect(Math.abs(t.s * 30 - size)).toBeLessThan(4)
    }
  })
  it('notices when it has gone', () => {
    const t = new Tracker(frame(100, 90, 30), 100, 90, 30, 30)
    expect(t.next(frame(-100, 90, 30))).toBe(false)
  })
  it('drops keyframes that say nothing new', () => {
    const keys = Array.from({ length: 101 }, (_, i) => ({ t: i / 10, v: i < 50 ? i : 50 }))
    expect(thin(keys, 0.01).map((k) => k.t)).toEqual([0, 5, 10])
  })
})

describe('switching cameras', () => {
  const film = newFilm()
  const cams = [{ mediaId: 'a', name: 'A', at: 0 }, { mediaId: 'b', name: 'B', at: -3 }]
  const media = new Map([['a', { duration: 20 }], ['b', { duration: 10 }]])
  const clip = newClip('video', film.tracks[0].id, 5, 20, { mediaId: 'a', cams })
  it('shows the same moment from the other one', () => {
    const next = switchCam({ ...film, clips: [{ ...clip, start: 10, in: 5, duration: 4 }] }, clip.id, 1, media)
    expect(next.clips[0]).toMatchObject({ mediaId: 'b', in: 2, start: 10, duration: 4 })
  })
  it('goes back to the first when the second stopped recording', () => {
    const next = switchCam({ ...film, clips: [{ ...clip, start: 9, in: 4, duration: 16 }] }, clip.id, 1, media)
    expect(next.clips.map((c) => [c.mediaId, c.start, endOf(c), c.in])).toEqual([['b', 9, 18, 1], ['a', 18, 25, 13]])
  })
  it('does nothing before the second began', () => {
    const before = { ...film, clips: [{ ...clip, duration: 2 }] }
    expect(switchCam(before, clip.id, 1, media)).toBe(before)
  })
})
