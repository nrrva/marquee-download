import { useCallback, useEffect, useRef, useState } from 'react'
import { AArrowDown, AArrowUp, ArrowLeft, ArrowRight, ArrowRightLeft, FileDown, List, Search, SunMoon, Volume2, X } from 'lucide-react'
import type { BookHits, ReadDetail } from '@shared/types'
import { api } from '../api'
import { IconButton, Menu, Progress, SearchBox } from '../components/ui'
import { AloudBar } from '../components/AloudBar'
import { closeAloud, readAloud, useAloud } from '../state/aloud'
import { fail, notify, reload } from '../state/data'
import { openRead, useNav } from '../state/nav'
import { Hit } from './Reading'

const THEMES = [
  { name: 'Dark', page: '#0b0b0d', ink: '#d9d6df', link: '#ffbf47' },
  { name: 'Paper', page: '#f3efe6', ink: '#26221b', link: '#7a4b00' },
  { name: 'White', page: '#ffffff', ink: '#111111', link: '#1a4fb4' }
]

const stored = (key: string, fallback: number) => Number(localStorage.getItem(key) ?? fallback)

export function Reader({ id }: { id: number }) {
  const [book, setBook] = useState<ReadDetail | null>(null)
  const close = useCallback(() => { openRead(null); void reload.reads() }, [])
  useEffect(() => { api.getRead(id).then((b) => (b ? setBook(b) : close()), (e) => { fail(e); close() }) }, [id, close])
  if (!book) return null
  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-page">
      {book.format === 'epub' ? <Epub book={book} onClose={close} /> : book.format === 'cbz' ? <Comic book={book} onClose={close} /> : <Pdf book={book} onClose={close} />}
    </div>
  )
}

const Bar = ({ title, onClose, children }: { title: string; onClose: () => void; children?: React.ReactNode }) => (
  <header className="drag flex h-14 shrink-0 items-center gap-1 pr-40 pl-4">
    <IconButton icon={X} label="Close book" onClick={onClose} autoFocus />
    <h1 className="mr-auto truncate px-2 font-semibold">{title}</h1>
    {children}
  </header>
)

const Pdf = ({ book, onClose }: { book: ReadDetail; onClose: () => void }) => {
  // The PDF viewer is Chromium's own, so its page number isn't readable from here.
  useEffect(() => { if (!book.progress) void api.saveReadPlace(book.id, 0, 0, 0.01) }, [book])
  return <><Bar title={book.title} onClose={onClose} /><iframe title={book.title} src={book.sections[0]} className="min-h-0 flex-1 border-0" /></>
}

function Epub({ book, onClose }: { book: ReadDetail; onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const from = useRef(useNav.getState().readingAt)
  const target = useRef<{ offset?: number; anchor?: string; text?: string }>(from.current ? { text: from.current.text } : { offset: book.offset })
  const [section, setSection] = useState(Math.min(from.current?.section ?? book.section, book.sections.length - 1))
  const [finding, setFinding] = useState(false)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<BookHits | null>(null)
  const [saving, setSaving] = useState<{ x: number; y: number } | null>(null)
  useEffect(() => {
    if (query.trim().length < 2) return setFound(null)
    const timer = setTimeout(() => api.findInBook(book.id, query).then(setFound, fail), 250)
    return () => clearTimeout(timer)
  }, [book.id, query])
  const [html, setHtml] = useState('')
  const [size, setSize] = useState(() => stored('reader-size', 19))
  const [theme, setTheme] = useState(() => stored('reader-theme', 0))
  const [contents, setContents] = useState(false)
  const [offset, setOffset] = useState(book.offset)

  useEffect(() => { api.getChapter(book.id, section).then(setHtml, fail) }, [book.id, section])
  useEffect(() => localStorage.setItem('reader-size', String(size)), [size])
  useEffect(() => localStorage.setItem('reader-theme', String(theme)), [theme])

  const go = useCallback((next: number, to: { offset?: number; anchor?: string; text?: string } = {}) => {
    if (next < 0 || next >= book.sections.length) return
    setContents(false)
    target.current = to
    if (next === section) return settle()
    setSection(next)
  }, [book.sections.length, section]) // eslint-disable-line

  const page = () => frame.current?.contentDocument?.scrollingElement as HTMLElement | null | undefined

  function settle(): void {
    const doc = frame.current?.contentDocument
    const el = page()
    if (!doc || !el) return
    const { offset: at, anchor, text } = target.current
    if (text) return void showText(doc, text)
    const spot = anchor ? (doc.getElementById(anchor) ?? doc.getElementsByName(anchor)[0]) : null
    if (spot) spot.scrollIntoView()
    else el.scrollTop = (at ?? 0) * Math.max(0, el.scrollHeight - el.clientHeight)
  }

  const turn = useCallback((direction: 1 | -1) => {
    const el = page()
    if (!el) return
    const limit = el.scrollHeight - el.clientHeight
    if (direction > 0 ? el.scrollTop >= limit - 2 : el.scrollTop <= 1) go(section + direction, { offset: direction > 0 ? 0 : 1 })
    else el.scrollBy({ top: direction * (el.clientHeight - 60) })
  }, [go, section])

  const onKey = useCallback((e: KeyboardEvent) => {
    const key = e.key
    if (key === 'Escape') contents ? setContents(false) : onClose()
    else if (key === 'ArrowRight' || key === 'PageDown' || (key === ' ' && !e.shiftKey)) turn(1)
    else if (key === 'ArrowLeft' || key === 'PageUp' || key === ' ') turn(-1)
    else return
    e.preventDefault()
  }, [turn, onClose, contents])

  useEffect(() => {
    const top = (e: KeyboardEvent) => (e.target as HTMLElement).tagName !== 'BUTTON' || e.key !== ' ' ? onKey(e) : undefined
    window.addEventListener('keydown', top)
    return () => window.removeEventListener('keydown', top)
  }, [onKey])

  // The frame is a separate document, so its events have to be attached each time it loads.
  const live = useRef({ onKey, go, section })
  live.current = { onKey, go, section }
  const onLoad = () => {
    const doc = frame.current?.contentDocument
    if (!doc) return
    let timer = 0
    settle()
    // Pictures change the height once they arrive.
    if (carryOn.current) { carryOn.current = false; aloud(true) } else closeAloud()
    void Promise.all([...doc.images].map((img) => img.decode().catch(() => {}))).then(settle)
    doc.addEventListener('keydown', (e) => live.current.onKey(e))
    doc.addEventListener('scroll', () => {
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        const el = page()
        if (!el) return
        const at = el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)
        target.current = { offset: at }
        setOffset(at)
        const s = live.current.section
        void api.saveReadPlace(book.id, s, at, (s + Math.min(1, at)) / book.sections.length)
      }, 250)
    })
    doc.addEventListener('click', (e) => {
      const link = (e.target as Element).closest?.('a')
      const href = link?.getAttribute('href')
      if (!href) return
      e.preventDefault()
      if (/^https?:/.test(href)) return void window.open(href)
      const [path, anchor] = href.split('#')
      const { section: s, go: jump } = live.current
      if (!path) return jump(s, { anchor })
      const wanted = decodeURIComponent(new URL(path, `http://x/${book.sections[s]}`).pathname.slice(1))
      jump(book.sections.indexOf(wanted), { anchor })
    })
  }

  const speaking = useAloud((s) => s.open)
  /** Set when reading rolls on to the next chapter by itself. */
  const carryOn = useRef(false)
  const aloud = (fromTop = false) => {
    const doc = frame.current?.contentDocument
    if (!doc) return
    const map = textMap(doc)
    // Starts at the first words on screen.
    let from = 0
    if (!fromTop) for (const { node, from: at } of map.nodes) {
      const range = doc.createRange()
      range.selectNodeContents(node)
      if (node.data.trim() && range.getBoundingClientRect().bottom > 10) { from = at; break }
    }
    void readAloud(map.text, from, {
      onPart: (a, b) => light(doc, map, a, b, true),
      onEnd: () => {
        const s = live.current.section
        if (s + 1 >= book.sections.length) return closeAloud()
        carryOn.current = true
        live.current.go(s + 1, { offset: 0 })
      }
    }).catch(fail)
  }

  const t = THEMES[theme % THEMES.length]
  const style = `<style>
    html { background: ${t.page} !important; color-scheme: ${theme ? 'light' : 'dark'}; scrollbar-width: thin; }
    body { max-width: 34em !important; margin: 0 auto !important; padding: 2em 1.5em 6em !important; background: none !important;
      font-size: ${size}px !important; line-height: 1.65 !important; font-family: Georgia, 'Times New Roman', serif; overflow-wrap: break-word; }
    body, body * { color: ${t.ink} !important; background-color: transparent !important; }
    a, a * { color: ${t.link} !important; }
    img, svg { max-width: 100% !important; max-height: 92vh; height: auto; }
  </style>`

  return (
    <>
      <Bar title={book.title} onClose={onClose}>
        <IconButton icon={Search} label="Find in this book" active={finding} onClick={() => { setFinding(!finding); setContents(false) }} />
        <IconButton icon={Volume2} label="Read aloud" active={speaking} onClick={() => (speaking ? closeAloud() : aloud())} />
        <IconButton icon={FileDown} label="Save a copy" onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setSaving({ x: b.right - 224, y: b.bottom }) }} />
        {book.contents.length > 0 && <IconButton icon={List} label="Contents" active={contents} onClick={() => { setContents(!contents); setFinding(false) }} />}
        <IconButton icon={AArrowDown} label="Smaller text" onClick={() => setSize(Math.max(13, size - 1))} />
        <IconButton icon={AArrowUp} label="Larger text" onClick={() => setSize(Math.min(34, size + 1))} />
        <IconButton icon={SunMoon} label={`Page color: ${t.name}`} onClick={() => setTheme((theme + 1) % THEMES.length)} />
      </Bar>
      <div className="relative flex min-h-0 flex-1" style={{ background: t.page }}>
        {/* Scripts never run in here: the sandbox leaves out allow-scripts. */}
        {html && <iframe ref={frame} title="Page" sandbox="allow-same-origin" srcDoc={html + style} onLoad={onLoad} className="flex-1 border-0" />}
        {finding && (
          <aside aria-label="Find in this book" className="absolute inset-y-0 right-0 flex w-96 flex-col gap-3 border-l border-line bg-card p-4">
            <SearchBox autoFocus value={query} onChange={setQuery} placeholder="Find in this book" className="bg-bg!" />
            {found && <p className="text-dim">{found.count ? `${found.count.toLocaleString()} ${found.close ? 'close ' : ''}${found.count === 1 ? 'match' : 'matches'}` : 'No matches in this book.'}</p>}
            <div className="min-h-0 flex-1 overflow-y-auto">{found?.hits.map((h, i) => <Hit key={i} hit={h} onClick={() => go(h.section, { text: h.match })} />)}</div>
          </aside>
        )}
        {saving && <Menu at={saving} onClose={() => setSaving(null)} items={(['pdf', 'txt'] as const).map((f) => ({ label: `Save as ${f.toUpperCase()}`, icon: FileDown, run: () => void api.saveBookCopy(book.id, f).then((name) => name && notify(`Saved ${name}`), fail) }))} />}
        {contents && (
          <nav aria-label="Contents" className="absolute inset-y-0 right-0 w-80 overflow-y-auto border-l border-line bg-card p-3">
            {book.contents.map((c, i) => (
              <button key={i} type="button" onClick={() => go(c.section, { anchor: c.anchor })} className={`block w-full rounded px-3 py-2 text-left hover:bg-raised ${c.section === section ? 'font-semibold text-bulb' : ''}`}>{c.label}</button>
            ))}
          </nav>
        )}
      </div>
      <AloudBar />
      <footer className="flex h-12 shrink-0 items-center gap-4 px-4">
        <IconButton icon={ArrowLeft} label="Previous chapter" disabled={section === 0} onClick={() => go(section - 1)} />
        <Progress value={(section + Math.min(1, offset)) / book.sections.length} className="flex-1" />
        <IconButton icon={ArrowRight} label="Next chapter" disabled={section === book.sections.length - 1} onClick={() => go(section + 1)} />
      </footer>
    </>
  )
}

interface TextMap { text: string; nodes: { node: Text; from: number }[] }
/** All the words on the page as one string, and which element each came from. */
function textMap(doc: Document): TextMap {
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, (node) => (node.parentElement?.closest('style, script') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT))
  const nodes: TextMap['nodes'] = []
  let text = ''
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    nodes.push({ node, from: text.length })
    text += node.data.replace(/\s/g, ' ')
  }
  return { text, nodes }
}

/** Highlights a stretch of the page. Gentle scrolling only moves when it's out of sight. */
function light(doc: Document, { nodes }: TextMap, from: number, to: number, gentle = false): void {
  const spot = (n: number) => { const i = nodes.findLastIndex((x) => x.from <= n); return { node: nodes[i].node, offset: Math.min(n - nodes[i].from, nodes[i].node.length) } }
  const [a, b] = [spot(from), spot(to - 1)]
  const range = doc.createRange()
  range.setStart(a.node, a.offset)
  range.setEnd(b.node, Math.min(b.offset + 1, b.node.length))
  const { top, bottom } = range.getBoundingClientRect()
  const page = doc.scrollingElement!
  if (!gentle) page.scrollTop += top - 140
  else if (top < 40 || bottom > page.clientHeight - 60) page.scrollBy({ top: top - 120, behavior: 'smooth' })
  doc.getSelection()?.removeAllRanges()
  doc.getSelection()?.addRange(range)
}

/** Scrolls to a passage and lights it up, even where it crosses italics or links. */
function showText(doc: Document, text: string): void {
  const map = textMap(doc)
  const pattern = new RegExp(text.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*'), 'i')
  const at = pattern.exec(map.text)
  if (at) light(doc, map, at.index, at.index + at[0].length)
}

function Comic({ book, onClose }: { book: ReadDetail; onClose: () => void }) {
  const [page, setPage] = useState(Math.min(book.section, book.sections.length - 1))
  const [rightToLeft, setRightToLeft] = useState(() => !!stored(`comic-rtl-${book.id}`, stored('comic-rtl', 0)))
  const total = book.sections.length
  const turn = useCallback((step: number) => setPage((p) => Math.max(0, Math.min(total - 1, p + step))), [total])

  useEffect(() => {
    void api.saveReadPlace(book.id, page, 0, (page + 1) / total)
    for (const next of [page + 1, page + 2]) if (book.sections[next]) new Image().src = book.sections[next]
  }, [book, page, total])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const forward = rightToLeft ? -1 : 1
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') turn(forward)
      else if (e.key === 'ArrowLeft') turn(-forward)
      else if (e.key === 'PageDown' || (e.key === ' ' && (e.target as HTMLElement).tagName !== 'BUTTON')) turn(1)
      else if (e.key === 'PageUp') turn(-1)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [rightToLeft, turn, onClose])

  return (
    <>
      <Bar title={book.title} onClose={onClose}>
        <span className="px-2 text-dim tabular-nums">{page + 1} of {total}</span>
        <IconButton icon={ArrowRightLeft} label={rightToLeft ? 'Reading right to left (manga)' : 'Reading left to right'} active={rightToLeft} onClick={() => {
          const next = !rightToLeft
          setRightToLeft(next)
          localStorage.setItem(`comic-rtl-${book.id}`, next ? '1' : '0')
          localStorage.setItem('comic-rtl', next ? '1' : '0')
        }} />
      </Bar>
      <div className="relative min-h-0 flex-1 bg-black" onWheel={(e) => Math.abs(e.deltaY) > 40 && turn(e.deltaY > 0 ? 1 : -1)}>
        <img src={book.sections[page]} alt={`Page ${page + 1}`} draggable={false} className="size-full object-contain" />
        <button type="button" aria-label="Left page" tabIndex={-1} onClick={() => turn(rightToLeft ? 1 : -1)} className="absolute inset-y-0 left-0 w-1/3" />
        <button type="button" aria-label="Right page" tabIndex={-1} onClick={() => turn(rightToLeft ? -1 : 1)} className="absolute inset-y-0 right-0 w-1/3" />
      </div>
    </>
  )
}
