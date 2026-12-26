import { expect, it } from 'vitest'
import { sentences, toCues, toSrt } from '../src/shared/captions'
import { lineAt, parseLyrics } from '../src/shared/lyrics'
import { makeMixes } from '../src/renderer/src/state/mixes'

it('reads timed and plain lyrics', () => {
  const { synced, lines } = parseLyrics('[ar:Someone]\n[offset:+500]\n[00:12.50]Hello\n[00:20.00][01:00.00]Again <00:21.00>and again\n')
  expect(synced).toBe(true)
  expect(lines).toEqual([{ time: 12, text: 'Hello' }, { time: 19.5, text: 'Again and again' }, { time: 59.5, text: 'Again and again' }])
  expect([5, 12, 30, 99].map((t) => lineAt(lines, t))).toEqual([-1, 0, 1, 2])
  expect(parseLyrics('\nOne\n\nTwo\n')).toEqual({ synced: false, lines: ['One', '', 'Two'].map((text) => ({ time: null, text })) })
})

it('groups words into captions', () => {
  const words = 'This is the first sentence. And here is a rather longer second one that has to be split somewhere sensible, right?'.split(' ').map((text, i) => ({ text, start: i * 0.4, end: i * 0.4 + 0.3 }))
  const cues = toCues(words)
  expect(cues[0].text).toBe('This is the first sentence.')
  expect(cues.every((c) => c.text.split('\n').every((l) => l.length <= 50) && c.end > c.start)).toBe(true)
  expect(cues.map((c) => c.text.replace('\n', ' ')).join(' ')).toBe(words.map((w) => w.text).join(' '))
  expect(toSrt([{ start: 3661.5, end: 3662, text: 'a' }])).toBe('1\r\n01:01:01,500 --> 01:01:02,000\r\na\r\n')
})

it('splits writing into sentences without losing its place', () => {
  const text = '  Dr. Smith left.  “Why?” she asked.\n\n***\n\n' + 'word, '.repeat(100)
  const parts = sentences(text)
  for (const p of parts) expect(text.slice(p.from, p.to).replace(/\s+/g, ' ')).toBe(p.text)
  expect(parts.every((p) => p.text.length <= 260)).toBe(true)
  expect(parts.some((p) => p.text === '***')).toBe(false)
})

it('makes the same mixes all day', () => {
  const now = Date.parse('2026-12-26T12:00:00')
  const tracks = Array.from({ length: 60 }, (_, i) => ({ id: i, title: `S${i}`, artist: `Artist ${i % 5}`, album: '', duration: 200, liked: i % 7 === 0, addedAt: now - i * 86_400_000, lastPlayedAt: now - i * 86_400_000, plays: i % 5 === 0 ? 9 : i % 3, youtubeId: null, catalogId: null, url: '', art: null }))
  const mixes = makeMixes(tracks, [], now)
  expect(mixes[0]).toMatchObject({ name: 'Daily mix 1', about: expect.stringContaining('Artist 0') })
  expect(new Set(mixes[0].tracks.map((t) => t.id)).size).toBe(mixes[0].tracks.length)
  expect(makeMixes(tracks, [], now + 3600_000).map((m) => m.tracks.map((t) => t.id))).toEqual(mixes.map((m) => m.tracks.map((t) => t.id)))
  expect(makeMixes([], [], now)).toEqual([])
})
