import { lazy, Suspense, useEffect, useRef } from 'react'
import { ArrowLeft } from 'lucide-react'
import { ArtistView } from './components/FindMusic'
import { Backdrop } from './components/Backdrop'
import { PlayerBar } from './components/PlayerBar'
import { SidePanel } from './components/SidePanel'
import { Sidebar } from './components/Sidebar'
import { IconButton } from './components/ui'
import { useData } from './state/data'
import { goBack, useNav } from './state/nav'
import { skip, toggle } from './state/player'
import { BooksView, BookView } from './views/Books'
import { DownloadsView } from './views/Downloads'
import { HomeView } from './views/Home'
import { MusicView, PlaylistView } from './views/Music'
import { NotesView } from './views/Notes'
import { PhotosView } from './views/Photos'
import { PodcastsView, PodcastView } from './views/Podcasts'
import { RadioView } from './views/Radio'
import { Reader } from './views/Reader'
import { ReadingView } from './views/Reading'
import { SettingsView } from './views/Settings'
import { StudyView } from './views/Study'
import { SubscriptionsView } from './views/Subscriptions'
import { TasksView } from './views/Tasks'
import { ThemesView } from './views/Themes'
import { VaultView } from './views/Vault'
import { TitleModal } from './views/TitleModal'
import { VideoPlayer } from './views/VideoPlayer'
import { VideoView } from './views/Video'

// The editors are large, so they load the first time they're opened.
const DocumentsView = lazy(() => import('./views/Documents'))
const SheetsView = lazy(() => import('./views/Sheets'))
const ConvertView = lazy(() => import('./views/Convert'))
const VideoToolsView = lazy(() => import('./views/VideoTools'))
const BudgetView = lazy(() => import('./views/Budget'))
const MailView = lazy(() => import('./views/Mail'))
const PdfView = lazy(() => import('./views/Pdf'))
const SlidesView = lazy(() => import('./views/Slides'))
const StudioView = lazy(() => import('./views/Studio'))

export function App() {
  const { view, back, titleId, readingId, watching } = useNav()
  const toast = useData((s) => s.toast)
  const loaded = useData((s) => s.loaded)
  const scroller = useRef<HTMLElement>(null)
  const key = 'id' in view ? `${view.name}:${view.id}` : 'tab' in view ? `${view.name}:${view.tab}` : view.name

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useNav.getState().watching || useNav.getState().readingId !== null) return
      const target = e.target as HTMLElement
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) && (target as HTMLInputElement).type !== 'range') return
      if (target.isContentEditable || target.closest('[role=grid]') || ['studio', 'tools', 'slides', 'pdf'].includes(useNav.getState().view.name)) return
      if (e.key === ' ' && target.tagName !== 'BUTTON') { e.preventDefault(); toggle() }
      else if (e.ctrlKey && e.key === 'ArrowRight') skip(10)
      else if (e.ctrlKey && e.key === 'ArrowLeft') skip(-10)
      else if (e.altKey && e.key === 'ArrowLeft') goBack()
    }
    const onMouse = (e: MouseEvent) => e.button === 3 && !useNav.getState().watching && goBack()
    window.addEventListener('keydown', onKey)
    window.addEventListener('mouseup', onMouse)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mouseup', onMouse)
    }
  }, [])

  return (
    <div className="flex h-full flex-col">
      <Backdrop />
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="drag flex h-14 shrink-0 items-center px-5">
            {/* The editors have their own way back, to their list of files. */}
            {!['documents', 'sheets', 'studio', 'slides'].includes(view.name) && <IconButton icon={ArrowLeft} label="Back" onClick={goBack} disabled={!back.length} />}
          </div>
          <main ref={scroller} key={key} className={`relative min-h-0 flex-1 overflow-y-auto ${['studio', 'tools'].includes(view.name) ? 'always-dark' : ['documents', 'sheets', 'slides', 'pdf', 'mail'].includes(view.name) ? 'solid' : ''}`}>
            {loaded && (
              view.name === 'home' ? <HomeView />
              : view.name === 'music' ? <MusicView tab={view.tab} scroller={scroller} />
              : view.name === 'playlist' ? <PlaylistView id={view.id} scroller={scroller} />
              : view.name === 'video' ? <VideoView />
              : view.name === 'podcasts' ? <PodcastsView />
              : view.name === 'podcast' ? <PodcastView id={view.id} />
              : view.name === 'books' ? <BooksView />
              : view.name === 'book' ? <BookView id={view.id} />
              : view.name === 'radio' ? <RadioView />
              : view.name === 'artist' ? <ArtistView id={view.id} label={view.label} />
              : view.name === 'reading' ? <ReadingView />
              : view.name === 'photos' ? <PhotosView />
              : view.name === 'notes' ? <NotesView />
              : view.name === 'documents' ? <Suspense><DocumentsView /></Suspense>
              : view.name === 'sheets' ? <Suspense><SheetsView /></Suspense>
              : view.name === 'studio' ? <Suspense><StudioView /></Suspense>
              : view.name === 'convert' ? <Suspense><ConvertView /></Suspense>
              : view.name === 'tools' ? <Suspense><VideoToolsView /></Suspense>
              : view.name === 'tasks' ? <TasksView />
              : view.name === 'study' ? <StudyView />
              : view.name === 'budget' ? <Suspense><BudgetView /></Suspense>
              : view.name === 'subscriptions' ? <SubscriptionsView />
              : view.name === 'themes' ? <ThemesView />
              : view.name === 'vault' ? <VaultView />
              : view.name === 'mail' ? <Suspense><MailView /></Suspense>
              : view.name === 'pdf' ? <Suspense><PdfView /></Suspense>
              : view.name === 'slides' ? <Suspense><SlidesView /></Suspense>
              : view.name === 'downloads' ? <DownloadsView />
              : <SettingsView tab={view.tab ?? 'general'} />
            )}
          </main>
        </div>
        <SidePanel />
      </div>
      <PlayerBar />
      {titleId !== null && !watching && <TitleModal key={titleId} id={titleId} />}
      {readingId !== null && <Reader key={readingId} id={readingId} />}
      {watching && <VideoPlayer key={watching.videoId} {...watching} />}
      <div role="status" className="pointer-events-none fixed inset-x-0 bottom-28 z-[60] flex justify-center">
        {toast && <p key={toast.id} className={`max-w-lg rounded-lg border border-line bg-raised px-4 py-3 font-semibold shadow-2xl ${toast.bad ? 'text-bad' : ''}`}>{toast.text}</p>}
      </div>
    </div>
  )
}
