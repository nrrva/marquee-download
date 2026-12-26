import { net } from 'electron'
import type { Station } from '@shared/types'
import { all, run } from './db'

// Radio Browser is a free, community-run directory of internet radio stations.
const SERVERS = ['https://all.api.radio-browser.info', 'https://de1.api.radio-browser.info', 'https://de2.api.radio-browser.info']

async function radio(path: string): Promise<any[]> {
  for (const server of SERVERS) {
    try {
      const response = await net.fetch(`${server}/json/stations/${path}`, { signal: AbortSignal.timeout(10_000), headers: { 'User-Agent': 'Marquee/1.0' } })
      if (response.ok) return (await response.json()) as any[]
    } catch {
      // Try the next mirror.
    }
  }
  throw new Error('The radio directory isn’t reachable. Check your internet connection.')
}

const savedIds = () => new Set(all('SELECT uuid FROM stations').map((r) => r.uuid))

export async function searchStations(query: string): Promise<Station[]> {
  const common = 'hidebroken=true&order=clickcount&reverse=true&limit=60'
  const text = encodeURIComponent(query.trim())
  const lists = query.trim()
    ? await Promise.all([radio(`search?name=${text}&${common}`), radio(`search?tag=${text.toLowerCase()}&${common}`)])
    : [await radio(`search?${common}`)]
  const saved = savedIds()
  const seen = new Set<string>()
  return lists.flat()
    .filter((s) => !s.hls && s.url_resolved && !seen.has(s.stationuuid) && seen.add(s.stationuuid))
    .map((s) => ({
      uuid: s.stationuuid, name: String(s.name).trim(), url: s.url_resolved,
      icon: /^https:/.test(s.favicon) ? s.favicon : '',
      detail: [s.country, String(s.tags ?? '').split(',').filter(Boolean).slice(0, 2).join(', ')].filter(Boolean).join(', '),
      saved: saved.has(s.stationuuid)
    }))
}

export const getSavedStations = (): Station[] =>
  all('SELECT * FROM stations ORDER BY name COLLATE NOCASE').map((r) => ({ uuid: r.uuid, name: r.name, url: r.url, icon: r.icon, detail: r.detail, saved: true }))

export function setStationSaved(station: Station, saved: boolean): void {
  if (saved) {
    run('INSERT OR REPLACE INTO stations (uuid, name, url, icon, detail, added_at) VALUES (?, ?, ?, ?, ?, ?)',
      station.uuid, station.name, station.url, station.icon, station.detail, Date.now())
  } else run('DELETE FROM stations WHERE uuid = ?', station.uuid)
}
