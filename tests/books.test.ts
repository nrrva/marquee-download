import { expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: {}, net: {}, nativeImage: {}, dialog: {}, BrowserWindow: { getAllWindows: () => [] } }))
const { blocksToEpub, chapters, htmlToBlocks, placeOf } = await import('../src/main/freeBooks')
const { isSameSong, unwanted } = await import('../src/main/downloads')
const { distinct, songKey } = await import('../src/main/catalog')
const { mixArgs } = await import('../src/main/filmExport')
import { unzipSync, strFromU8 } from 'fflate'

const long = 'word '.repeat(100)
it('makes an EPUB and keeps the reading place', () => {
  const blocks: ['h' | 'p' | 'v', string][] = [['h', 'One'], ['p', long], ['p', `_Very_ <b> & ${long}`], ['h', 'Two'], ['p', long]]
  expect(chapters(blocks).map((c) => c.name)).toEqual(['One', 'Two'])
  const files = unzipSync(blocksToEpub('A & B', 'Me', blocks, null))
  expect(Object.keys(files)[0]).toBe('mimetype')
  expect(strFromU8(files['c0001.xhtml'])).toContain('<em>Very</em> &lt;b&gt; &amp;')
  expect(placeOf(blocks, 4)).toEqual({ section: 1, offset: 3 / (long.length + 3) })
})
it('reads paragraphs out of HTML', () => {
  expect(htmlToBlocks('<title>T</title><body><h2>Hi <i>there</i></h2><p>a&amp;b<br>c</p><script>x</script><div>d</div>')).toEqual({ title: 'T', blocks: [['h', 'Hi there'], ['p', 'a&b c'], ['p', 'd']] })
})
it('accepts the right recording only', () => {
  const song = { title: 'One More Time', artist: 'Daft Punk' }
  expect(isSameSong(song, { title: 'One More Time', channel: 'Daft Punk - Topic' })).toBe(true)
  expect(isSameSong(song, { title: 'Daft Punk - One More Time (Official Audio)', channel: 'x' })).toBe(true)
  expect(isSameSong(song, { title: 'Around the World', channel: 'Daft Punk - Topic' })).toBe(false)
  expect(isSameSong(song, { title: 'One More Time', channel: 'Some Cover Band' })).toBe(false)
  expect(unwanted('Song (Live at Wembley)')).not.toContain('live')
  expect(unwanted('Song')).toContain('official (music )?video')
})
it('keeps one copy of each song', () => {
  const s = (id: string, title: string, kind: 'album' | 'single', year: number, clean = false) => ({ id, title, artist: 'A', artistId: '1', album: 'x', albumId: id, kind, year, number: 1, duration: 200, art: null, clean })
  expect(distinct([s('1', 'Hey', 'single', 2000), s('2', 'Hey (Remastered 2011)', 'album', 2011), s('3', 'Hey', 'album', 2001), s('4', 'Hey (Live)', 'album', 2003), s('5', 'Yo', 'album', 2001, true), s('6', 'Yo', 'single', 2001)]).map((x) => x.id)).toEqual(['3', '4', '6'])
  expect(songKey('Déjà Vu (feat. X) - 2011 Remaster')).toBe('dejavu')
})
it('builds the sound mix', () => {
  const args = mixArgs([{ id: 'a', mediaId: 'm', in: 2, start: 1.5, duration: 4, speed: 4, gain: 0.5, fadeIn: 1, fadeOut: 0 }], 10, () => 'f.mp3')
  expect(args.slice(0, 6)).toEqual(['-ss', '2.0000', '-t', '16.0000', '-i', 'f.mp3'])
  expect(args[7]).toContain('atempo=2,atempo=2.0000')
  expect(args[7]).toContain('adelay=1500:all=1')
})
