import { expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: { getPath: () => '/tmp', getAppPath: () => process.cwd(), on: () => {} }, net: {}, dialog: {}, shell: {}, nativeImage: {}, BrowserWindow: { getAllWindows: () => [] } }))

it('keeps only YouTube’s own free movies', async () => {
  const { readMovies, pageData } = await import('../src/main/freeMovies')
  const by = (id: string, name: string) => ({ runs: [{ text: name, navigationEndpoint: { browseEndpoint: { browseId: id } } }] })
  const badge = (label: string) => [{ metadataBadgeRenderer: { label } }]
  const data = { contents: [{ itemSectionRenderer: { contents: [
    { movieRenderer: { videoId: 'aaaaaaaaaaa', title: { runs: [{ text: 'Harbor Lights' }] }, longBylineText: by('UCuVPpxrm2VAgpH3Ktln4HXg', 'YouTube Movies & TV'), topMetadataItems: [{ simpleText: 'Drama • 1977' }], bottomMetadataItems: [{ simpleText: 'Actors: Ann Poe, Lee Ray' }], lengthText: { simpleText: '1:58:23' }, badges: badge('Free with ads'), thumbnail: { thumbnails: [{ url: '//i/s.jpg', width: 90 }, { url: '//i/l.jpg', width: 500 }] }, descriptionSnippet: { runs: [{ text: 'A ' }, { text: 'story' }] } } },
    { movieRenderer: { videoId: 'bbbbbbbbbbb', title: { runs: [{ text: 'Paid One' }] }, longBylineText: by('UCuVPpxrm2VAgpH3Ktln4HXg', 'YouTube Movies & TV'), badges: badge('Buy or rent') } },
    { videoRenderer: { videoId: 'ccccccccccc', title: { runs: [{ text: 'FULL MOVIE Free with ads' }] }, ownerText: by('UCsomeoneelse', 'Random Films'), badges: badge('Free with ads') } }
  ] } }] }
  expect(readMovies(data)).toEqual([{ id: 'aaaaaaaaaaa', title: 'Harbor Lights', year: 1977, genre: 'Drama', length: '1:58:23', about: 'A story', cast: 'Ann Poe, Lee Ray', art: 'https://i/l.jpg' }])
  expect(pageData(`<script nonce="x">var ytInitialData = ${JSON.stringify(data)};</script><script>x</script>`)).toEqual(data)
  expect(pageData('<html>')).toBeNull()
})

it('copies video untouched when only the wrapper changes', async () => {
  const { mediaArgs } = await import('../src/main/convert')
  const best = { quality: 'high' as const, height: 0 }
  expect(mediaArgs('mp4', best, { video: 'h264', audio: 'aac' }).join(' ')).toContain('-c:v copy -c:a copy')
  expect(mediaArgs('mp4', { ...best, height: 720 }, { video: 'h264', audio: 'aac' }).join(' ')).toContain('libx264')
  expect(mediaArgs('mp4', best, { video: 'hevc', audio: 'ac3' }).join(' ')).toMatch(/libx264.*-c:a aac/)
  expect(mediaArgs('mp3', best, { video: null, audio: 'flac' })).toContain('libmp3lame')
})
