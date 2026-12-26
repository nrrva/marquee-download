import { rm } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { net } from 'electron'
import { XMLParser } from 'fast-xml-parser'
import type { Episode, Podcast, PodcastResult } from '@shared/types'
import { all, get, run, tx, type Row } from './db'
import { emit, throttle } from './events'
import { downloadFile } from './helpers'
import { cacheRemote } from './images'
import { paths } from './paths'
import { episodeUrl, imageUrl } from './server'

const changed = () => emit('podcasts-changed', null)
const changedSoon = throttle(changed, 300)
const saving = new Map<number, number>()

// ---------------------------------------------------------------- feeds

export interface Feed {
  title: string
  author: string
  description: string
  image: string | null
  episodes: { guid: string; title: string; description: string; url: string; publishedAt: number; duration: number }[]
}

const parser = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: '@', textNodeName: '#', parseTagValue: false, parseAttributeValue: false,
  isArray: (name) => name === 'item'
})

const text = (value: any): string => {
  const first = Array.isArray(value) ? value[0] : value
  return String((typeof first === 'object' ? first?.['#'] : first) ?? '').trim()
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…' }

export const plainText = (html: string): string =>
  html.replace(/<(?:br|\/p|\/li|\/div)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&#(x?)([\da-f]+);/gi, (_, hex, code) => { const n = parseInt(code, hex ? 16 : 10); return n <= 0x10ffff ? String.fromCodePoint(n) : '' })
    .replace(/&(\w+);/g, (whole, name) => ENTITIES[name] ?? whole)
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*/g, '\n\n').trim()

const seconds = (value: string): number =>
  value.includes(':') ? value.split(':').reduce((total, part) => total * 60 + (Number(part) || 0), 0) : Number(value) || 0

export function parseFeed(xml: string): Feed {
  const channel = parser.parse(xml)?.rss?.channel
  if (!channel) throw new Error('That address isn’t a podcast feed.')
  return {
    title: plainText(text(channel.title)) || 'Untitled podcast',
    author: plainText(text(channel['itunes:author'])),
    description: plainText(text(channel.description) || text(channel['itunes:summary'])),
    image: [channel['itunes:image']].flat()[0]?.['@href'] ?? (text([channel.image].flat()[0]?.url) || null),
    episodes: (channel.item ?? []).flatMap((item: any) => {
      const url = [item.enclosure].flat()[0]?.['@url']
      if (!/^https?:/.test(url ?? '')) return []
      return [{
        guid: text(item.guid) || url,
        title: plainText(text(item.title)) || 'Untitled episode',
        description: plainText(text(item.description) || text(item['itunes:summary']) || text(item['content:encoded'])).slice(0, 4000),
        url,
        publishedAt: Date.parse(text(item.pubDate)) || 0,
        duration: seconds(text(item['itunes:duration']))
      }]
    })
  }
}

async function readFeed(url: string): Promise<Feed> {
  if (!/^https?:\/\//i.test(url)) throw new Error('Paste a full feed address starting with https://')
  const response = await net.fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`The podcast’s server answered ${response.status}.`)
  return parseFeed(await response.text())
}

function storeEpisodes(podcastId: number, feed: Feed): void {
  tx(() => {
    for (const e of feed.episodes) {
      run(`INSERT INTO episodes (podcast_id, guid, title, description, audio_url, published_at, duration) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (podcast_id, guid) DO UPDATE SET title = excluded.title, description = excluded.description, audio_url = excluded.audio_url,
             duration = CASE WHEN duration > 0 THEN duration ELSE excluded.duration END`,
        podcastId, e.guid, e.title, e.description, e.url, e.publishedAt, e.duration)
    }
    run('UPDATE podcasts SET refreshed_at = ? WHERE id = ?', Date.now(), podcastId)
  })
}

// ---------------------------------------------------------------- following

export async function searchPodcasts(query: string): Promise<PodcastResult[]> {
  if (!query.trim()) return []
  const params = new URLSearchParams({ media: 'podcast', limit: '24', term: query.trim() })
  const response = await net.fetch(`https://itunes.apple.com/search?${params}`)
  if (!response.ok) throw new Error('Podcast search isn’t answering right now. Try again in a minute.')
  const { results } = (await response.json()) as { results: any[] }
  return results.filter((r) => r.feedUrl).map((r) => ({ feedUrl: r.feedUrl, title: r.collectionName, author: r.artistName ?? '', art: r.artworkUrl600 ?? r.artworkUrl100 ?? null }))
}

export async function followPodcast(feedUrl: string): Promise<number> {
  const url = feedUrl.trim()
  const existing = get('SELECT id FROM podcasts WHERE feed_url = ?', url)
  if (existing) return existing.id
  const feed = await readFeed(url)
  const art = feed.image ? await cacheRemote(feed.image, 'podcast') : null
  const { id } = run('INSERT INTO podcasts (feed_url, title, author, description, art, added_at) VALUES (?, ?, ?, ?, ?, ?)',
    url, feed.title, feed.author, feed.description, art, Date.now())
  storeEpisodes(id, feed)
  changed()
  return id
}

export async function unfollowPodcast(id: number): Promise<void> {
  const files = all('SELECT file FROM episodes WHERE podcast_id = ? AND file IS NOT NULL', id)
  run('DELETE FROM podcasts WHERE id = ?', id)
  for (const { file } of files) await rm(file, { force: true }).catch(() => {})
  changed()
}

export async function refreshPodcasts(): Promise<void> {
  const rows = all('SELECT id, feed_url FROM podcasts')
  await Promise.all(rows.map(async (row) => {
    try {
      storeEpisodes(row.id, await readFeed(row.feed_url))
    } catch {
      // One unreachable show shouldn't stop the others.
    }
  }))
  if (rows.length) changed()
}

// ---------------------------------------------------------------- reading

export const getPodcasts = (): Podcast[] =>
  all(`SELECT p.*, COALESCE(MAX(e.published_at), 0) AS latest FROM podcasts p LEFT JOIN episodes e ON e.podcast_id = p.id
       GROUP BY p.id ORDER BY latest DESC`)
    .map((r) => ({ id: r.id, title: r.title, author: r.author, description: r.description, art: imageUrl(r.art), feedUrl: r.feed_url, latestAt: r.latest }))

const EPISODES = 'SELECT e.*, p.title AS podcast_title, p.art FROM episodes e JOIN podcasts p ON p.id = e.podcast_id'

const toEpisode = (r: Row): Episode => ({
  id: r.id, podcastId: r.podcast_id, podcastTitle: r.podcast_title, title: r.title, description: r.description,
  publishedAt: r.published_at, duration: r.duration, position: r.position, finished: !!r.finished,
  url: r.file ? episodeUrl(r.id) : r.audio_url, art: imageUrl(r.art), offline: r.file ? 'saved' : (saving.get(r.id) ?? null)
})

export const getEpisodes = (podcastId: number): Episode[] =>
  all(`${EPISODES} WHERE podcast_id = ? ORDER BY published_at DESC, e.id LIMIT 1000`, podcastId).map(toEpisode)
export const getRecentEpisodes = (): Episode[] =>
  all(`${EPISODES} WHERE finished = 0 ORDER BY published_at DESC LIMIT 40`).map(toEpisode)
export const getEpisodesInProgress = (): Episode[] =>
  all(`${EPISODES} WHERE finished = 0 AND position > 0 ORDER BY last_played_at DESC LIMIT 12`).map(toEpisode)

export function saveEpisodeProgress(id: number, position: number, duration: number): void {
  if (!Number.isFinite(position)) return
  const length = Number.isFinite(duration) && duration > 0 ? duration : 0
  const finished = length > 0 && position >= length - 30
  run('UPDATE episodes SET position = ?, duration = CASE WHEN ? > 0 THEN ? ELSE duration END, finished = ?, last_played_at = ? WHERE id = ?',
    finished ? 0 : position, length, length, finished ? 1 : 0, Date.now(), id)
}

export function setEpisodeFinished(id: number, finished: boolean): void {
  run('UPDATE episodes SET finished = ?, position = 0 WHERE id = ?', finished ? 1 : 0, id)
  changed()
}

// ---------------------------------------------------------------- offline copies

export async function saveEpisodeOffline(id: number): Promise<void> {
  const row = get('SELECT audio_url, file FROM episodes WHERE id = ?', id)
  if (!row || row.file || saving.has(id)) return
  const extension = extname(new URL(row.audio_url).pathname).toLowerCase()
  const file = join(paths.podcasts, `${id}${['.mp3', '.m4a', '.aac', '.ogg', '.opus'].includes(extension) ? extension : '.mp3'}`)
  saving.set(id, 0)
  changed()
  try {
    await downloadFile(row.audio_url, file, (progress) => {
      saving.set(id, progress)
      changedSoon()
    })
    if (run('UPDATE episodes SET file = ? WHERE id = ?', file, id).changes === 0) await rm(file, { force: true })
  } catch {
    await rm(file, { force: true }).catch(() => {})
  } finally {
    saving.delete(id)
    changed()
  }
}

export async function removeEpisodeOffline(id: number): Promise<void> {
  const row = get('SELECT file FROM episodes WHERE id = ?', id)
  run('UPDATE episodes SET file = NULL WHERE id = ?', id)
  if (row?.file) await rm(row.file, { force: true }).catch(() => {})
  changed()
}
