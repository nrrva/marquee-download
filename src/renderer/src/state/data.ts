import { create } from 'zustand'
import type { Book, ContinueItem, Download, Episode, HelperStatus, Playlist, Photo, Podcast, Read, ScanScope, ScanStatus, Settings, Title, Track, UpdateStatus } from '@shared/types'
import { api } from '../api'
import { messageOf } from '../format'

interface Data {
  tracks: Track[]
  playlists: Playlist[]
  titles: Title[]
  continueWatching: ContinueItem[]
  podcasts: Podcast[]
  episodesInProgress: Episode[]
  books: Book[]
  reads: Read[]
  photos: Photo[]
  downloads: Download[]
  helpers: HelperStatus[]
  scans: Partial<Record<ScanScope, ScanStatus>>
  settings: Settings | null
  update: UpdateStatus | null
  /** Bumped on every change so open detail screens know to reload. */
  versions: { music: number; video: number; podcasts: number; books: number }
  loaded: boolean
  toast: { id: number; text: string; bad: boolean } | null
}

export const useData = create<Data>(() => ({
  tracks: [], playlists: [], titles: [], continueWatching: [], podcasts: [], episodesInProgress: [], books: [], reads: [], photos: [],
  downloads: [], helpers: [], scans: {}, settings: null, update: null, versions: { music: 0, video: 0, podcasts: 0, books: 0 }, loaded: false, toast: null
}))

const set = useData.setState
const bump = (key: keyof Data['versions']) => set((s) => ({ versions: { ...s.versions, [key]: s.versions[key] + 1 } }))

export const reload = {
  async music() {
    const [tracks, playlists] = await Promise.all([api.getTracks(), api.getPlaylists()])
    set({ tracks, playlists })
    bump('music')
  },
  async video() {
    const [titles, continueWatching] = await Promise.all([api.getTitles(), api.getContinueWatching()])
    set({ titles, continueWatching })
    bump('video')
  },
  async podcasts() {
    const [podcasts, episodesInProgress] = await Promise.all([api.getPodcasts(), api.getEpisodesInProgress()])
    set({ podcasts, episodesInProgress })
    bump('podcasts')
  },
  async books() {
    set({ books: await api.getBooks() })
    bump('books')
  },
  async reads() {
    set({ reads: await api.getReads() })
  },
  async photos() {
    set({ photos: await api.getPhotos() })
  }
}

export function startData(): void {
  const { on } = window.marquee
  on('music-changed', () => void reload.music())
  on('video-changed', () => void reload.video())
  on('podcasts-changed', () => void reload.podcasts())
  on('books-changed', () => void reload.books())
  on('reads-changed', () => void reload.reads())
  on('photos-changed', () => void reload.photos())
  on('downloads', (downloads) => set({ downloads }))
  on('helpers', (helpers) => set({ helpers }))
  on('update', (update) => set({ update }))
  on('scan', (status) => set((s) => ({ scans: { ...s.scans, [status.scope]: status } })))
  void Promise.all([
    reload.music(), reload.video(), reload.podcasts(), reload.books(), reload.reads(), reload.photos(),
    api.getDownloads().then((downloads) => set({ downloads })),
    api.getHelpers().then((helpers) => set({ helpers })),
    api.getUpdate().then((update) => set({ update })),
    api.getSettings().then((settings) => set({ settings }))
  ]).then(() => set({ loaded: true }), fail)
}

export async function updateSettings(patch: Partial<Settings>): Promise<void> {
  set({ settings: await api.saveSettings(patch) })
}

let toastId = 0
export function notify(text: string, bad = false): void {
  const id = ++toastId
  set({ toast: { id, text, bad } })
  setTimeout(() => useData.getState().toast?.id === id && set({ toast: null }), bad ? 7000 : 3500)
}
export const fail = (error: unknown) => notify(messageOf(error), true)
