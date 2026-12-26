import { useEffect, useState } from 'react'
import { BookHeadphones, Check, CircleCheck, FolderPlus, Play, RefreshCw } from 'lucide-react'
import type { BookDetail } from '@shared/types'
import { api } from '../api'
import { Art, Button, Empty, Page, Progress, SearchBox } from '../components/ui'
import { clock, length } from '../format'
import { fail, updateSettings, useData } from '../state/data'
import { go } from '../state/nav'
import { current, playBook, usePlayer } from '../state/player'

export function BooksView() {
  const { books, settings, scans } = useData()
  const [query, setQuery] = useState('')
  const addFolder = async () => {
    const folder = await api.pickFolder()
    if (folder && settings) await updateSettings({ audiobookFolders: [...new Set([...settings.audiobookFolders, folder])] })
  }
  const shown = books.filter((b) => `${b.title} ${b.author}`.toLowerCase().includes(query.trim().toLowerCase()))
  if (!books.length) {
    return (
      <Page title="Audiobooks">
        <Empty icon={BookHeadphones} title="No audiobooks yet" actions={<Button tone="bulb" icon={FolderPlus} onClick={() => addFolder().catch(fail)}>Add audiobooks folder</Button>}>
          Works with M4B and MP3 books. Keep each multi-file book in its own folder. LibriVox has thousands of free ones to download.
        </Empty>
      </Page>
    )
  }
  return (
    <Page title="Audiobooks" actions={<>
      <SearchBox value={query} onChange={setQuery} placeholder="Search books" className="w-60" />
      <Button icon={RefreshCw} disabled={scans.books?.running} onClick={() => api.scan('books').catch(fail)}>Scan folders</Button>
    </>}>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-5">
        {shown.map((b) => (
          <button key={b.id} type="button" onClick={() => go({ name: 'book', id: b.id })} className="group text-left">
            <Art src={b.art} icon={BookHeadphones} size={36} className="mb-2 aspect-square w-full rounded-lg ring-bulb group-hover:ring-2" />
            <div className="line-clamp-2 font-semibold">{b.title}</div>
            <div className="truncate text-xs text-dim">{b.author}</div>
            {b.listened > 0 && !b.finished && <Progress value={b.listened / b.duration} className="mt-2" />}
            {b.finished && <div className="mt-1 text-xs text-bulb">Finished</div>}
          </button>
        ))}
      </div>
    </Page>
  )
}

export function BookView({ id }: { id: number }) {
  const version = useData((s) => s.versions.books)
  const playingFile = usePlayer((s) => { const item = current(s); return item?.kind === 'book' && item.id === id ? item.fileId : null })
  const time = usePlayer((s) => (playingFile ? Math.floor(s.time) : 0))
  const [book, setBook] = useState<BookDetail | null>(null)
  useEffect(() => { api.getBook(id).then(setBook, fail) }, [id, version])
  if (!book) return null
  const chapterNow = book.chapters.filter((c) => c.start <= (playingFile ? time : book.position)).length - 1

  return (
    <div className="flex flex-col gap-7 px-8 pb-10">
      <header className="flex gap-6">
        <Art src={book.art} icon={BookHeadphones} size={48} className="size-52 rounded-lg" />
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-2">
          <h1 className="display text-3xl leading-tight">{book.title}</h1>
          <p className="text-base text-dim">{book.author}</p>
          <p className="text-dim">{book.finished ? 'Finished' : book.listened > 0 ? `${length(book.duration - book.listened)} left of ${length(book.duration)}` : length(book.duration)}</p>
          {book.listened > 0 && !book.finished && <Progress value={book.listened / book.duration} className="w-72" />}
          <div className="mt-3 flex gap-2">
            <Button big tone="bulb" icon={Play} onClick={() => playBook(book)}>{book.listened > 0 && !book.finished ? 'Resume' : 'Play'}</Button>
            <Button big icon={book.finished ? CircleCheck : Check} onClick={() => api.setBookFinished(id, !book.finished).catch(fail)}>{book.finished ? 'Start over' : 'Mark finished'}</Button>
          </div>
        </div>
      </header>
      {(book.files.length > 1 || book.chapters.length > 1) && (
        <ol>
          {book.files.length > 1
            ? book.files.map((f) => <ChapterRow key={f.id} title={f.title} detail={clock(f.duration)} on={(playingFile ?? (book.listened ? book.fileId : null)) === f.id} onClick={() => playBook(book, f.id)} />)
            : book.chapters.map((c, i) => <ChapterRow key={c.start} title={c.title} detail={clock(c.start)} on={i === chapterNow && (!!playingFile || book.listened > 0)} onClick={() => playBook(book, book.fileId, c.start)} />)}
        </ol>
      )}
    </div>
  )
}

const ChapterRow = ({ title, detail, on, onClick }: { title: string; detail: string; on: boolean; onClick: () => void }) => (
  <li><button type="button" onClick={onClick} className={`flex h-11 w-full items-center justify-between gap-4 rounded-md px-3 text-left hover:bg-card ${on ? 'font-semibold text-bulb' : ''}`}>
    <span className="truncate">{title}</span><span className="font-normal text-dim tabular-nums">{detail}</span>
  </button></li>
)
