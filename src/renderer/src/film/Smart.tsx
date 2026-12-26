import { useEffect, useRef, useState } from 'react'
import { Captions, Crosshair, Download, FileDown, Video } from 'lucide-react'
import { toCues, toSrt } from '@shared/captions'
import type { Cue } from '@shared/types'
import { api } from '../api'
import { Button, Progress } from '../components/ui'
import { download } from '../documents/page'
import { refreshPacks, useAloud } from '../state/aloud'
import { fail, notify } from '../state/data'
import { visibleAt } from './compose'
import { Chip, Group, Pick } from './controls'
import { placeAt, ride } from './follow'
import { addClips, endOf, fromCues, isTimed, newClip, split, switchCam, TEXT, tidyTracks, type Cam, type Clip, type Film } from './model'
import { commit, edit, live, select, st, useFilm } from './store'
import { alignSound } from './sync'

// ---------------------------------------------------------------- captions from speech

const captionsIn = (film: Film) => film.clips.filter((c) => c.text && c.name === 'Caption').sort((a, b) => a.start - b.start)

/** Clips that can be heard, leaving out ones that only repeat what another plays. */
function spoken(film: Film): Clip[] {
  const { media } = st()
  return film.clips.filter((c) => isTimed(c) && !c.muted && c.volume > 0 && c.mediaId && media.get(c.mediaId)?.hasAudio && !film.tracks.find((t) => t.id === c.track)?.muted).sort((a, b) => a.start - b.start)
}

export function AutoCaptions() {
  const packs = useAloud((s) => s.packs)
  const { film, selected, media } = useFilm()
  const [other, setOther] = useState(() => localStorage.getItem('caption-language') === 'other')
  const [progress, setProgress] = useState<number | null>(null)
  const stop = useRef(false)
  useEffect(() => { void refreshPacks(); return () => { stop.current = true } }, [])
  const pack = packs.find((p) => p.name === (other ? 'captions-plus' : 'captions'))
  const all = spoken(film)
  const chosen = all.filter((c) => selected.includes(c.id))
  const clips = chosen.length ? chosen : all
  const count = captionsIn(film).length

  const make = async () => {
    stop.current = false
    setProgress(0)
    const whole = clips.reduce((n, c) => n + c.duration, 0)
    let done = 0
    let share = 0
    const off = window.marquee.on('speech-progress', (v) => setProgress((done + v * share) / whole))
    try {
      const cues: Cue[] = []
      for (const c of clips) {
        share = c.duration
        const words = await api.transcribeFilm(c.mediaId!, other, c.in, c.duration * c.speed)
        if (stop.current) return
        cues.push(...toCues(words.map((w) => ({ ...w, start: c.start + w.start / c.speed, end: c.start + w.end / c.speed }))).map((q) => ({ ...q, end: Math.min(q.end, endOf(c)) })))
        done += c.duration
      }
      if (!cues.length) return notify('No speech was found in the sound')
      cues.sort((a, b) => a.start - b.start)
      edit((f) => {
        // Making them again takes the place of the ones in the same stretch.
        const spans = clips.map((c) => [c.start, endOf(c)])
        const kept = tidyTracks({ ...f, clips: f.clips.filter((c) => !(c.auto && spans.some(([a, b]) => c.start >= a - 0.01 && c.start < b))) })
        const made = fromCues(kept, cues, 0)
        const before = new Set(kept.clips.map((c) => c.id))
        return { ...made, clips: made.clips.map((c) => (before.has(c.id) ? c : { ...c, auto: true })) }
      })
      notify(`Added ${cues.length} captions. Click one to fix a word.`)
    } catch (e) {
      if (!stop.current) fail(e)
    } finally {
      off()
      setProgress(null)
    }
  }

  return (
    <div className="flex flex-col gap-3 border-b border-line pb-4">
      <div className="flex gap-1.5">{([[false, 'English'], [true, 'Other languages']] as const).map(([v, label]) => <Chip key={label} on={other === v} onClick={() => { setOther(v); localStorage.setItem('caption-language', v ? 'other' : 'english') }}>{label}</Chip>)}</div>
      {progress !== null ? <div className="flex flex-col gap-2"><span className="text-dim">Listening… {Math.round(progress * 100)}%</span><Progress value={progress} /><Button onClick={() => { stop.current = true; void api.stopSpeech() }}>Stop</Button></div>
        : !pack ? null
          : pack.progress !== null ? <div className="flex flex-col gap-2"><span className="text-dim">Downloading speech recognition…</span><Progress value={pack.progress} /></div>
            : !pack.installed ? <><p className="text-dim">{other ? 'Writes down what’s said in 25 European languages, Spanish, French and German among them.' : 'Writes down what’s said.'} It downloads once, then works offline.</p><Button icon={Download} onClick={() => void api.installSpeechPack(pack.name).catch(fail)}>Download ({pack.mb} MB)</Button></>
              : <Button icon={Captions} tone="bulb" disabled={!clips.length} onClick={() => void make()}>{chosen.length ? `Caption ${chosen.length === 1 ? 'this clip' : 'these clips'}` : 'Caption everything said'}</Button>}
      {!clips.length && media.size > 0 && pack?.installed && <p className="text-dim">Put a clip with sound on the timeline first.</p>}
      {count > 0 && <Button icon={FileDown} onClick={() => download(new Blob([`\uFEFF${toSrt(captionsIn(film).map((c) => ({ start: c.start, end: endOf(c), text: c.text!.text })))}`], { type: 'text/plain' }), 'Captions.srt')}>Save as a subtitle file</Button>}
    </div>
  )
}

// ---------------------------------------------------------------- following something that moves

export function Follow({ clip }: { clip: Clip }) {
  const { film, media, path, picking, working } = useFilm()
  const time = useFilm((s) => s.time)
  const [grow, setGrow] = useState(true)
  const mine = path?.clip === clip.id ? path : null
  const inside = time >= clip.start && time < endOf(clip)
  const file = media.get(clip.mediaId!)

  const here = mine && file && inside ? placeAt(film, clip, file, mine, time) : null

  const attach = (make: (track: string) => Clip, onTop: boolean) => {
    const top = film.tracks.filter((t) => t.kind === 'visual').at(-1)!.id
    const rider = ride(film, clip, file!, mine!, make(top), time, onTop, grow)
    // Goes over the clip it follows, on a track above it.
    const above = film.tracks.findIndex((t) => t.id === clip.track)
    const spare = film.tracks.slice(above + 1).find((t) => t.kind === 'visual' && !t.locked)
    commit(addClips(film, [{ ...rider, track: spare?.id ?? clip.track }]))
    select([rider.id])
  }
  const span = () => {
    const at = mine!.spots.map((s) => clip.start + (s.m - clip.in) / clip.speed)
    const start = Math.max(clip.start, at[0])
    return [start, Math.min(endOf(clip), at.at(-1)! + 1 / film.fps) - start] as const
  }
  const cover = (type: 'blur' | 'pixels') => attach((track) => {
    // The box is given in film pixels here, and shapes are measured in 1080ths of the short side.
    const unit = Math.min(film.width, film.height) / 1080
    const shown = here!
    return newClip('shape', track, ...span(), { name: type === 'blur' ? 'Blur' : 'Pixels', x: here!.x, y: here!.y, shape: { type, color: '#000000', w: Math.round((shown.w * 1.2) / unit), h: Math.round((shown.h * 1.2) / unit) } })
  }, true)
  const others = mine ? visibleAt(film, time).filter((c) => c.id !== clip.id && c.kind !== 'adjust' && c.name !== 'Caption') : []

  return (
    <Group title="Follow something">
      {picking ? <><p className="text-dim">Draw a box around the thing to follow in the picture.</p><Button onClick={() => useFilm.setState({ picking: null })}>Cancel</Button></>
        : <Button icon={Crosshair} disabled={!inside || !!working} onClick={() => { live.player?.pause(); useFilm.setState({ picking: clip.id }) }}>{mine ? 'Pick something else' : 'Pick something that moves'}</Button>}
      {!inside && <p className="text-dim">Move the playhead over this clip first.</p>}
      {here && !picking && <>
        <p className="pt-1 text-dim">What should go with it?</p>
        <div className="flex flex-wrap gap-1.5">
          <Chip onClick={() => attach((track) => newClip('text', track, ...span(), { name: 'Text', x: here!.x, y: here!.y - 0.14, text: { ...TEXT, size: 70 } }), false)}>New text</Chip>
          <Chip onClick={() => cover('blur')}>Blur it</Chip><Chip onClick={() => cover('pixels')}>Pixelate it</Chip>
          {others.map((c) => <Chip key={c.id} onClick={() => { commit({ ...film, clips: film.clips.map((x) => (x.id === c.id ? ride(film, clip, file!, mine!, c, time, false, grow) : x)) }); select([c.id]) }}>{c.text ? `“${c.text.text.slice(0, 18)}”` : c.name || 'Shape'}</Chip>)}
        </div>
        <label className="flex items-center gap-2 pt-1 text-dim"><input type="checkbox" checked={grow} onChange={(e) => setGrow(e.target.checked)} className="size-4 accent-bulb" />Grow and shrink with it</label>
      </>}
    </Group>
  )
}

// ---------------------------------------------------------------- several cameras

/** Lines the selected videos up by their sound and turns them into one clip that can switch between them. */
export function joinCameras(clips: Clip[]): void {
  const { film, media } = st()
  // The longest recording sets the clock, and its sound is used throughout.
  const files = [...new Map(clips.map((c) => [c.mediaId!, media.get(c.mediaId!)!])).values()]
  const heard = files.filter((m) => m.peaks)
  const main = (heard.length ? heard : files).reduce((a, b) => (b.duration > a.duration ? b : a))
  const unsure: string[] = []
  const cams: Cam[] = files.map((m) => {
    if (m === main) return { mediaId: m.id, name: m.name, at: 0 }
    const { offset, sure } = m.peaks && main.peaks ? alignSound(main.peaks, m.peaks) : { offset: 0, sure: false }
    if (!sure) unsure.push(m.name)
    return { mediaId: m.id, name: m.name, at: sure ? -offset : 0 }
  })
  const start = Math.min(...clips.map((c) => c.start))
  const ids = new Set(clips.map((c) => c.id))
  const rest = tidyTracks({ ...film, clips: film.clips.filter((c) => !ids.has(c.id)) })
  const track = (rest.tracks.find((t) => t.id === clips[0].track) ?? rest.tracks.find((t) => t.kind === 'visual')!).id
  const length = Math.max(0.1, main.duration)
  const picture = newClip('video', track, start, length, { mediaId: main.id, name: main.name, muted: true, cams })
  const sound = main.hasAudio ? [newClip('audio', rest.tracks.find((t) => t.kind === 'audio')!.id, start, length, { mediaId: main.id, name: main.name, cams })] : []
  commit(addClips(rest, [picture, ...sound]))
  select([picture.id])
  if (unsure.length) notify(`Couldn’t match the sound of ${unsure.join(', ')}. Switch to ${unsure.length > 1 ? 'them' : 'it'} and use the timing buttons to line ${unsure.length > 1 ? 'them' : 'it'} up.`)
  else notify('Lined up by sound. Play it and press 1, 2, 3… to switch cameras.')
}

/** The clip with several cameras that's on screen now. */
export const onScreen = (film: Film, time: number) => film.clips.findLast((c) => c.kind === 'video' && c.cams && time >= c.start - 0.001 && time < endOf(c) - 0.001)

/** Cuts to another camera here, or changes the camera of the whole piece. */
export function toCamera(index: number, whole = false): void {
  const { film, time } = st()
  const clip = onScreen(film, time)
  const cam = clip?.cams?.[index]
  if (!clip || !cam || cam.mediaId === clip.mediaId) return
  const cut = whole ? { film, made: [] } : split(film, [clip.id], time)
  const id = cut.made[0] ?? clip.id
  const next = switchCam(cut.film, id, index, st().media)
  if (next === cut.film) return notify('That camera wasn’t recording at this moment')
  commit(next)
}

export function Cameras({ clip }: { clip: Clip }) {
  const { film, media, playing } = useFilm()
  const time = useFilm((s) => s.time)
  const [whole, setWhole] = useState(false)
  const cams = clip.cams!
  const at = clip.in + (time - clip.start) * clip.speed
  const now = cams.findIndex((c) => c.mediaId === clip.mediaId)
  const others = film.clips.filter((c) => c.cams && c.cams.length === cams.length && c.cams.every((x, i) => x.mediaId === cams[i].mediaId))
  const sound = others.find((c) => c.kind === 'audio')
  const nudge = (i: number, by: number) => edit((f) => ({
    ...f, clips: f.clips.map((c) => (others.some((o) => o.id === c.id) ? { ...c, cams: c.cams!.map((x, n) => (n === i ? { ...x, at: x.at + by } : x)), ...(c.mediaId === cams[i].mediaId ? { in: Math.max(0, c.in + by) } : {}) } : c))
  }))
  return (
    <Group title="Cameras">
      <div className="grid grid-cols-2 gap-1.5">{cams.map((cam, i) => {
        const file = media.get(cam.mediaId)
        const spot = at + cam.at - cams[Math.max(0, now)].at
        const off = !file || spot < 0 || spot > file.duration
        return (
          <button key={cam.mediaId} type="button" disabled={off} aria-pressed={i === now} title={cam.name} onClick={() => toCamera(i, whole)} className={`relative aspect-video overflow-hidden rounded border-2 bg-black disabled:opacity-35 ${i === now ? 'border-bulb' : 'border-transparent hover:border-line'}`}>
            {file && !off && <Angle url={file.url} at={spot} playing={playing} speed={clip.speed} />}
            <span className="absolute top-1 left-1 rounded bg-black/70 px-1.5 text-xs font-bold text-white">{i + 1}</span>
          </button>
        )
      })}</div>
      <p className="text-dim">Press {cams.length > 1 ? `1 to ${Math.min(9, cams.length)}` : '1'} to switch, while it plays or when it’s stopped.</p>
      <label className="flex items-center gap-2 text-dim"><input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} className="size-4 accent-bulb" />Clicking changes the whole piece</label>
      {sound && <Pick label="Sound from" value={String(cams.findIndex((c) => c.mediaId === sound.mediaId))} options={cams.flatMap((c, i) => (media.get(c.mediaId)?.hasAudio ? [[String(i), `Camera ${i + 1}`] as const] : []))}
        onChange={(v) => edit((f) => others.filter((c) => c.kind === 'audio').reduce((g, c) => switchCam(g, c.id, +v, media, true), f))} />}
      <div className="flex flex-wrap items-center gap-1.5 pt-1 text-dim">Camera {now + 1} timing<Chip onClick={() => nudge(now, -1 / film.fps)}>1 frame later</Chip><Chip onClick={() => nudge(now, 1 / film.fps)}>1 frame sooner</Chip><Chip onClick={() => nudge(now, -1)}>1 s later</Chip><Chip onClick={() => nudge(now, 1)}>1 s sooner</Chip></div>
    </Group>
  )
}

/** A small live picture of one camera, kept in step with the film. */
function Angle({ url, at, playing, speed }: { url: string; at: number; playing: boolean; speed: number }) {
  const el = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = el.current!
    v.playbackRate = Math.max(0.1, Math.min(16, speed))
    if (playing) void v.play().catch(() => {})
    else v.pause()
  }, [playing, speed])
  useEffect(() => {
    const v = el.current!
    if (!v.seeking && Math.abs(v.currentTime - at) > (playing ? 0.2 : 0.01)) v.currentTime = at
  }, [at, playing])
  return <video ref={el} src={url} muted preload="auto" onSeeked={(e) => { if (!playing && Math.abs(e.currentTarget.currentTime - at) > 0.05) e.currentTarget.currentTime = at }} className="size-full object-contain" />
}

export const canJoin = (clips: Clip[]) => clips.length > 1 && clips.length <= 9 && clips.every((c) => c.kind === 'video' && c.mediaId && !c.cams) && new Set(clips.map((c) => c.mediaId)).size > 1
export const JoinCameras = ({ clips }: { clips: Clip[] }) => (
  <Group title="Several cameras"><p className="text-dim">Filmed the same moment on more than one camera? This lines them up by their sound so you can switch between them.</p><Button icon={Video} onClick={() => joinCameras(clips)}>Line up and join</Button></Group>
)
