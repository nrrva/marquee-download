import { create } from 'zustand'
import type { BookDetail, Episode, Station, Track } from '@shared/types'
import { api } from '../api'
import { beforeClosing } from './closing'
import { fail, notify, reload } from './data'

export interface Item {
  key: string
  kind: 'track' | 'episode' | 'book' | 'radio'
  id: number
  /** The file within a book. */
  fileId?: number
  title: string
  subtitle: string
  art: string | null
  url: string
  duration: number
  start?: number
}

type Repeat = 'off' | 'all' | 'one'

interface Player {
  queue: Item[]
  /** The queue as it was before shuffling. */
  ordered: Item[]
  index: number
  playing: boolean
  loading: boolean
  time: number
  duration: number
  shuffle: boolean
  repeat: Repeat
  volume: number
  muted: boolean
  /** Playback speed for podcasts and audiobooks. Music always plays at 1. */
  rate: number
}

function remember<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '') as T
  } catch {
    return fallback
  }
}

export const usePlayer = create<Player>(() => ({
  queue: [], ordered: [], index: -1, playing: false, loading: false, time: 0, duration: 0,
  shuffle: remember('shuffle', false), repeat: remember<Repeat>('repeat', 'off'), volume: remember('volume', 0.8), muted: false, rate: remember('rate', 1)
}))

const get = usePlayer.getState
const set = usePlayer.setState
export const current = (s: Player = get()): Item | undefined => s.queue[s.index]
export const isSpoken = (item?: Item) => item?.kind === 'episode' || item?.kind === 'book'

usePlayer.subscribe((s, before) => {
  for (const key of ['shuffle', 'repeat', 'volume', 'rate'] as const) if (s[key] !== before[key]) localStorage.setItem(key, JSON.stringify(s[key]))
  // Hearing is logarithmic: squaring makes the slider feel even.
  audio.volume = s.volume ** 2
  audio.muted = s.muted
})

// ---------------------------------------------------------------- playback

const audio = new Audio()
audio.preload = 'auto'
audio.volume = get().volume ** 2

let listened = 0
let lastTick = 0
let lastSave = 0
let counted = false
let failures = 0

function savePlace(): Promise<void> | undefined {
  const item = current()
  if (!item || !audio.currentTime) return undefined
  lastSave = Date.now()
  if (item.kind === 'episode') return api.saveEpisodeProgress(item.id, audio.currentTime, audio.duration || item.duration)
  if (item.kind === 'book') return api.saveBookProgress(item.id, item.fileId!, audio.currentTime)
  return undefined
}

function load(index: number, start?: number): void {
  const item = get().queue[index]
  if (!item) return
  listened = 0
  counted = false
  set({ index, time: start ?? item.start ?? 0, duration: item.duration, loading: true })
  audio.src = item.url
  audio.defaultPlaybackRate = audio.playbackRate = isSpoken(item) ? get().rate : 1
  const from = start ?? item.start ?? 0
  if (from > 0) audio.addEventListener('loadedmetadata', () => (audio.currentTime = from), { once: true })
  void audio.play().catch(() => {}) // Real problems arrive as an 'error' event.
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: item.title, artist: item.subtitle, artwork: item.art ? [{ src: item.art, sizes: '512x512' }] : []
    })
  }
}

audio.addEventListener('play', () => set({ playing: true }))
audio.addEventListener('playing', () => {
  failures = 0
  lastTick = audio.currentTime
  set({ playing: true, loading: false })
})
audio.addEventListener('waiting', () => set({ loading: true }))
audio.addEventListener('pause', () => {
  set({ playing: false })
  savePlace()
  refreshProgress()
})
audio.addEventListener('durationchange', () => Number.isFinite(audio.duration) && set({ duration: audio.duration }))
audio.addEventListener('timeupdate', () => {
  const item = current()
  const step = audio.currentTime - lastTick
  if (step > 0 && step < 2) listened += step
  lastTick = audio.currentTime
  set({ time: audio.currentTime })
  if (item?.kind === 'track' && !counted && listened > Math.min(20, (audio.duration || 40) / 2)) {
    counted = true
    void api.markPlayed(item.id)
  }
  if (isSpoken(item) && Date.now() - lastSave > 5000) void savePlace()
  if (Number.isFinite(audio.duration) && 'mediaSession' in navigator) {
    navigator.mediaSession.setPositionState({ duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: audio.playbackRate })
  }
})
audio.addEventListener('ended', () => {
  savePlace()
  refreshProgress()
  if (get().repeat === 'one' && current()?.kind === 'track') {
    audio.currentTime = 0
    void audio.play()
  } else advance(1, true)
})
audio.addEventListener('error', () => {
  const item = current()
  if (!item || !audio.getAttribute('src')) return
  set({ playing: false, loading: false })
  notify(item.kind === 'radio' ? `${item.title} isn’t broadcasting right now. Try another station.` : `Couldn’t play “${item.title}”. The file may have moved, or you may be offline.`, true)
  if (item.kind === 'track' && ++failures < 3) advance(1, true)
})
beforeClosing(savePlace)

function refreshProgress(): void {
  const kind = current()?.kind
  if (kind === 'episode') void reload.podcasts()
  if (kind === 'book') void reload.books()
}

function advance(step: 1 | -1, automatic = false): void {
  const { queue, index, repeat } = get()
  const next = index + step
  if (queue[next]) load(next)
  else if (queue.length && repeat === 'all' && queue[0].kind === 'track') load(step > 0 ? 0 : queue.length - 1)
  else if (automatic) set({ playing: false, loading: false })
}

function shuffled<T>(items: T[]): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

function begin(items: Item[], index: number, start?: number): void {
  if (!items[index]) return
  savePlace()
  const first = items[index]
  const mix = get().shuffle && first.kind === 'track'
  const queue = mix ? [first, ...shuffled(items.filter((_, i) => i !== index))] : items
  set({ queue, ordered: items })
  load(mix ? 0 : index, start)
}

// ---------------------------------------------------------------- what screens call

const fromTrack = (t: Track): Item => ({ key: `track:${t.id}`, kind: 'track', id: t.id, title: t.title, subtitle: t.artist, art: t.art, url: t.url, duration: t.duration })

export const playTracks = (tracks: Track[], index = 0) => begin(tracks.map(fromTrack), index)

export function shuffleTracks(tracks: Track[]): void {
  set({ shuffle: true })
  begin(tracks.map(fromTrack), Math.floor(Math.random() * tracks.length))
}

export function playNext(track: Track): void {
  const { queue, ordered, index } = get()
  if (current()?.kind !== 'track') return playTracks([track])
  const item = fromTrack(track)
  set({ queue: [...queue.slice(0, index + 1), item, ...queue.slice(index + 1)], ordered: [...ordered, item] })
  notify(`“${track.title}” plays next`)
}

export const playEpisode = (e: Episode) =>
  begin([{ key: `episode:${e.id}`, kind: 'episode', id: e.id, title: e.title, subtitle: e.podcastTitle, art: e.art, url: e.url, duration: e.duration, start: e.position }], 0)

export function playBook(book: BookDetail, fileId = book.fileId, position = fileId === book.fileId ? book.position : 0): void {
  const items = book.files.map((f): Item => ({
    key: `book:${book.id}:${f.id}`, kind: 'book', id: book.id, fileId: f.id, art: book.art, url: f.url, duration: f.duration,
    title: book.title, subtitle: book.files.length > 1 ? f.title : book.author
  }))
  begin(items, Math.max(0, items.findIndex((i) => i.fileId === fileId)), position)
}

export const resumeBook = (id: number) => api.getBook(id).then((book) => book && playBook(book), fail)

export const playStation = (s: Station) =>
  begin([{ key: `radio:${s.uuid}`, kind: 'radio', id: 0, title: s.name, subtitle: s.detail || 'Radio', art: s.icon || null, url: s.url, duration: 0 }], 0)

export function toggle(): void {
  const item = current()
  if (!item) return
  if (!audio.paused) audio.pause()
  else if (item.kind === 'radio' || audio.error) load(get().index, get().time) // Rejoin the broadcast live.
  else void audio.play().catch(() => {})
}
export const pause = () => audio.pause()
export const next = () => advance(1)
export function previous(): void {
  if (audio.currentTime > 4 || get().index === 0) seek(0)
  else advance(-1)
}
export function seek(time: number): void {
  if (current()?.kind === 'radio') return
  const target = Math.max(0, Math.min(time, audio.duration || Infinity))
  audio.currentTime = target
  set({ time: target })
}
export const skip = (seconds: number) => seek(audio.currentTime + seconds)
export const setVolume = (volume: number) => set({ volume, muted: false })
export const toggleMute = () => set((s) => ({ muted: !s.muted }))
export const cycleRepeat = () => set((s) => ({ repeat: s.repeat === 'off' ? 'all' : s.repeat === 'all' ? 'one' : 'off' }))
export function setRate(rate: number): void {
  set({ rate })
  if (isSpoken(current())) audio.defaultPlaybackRate = audio.playbackRate = rate
}
export function toggleShuffle(): void {
  const { shuffle, ordered, queue, index } = get()
  const item = queue[index]
  if (!item) return set({ shuffle: !shuffle })
  if (shuffle) set({ shuffle: false, queue: ordered, index: Math.max(0, ordered.findIndex((i) => i.key === item.key)) })
  else set({ shuffle: true, queue: [item, ...shuffled(queue.filter((_, i) => i !== index))], index: 0 })
}
/** Stops a song or book that was just deleted. */
export function forget(kind: Item['kind'], id: number): void {
  if (current()?.kind === kind && current()?.id === id) {
    audio.pause()
    audio.removeAttribute('src')
    set({ queue: [], ordered: [], index: -1, time: 0, duration: 0, playing: false })
  } else {
    const item = current()
    const queue = get().queue.filter((i) => i.kind !== kind || i.id !== id)
    set({ queue, ordered: get().ordered.filter((i) => i.kind !== kind || i.id !== id), index: item ? queue.indexOf(item) : -1 })
  }
}

// Windows sends its media keys, headset buttons and the volume flyout here,
// whether or not Marquee is in front.
if ('mediaSession' in navigator) {
  const session = navigator.mediaSession
  session.setActionHandler('play', toggle)
  session.setActionHandler('pause', toggle)
  session.setActionHandler('previoustrack', () => (isSpoken(current()) ? skip(-15) : previous()))
  session.setActionHandler('nexttrack', () => (isSpoken(current()) ? skip(30) : next()))
  session.setActionHandler('seekbackward', () => skip(-15))
  session.setActionHandler('seekforward', () => skip(30))
  session.setActionHandler('seekto', (d) => d.seekTime !== undefined && seek(d.seekTime))
}
