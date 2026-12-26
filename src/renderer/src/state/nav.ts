import { create } from 'zustand'

export type SettingsTab = 'general' | 'storage' | 'backup' | 'phone' | 'smart'
export type View =
  | { name: 'home' }
  | { name: 'music'; tab: 'songs' | 'mixes' | 'playlists' | 'liked' | 'find' }
  | { name: 'playlist'; id: number }
  | { name: 'video' }
  | { name: 'podcasts' }
  | { name: 'podcast'; id: number }
  | { name: 'books' }
  | { name: 'book'; id: number }
  | { name: 'radio' }
  | { name: 'artist'; id: string; label: string }
  | { name: 'reading' }
  | { name: 'photos' }
  | { name: 'notes' }
  | { name: 'subscriptions' }
  | { name: 'documents' }
  | { name: 'sheets' }
  | { name: 'studio' }
  | { name: 'tools' }
  | { name: 'convert' }
  | { name: 'tasks' }
  | { name: 'study' }
  | { name: 'budget' }
  | { name: 'themes' }
  | { name: 'downloads' }
  | { name: 'vault' }
  | { name: 'mail' }
  | { name: 'pdf' }
  | { name: 'slides' }
  | { name: 'settings'; tab?: SettingsTab }

export type Panel = 'lyrics' | 'queue' | 'sound'

interface Nav {
  view: View
  back: View[]
  /** Movie or show whose details are open. */
  titleId: number | null
  /** Book open in the reader. */
  readingId: number | null
  /** Passage to open the book at. */
  readingAt: { section: number; text: string } | null
  /** Beside the page: lyrics, what's next, or sound settings. */
  panel: Panel | null
  /** Video on screen. */
  watching: { titleId: number; videoId: number } | null
}

export const useNav = create<Nav>(() => ({ view: { name: 'home' }, back: [], titleId: null, readingId: null, readingAt: null, panel: null, watching: null }))

export const togglePanel = (panel: Panel) => useNav.setState((s) => ({ panel: s.panel === panel ? null : panel }))

export const go = (view: View) =>
  useNav.setState((s) => (JSON.stringify(s.view) === JSON.stringify(view) ? s : { view, back: [...s.back.slice(-30), s.view] }))
export const goBack = () => useNav.setState((s) => (s.back.length ? { view: s.back.at(-1)!, back: s.back.slice(0, -1) } : s))
export const openTitle = (titleId: number | null) => useNav.setState({ titleId })
export const openRead = (readingId: number | null, readingAt: Nav['readingAt'] = null) => useNav.setState({ readingId, readingAt })
export const watch = (titleId: number, videoId: number) => useNav.setState({ watching: { titleId, videoId } })
export const stopWatching = () => useNav.setState({ watching: null })
