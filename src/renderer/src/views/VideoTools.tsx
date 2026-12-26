import { useEffect, useRef, useState } from 'react'
import { CircleStop, Clapperboard, FolderOpen, Mic, Plus, Scissors, ScreenShare, Trash2 } from 'lucide-react'
import type { FilmInfo, MediaFile, ToolJob } from '@shared/types'
import { api } from '../api'
import { Art, Button, Empty, FormModal, IconButton, Page, Progress, Tabs } from '../components/ui'
import { download } from '../documents/page'
import { FilmEditor } from '../film/Editor'
import { newFilm } from '../film/model'
import { clock, date } from '../format'
import { fail, notify } from '../state/data'
import { pause } from '../state/player'

const select = 'h-9 rounded-md bg-raised px-3 text-text outline-none focus-visible:outline-2 focus-visible:outline-bulb'

export default function VideoToolsView() {
  const [tab, setTab] = useState<'projects' | 'edit' | 'record'>('projects')
  const [openId, setOpenId] = useState<number | null>(null)
  if (openId !== null) return <FilmEditor key={openId} id={openId} onClose={() => setOpenId(null)} />
  const create = (width = 1920, height = 1080) => api.createFilm('Untitled video', JSON.stringify({ film: newFilm(width, height), bin: [] })).then(setOpenId, fail)
  return (
    <Page title="Video editor" actions={<><Tabs value={tab} onChange={setTab} options={[{ value: 'projects', label: 'Projects' }, { value: 'edit', label: 'Quick convert' }, { value: 'record', label: 'Record screen' }]} /><Button tone="bulb" icon={Plus} onClick={() => create()}>New video</Button></>}>
      {/* All stay alive so switching tabs doesn't stop a recording. */}
      <div hidden={tab !== 'projects'}><Projects onOpen={setOpenId} onCreate={create} /></div><div hidden={tab !== 'edit'}><Edit /></div><div hidden={tab !== 'record'}><Recorder /></div>
    </Page>
  )
}

function Projects({ onOpen, onCreate }: { onOpen: (id: number) => void; onCreate: (w: number, h: number) => void }) {
  const [films, setFilms] = useState<FilmInfo[] | null>(null)
  const [deleting, setDeleting] = useState<FilmInfo | null>(null)
  const refresh = () => api.getFilms().then(setFilms, fail)
  useEffect(() => { void refresh() }, [])
  if (!films) return null
  if (!films.length) return <Empty icon={Clapperboard} title="Make a video" actions={<><Button tone="bulb" onClick={() => onCreate(1920, 1080)}>Wide</Button><Button onClick={() => onCreate(1080, 1920)}>Tall</Button><Button onClick={() => onCreate(1080, 1080)}>Square</Button></>}>Stack video, pictures, text and sound on as many tracks as you need. Your original files are never changed.</Empty>
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-5">
      {films.map((f) => (
        <div key={f.id} className="group relative"><button type="button" onClick={() => onOpen(f.id)} className="w-full text-left"><Art src={f.thumb} icon={Clapperboard} size={32} className="mb-2 aspect-video w-full rounded-lg ring-bulb group-hover:ring-2" /><div className="truncate pr-9 font-semibold">{f.name}</div><div className="flex gap-3 text-xs text-dim"><span>{clock(f.duration)}</span><span>{date(f.updatedAt)}</span></div></button>
          <IconButton icon={Trash2} label={`Delete ${f.name}`} onClick={() => setDeleting(f)} className="absolute! right-0 bottom-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" /></div>
      ))}
      {deleting && <FormModal title="Delete this project?" action="Delete project" danger onClose={() => setDeleting(null)} onSubmit={() => { api.deleteFilm(deleting.id).then(refresh, fail); setDeleting(null) }}><p className="text-dim">“{deleting.name}” can’t be recovered. Your video files and anything you exported stay.</p></FormModal>}
    </div>
  )
}

function Edit() {
  const [file, setFile] = useState<MediaFile | null>(null)
  const [job, setJob] = useState<Omit<ToolJob, 'fileId'>>({ start: 0, end: 0, format: 'mp4', height: 0, quality: 'medium', shape: 'original', speed: 1, mute: false })
  const [progress, setProgress] = useState<number | null>(null)
  const [playable, setPlayable] = useState(true)
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => window.marquee.on('tool-progress', (p) => setProgress((now) => (now === null ? null : p))), [])
  const set = (change: Partial<typeof job>) => setJob((j) => ({ ...j, ...change }))

  const pick = () => api.pickMedia().then((f) => {
    if (!f) return
    pause()
    setFile(f)
    setPlayable(true)
    set({ start: 0, end: f.duration, format: f.width ? 'mp4' : 'mp3' })
  }, fail)
  const run = () => {
    if (!file) return
    video.current?.pause()
    setProgress(0)
    api.runTool({ ...job, fileId: file.id }).then((name) => name && notify(`Saved ${name}`), (e: Error) => (e.message === 'Canceled' ? notify('Canceled') : fail(e))).finally(() => setProgress(null))
  }
  if (!file) return <Empty icon={Scissors} title="Trim, shrink or convert a video" actions={<Button tone="bulb" icon={FolderOpen} onClick={pick}>Choose a file</Button>}>Cut out a clip, make it vertical, change its speed, or turn it into a GIF or MP3. The original stays as it is.</Empty>

  const picture = job.format !== 'mp3' && job.format !== 'wav'
  const mark = (which: 'start' | 'end') => { const t = video.current?.currentTime ?? 0; which === 'start' ? set({ start: Math.min(t, job.end - 0.1) }) : set({ end: Math.max(t, job.start + 0.1) }) }
  const field = (label: string, children: React.ReactNode) => <label className="flex items-center justify-between gap-4 text-dim">{label}{children}</label>
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_300px] gap-8">
      <div className="flex min-w-0 flex-col gap-4">
        {playable ? <video ref={video} src={file.url} controls onError={() => setPlayable(false)} className="max-h-[52vh] w-full rounded-lg bg-black" />
          : <p className="rounded-lg bg-card p-8 text-center leading-relaxed text-dim">This format can’t be previewed, but trimming and converting still work.</p>}
        <Trim start={job.start} end={job.end} total={file.duration} onChange={(start, end, at) => { set({ start, end }); if (video.current) video.current.currentTime = at }} />
        <div className="flex items-center gap-2"><Button onClick={() => mark('start')} disabled={!playable}>Start here</Button><Button onClick={() => mark('end')} disabled={!playable}>End here</Button>
          <span className="ml-auto text-dim tabular-nums">{clock(job.start)} to {clock(job.end)}, {(job.end - job.start).toFixed(1)} seconds</span></div>
      </div>
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-semibold" title={file.name}>{file.name}</span><Button onClick={pick}>Change</Button></div>
        {field('Save as', <select className={select} value={job.format} onChange={(e) => set({ format: e.target.value as ToolJob['format'] })}>{file.width > 0 && <><option value="mp4">MP4 video</option><option value="webm">WebM video</option><option value="gif">GIF</option></>}<option value="mp3">MP3 sound</option><option value="wav">WAV sound</option></select>)}
        {picture && <>
          {field('Shape', <select className={select} value={job.shape} onChange={(e) => set({ shape: e.target.value as ToolJob['shape'] })}><option value="original">Original</option><option value="vertical">Vertical 9:16</option><option value="square">Square</option></select>)}
          {field('Size', <select className={select} value={job.height} onChange={(e) => set({ height: Number(e.target.value) })}><option value={0}>Original</option>{[1080, 720, 480, 360].map((h) => <option key={h} value={h}>{h}p</option>)}</select>)}
          {job.format !== 'gif' && field('Quality', <select className={select} value={job.quality} onChange={(e) => set({ quality: e.target.value as ToolJob['quality'] })}><option value="high">High</option><option value="medium">Medium</option><option value="small">Smallest file</option></select>)}
        </>}
        {field('Speed', <select className={select} value={job.speed} onChange={(e) => set({ speed: Number(e.target.value) })}>{[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4].map((s) => <option key={s} value={s}>{s}×</option>)}</select>)}
        {(job.format === 'mp4' || job.format === 'webm') && file.hasAudio && field('Remove sound', <input type="checkbox" checked={job.mute} onChange={(e) => set({ mute: e.target.checked })} className="size-4 accent-bulb" />)}
        {progress === null ? <Button big tone="bulb" className="mt-2" onClick={run}>Save</Button> : <div className="mt-2 flex flex-col gap-3"><Progress value={progress} /><Button onClick={() => api.cancelTool().catch(fail)}>Cancel at {Math.round(progress * 100)}%</Button></div>}
      </div>
    </div>
  )
}

function Trim({ start, end, total, onChange }: { start: number; end: number; total: number; onChange: (start: number, end: number, at: number) => void }) {
  const bar = useRef<HTMLDivElement>(null)
  const grab = (which: 'start' | 'end') => (e: React.PointerEvent) => {
    e.preventDefault()
    const { left, width } = bar.current!.getBoundingClientRect()
    let [s, f] = [start, end]
    const move = (m: PointerEvent) => {
      const t = Math.max(0, Math.min(total, ((m.clientX - left) / width) * total))
      if (which === 'start') s = Math.min(t, f - 0.1); else f = Math.max(t, s + 0.1)
      onChange(s, f, which === 'start' ? s : f)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true })
  }
  const nudge = (which: 'start' | 'end') => (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowLeft' ? -0.1 : e.key === 'ArrowRight' ? 0.1 : 0
    if (!step) return
    e.preventDefault()
    const [s, f] = which === 'start' ? [Math.max(0, Math.min(start + step, end - 0.1)), end] : [start, Math.min(total, Math.max(end + step, start + 0.1))]
    onChange(s, f, which === 'start' ? s : f)
  }
  const at = (t: number) => `${(t / (total || 1)) * 100}%`
  return (
    <div ref={bar} className="relative h-12 rounded bg-card">
      <div className="absolute inset-y-0 border-y-2 border-bulb bg-bulb/20" style={{ left: at(start), right: `calc(100% - ${at(end)})` }} />
      {(['start', 'end'] as const).map((w) => <div key={w} role="slider" tabIndex={0} aria-label={w === 'start' ? 'Clip start' : 'Clip end'} aria-valuemin={0} aria-valuemax={total} aria-valuenow={w === 'start' ? start : end} onPointerDown={grab(w)} onKeyDown={nudge(w)} className="absolute inset-y-0 -ml-1.5 w-3 cursor-ew-resize rounded bg-bulb" style={{ left: at(w === 'start' ? start : end) }} />)}
    </div>
  )
}

function Recorder() {
  const [sound, setSound] = useState(true)
  const [mic, setMic] = useState(false)
  const [since, setSince] = useState<number | null>(null)
  const [, tick] = useState(0)
  const recorder = useRef<MediaRecorder | null>(null)
  useEffect(() => { if (!since) return; const t = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(t) }, [since])
  useEffect(() => () => { if (recorder.current?.state === 'recording') recorder.current.stop() }, [])

  const start = async () => {
    const screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: sound })
    const streams = [screen]
    if (mic) streams.push(await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => { screen.getTracks().forEach((t) => t.stop()); throw new Error('No microphone was found, or Windows is blocking it.') }))
    const tracks = streams.flatMap((s) => s.getAudioTracks())
    let mixer: AudioContext | null = null
    let audio = tracks
    if (tracks.length > 1) { // MediaRecorder keeps one sound track, so mix the PC and the microphone.
      mixer = new AudioContext()
      const out = mixer.createMediaStreamDestination()
      tracks.forEach((t) => mixer!.createMediaStreamSource(new MediaStream([t])).connect(out))
      audio = out.stream.getAudioTracks()
    }
    const type = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t))!
    const chunks: Blob[] = []
    const r = new MediaRecorder(new MediaStream([...screen.getVideoTracks(), ...audio]), { mimeType: type, videoBitsPerSecond: 8_000_000 })
    r.ondataavailable = (e) => chunks.push(e.data)
    r.onstop = () => {
      streams.forEach((s) => s.getTracks().forEach((t) => t.stop()))
      void mixer?.close()
      setSince(null)
      const now = new Date()
      download(new Blob(chunks, { type: type.split(';')[0] }), `Screen recording ${now.toLocaleDateString('en-CA')} ${now.toTimeString().slice(0, 5).replace(':', '.')}.${type.startsWith('video/mp4') ? 'mp4' : 'webm'}`)
    }
    screen.getVideoTracks()[0].onended = () => r.state === 'recording' && r.stop()
    recorder.current = r
    r.start(1000)
    setSince(Date.now())
  }
  if (since) return <div className="flex flex-col items-center gap-5 py-20"><p className="display text-5xl tabular-nums">{clock((Date.now() - since) / 1000)}</p><p className="text-dim">Recording your main screen. Stay in this section until you stop.</p><Button big tone="bulb" icon={CircleStop} onClick={() => recorder.current?.stop()}>Stop and save</Button></div>
  return (
    <Empty icon={ScreenShare} title="Record your screen" actions={<Button big tone="bulb" onClick={() => start().catch(fail)}>Start recording</Button>}>
      Records your main screen until you stop. No time limit, no watermark.
      <span className="mt-5 flex flex-col items-start gap-2 text-text"><label className="flex items-center gap-2"><input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} className="size-4 accent-bulb" />Include sound from this PC</label><label className="flex items-center gap-2"><input type="checkbox" checked={mic} onChange={(e) => setMic(e.target.checked)} className="size-4 accent-bulb" /><Mic size={15} />Include my microphone</label></span>
    </Empty>
  )
}
