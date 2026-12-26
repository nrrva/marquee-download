import type { ReactNode } from 'react'
import { BookHeadphones, BookOpen, FolderPlus, ReceiptText, Play, Podcast, Search } from 'lucide-react'
import { episodeCode, ContinueCard, Letterboard } from '../components/Poster'
import { Art, Button, Progress } from '../components/ui'
import { length } from '../format'
import { useData } from '../state/data'
import { go, openRead, openTitle, watch } from '../state/nav'
import { playEpisode, playTracks, resumeBook } from '../state/player'

const Row = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-3">
    <h2 className="px-8 text-lg font-bold">{title}</h2>
    <div className="flex gap-4 overflow-x-auto px-8 pb-2">{children}</div>
  </section>
)

export function HomeView() {
  const { tracks, continueWatching, episodesInProgress, books, reads, titles } = useData()
  const openReads = reads.filter((r) => r.lastReadAt && r.progress > 0 && r.progress < 0.99).slice(0, 8)
  const played = tracks.filter((t) => t.lastPlayedAt).sort((a, b) => b.lastPlayedAt! - a.lastPlayedAt!).slice(0, 16)
  const recent = played.length ? played : tracks.slice(0, 16)
  const openBooks = books.filter((b) => b.listened > 0 && !b.finished).slice(0, 8)
  const [lead, ...others] = continueWatching
  const nothing = !tracks.length && !titles.length && !episodesInProgress.length && !books.length && !reads.length

  if (nothing) return <Welcome />
  return (
    <div className="flex flex-col gap-9 pb-10">
      {lead && (
        <section className="relative mx-8 flex min-h-80 items-end overflow-hidden always-dark rounded-xl bg-card">
          <div className="absolute inset-0">
            {lead.title.backdrop ? <img src={lead.title.backdrop} alt="" className="size-full object-cover" /> : <div className="opacity-40 h-full"><Letterboard name="" wide /></div>}
            <div className="absolute inset-0 bg-linear-to-r from-page/90 to-transparent" />
          </div>
          <div className="relative flex max-w-xl flex-col gap-3 p-8">
            <h1 className="display text-4xl leading-tight">{lead.title.name}</h1>
            <p className="text-dim">
              {[episodeCode(lead.video.season, lead.video.episode), lead.video.name].filter(Boolean).join(', ')}
              {lead.video.position > 0 && <span className={lead.video.episode !== null ? 'ml-3' : ''}>{length(lead.video.duration - lead.video.position)} left</span>}
            </p>
            {lead.video.position > 0 && <Progress value={lead.video.position / lead.video.duration} className="w-64" />}
            <div className="mt-2 flex gap-2">
              <Button big tone="bulb" icon={Play} onClick={() => watch(lead.title.id, lead.video.id)}>{lead.video.position > 0 ? 'Resume' : 'Play'}</Button>
              <Button big onClick={() => openTitle(lead.title.id)}>Details</Button>
            </div>
          </div>
        </section>
      )}
      {others.length > 0 && <Row title="Continue watching">{others.map((item) => <ContinueCard key={item.video.id} item={item} />)}</Row>}
      {(episodesInProgress.length > 0 || openBooks.length > 0) && (
        <Row title="Keep listening">
          {openBooks.map((b) => <Listen key={`b${b.id}`} art={b.art} icon={BookHeadphones} title={b.title} detail={`${length(b.duration - b.listened)} left`} progress={b.listened / b.duration} onClick={() => resumeBook(b.id)} />)}
          {episodesInProgress.map((e) => <Listen key={e.id} art={e.art} icon={Podcast} title={e.title} detail={e.podcastTitle} progress={e.duration ? e.position / e.duration : 0} onClick={() => playEpisode(e)} />)}
        </Row>
      )}
      {openReads.length > 0 && (
        <Row title="Keep reading">
          {openReads.map((r) => <Listen key={r.id} art={r.cover} icon={BookOpen} title={r.title} detail={r.author || r.format.toUpperCase()} progress={r.progress} onClick={() => openRead(r.id)} />)}
        </Row>
      )}
      {recent.length > 0 && (
        <Row title={played.length ? 'Recently played' : 'New in your music'}>
          {recent.map((t, i) => (
            <button key={t.id} type="button" onClick={() => playTracks(recent, i)} className="group w-40 shrink-0 text-left">
              <Art src={t.art} size={32} className="mb-2 aspect-square w-full rounded-lg ring-bulb group-hover:ring-2" />
              <div className="truncate font-semibold">{t.title}</div>
              <div className="truncate text-xs text-dim">{t.artist}</div>
            </button>
          ))}
        </Row>
      )}
      {!lead && titles.length > 0 && (
        <Row title="New in Movies & TV">
          {titles.slice(0, 14).map((t) => (
            <button key={t.id} type="button" onClick={() => openTitle(t.id)} aria-label={t.name} className="aspect-[2/3] w-40 shrink-0 overflow-hidden rounded-lg bg-card ring-bulb hover:ring-2">
              {t.poster ? <img src={t.poster} alt="" className="size-full object-cover" /> : <Letterboard name={t.name} />}
            </button>
          ))}
        </Row>
      )}
    </div>
  )
}

const Listen = ({ art, icon, title, detail, progress, onClick }: { art: string | null; icon: typeof Podcast; title: string; detail: string; progress: number; onClick: () => void }) => (
  <button type="button" onClick={onClick} className="flex w-80 shrink-0 items-center gap-3 rounded-lg bg-card p-2.5 text-left hover:bg-raised">
    <Art src={art} icon={icon} className="size-16 rounded" />
    <div className="min-w-0 flex-1">
      <div className="truncate font-semibold">{title}</div>
      <div className="truncate text-xs text-dim">{detail}</div>
      <Progress value={progress} className="mt-2" />
    </div>
  </button>
)

function Welcome() {
  const starts = [
    { icon: Search, title: 'Find music', text: 'Search any artist and download their songs.', action: 'Find music', run: () => go({ name: 'music', tab: 'find' }) },
    { icon: FolderPlus, title: 'Add movies and shows', text: 'Choose the folders where your video files are.', action: 'Choose folders', run: () => go({ name: 'settings' }) },
    { icon: Podcast, title: 'Follow a podcast', text: 'New episodes show up on their own.', action: 'Find podcasts', run: () => go({ name: 'podcasts' }) },
    { icon: ReceiptText, title: 'See what you pay for now', text: 'List your subscriptions and track what you save by canceling.', action: 'List subscriptions', run: () => go({ name: 'subscriptions' }) }
  ]
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-8 py-10">
      <div>
        <h1 className="display text-4xl">What’s playing first?</h1>
        <p className="mt-3 text-base text-dim">Everything you add stays on this PC. Start anywhere.</p>
      </div>
      <ul className="flex flex-col divide-y divide-line border-y border-line">
        {starts.map(({ icon: Icon, title, text, action, run }) => (
          <li key={title} className="flex items-center gap-5 py-5">
            <Icon size={22} className="text-bulb" aria-hidden />
            <div className="flex-1"><h2 className="text-base font-bold">{title}</h2><p className="text-dim">{text}</p></div>
            <Button onClick={run}>{action}</Button>
          </li>
        ))}
      </ul>
    </div>
  )
}
