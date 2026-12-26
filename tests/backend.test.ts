import { expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: {}, net: {}, nativeImage: {}, BrowserWindow: { getAllWindows: () => [] } }))

const { parseRange } = await import('../src/main/server')
const { planPlayback } = await import('../src/main/stream')
const { playlistUrl, explain, parseProgress } = await import('../src/main/downloads')
const { parseFeed } = await import('../src/main/podcasts')
const { groupBooks } = await import('../src/main/books')
const { pickNextUp } = await import('../src/main/library')

it('parses byte ranges', () => {
  expect(parseRange(undefined, 100)).toBe('whole')
  expect(parseRange('bytes=0-', 100)).toEqual({ start: 0, end: 99 })
  expect(parseRange('bytes=10-19', 100)).toEqual({ start: 10, end: 19 })
  expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 })
  expect(parseRange('bytes=90-500', 100)).toEqual({ start: 90, end: 99 })
  expect(parseRange('bytes=100-', 100)).toBe('invalid')
})

it('plays directly when it can and converts when it must', () => {
  const file = (container: string, codec: string, audio: string, pixelFormat = 'yuv420p') =>
    ({ duration: 1, startTime: 0, container, video: { codec, pixelFormat }, audio: [{ codec: audio, label: '' }], subtitles: [] })
  const o = { audio: 0, hevc: false, forceTranscode: false }
  expect(planPlayback(file('mov,mp4,m4a,3gp,3g2,mj2', 'h264', 'aac'), o)).toBe('direct')
  expect(planPlayback(file('matroska,webm', 'h264', 'aac'), o)).toBe('remux')
  expect(planPlayback(file('matroska,webm', 'vp9', 'opus'), o)).toBe('direct')
  expect(planPlayback(file('mov,mp4,m4a,3gp,3g2,mj2', 'h264', 'ac3'), o)).toBe('remux')
  expect(planPlayback(file('avi', 'mpeg4', 'mp3'), o)).toBe('transcode')
  expect(planPlayback(file('matroska,webm', 'h264', 'aac', 'yuv420p10le'), o)).toBe('transcode')
  expect(planPlayback(file('matroska,webm', 'hevc', 'aac'), o)).toBe('transcode')
  expect(planPlayback(file('matroska,webm', 'hevc', 'aac'), { ...o, hevc: true })).toBe('remux')
})

it('accepts only YouTube playlist links', () => {
  expect(playlistUrl('https://www.youtube.com/watch?v=abc&list=PL_x-1')).toBe('https://www.youtube.com/playlist?list=PL_x-1')
  expect(() => playlistUrl('https://evil.com/?list=PL1')).toThrow()
  expect(() => playlistUrl('--exec calc')).toThrow()
})

it('reads yt-dlp output', () => {
  expect(parseProgress('MQ|50|200|NA|1000.5|3')).toEqual({ progress: 0.25, speed: 1000.5, eta: 3 })
  expect(parseProgress('MQ|50|NA|100.0|NA|NA')).toEqual({ progress: 0.5, speed: 0, eta: 0 })
  expect(parseProgress('[info] hello')).toBeNull()
  expect(explain(new Error('WARNING: x\nERROR: [youtube] dQw4w9WgXcQ: Private video. Sign in'))).toBe('This video is private.')
})

it('reads a podcast feed', () => {
  const feed = parseFeed(`<?xml version="1.0"?><rss xmlns:itunes="x"><channel><title>Show &amp; Tell</title><itunes:author>Me</itunes:author>
    <itunes:image href="https://x/y.jpg"/><item><title><![CDATA[One & two]]></title><guid isPermaLink="false">g1</guid>
    <enclosure url="https://x/1.mp3?a=1&amp;b=2" type="audio/mpeg"/><itunes:duration>1:02:03</itunes:duration>
    <pubDate>Fri, 25 Dec 2026 10:00:00 GMT</pubDate><description>&lt;p&gt;Hi&lt;/p&gt;</description></item><item><title>No audio</title></item></channel></rss>`)
  expect(feed).toMatchObject({ title: 'Show & Tell', author: 'Me', image: 'https://x/y.jpg' })
  expect(feed.episodes).toEqual([{ guid: 'g1', title: 'One & two', description: 'Hi', url: 'https://x/1.mp3?a=1&b=2', duration: 3723, publishedAt: Date.UTC(2026, 11, 25, 10) }])
})

it('groups audiobook files', () => {
  const books = groupBooks(['/b/Dune/10.mp3', '/b/Dune/2.mp3', '/b/It/CD 1/1.mp3', '/b/It/CD 2/1.mp3', '/b/Emma.mp3', '/b/S/A.m4b', '/b/S/B.m4b'], ['/b'])
  expect(Object.fromEntries(books)).toEqual({
    '/b/Dune': ['/b/Dune/2.mp3', '/b/Dune/10.mp3'], '/b/It': ['/b/It/CD 1/1.mp3', '/b/It/CD 2/1.mp3'],
    '/b/Emma.mp3': ['/b/Emma.mp3'], '/b/S/A.m4b': ['/b/S/A.m4b'], '/b/S/B.m4b': ['/b/S/B.m4b']
  })
})

it('offers the right next episode', () => {
  const e = (id: number, watched: boolean, lastWatchedAt: number | null) => ({ id, watched, lastWatchedAt }) as never
  expect(pickNextUp([e(1, false, null), e(2, false, null)])).toBe(1)
  expect(pickNextUp([e(1, true, 5), e(2, false, null)])).toBe(2)
  expect(pickNextUp([e(1, true, 5), e(2, false, 9), e(3, false, null)])).toBe(2)
  expect(pickNextUp([e(1, true, 5), e(2, true, 9)])).toBe(1)
})
