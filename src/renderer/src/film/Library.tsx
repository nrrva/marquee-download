import { useEffect, useRef, useState } from 'react'
import { Captions, CircleStop, FilePlus, Film, Link2, Mic, Music2, Plus, Shapes, SlidersHorizontal, Trash2, Type, WandSparkles, type LucideIcon } from 'lucide-react'
import type { FilmMedia } from '@shared/types'
import { api } from '../api'
import { Art, Button, IconButton, SearchBox } from '../components/ui'
import { clock } from '../format'
import { fail, notify, useData } from '../state/data'
import { LOOKS, TRANSITIONS } from './Inspector'
import { fromCues, NO_ADJUST, TEXT, type Clip, type TextStyle } from './model'
import { AutoCaptions } from './Smart'
import { addAtPlayhead, addToBin, applyTransition, commit, importFiles, place, putMedia, seek, select, st, useFilm } from './store'

type Tab = 'media' | 'music' | 'text' | 'shapes' | 'looks' | 'transitions' | 'captions'
const TABS: [Tab, string, LucideIcon][] = [['media', 'Media', Film], ['music', 'Music', Music2], ['text', 'Text', Type], ['captions', 'Captions', Captions], ['shapes', 'Shapes', Shapes], ['transitions', 'Transitions', WandSparkles], ['looks', 'Looks', SlidersHorizontal]]

export function Library() {
  const [tab, setTab] = useState<Tab>('media')
  return (
    <div className="flex h-full min-h-0">
      <div role="tablist" aria-label="Library" aria-orientation="vertical" className="flex w-[74px] shrink-0 flex-col gap-0.5 border-r border-line p-1.5">
        {TABS.map(([id, label, Icon]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`flex flex-col items-center gap-1 rounded-md py-2 text-[11px] ${tab === id ? 'bg-raised text-text' : 'text-dim hover:text-text'}`}><Icon size={18} className={tab === id ? 'text-bulb' : ''} />{label}</button>)}
      </div>
      <div className="min-w-0 flex-1 overflow-y-auto p-3">
        {tab === 'media' ? <Media /> : tab === 'music' ? <Music /> : tab === 'text' ? <Texts /> : tab === 'captions' ? <CaptionPanel /> : tab === 'shapes' ? <ShapePanel /> : tab === 'transitions' ? <Transitions /> : <Looks />}
      </div>
    </div>
  )
}

function Media() {
  const { bin, media, film } = useFilm()
  const list = bin.map((id) => media.get(id)).filter((m): m is FilmMedia => !!m)
  const used = new Set(film.clips.map((c) => c.mediaId))
  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2"><Button icon={FilePlus} tone="bulb" className="flex-1" onClick={() => importFiles(null).catch(fail)}>Add files</Button><Voice /></div>
      {!list.length && <p className="py-4 leading-relaxed text-dim">Add videos, pictures and sounds, then drag them to the timeline. You can also drop files straight from a folder.</p>}
      <div className="grid grid-cols-2 gap-2">
        {list.map((m) => (
          <div key={m.id} className="group relative min-w-0">
            <button type="button" draggable={!m.missing} onDragStart={(e) => e.dataTransfer.setData('text/film-media', m.id)} onDoubleClick={() => !m.missing && place([m])} title={`${m.name}\nDrag to the timeline, or double-click to add`} className="w-full text-left">
              <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded bg-raised text-faint">
                {m.kind === 'image' ? <img src={m.url} alt="" className="size-full object-cover" /> : m.strip ? <span className="size-full" style={{ backgroundImage: `url("${m.strip}")`, backgroundSize: `${m.stripCount * 100}% 100%`, backgroundPosition: `${(Math.floor(m.stripCount * 0.3) / Math.max(1, m.stripCount - 1)) * 100}% 0` }} /> : m.kind === 'audio' ? <Music2 size={22} /> : <Film size={22} />}
                {m.duration > 0 && <span className="absolute right-1 bottom-1 rounded bg-black/75 px-1 text-[11px] text-white tabular-nums">{clock(m.duration)}</span>}{used.has(m.id) && <span className="absolute top-1 left-1 rounded bg-bulb px-1 text-[10px] font-bold text-ink">Used</span>}
                {m.preparing !== null && <span className="absolute inset-0 flex items-center justify-center bg-black/70 text-xs text-white">Preparing {Math.round(m.preparing * 100)}%</span>}{m.missing && <span className="absolute inset-0 flex items-center justify-center bg-black/80 text-xs text-bad">File moved</span>}
              </div>
              <div className="mt-1 truncate text-xs">{m.name}</div>
            </button>
            <div className="absolute top-1 right-1 flex rounded bg-black/75 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
              {m.missing ? <IconButton icon={Link2} size={14} label="Find the file" className="size-6!" onClick={() => api.relinkFilmMedia(m.id).then((x) => x && putMedia([x]), fail)} /> : <IconButton icon={Plus} size={14} label={`Add ${m.name} to the timeline`} className="size-6!" onClick={() => place([m])} />}
              {!used.has(m.id) && <IconButton icon={Trash2} size={13} label={`Remove ${m.name} from the project`} className="size-6!" onClick={() => useFilm.setState({ bin: bin.filter((id) => id !== m.id), saved: false })} />}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function Voice() {
  const [on, setOn] = useState(false)
  const recorder = useRef<MediaRecorder | null>(null)
  useEffect(() => () => { if (recorder.current?.state === 'recording') recorder.current.stop() }, [])
  const start = async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true } }).catch(() => { throw new Error('No microphone was found, or Windows is blocking it.') })
    const { time } = st()
    const chunks: Blob[] = []
    const r = new MediaRecorder(stream)
    r.ondataavailable = (e) => chunks.push(e.data)
    r.onstop = () => {
      stream.getTracks().forEach((t) => t.stop())
      setOn(false)
      void new Blob(chunks).arrayBuffer().then((b) => api.saveVoiceover(new Uint8Array(b))).then((list) => { addToBin(list); place(list, { time, track: st().film.tracks.find((t) => t.kind === 'audio')!.id }) }).catch(fail)
    }
    recorder.current = r
    r.start()
    setOn(true)
  }
  return on ? <Button tone="bad" icon={CircleStop} onClick={() => recorder.current?.stop()}>Stop</Button> : <Button icon={Mic} title="Record your voice at the playhead" onClick={() => start().catch(fail)}>Voice</Button>
}

function Music() {
  const tracks = useData((s) => s.tracks)
  const [query, setQuery] = useState('')
  const shown = tracks.filter((t) => `${t.title} ${t.artist}`.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 100)
  return (
    <div className="flex flex-col gap-2">
      <SearchBox value={query} onChange={setQuery} placeholder="Search your music" />
      {!tracks.length && <p className="py-3 leading-relaxed text-dim">Songs in your Music section show up here.</p>}
      {shown.map((t) => <div key={t.id} className="flex items-center gap-2 rounded p-1 hover:bg-raised"><Art src={t.art} className="size-9 rounded" /><div className="min-w-0 flex-1 text-xs"><div className="truncate font-semibold">{t.title}</div><div className="truncate text-dim">{t.artist}</div></div>
        <IconButton icon={Plus} size={15} label={`Add ${t.title}`} onClick={() => api.importTrackToFilm(t.id).then((list) => { addToBin(list); place(list, { time: st().time, track: st().film.tracks.find((x) => x.kind === 'audio')!.id }) }, fail)} /></div>)}
    </div>
  )
}

const TEXTS: [string, Partial<TextStyle>, Partial<Clip>][] = [
  ['Title', { size: 150, font: 'Arial Black' }, { animIn: { type: 'pop', duration: 0.5 } }], ['Subtitle', { size: 64, bold: false }, { y: 0.14 }], ['Lower third', { size: 56, align: 'left', box: 85, boxColor: '#111111', text: 'Name\nWhat they do' }, { x: -0.26, y: 0.34, animIn: { type: 'right', duration: 0.5 }, animOut: { type: 'fade', duration: 0.4 } }],
  ['Caption', { size: 54, box: 55, shadow: 0 }, { y: 0.36 }], ['Outline', { size: 130, outline: 9, caps: true, font: 'Impact' }, {}], ['Typewriter', { size: 70, font: 'Courier New', text: 'It was a quiet night.' }, { animIn: { type: 'type', duration: 2 } }],
  ['Gold', { size: 120, color: '#ffcf5c', font: 'Georgia', shadow: 60 }, { animIn: { type: 'blur', duration: 0.8 } }], ['Meme', { size: 110, outline: 8, caps: true, font: 'Impact', text: 'Top text' }, { y: -0.38 }], ['Handwritten', { size: 110, font: 'Segoe Print', bold: false }, {}], ['Credits', { size: 52, bold: false, lineHeight: 1.6, text: 'Directed by\nYour name\n\nStarring\nEveryone' }, { keys: { y: [{ t: 0, v: 1 }, { t: 8, v: -1 }] } }]
]
const Texts = () => (
  <div className="grid grid-cols-2 gap-2">
    {TEXTS.map(([name, style, extra]) => (
      <button key={name} type="button" onClick={() => addAtPlayhead('text', name === 'Credits' ? 8 : 4, { name, text: { ...TEXT, text: 'Your text', ...style }, ...extra })} className="flex h-20 items-center justify-center overflow-hidden rounded bg-line px-2 text-center ring-bulb hover:ring-2">
        <span style={{ fontFamily: style.font ?? 'Arial', fontWeight: style.bold === false ? 400 : 700, color: style.color ?? '#fff', fontSize: 17, textTransform: style.caps ? 'uppercase' : undefined, background: style.box ? '#000a' : undefined, padding: style.box ? '2px 7px' : 0, borderRadius: 4, WebkitTextStroke: style.outline ? '4px #000' : undefined, paintOrder: 'stroke' }}>{name}</span>
      </button>
    ))}
  </div>
)

const ShapePanel = () => (
  <div className="flex flex-col gap-4">
    <div className="grid grid-cols-3 gap-2">{([['rect', '■', 500, 300], ['ellipse', '●', 400, 400], ['arrow', '➜', 420, 260], ['star', '★', 400, 400], ['heart', '♥', 400, 380]] as const).map(([type, mark, w, h]) => <button key={type} type="button" aria-label={`Add ${type}`} onClick={() => addAtPlayhead('shape', 4, { name: 'Shape', shape: { type, color: '#ffbf47', w, h }, animIn: { type: 'pop', duration: 0.4 } })} className="flex h-16 items-center justify-center rounded bg-raised text-3xl text-bulb hover:bg-hover">{mark}</button>)}</div>
    <div className="flex flex-col gap-1.5"><p className="text-dim">Hide something</p><div className="flex gap-2"><Button onClick={() => addAtPlayhead('shape', 4, { name: 'Blur', shape: { type: 'blur', color: '#000000', w: 400, h: 400 } })}>Blur</Button><Button onClick={() => addAtPlayhead('shape', 4, { name: 'Pixels', shape: { type: 'pixels', color: '#000000', w: 400, h: 400 } })}>Pixelate</Button></div></div>
    <div><p className="mb-2 text-dim">Stickers</p><div className="grid grid-cols-6 gap-1">{[...'😂😍😎🤯😱🥳👍👏🔥✨💯❤🎉🎵🎬📍⚡💀👀🙌🚀🏆🐟🌲'].map((e) => <button key={e} type="button" aria-label={`Add ${e}`} onClick={() => addAtPlayhead('text', 3, { name: 'Sticker', text: { ...TEXT, text: e, size: 200, shadow: 0 }, animIn: { type: 'pop', duration: 0.4 }, loop: 'float' })} className="flex aspect-square items-center justify-center rounded text-xl hover:bg-raised">{e}</button>)}</div></div>
  </div>
)

const Transitions = () => {
  const [everywhere, setEverywhere] = useState(false)
  const go = (type: (typeof TRANSITIONS)[number][0] | null) => applyTransition(type ? { type, duration: 0.8 } : null, everywhere)
  return (
    <div className="flex flex-col gap-3"><label className="flex items-center gap-2 text-dim"><input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} className="size-4 accent-bulb" />Use between every clip</label>
      <div className="grid grid-cols-2 gap-1.5"><button type="button" onClick={() => go(null)} className="h-10 rounded bg-raised hover:bg-hover">None</button>{TRANSITIONS.map(([type, label]) => <button key={type} type="button" onClick={() => go(type)} className="h-10 rounded bg-raised px-1 text-[13px] hover:bg-hover">{label}</button>)}</div></div>
  )
}

const Looks = () => (
  <div className="flex flex-col gap-3"><p className="leading-relaxed text-dim">Adds a layer that colors everything beneath it. To color one clip, select it and use Color on the right.</p>
    <div className="grid grid-cols-2 gap-1.5">{LOOKS.slice(1).map(([name, look]) => <button key={name} type="button" onClick={() => { const { vignette = 0, ...adjust } = look; addAtPlayhead('adjust', 5, { name, adjust: { ...NO_ADJUST, ...adjust }, vignette }) }} className="h-10 rounded bg-raised hover:bg-hover">{name}</button>)}</div></div>
)

function CaptionPanel() {
  const film = useFilm((s) => s.film)
  const captions = film.clips.filter((c) => c.text && c.name === 'Caption').sort((a, b) => a.start - b.start)
  const [script, setScript] = useState('')
  const load = () => api.pickSubtitleFile().then((file) => { if (!file) return; commit(fromCues(st().film, file.cues, 0)); notify(`Added ${file.cues.length} captions`) }, fail)
  const spread = () => {
    // One caption per line, timed by how long each takes to say.
    const lines = script.split('\n').map((l) => l.trim()).filter(Boolean)
    let at = 0
    const cues = lines.map((text) => { const start = at; at += Math.max(1.2, text.length / 15); return { start, end: at, text } })
    commit(fromCues(st().film, cues, st().time))
    setScript('')
  }
  return (
    <div className="flex flex-col gap-3">
      <AutoCaptions />
      <Button icon={Captions} onClick={load}>Open a subtitle file</Button>
      <textarea aria-label="Script" rows={5} value={script} onKeyDown={(e) => e.stopPropagation()} onChange={(e) => setScript(e.target.value)} placeholder="Or type what’s said, one caption per line" className="resize-none rounded-md border border-line bg-bg p-2 outline-none placeholder:text-faint focus:border-bulb" />
      <Button disabled={!script.trim()} onClick={spread}>Add at the playhead</Button>
      {captions.map((c) => <button key={c.id} type="button" onClick={() => { select([c.id]); seek(c.start + 0.01) }} className="flex gap-2 rounded p-1.5 text-left text-xs hover:bg-raised"><span className="w-10 shrink-0 text-faint tabular-nums">{clock(c.start)}</span><span className="line-clamp-2">{c.text!.text}</span></button>)}
    </div>
  )
}
