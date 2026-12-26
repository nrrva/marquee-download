import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ArrowRightLeft, CircleCheck, FolderOpen, Plus, X } from 'lucide-react'
import type { ConvertFile, ConvertOptions } from '@shared/types'
import { api } from '../api'
import { convertFile, joinPictures, targetsFor } from '../convert/engine'
import { Button, Empty, IconButton, Page, Progress } from '../components/ui'
import { count } from '../format'
import { fail, notify } from '../state/data'

interface Job extends ConvertFile { to: string; state: 'ready' | 'working' | 'done' | 'failed'; progress: number; path?: string; error?: string }
const select = 'h-9 rounded-md bg-raised px-3 outline-none focus-visible:outline-2 focus-visible:outline-bulb'
const DEFAULT: Record<string, string> = { video: 'mp4', audio: 'mp3', picture: 'jpg', document: 'pdf', pdf: 'docx', sheet: 'xlsx', book: 'pdf', subtitle: 'srt' }
const size = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`)
// Kept outside so leaving the page doesn't lose the list or stop the work.
let jobs: Job[] = []
let running = false
let stopping = false
let redraw = () => {}
const set = (next: Job[]) => { jobs = next; redraw() }
const patch = (id: string, p: Partial<Job>) => set(jobs.map((j) => (j.id === id ? { ...j, ...p } : j)))
window.marquee.on('convert-progress', ({ id, value }) => patch(id, { progress: value }))

async function add(paths: string[] | null) {
  const files = await api.addConvertFiles(paths)
  const known = files.filter((f) => f.kind)
  if (known.length < files.length) notify(`Marquee can’t convert ${files.filter((f) => !f.kind).map((f) => f.name).join(', ')}`)
  set([...jobs, ...known.map((f): Job => { const options = targetsFor(f); return { ...f, to: (options.find((o) => o.to === DEFAULT[f.kind!]) ?? options[0]).to, state: 'ready', progress: 0 } })])
}

async function run(options: ConvertOptions, folder: string | null) {
  running = true
  stopping = false
  set(jobs)
  for (;;) {
    const job = jobs.find((j) => j.state === 'ready')
    if (!job || stopping) break
    patch(job.id, { state: 'working', progress: 0, error: undefined })
    try { patch(job.id, { state: 'done', path: await convertFile(job, job.to, options, folder) }) } catch (e) {
      const message = (e as Error).message
      patch(job.id, message === 'Canceled' ? { state: 'ready', progress: 0 } : { state: 'failed', error: message })
    }
  }
  running = false
  const done = jobs.filter((j) => j.state === 'done').length
  if (!stopping && done) notify(`Converted ${count(done, 'file')}`)
  redraw()
}

export default function ConvertView() {
  const [, tick] = useState(0)
  const [options, setOptions] = useState<ConvertOptions>({ quality: 'high', height: 0 })
  const [folder, setFolder] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { redraw = () => tick((n) => n + 1); return () => { redraw = () => {} } }, [])
  const ready = jobs.filter((j) => j.state === 'ready')
  const kinds = new Set(jobs.map((j) => j.kind))
  const pictures = ready.filter((j) => j.kind === 'picture')
  const again = (id: string, to: string) => patch(id, { to, state: 'ready', path: undefined, error: undefined })
  const join = async () => {
    running = true
    pictures.forEach((p) => patch(p.id, { state: 'working' }))
    try { const path = await joinPictures(pictures, options, folder); pictures.forEach((p) => patch(p.id, { state: 'done', to: 'pdf', path })); notify(`Made one PDF from ${count(pictures.length, 'picture')}`) } catch (e) { pictures.forEach((p) => patch(p.id, { state: 'ready' })); fail(e) }
    running = false
    redraw()
  }
  return (
    <div ref={box} className="min-h-full" onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={(e) => { if (!box.current?.contains(e.relatedTarget as Node)) setOver(false) }}
      onDrop={(e) => { e.preventDefault(); setOver(false); void add([...e.dataTransfer.files].map((f) => window.marquee.pathFor(f)).filter(Boolean)).catch(fail) }}>
      <Page title="Convert files" actions={<>{jobs.length > 0 && !running && <Button onClick={() => set([])}>Clear list</Button>}<Button tone={jobs.length ? 'plain' : 'bulb'} icon={Plus} onClick={() => void add(null).catch(fail)}>Add files</Button></>}>
        {!jobs.length ? (
          <div className={`rounded-xl border-2 border-dashed ${over ? 'border-bulb bg-card' : 'border-line'}`}><Empty icon={ArrowRightLeft} title="Drop files here">Video, music, pictures, Word, PDF, Excel, books and subtitles. Everything happens on your PC, there’s no size limit, and your originals stay as they are.</Empty></div>
        ) : <>
          <div className="flex flex-wrap items-center gap-3 text-dim">
            <label className="flex items-center gap-2">Quality<select className={select} value={options.quality} onChange={(e) => setOptions({ ...options, quality: e.target.value as ConvertOptions['quality'] })}><option value="high">Best</option><option value="medium">Balanced</option><option value="small">Smallest file</option></select></label>
            {(kinds.has('video') || kinds.has('picture')) && <label className="flex items-center gap-2">Height<select className={select} value={options.height} onChange={(e) => setOptions({ ...options, height: Number(e.target.value) })}><option value={0}>Original</option>{[2160, 1440, 1080, 720, 480].map((h) => <option key={h} value={h}>Up to {h}</option>)}</select></label>}
            <Button icon={FolderOpen} onClick={() => api.pickFolder().then((f) => f && setFolder(f), fail)}><span className="max-w-60 truncate">{folder ? `Save in ${folder.split(/[\\/]/).pop()}` : 'Save beside the originals'}</span></Button>{folder && <Button tone="ghost" onClick={() => setFolder(null)}>Reset</Button>}
            <div className="ml-auto flex gap-2">{pictures.length > 1 && !running && <Button onClick={() => void join()}>Join pictures into one PDF</Button>}
              {running ? <Button onClick={() => { stopping = true; api.cancelConvert().catch(fail); redraw() }}>Stop</Button> : <Button tone="bulb" disabled={!ready.length} onClick={() => void run(options, folder)}>Convert {ready.length ? count(ready.length, 'file') : ''}</Button>}</div>
          </div>
          <ul className={`flex flex-col rounded-lg ${over ? 'outline-2 outline-bulb' : ''}`}>
            {jobs.map((j) => (
              <li key={j.id} className="flex min-h-14 items-center gap-4 border-b border-line px-2 py-2">
                <div className="min-w-0 flex-1"><div className="truncate font-semibold">{j.name}</div><div className={`truncate text-xs ${j.state === 'failed' ? 'text-bad' : 'text-dim'}`}>{j.state === 'failed' ? j.error : j.state === 'done' ? `Saved ${j.path!.split(/[\\/]/).pop()}` : size(j.bytes)}</div></div>
                {j.state === 'working' && <div className="w-40"><Progress value={j.progress || 0.03} /></div>}
                {j.state === 'done' && <><CircleCheck size={18} className="text-bulb" /><Button onClick={() => api.showConverted(j.path!).catch(fail)}>Show in folder</Button></>}
                <ArrowRight size={16} className="text-faint" />
                <select aria-label={`Convert ${j.name} to`} className={select} value={j.to} disabled={j.state === 'working'} onChange={(e) => again(j.id, e.target.value)}>{targetsFor(j).map((t) => <option key={t.to} value={t.to}>{t.label}</option>)}</select>
                {j.state === 'failed' && <Button onClick={() => again(j.id, j.to)}>Try again</Button>}
                <IconButton icon={X} size={16} label={`Remove ${j.name}`} disabled={j.state === 'working'} onClick={() => set(jobs.filter((x) => x.id !== j.id))} />
              </li>
            ))}
          </ul>
        </>}
      </Page>
    </div>
  )
}
