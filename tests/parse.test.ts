import { describe, expect, it } from 'vitest'
import { matchKey, parseSong, parseSubtitles, parseVideo, safeFileName } from '../src/main/parse'

const v = (path: string, kind: 'movie' | 'show') => {
  const r = parseVideo(`/lib/${path}`, '/lib', kind)
  return [r.kind, r.name, r.year, r.season, r.episode]
}

describe('video names', () => {
  it.each([
    ['The.Matrix.1999.1080p.BluRay.x264-GRP.mkv', 'movie', ['movie', 'The Matrix', 1999, null, null]],
    ['Blade Runner 2049 (2017) [2160p].mp4', 'movie', ['movie', 'Blade Runner 2049', 2017, null, null]],
    ['2001 A Space Odyssey (1968).mkv', 'movie', ['movie', '2001 A Space Odyssey', 1968, null, null]],
    ['1917 (2019).mp4', 'movie', ['movie', '1917', 2019, null, null]],
    ['1917.mp4', 'movie', ['movie', '1917', null, null, null]],
    ['Heat.1080p.mkv', 'movie', ['movie', 'Heat', null, null, null]],
    ['Arrival (2016)/arrival-final.mkv', 'movie', ['movie', 'Arrival', 2016, null, null]],
    ['Spider-Man.No.Way.Home.2021.mov', 'movie', ['movie', 'Spider-Man No Way Home', 2021, null, null]],
    ['Severance.S02E03.1080p.WEB.h264.mkv', 'movie', ['show', 'Severance', null, 2, 3]],
    ['Severance.S02E03.1080p.WEB.h264.mkv', 'show', ['show', 'Severance', null, 2, 3]],
    ['Doctor Who (2005) - S01E02 - The End.mp4', 'show', ['show', 'Doctor Who', 2005, 1, 2]],
    ['The Office/Season 3/05 - Initiation.mkv', 'show', ['show', 'The Office', null, 3, 5]],
    ['The Office/Season 3/S03E05.mkv', 'show', ['show', 'The Office', null, 3, 5]],
    ['Seinfeld 4x11 The Contest.avi', 'show', ['show', 'Seinfeld', null, 4, 11]],
    ['[SubsPlease] Frieren - 05 (1080p) [A1B2C3D4].mkv', 'show', ['show', 'Frieren', null, 1, 5]],
    ['[Group] Oshi no Ko S2 - 03 [720p].mkv', 'show', ['show', 'Oshi no Ko', null, 2, 3]],
    ['[Group] 86 - 12v2 [1080p].mkv', 'show', ['show', '86', null, 1, 12]]
  ] as const)('%s in a %s folder', (path, kind, expected) => expect(v(path, kind)).toEqual(expected))

  it('groups spelling variants of a title', () => {
    expect(matchKey('Amélie & Co.', 2001)).toBe(matchKey('Amelie and Co', 2001))
  })
})

describe('song names', () => {
  it.each([
    ['Queen - Bohemian Rhapsody (Official Video Remastered)', 'Queen Official', 'Queen', 'Bohemian Rhapsody'],
    ['Daft Punk - Get Lucky (Official Audio) ft. Pharrell Williams', 'DaftPunkVEVO', 'Daft Punk', 'Get Lucky ft. Pharrell Williams'],
    ['Song Name [Lyrics]', 'Some Artist - Topic', 'Some Artist', 'Song Name'],
    ['Artist - Song | Official Music Video', '', 'Artist', 'Song'],
    ['Artist - Song Official Music Video', '', 'Artist', 'Song'],
    ['Artist - Song (Audio Bullys Remix)', '', 'Artist', 'Song (Audio Bullys Remix)'],
    ['Artist - Song (Live at Wembley) [4K HD]', '', 'Artist', 'Song (Live at Wembley)'],
    ['Artist – Song (feat. Other) [Official Video] #music #new', '', 'Artist', 'Song (feat. Other)'],
    ['Video Games', 'Lana Del Rey - Topic', 'Lana Del Rey', 'Video Games'],
    ['Part 1 - Intro', 'Band - Topic', 'Band', 'Part 1 - Intro']
  ])('%s', (raw, channel, artist, title) => expect(parseSong(raw, channel)).toEqual({ artist, title }))

  it('makes names Windows accepts', () => {
    expect(safeFileName('AC/DC - What? "Yes": <no>...')).toBe('ACDC - What Yes no')
    expect(safeFileName('CON')).toBe('_CON')
  })
})

it('reads subtitles', () => {
  expect(parseSubtitles('\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>Hi</i>\r\nthere\r\n\r\n2\r\n01:00:00,000 --> 01:00:01,000\r\nBye'))
    .toEqual([{ start: 1.5, end: 3, text: 'Hi\nthere' }, { start: 3600, end: 3601, text: 'Bye' }])
})
