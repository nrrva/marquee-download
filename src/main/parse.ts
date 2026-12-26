import { basename, dirname, extname, relative, sep } from 'node:path'
import type { Cue } from '@shared/types'

// ---------------------------------------------------------------- video names

export interface ParsedVideo {
  kind: 'movie' | 'show'
  name: string
  year: number | null
  season: number | null
  episode: number | null
}

const RELEASE_TAGS =
  /\b(2160p|1440p|1080[pi]|720p|576p|480p|360p|4k|uhd|hdr10?\+?|dv|blu-?ray|b[dr]-?rip|bdremux|remux|web-?dl|web-?rip|webrip|hdtv|hdrip|dvd-?rip|dvdscr|dvd|cam-?rip|x26[45]|h ?26[45]|hevc|avc|xvid|divx|av1|10-?bit|8-?bit|aac\d?|e?ac-?3|ddp?\d?|dts(-?hd)?|truehd|atmos|flac|proper|repack|extended|unrated|remastered|directors cut|theatrical|imax|multi|dual audio|dubbed|subbed|complete|internal|limited)\b/i

const tidy = (text: string) =>
  text.replace(/[._]+/g, ' ').replace(/[[({]\s*[\])}]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-–,([{]+|[\s\-–,([{]+$/g, '').trim()

const cutAtTags = (text: string) => {
  const match = RELEASE_TAGS.exec(text)
  return match && match.index > 0 ? text.slice(0, match.index) : text
}

function splitYear(text: string): { name: string; year: number | null } {
  // The last plausible year wins, so "2001 A Space Odyssey 1968" and
  // "Blade Runner 2049 (2017)" both come out right. A year at the very start is a title.
  const limit = new Date().getFullYear() + 1
  const years = [...text.matchAll(/(?<!\d)(19[0-9]{2}|20[0-9]{2})(?!\d|p)/g)].filter((m) => m.index > 0 && Number(m[1]) <= limit)
  const match = years.at(-1)
  if (!match || !tidy(text.slice(0, match.index))) return { name: tidy(cutAtTags(text)), year: null }
  return { name: tidy(cutAtTags(text.slice(0, match.index))), year: Number(match[1]) }
}

const SEASON_FOLDER = /^(?:season|series|staffel|s)[ ._-]*(\d{1,2})\b|\bseason[ ._-]*(\d{1,2})\b|\bs(\d{1,2})$/i

/** Works out what a file is from its name and the folders between it and the library root. */
export function parseVideo(file: string, root: string, folderKind: 'movie' | 'show'): ParsedVideo {
  const folders = relative(root, dirname(file)).split(sep).filter((part) => part && part !== '..')
  const raw = basename(file, extname(file)).replace(/^\s*(\[[^\]]*\]\s*)+/, '')
  const text = raw.replace(/[._]+/g, ' ')

  let season: number | null = null
  let episode: number | null = null
  let before = ''

  const tagged = /\bS(\d{1,2}) ?-?E(?:P)? ?(\d{1,4})/i.exec(text) ?? /(?<![\dx])(\d{1,2})x(\d{2,3})(?!\d)/i.exec(text)
  if (tagged) {
    season = Number(tagged[1])
    episode = Number(tagged[2])
    before = text.slice(0, tagged.index)
  } else if (folderKind === 'show') {
    const loose =
      /\b(?:episode|ep|e) ?(\d{1,4})\b/i.exec(text) ??
      / - (\d{1,4})(?:v\d)?(?= |$)/.exec(text) ??
      /^(\d{1,3})(?:v\d)?(?= |$)/.exec(text)
    if (loose) {
      episode = Number(loose[1])
      before = text.slice(0, loose.index)
    }
  }

  if (tagged || folderKind === 'show') {
    const seasonFolder = [...folders].reverse().find((folder) => SEASON_FOLDER.test(folder))
    if (season === null) {
      const inName = /\bS(\d{1,2})\s*-?\s*$/i.exec(before) ?? /\bseason (\d{1,2})/i.exec(before)
      const inFolder = seasonFolder ? SEASON_FOLDER.exec(seasonFolder) : null
      season = Number(inName?.[1] ?? inFolder?.slice(1).find(Boolean) ?? 1)
      if (inName) before = before.slice(0, inName.index)
    }
    // "Show/Season 1/01 - Pilot.mkv": the name is in the folder, not the file.
    const showFolder = folders.find((folder) => !/^(?:season|series|staffel|s)[ ._-]*\d{1,2}$/i.test(folder) && !/^specials$/i.test(folder))
    const fallback = showFolder ?? (episode === null ? raw : basename(root))
    const source = tidy(before) ? before : fallback.replace(/^\s*(\[[^\]]*\]\s*)+/, '').replace(/\b(?:season|s) ?\d{1,2}\b.*$/i, '')
    const { name, year } = splitYear(source.replace(/[._]+/g, ' '))
    return { kind: 'show', name: name || tidy(raw), year, season, episode }
  }

  const own = splitYear(text)
  const parent = folders.at(-1)
  if (own.year === null && parent) {
    const fromFolder = splitYear(parent.replace(/^\s*(\[[^\]]*\]\s*)+/, '').replace(/[._]+/g, ' '))
    if (fromFolder.year !== null) return { kind: 'movie', ...fromFolder, season: null, episode: null }
  }
  return { kind: 'movie', name: own.name || tidy(raw), year: own.year, season: null, episode: null }
}

export const matchKey = (name: string, year: number | null): string =>
  `${name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^\p{L}\p{N}]+/gu, '')}${year ? `:${year}` : ''}`

// ---------------------------------------------------------------- song names

const JUNK_CORE = new Set(
  'official video audio lyric lyrics visualizer visualiser visual mv m/v hd hq uhd 4k 8k 1080p 720p 60fps explicit clip clipe oficial videoclip'.split(' ')
)
const JUNK_ANY = new Set([...JUNK_CORE, ...'music with on screen full song version in the and color colour coded new original upgrade remaster remastered vid'.split(' ')])

function isJunk(phrase: string): boolean {
  const words = phrase.toLowerCase().replace(/[^\p{L}\p{N}/ ]+/gu, ' ').split(/\s+/).filter(Boolean)
  return words.length > 0 && words.some((w) => JUNK_CORE.has(w)) && words.every((w) => JUNK_ANY.has(w) || /^(19|20)\d\d$/.test(w))
}

export function stripJunk(title: string): string {
  let text = title.replace(/[([{【「]([^()[\]{}【】「」]*)[)\]}】」]/g, (group, inner: string) => (isJunk(inner) ? ' ' : group))
  text = text.replace(/(?:\s+#[\p{L}\p{N}_]+)+\s*$/gu, '')
  // "Song Official Music Video", then trailing "| Official Video" or "- Lyrics".
  text = text.replace(/\s+[|–—-]?\s*official\s+(?:music\s+|lyrics?\s+)?(?:video|audio|visuali[sz]er)\s*$/i, '')
  for (let parts = /^(.*\S)\s*(?:\||\/\/|\s[-–—])\s*([^|]+)$/.exec(text); parts && isJunk(parts[2]); ) {
    text = parts[1]
    parts = /^(.*\S)\s*(?:\||\/\/|\s[-–—])\s*([^|]+)$/.exec(text)
  }
  return text.replace(/\s+/g, ' ').replace(/^[\s|\-–—]+|[\s|\-–—]+$/g, '').trim() || title.trim()
}

export function parseSong(rawTitle: string, channel = ''): { title: string; artist: string } {
  const text = stripJunk(rawTitle)
  const unquote = (s: string) => s.replace(/^["“'](.*)["”']$/, '$1').trim()
  const uploader = channel.replace(/\s+-\s+Topic$/i, '').replace(/\s*VEVO$/i, '').trim()
  const split = /^(.+?)\s+[-–—]\s+(.+)$/.exec(text)
  if (split && !/ - Topic$/i.test(channel)) return { artist: unquote(split[1]), title: unquote(split[2]) }
  return { title: unquote(text), artist: uploader || 'Unknown artist' }
}

export function safeFileName(name: string): string {
  const clean = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 140).replace(/[. ]+$/, '')
  return !clean || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? `_${clean}` : clean
}

// ---------------------------------------------------------------- subtitles

const clock = (text: string): number => {
  const [seconds, minutes = '0', hours = '0'] = text.replace(',', '.').split(':').reverse()
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)
}

/** Reads .srt and .vtt text into cues sorted by start time. */
export function parseSubtitles(text: string): Cue[] {
  const cues: Cue[] = []
  for (const block of text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const lines = block.split('\n')
    const at = lines.findIndex((line) => line.includes('-->'))
    if (at < 0) continue
    const times = /([\d:]+[.,]\d+)\s*-->\s*([\d:]+[.,]\d+)/.exec(lines[at])
    if (!times) continue
    const body = lines.slice(at + 1).join('\n').replace(/<[^>]+>|\{\\[^}]*\}/g, '').replace(/\\N/g, '\n')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim()
    if (body) cues.push({ start: clock(times[1]), end: clock(times[2]), text: body })
  }
  return cues.sort((a, b) => a.start - b.start)
}

/** Subtitle files come in UTF-8, UTF-16 or old Windows encodings. */
export function decodeText(data: Buffer): string {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data)
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return new TextDecoder('windows-1252').decode(data)
  }
}
