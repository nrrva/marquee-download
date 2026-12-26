import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, AudioLines, Captions, ExternalLink, Gauge, LoaderCircle, Maximize, Minimize, Pause, Play, RotateCcw, RotateCw, SkipForward, Volume2, VolumeX, type LucideIcon } from 'lucide-react'
import type { Cue, StreamInfo, TitleDetail } from '@shared/types'
import { api } from '../api'
import { episodeCode } from '../components/Poster'
import { Button, IconButton, Range } from '../components/ui'
import { clock, messageOf } from '../format'
import { useBeforeClosing } from '../state/closing'
import { fail, reload } from '../state/data'
import { stopWatching, watch } from '../state/nav'
import { pause as pauseMusic } from '../state/player'

// Windows PCs with a suitable graphics chip can play HEVC without converting it.
const playsHevc = ['hvc1.1.6.L120.90', 'hvc1.2.4.L120.90'].every((codec) => MediaSource.isTypeSupported(`video/mp4; codecs="${codec}"`))

let volumeMemory = 1

export function VideoPlayer({ titleId, videoId }: { titleId: number; videoId: number }) {
  const video = useRef<HTMLVideoElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const stream = useRef<StreamInfo | null>(null)
  const wantPlay = useRef(true)
  const request = useRef(0)
  const options = useRef({ audio: 0, forceTranscode: false })
  const place = useRef({ time: 0, duration: 0 })
  const hideTimer = useRef(0)

  const [title, setTitle] = useState<TitleDetail | null>(null)
  const [info, setInfo] = useState<StreamInfo | null>(null)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [busy, setBusy] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const [volume, setVolume] = useState(volumeMemory)
  const [rate, setRate] = useState(1)
  const [full, setFull] = useState(false)
  const [controls, setControls] = useState(true)
  const [menu, setMenu] = useState<'subtitles' | 'audio' | 'speed' | null>(null)
  const [cues, setCues] = useState<Cue[]>([])
  const [subtitle, setSubtitle] = useState<string | null>(null)

  const episode = title?.videos.find((v) => v.id === videoId)
  const following = title?.kind === 'show' ? title.videos[title.videos.findIndex((v) => v.id === videoId) + 1] : undefined

  const save = useCallback(() => {
    const { time: t, duration: d } = place.current
    if (t > 1 && d > 0) return api.saveProgress(videoId, t, d).catch(() => {})
    return Promise.resolve()
  }, [videoId])

  useBeforeClosing(save)

  /** Opens the file at a time. Converted streams can't be scrubbed, so they are reopened there. */
  const open = useCallback(async (start: number) => {
    const mine = ++request.current
    setBusy(true)
    setTime(start)
    place.current.time = start
    try {
      const next = await api.prepareStream(videoId, { start, hevc: playsHevc, ...options.current })
      const el = video.current
      if (mine !== request.current || !el) return
      stream.current = next
      setInfo(next)
      if (next.duration) {
        setDuration(next.duration)
        place.current.duration = next.duration
      }
      el.src = next.url
      // A copied stream begins on the keyframe before the requested time, so step forward to it.
      const skip = start - next.offset
      if (skip > 0.1) el.addEventListener('loadedmetadata', () => (el.currentTime = skip), { once: true })
      el.playbackRate = el.defaultPlaybackRate
      if (wantPlay.current) await el.play().catch(() => {})
    } catch (error) {
      if (mine === request.current) {
        setProblem(messageOf(error))
        setBusy(false)
      }
    }
  }, [videoId])

  useEffect(() => {
    pauseMusic()
    api.getTitle(titleId).then((t) => {
      setTitle(t)
      void open(t?.videos.find((v) => v.id === videoId)?.position ?? 0)
    }, fail)
    const timer = setInterval(() => video.current && !video.current.paused && void save(), 5000)
    return () => {
      clearInterval(timer)
      request.current = -1
      void save().then(() => reload.video())
      const el = video.current
      if (el) { el.removeAttribute('src'); el.load() }
    }
  }, [titleId, videoId, open, save])

  const seek = useCallback((target: number) => {
    const el = video.current
    const s = stream.current
    if (!el || !s) return
    const t = Math.max(0, Math.min(target, (place.current.duration || el.duration || 0) - 1))
    if (s.mode === 'direct') {
      el.currentTime = t
      place.current.time = t
      setTime(t)
    } else void open(t)
  }, [open])

  const togglePlay = useCallback(() => {
    const el = video.current
    if (!el) return
    wantPlay.current = el.paused
    if (el.paused) void el.play().catch(() => {})
    else el.pause()
  }, [])

  const toggleFull = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void box.current?.requestFullscreen()
  }, [])

  const leave = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen()
    stopWatching()
  }, [])

  const wake = useCallback(() => {
    setControls(true)
    clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => setControls(false), 3000)
  }, [])

  useEffect(() => { volumeMemory = volume; if (video.current) video.current.volume = volume ** 2 }, [volume])
  useEffect(() => { if (video.current) video.current.defaultPlaybackRate = video.current.playbackRate = rate }, [rate])
  useEffect(() => {
    wake()
    const onFull = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', onFull)
    return () => { document.removeEventListener('fullscreenchange', onFull); clearTimeout(hideTimer.current) }
  }, [wake])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey) return
      const actions: Record<string, () => void> = {
        ' ': togglePlay, k: togglePlay, f: toggleFull, F11: toggleFull,
        ArrowLeft: () => seek(place.current.time - 10), ArrowRight: () => seek(place.current.time + 10),
        ArrowUp: () => setVolume((v) => Math.min(1, v + 0.1)), ArrowDown: () => setVolume((v) => Math.max(0, v - 0.1)),
        m: () => setVolume((v) => (v ? 0 : 1)),
        // In full screen, Escape first leaves full screen; the browser does that itself.
        Escape: () => (menu ? setMenu(null) : !document.fullscreenElement && leave())
      }
      const action = actions[e.key]
      if (!action || (e.key === ' ' && (e.target as HTMLElement).tagName === 'BUTTON')) return
      e.preventDefault()
      wake()
      action()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [togglePlay, toggleFull, seek, leave, wake, menu])

  const onError = () => {
    const el = video.current
    if (!el?.getAttribute('src')) return
    if (!options.current.forceTranscode) {
      // The quick route failed, so convert the whole thing.
      options.current.forceTranscode = true
      void open(place.current.time)
    } else {
      setProblem('This file can’t be played here. It may be damaged or use an unusual format.')
      setBusy(false)
    }
  }

  const chooseSubtitles = async (ref: string | null) => {
    setMenu(null)
    if (!ref) { setSubtitle(null); setCues([]); return }
    try {
      if (ref === 'pick') {
        const picked = await api.pickSubtitles()
        if (picked) { setCues(picked.cues); setSubtitle(picked.name) }
      } else {
        setSubtitle(ref)
        setCues(await api.loadSubtitles(videoId, ref))
      }
    } catch (error) { setSubtitle(null); fail(error) }
  }

  const caption = cues.filter((c) => time >= c.start && time < c.end).map((c) => c.text).join('\n')
  const visible = controls || !playing || menu !== null || problem !== null

  return (
    <div ref={box} onMouseMove={wake} className={`always-dark fixed inset-0 z-40 bg-black! ${visible ? '' : 'cursor-none'}`}>
      <video ref={video} className="size-full" onClick={() => (menu ? setMenu(null) : togglePlay())} onDoubleClick={toggleFull}
        onPlay={() => setPlaying(true)} onPause={() => { setPlaying(false); void save() }}
        onPlaying={() => setBusy(false)} onCanPlay={() => setBusy(false)} onWaiting={() => setBusy(true)} onError={onError}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget
          el.volume = volume ** 2
          if (stream.current?.mode === 'direct') {
            // Some files report a video track that this decoder can't draw.
            if (!el.videoWidth && info?.duration) return onError()
            setDuration(el.duration)
            place.current.duration = el.duration
          }
        }}
        onTimeUpdate={(e) => {
          const s = stream.current
          if (!s || busy && e.currentTarget.currentTime === 0) return
          place.current.time = s.offset + e.currentTarget.currentTime
          setTime(place.current.time)
        }}
        onEnded={() => { void save().then(() => (following ? watch(titleId, following.id) : leave())) }} />

      {caption && <p className={`pointer-events-none absolute inset-x-0 mx-auto w-fit max-w-[80%] text-center text-[clamp(20px,2.7vw,44px)] leading-snug font-semibold whitespace-pre-line [paint-order:stroke] [-webkit-text-stroke:5px_black] ${visible ? 'bottom-36' : 'bottom-14'}`}>{caption}</p>}
      {busy && !problem && <LoaderCircle size={52} className="pointer-events-none absolute inset-0 m-auto animate-spin text-text" aria-label="Loading" />}
      {problem && (
        <div className="absolute inset-0 m-auto flex h-fit max-w-md flex-col items-center gap-5 rounded-xl bg-card p-8 text-center">
          <p className="text-base leading-relaxed">{problem}</p>
          <Button tone="bulb" icon={ExternalLink} onClick={() => api.openExternally(videoId).then(leave, fail)}>Open in another player</Button>
        </div>
      )}

      <div className={`transition-opacity duration-200 ${visible ? '' : 'pointer-events-none opacity-0'}`}>
        <div className="drag absolute inset-x-0 top-0 flex items-center gap-3 bg-linear-to-b from-black/85 to-transparent p-5 pb-14">
          <IconButton icon={ArrowLeft} label="Back to library" size={24} onClick={leave} className="text-text" />
          <div className="min-w-0">
            <div className="display truncate text-lg">{title?.name}</div>
            {episode?.episode != null && <div className="truncate text-dim">{[episodeCode(episode.season, episode.episode), episode.name].filter(Boolean).join(', ')}</div>}
          </div>
        </div>
        <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1 bg-linear-to-t from-black/90 to-transparent px-6 pt-20 pb-5">
          <div className="flex items-center gap-4 tabular-nums">
            <span>{clock(time)}</span>
            <Range label="Position" value={time} max={duration} onCommit={seek} className="flex-1" />
            <span>{clock(duration)}</span>
          </div>
          <div className="flex items-center gap-1 [&_button]:text-text">
            <IconButton icon={playing ? Pause : Play} label={playing ? 'Pause' : 'Play'} size={26} filled onClick={togglePlay} />
            <IconButton icon={RotateCcw} label="Back 10 seconds" size={20} onClick={() => seek(place.current.time - 10)} />
            <IconButton icon={RotateCw} label="Forward 10 seconds" size={20} onClick={() => seek(place.current.time + 10)} />
            <IconButton icon={volume ? Volume2 : VolumeX} label={volume ? 'Mute' : 'Unmute'} size={20} onClick={() => setVolume(volume ? 0 : 1)} />
            <Range label="Volume" value={volume} max={1} onChange={setVolume} className="w-24" />
            <div className="ml-auto flex items-center gap-1">
              {following && <Button tone="ghost" icon={SkipForward} onClick={() => void save().then(() => watch(titleId, following.id))}>Next episode</Button>}
              {info && info.audio.length > 1 && (
                <Popup icon={AudioLines} label="Audio track" open={menu === 'audio'} onToggle={() => setMenu(menu === 'audio' ? null : 'audio')}>
                  {info.audio.map((a) => <Choice key={a.index} label={a.label} on={options.current.audio === a.index} onClick={() => { options.current.audio = a.index; setMenu(null); void open(place.current.time) }} />)}
                </Popup>
              )}
              <Popup icon={Captions} label="Subtitles" active={!!subtitle} open={menu === 'subtitles'} onToggle={() => setMenu(menu === 'subtitles' ? null : 'subtitles')}>
                <Choice label="Off" on={!subtitle} onClick={() => void chooseSubtitles(null)} />
                {info?.subtitles.map((s) => <Choice key={s.ref} label={s.label} on={subtitle === s.ref} onClick={() => void chooseSubtitles(s.ref)} />)}
                <Choice label="Load a file…" on={false} onClick={() => void chooseSubtitles('pick')} />
              </Popup>
              <Popup icon={Gauge} label="Speed" active={rate !== 1} open={menu === 'speed'} onToggle={() => setMenu(menu === 'speed' ? null : 'speed')}>
                {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => <Choice key={r} label={r === 1 ? 'Normal' : `${r}×`} on={rate === r} onClick={() => { setRate(r); setMenu(null) }} />)}
              </Popup>
              <IconButton icon={full ? Minimize : Maximize} label={full ? 'Exit full screen' : 'Full screen'} size={20} onClick={toggleFull} />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

const Popup = ({ icon, label, open, onToggle, active, children }: { icon: LucideIcon; label: string; open: boolean; onToggle: () => void; active?: boolean; children: ReactNode }) => (
  <div className="relative">
    <IconButton icon={icon} label={label} size={20} onClick={onToggle} className={active ? 'text-bulb!' : ''} aria-expanded={open} />
    {open && <div className="absolute right-0 bottom-11 max-h-80 w-60 overflow-y-auto rounded-lg border border-line bg-card p-1.5">{children}</div>}
  </div>
)

const Choice = ({ label, on, onClick }: { label: string; on: boolean; onClick: () => void }) => (
  <button type="button" onClick={onClick} aria-pressed={on} className={`block w-full truncate rounded px-3 py-2 text-left hover:bg-raised ${on ? 'font-bold text-bulb!' : ''}`}>{label}</button>
)
