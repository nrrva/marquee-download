import { net } from 'electron'
import type { FreeMovie } from '@shared/types'

// Finds the full movies YouTube itself offers free with ads. Regular uploads are left out:
// a result only counts if it sits on YouTube's own movie channel and says it's free.

const OFFICIAL = ['UCuVPpxrm2VAgpH3Ktln4HXg', 'UClgRkhTL3_hImCAmdLfDE4g']
const MOVIE_ONLY = 'EgIQBA=='
const HEADERS = { 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'SOCS=CAI' }

const words = (node: any): string => (typeof node === 'string' ? node : (node?.simpleText ?? node?.content ?? node?.runs?.map((r: any) => r.text).join('') ?? ''))

/** Every free official movie anywhere in a page's data. */
export function readMovies(data: unknown): FreeMovie[] {
  const found = new Map<string, FreeMovie>()
  const visit = (node: any, depth: number): void => {
    if (!node || typeof node !== 'object' || depth > 60) return
    if (Array.isArray(node)) return node.forEach((n) => visit(n, depth + 1))
    for (const [key, item] of Object.entries<any>(node)) {
      if (/^(movie|gridMovie|video|gridVideo|compactMovie)Renderer$/.test(key) && item?.videoId) {
        const text = JSON.stringify(item)
        const official = OFFICIAL.some((id) => text.includes(id)) || /movie/i.test(key)
        if (!official || !/"(Free with ads|Free)"/i.test(text)) continue
        const about = (item.topMetadataItems ?? item.metadata?.items ?? []).map(words)
        const details = (item.bottomMetadataItems ?? []).map(words)
        const line = about.join(' • ') || words(item.metadata)
        const art = [...(item.thumbnail?.thumbnails ?? [])].sort((a: any, b: any) => (b.width ?? 0) - (a.width ?? 0))[0]?.url as string | undefined
        found.set(item.videoId, {
          id: item.videoId, title: words(item.title), year: Number(/\b(19|20)\d\d\b/.exec(line)?.[0]) || null,
          genre: line.split('•').map((p: string) => p.trim()).find((p: string) => p && !/^\d{4}$/.test(p)) ?? '', length: words(item.lengthText ?? item.thumbnailOverlays?.find((o: any) => o.thumbnailOverlayTimeStatusRenderer)?.thumbnailOverlayTimeStatusRenderer.text),
          about: words(item.descriptionSnippet ?? item.detailedMetadataSnippets?.[0]?.snippetText), cast: details.find((d: string) => /^(actors|cast)/i.test(d))?.replace(/^[^:]*:\s*/, '') ?? '',
          art: art ? (art.startsWith('//') ? `https:${art}` : art) : null
        })
      } else visit(item, depth + 1)
    }
  }
  visit(data, 0)
  return [...found.values()].filter((m) => m.title)
}

export function pageData(html: string): any {
  const at = /(?:var ytInitialData|window\["ytInitialData"\])\s*=\s*/.exec(html)
  if (!at) return null
  const end = html.indexOf(';</script>', at.index)
  try { return JSON.parse(html.slice(at.index + at[0].length, end)) } catch { return null }
}

const nextToken = (data: any): string | null => {
  let token: string | null = null
  const visit = (n: any): void => {
    if (token || !n || typeof n !== 'object') return
    if (n.continuationItemRenderer) token = n.continuationItemRenderer.continuationEndpoint?.continuationCommand?.token ?? null
    else Object.values(n).forEach(visit)
  }
  visit(data)
  return token
}

/** Reads a page, then keeps scrolling it the way YouTube's own site does. */
async function collect(url: string, api: 'search' | 'browse', pages: number): Promise<FreeMovie[]> {
  const response = await net.fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(20_000) })
  if (!response.ok) throw new Error('YouTube didn’t answer. Try again in a minute.')
  const html = await response.text()
  let data = pageData(html)
  if (!data) throw new Error('YouTube’s page couldn’t be read. It may be asking for a check. Try again later.')
  const out = readMovies(data)
  const version = /"INNERTUBE_CLIENT_VERSION":"([^"]+)"/.exec(html)?.[1]
  for (let i = 1; i < pages && version; i++) {
    const continuation = nextToken(data)
    if (!continuation) break
    const more = await net.fetch(`https://www.youtube.com/youtubei/v1/${api}?prettyPrint=false`, {
      method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: version, hl: 'en' } }, continuation })
    }).catch(() => null)
    if (!more?.ok) break
    data = await more.json()
    out.push(...readMovies(data))
  }
  return out
}

const search = (query: string, filter = '', pages = 3) => collect(`https://www.youtube.com/results?${new URLSearchParams({ search_query: query, hl: 'en', ...(filter ? { sp: filter } : {}) })}`, 'search', pages)

const known = new Map<string, FreeMovie[]>()

/** An empty query browses what's on offer. */
export async function findFreeMovies(query: string): Promise<FreeMovie[]> {
  const q = query.trim().toLowerCase()
  const cached = known.get(q)
  if (cached) return cached
  const tries = q
    ? [search(q, MOVIE_ONLY), search(`${q} movie free with ads`), search(q, '', 2)]
    : [collect(`https://www.youtube.com/channel/${OFFICIAL[0]}?hl=en`, 'browse', 4), search('free with ads movies', MOVIE_ONLY, 4), search('youtube movies free with ads', '', 3)]
  const results = await Promise.allSettled(tries)
  if (results.every((r) => r.status === 'rejected')) throw new Error(net.isOnline() ? (results[0] as PromiseRejectedResult).reason?.message ?? 'YouTube didn’t answer.' : 'You’re offline. Connect to the internet to search.')
  const all = new Map<string, FreeMovie>()
  for (const r of results) if (r.status === 'fulfilled') for (const m of r.value) if (!all.has(m.id)) all.set(m.id, m)
  const list = [...all.values()]
  if (q) { const hit = (m: FreeMovie) => (m.title.toLowerCase().includes(q) ? 0 : 1); list.sort((a, b) => hit(a) - hit(b)) }
  if (list.length) known.set(q, list)
  return list
}
