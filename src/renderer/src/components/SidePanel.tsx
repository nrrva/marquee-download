import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Minus, Pencil, Plus, Search, X } from 'lucide-react'
import { lineAt, parseLyrics } from '@shared/lyrics'
import type { Lyrics } from '@shared/types'
import { api } from '../api'
import { messageOf } from '../format'
import { fail } from '../state/data'
import { togglePanel, useNav } from '../state/nav'
import { current, dropFromQueue, jumpTo, moveInQueue, seek, setBandGains, setCrossfade, usePlayer } from '../state/player'
import { BANDS, PRESETS } from '../state/sound'
import { Art, Button, IconButton, Range } from './ui'

const TITLES = { lyrics: 'Lyrics', queue: 'Up next', sound: 'Sound' }

export function SidePanel() {
  const panel = useNav((s) => s.panel)
  const playing = usePlayer((s) => s.index >= 0)
  if (!panel || !playing) return null
  return (
    <aside aria-label={TITLES[panel]} className="flex w-88 shrink-0 flex-col border-l border-line">
      <div className="drag flex h-14 shrink-0 items-center justify-between pl-5 pr-36"><h2 className="display text-base">{TITLES[panel]}</h2><IconButton icon={X} label="Close" onClick={() => togglePanel(panel)} /></div>
      {panel === 'lyrics' ? <LyricsPanel /> : panel === 'queue' ? <Queue /> : <Sound />}
    </aside>
  )
}

function LyricsPanel() {
  const item = usePlayer((s) => current(s))
  const [lyrics, setLyrics] = useState<Lyrics | null>(null)
  const [state, setState] = useState<'loading' | 'none' | 'ready' | 'edit'>('loading')
  const [problem, setProblem] = useState('')
  const [draft, setDraft] = useState('')
  const id = item?.kind === 'track' ? item.id : null
  const wanted = useRef(id)
  wanted.current = id
  const load = (search: boolean) => {
    if (id === null) return
    setState('loading')
    setProblem('')
    api.getLyrics(id, search).then((found) => {
      if (wanted.current !== id) return
      setLyrics(found)
      setState(found ? 'ready' : 'none')
    }, (error) => { if (wanted.current === id) { setLyrics(null); setProblem(messageOf(error)); setState('none') } })
  }
  useEffect(() => load(false), [id]) // eslint-disable-line
  if (id === null) return <p className="px-5 text-dim">Lyrics show here while a song is playing.</p>

  const save = (text: string, offset: number) => {
    setLyrics(text.trim() ? { text, offset, source: lyrics?.text === text ? lyrics.source : 'Added by you' } : null)
    setState(text.trim() ? 'ready' : 'none')
    api.saveLyrics(id, text, offset).catch(fail)
  }
  const edit = () => { setDraft(lyrics?.text ?? ''); setState('edit') }
  if (state === 'loading') return <p className="px-5 text-dim">Looking for lyrics…</p>
  if (state === 'edit') return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 px-5 pb-5">
      <textarea aria-label="Lyrics" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Paste the words here. Lines that start with a time, such as [01:23.45], follow the song."
        className="min-h-0 flex-1 resize-none rounded-md border border-line bg-bg p-3 leading-relaxed outline-none focus:border-bulb" />
      <div className="flex gap-2"><Button tone="bulb" onClick={() => save(draft, lyrics?.offset ?? 0)}>Save</Button><Button tone="ghost" onClick={() => setState(lyrics ? 'ready' : 'none')}>Cancel</Button></div>
    </div>
  )
  if (state === 'none' || !lyrics) return (
    <div className="flex flex-col items-start gap-3 px-5"><p className={problem ? 'text-bad' : 'text-dim'}>{problem || 'No lyrics were found for this song.'}</p>
      <div className="flex gap-2"><Button icon={Search} onClick={() => load(true)}>Look again</Button><Button icon={Pencil} onClick={edit}>Add them</Button></div></div>
  )
  return <Words key={id} lyrics={lyrics} onOffset={(offset) => save(lyrics.text, offset)} onEdit={edit} onSearch={() => load(true)} />
}

function Words({ lyrics, onOffset, onEdit, onSearch }: { lyrics: Lyrics; onOffset: (offset: number) => void; onEdit: () => void; onSearch: () => void }) {
  const { synced, lines } = useMemo(() => parseLyrics(lyrics.text), [lyrics.text])
  const now = usePlayer((s) => (synced ? lineAt(lines, s.time - lyrics.offset + 0.15) : -1))
  const list = useRef<HTMLDivElement>(null)
  const touched = useRef(0)
  useEffect(() => {
    // Leave the page alone for a moment after someone scrolls it.
    if (now < 0 || Date.now() - touched.current < 4000) return
    const line = list.current?.children[now] as HTMLElement | undefined
    if (line) list.current!.scrollTo({ top: line.offsetTop - list.current!.clientHeight * 0.38, behavior: 'smooth' })
  }, [now])
  return (
    <>
      <div ref={list} onWheel={() => (touched.current = Date.now())} className="selectable relative min-h-0 flex-1 overflow-y-auto px-5 pb-24">
        {lines.map((line, i) => synced
          ? <button key={i} type="button" aria-current={i === now} onClick={() => seek(Math.max(0, line.time! + lyrics.offset))}
              className={`block w-full py-1.5 text-left text-xl leading-snug font-bold ${i === now ? 'text-text' : i < now ? 'text-faint' : 'text-dim hover:text-text'}`}>{line.text || '♪'}</button>
          : <p key={i} className="min-h-4 py-0.5 text-base leading-relaxed">{line.text}</p>)}
      </div>
      <div className="flex shrink-0 items-center gap-1 border-t border-line px-3 py-2 text-xs text-faint">
        <span className="min-w-0 flex-1 truncate px-2" title={lyrics.source}>From {lyrics.source}</span>
        {synced && <><IconButton icon={Minus} size={15} label="Show lines half a second sooner" onClick={() => onOffset(lyrics.offset - 0.5)} /><span className="w-10 text-center tabular-nums">{lyrics.offset > 0 ? '+' : ''}{lyrics.offset}s</span><IconButton icon={Plus} size={15} label="Show lines half a second later" onClick={() => onOffset(lyrics.offset + 0.5)} /></>}
        <IconButton icon={Search} size={15} label="Search again" onClick={onSearch} /><IconButton icon={Pencil} size={15} label="Edit lyrics" onClick={onEdit} />
      </div>
    </>
  )
}

function Queue() {
  const { queue, index } = usePlayer()
  const list = useRef<HTMLOListElement>(null)
  useEffect(() => { (list.current?.children[index] as HTMLElement | undefined)?.scrollIntoView({ block: 'center' }) }, []) // eslint-disable-line
  // A library-sized queue is trimmed to what's near the song playing.
  const from = Math.max(0, index - 20)
  return (
    <ol ref={list} className="min-h-0 flex-1 overflow-y-auto px-3 pb-5">
      {queue.slice(from, index + 120).map((item, n) => {
        const i = from + n
        return (
          <li key={`${item.key}:${i}`} className={`group flex items-center gap-3 rounded-md px-2 py-1.5 hover:bg-card ${i < index ? 'opacity-50' : ''}`}>
            <button type="button" onClick={() => jumpTo(i)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
              <Art src={item.art} className="size-9 rounded" size={15} />
              <span className="min-w-0"><span className={`block truncate font-semibold ${i === index ? 'text-bulb' : ''}`}>{item.title}</span><span className="block truncate text-xs text-dim">{item.subtitle}</span></span>
            </button>
            {i !== index && item.kind === 'track' && <span className="hidden group-focus-within:flex group-hover:flex">
              <IconButton icon={ArrowUp} size={14} className="size-7!" label="Move up" disabled={i === 0} onClick={() => moveInQueue(i, i - 1)} />
              <IconButton icon={ArrowDown} size={14} className="size-7!" label="Move down" disabled={i === queue.length - 1} onClick={() => moveInQueue(i, i + 1)} />
              <IconButton icon={X} size={14} className="size-7!" label="Remove" onClick={() => dropFromQueue(i)} />
            </span>}
          </li>
        )
      })}
    </ol>
  )
}

function Sound() {
  const { bands, crossfade } = usePlayer()
  const preset = Object.keys(PRESETS).find((name) => PRESETS[name].every((g, i) => g === bands[i])) ?? 'custom'
  const name = (hz: number) => (hz >= 1000 ? `${hz / 1000}k` : String(hz))
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto px-5 pb-5">
      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between"><h3 className="font-bold">Equalizer</h3>
          <select aria-label="Preset" value={preset} onChange={(e) => setBandGains(PRESETS[e.target.value] ?? bands)} className="h-9 rounded-md bg-card px-3 outline-none focus-visible:outline-2 focus-visible:outline-bulb">
            {preset === 'custom' && <option value="custom">Your own</option>}{Object.keys(PRESETS).map((p) => <option key={p}>{p}</option>)}
          </select></div>
        <div className="flex justify-between">
          {BANDS.map((hz, i) => (
            <label key={hz} className="flex flex-col items-center gap-2 text-[11px] text-dim tabular-nums">
              <span>{bands[i] > 0 ? '+' : ''}{bands[i]}</span>
              <input type="range" min={-12} max={12} step={1} value={bands[i]} aria-label={`${name(hz)} hertz`} onKeyDown={(e) => e.stopPropagation()}
                onChange={(e) => setBandGains(bands.map((g, j) => (j === i ? Number(e.target.value) : g)))} onDoubleClick={() => setBandGains(bands.map((g, j) => (j === i ? 0 : g)))}
                className="h-36 w-4 accent-bulb [direction:rtl] [writing-mode:vertical-lr]" />
              <span>{name(hz)}</span>
            </label>
          ))}
        </div>
        <p className="text-xs leading-relaxed text-faint">Works on your music. Double-click a slider to reset it.</p>
      </section>
      <section className="flex flex-col gap-3">
        <div className="flex justify-between"><h3 className="font-bold">Crossfade</h3><span className="text-dim tabular-nums">{crossfade ? `${crossfade} seconds` : 'Off'}</span></div>
        <Range label="Crossfade seconds" step={1} value={crossfade} max={12} onChange={(v) => setCrossfade(Math.round(v))} />
        <p className="text-xs leading-relaxed text-faint">Each song fades into the next.</p>
      </section>
    </div>
  )
}
