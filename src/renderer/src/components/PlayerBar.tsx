import { BookHeadphones, Heart, ListMusic, LoaderCircle, MicVocal, Moon, Pause, Play, Podcast, Radio, Repeat, Repeat1, RotateCcw, RotateCw, Shuffle, SkipBack, SkipForward, SlidersHorizontal, Volume1, Volume2, VolumeX, X } from 'lucide-react'
import { api } from '../api'
import { clock } from '../format'
import { fail, useData } from '../state/data'
import { go, togglePanel, useNav } from '../state/nav'
import { current, cycleRepeat, isSpoken, next, previous, seek, setRate, setSleep, setVolume, skip, toggle, toggleMute, toggleShuffle, usePlayer } from '../state/player'
import { Art, IconButton, Menu, Range } from './ui'
import { useState } from 'react'

const ICONS = { track: undefined, episode: Podcast, book: BookHeadphones, radio: Radio }

export function PlayerBar() {
  const s = usePlayer()
  const panel = useNav((n) => n.panel)
  const item = current(s)
  const track = useData((d) => (item?.kind === 'track' ? d.tracks.find((t) => t.id === item.id) : undefined))
  if (!item) return null
  const spoken = isSpoken(item)
  const live = item.kind === 'radio'
  const VolumeIcon = s.muted || s.volume === 0 ? VolumeX : s.volume < 0.5 ? Volume1 : Volume2

  const openSource = () => {
    if (item.kind === 'book') go({ name: 'book', id: item.id })
    else if (item.kind === 'radio') go({ name: 'radio' })
    else if (item.kind === 'episode') go({ name: 'podcasts' })
    else go({ name: 'music', tab: 'songs' })
  }

  return (
    <footer aria-label="Player" className="grid h-[88px] shrink-0 grid-cols-[1fr_minmax(360px,1.4fr)_1fr] items-center gap-6 border-t border-line bg-card px-5">
      <div className="flex min-w-0 items-center gap-3">
        <button type="button" onClick={openSource} aria-label="Show where this is playing from">
          <Art src={item.art} icon={ICONS[item.kind]} className="size-14 rounded" />
        </button>
        <div className="min-w-0">
          <div className="truncate font-semibold" title={track?.title ?? item.title}>{track?.title ?? item.title}</div>
          <div className="truncate text-dim" title={item.subtitle}>{track?.artist ?? item.subtitle}</div>
        </div>
        {track && <IconButton icon={Heart} label={track.liked ? 'Unlike' : 'Like'} active={track.liked} filled={track.liked} onClick={() => api.setLiked(track.id, !track.liked).catch(fail)} />}
      </div>

      <div className="flex flex-col items-center">
        <div className="flex items-center gap-2">
          {item.kind === 'track' && <IconButton icon={Shuffle} label="Shuffle" active={s.shuffle} onClick={toggleShuffle} size={17} />}
          {spoken ? <IconButton icon={RotateCcw} label="Back 15 seconds" onClick={() => skip(-15)} />
            : <IconButton icon={SkipBack} label="Previous" onClick={previous} filled disabled={live} />}
          <button type="button" onClick={toggle} aria-label={s.playing ? 'Pause' : 'Play'}
            className="mx-1 flex size-10 items-center justify-center rounded-full bg-text text-black hover:bg-bulb">
            {s.loading && s.playing ? <LoaderCircle size={20} className="animate-spin" /> : s.playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" className="ml-0.5" />}
          </button>
          {spoken ? <IconButton icon={RotateCw} label="Forward 30 seconds" onClick={() => skip(30)} />
            : <IconButton icon={SkipForward} label="Next" onClick={next} filled disabled={live} />}
          {item.kind === 'track' && <IconButton icon={s.repeat === 'one' ? Repeat1 : Repeat} label={`Repeat: ${s.repeat}`} active={s.repeat !== 'off'} onClick={cycleRepeat} size={17} />}
          {spoken && (
            <select aria-label="Playback speed" value={s.rate} onChange={(e) => setRate(Number(e.target.value))}
              className="h-8 rounded bg-raised px-1.5 text-dim outline-none focus-visible:outline-2 focus-visible:outline-bulb">
              {[0.75, 1, 1.25, 1.5, 1.75, 2, 2.5].map((r) => <option key={r} value={r}>{r}×</option>)}
            </select>
          )}
        </div>
        {live ? <p className="flex h-5 items-center gap-2 text-xs text-dim"><span className="size-1.5 rounded-full bg-bulb" />Live</p> : (
          <div className="flex w-full items-center gap-3 text-xs text-dim tabular-nums">
            <span className="w-12 text-right">{clock(s.time)}</span>
            <Range label="Position" value={s.time} max={s.duration} onCommit={seek} className="flex-1" />
            <span className="w-12">{clock(s.duration)}</span>
          </div>
        )}
      </div>

      <div className="flex items-center justify-end">
        {item.kind === 'track' && <IconButton icon={MicVocal} label="Lyrics" active={panel === 'lyrics'} onClick={() => togglePanel('lyrics')} />}
        {!live && <IconButton icon={ListMusic} label="Up next" active={panel === 'queue'} onClick={() => togglePanel('queue')} />}
        <IconButton icon={SlidersHorizontal} label="Sound" active={panel === 'sound'} onClick={() => togglePanel('sound')} size={17} />
        <Sleep />
        <IconButton icon={VolumeIcon} label={s.muted ? 'Unmute' : 'Mute'} onClick={toggleMute} />
        <Range label="Volume" value={s.muted ? 0 : s.volume} max={1} onChange={setVolume} className="w-24" />
      </div>
    </footer>
  )
}

function Sleep() {
  const sleep = usePlayer((s) => s.sleep)
  const left = usePlayer((s) => (typeof s.sleep === 'number' ? Math.max(1, Math.ceil((s.sleep - Date.now()) / 60_000)) : 0))
  const live = usePlayer((s) => current(s)?.kind === 'radio')
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const label = sleep === null ? 'Sleep timer' : sleep === 'item' ? 'Stops after this one' : `Stops in ${left} min`
  return (
    <>
      <IconButton icon={Moon} size={17} label={label} active={sleep !== null} filled={sleep !== null} onClick={(e) => { const box = e.currentTarget.getBoundingClientRect(); setAt({ x: box.right - 224, y: box.top - 270 }) }} />
      {at && <Menu at={at} onClose={() => setAt(null)} items={[
        ...[5, 15, 30, 45, 60].map((minutes) => ({ label: `${minutes} minutes`, icon: Moon, run: () => setSleep(Date.now() + minutes * 60_000) })),
        ...(live ? [] : [{ label: 'When this one ends', icon: Moon, run: () => setSleep('item') }]),
        ...(sleep === null ? [] : [{ label: 'Turn off', icon: X, run: () => setSleep(null) }])
      ]} />}
    </>
  )
}
