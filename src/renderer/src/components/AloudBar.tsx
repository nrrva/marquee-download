import { useEffect, useState } from 'react'
import { Download, LoaderCircle, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react'
import type { SpeechPackName } from '@shared/types'
import { api } from '../api'
import { fail } from '../state/data'
import { canUse, closeAloud, NATURAL, setAloudSpeed, setVoice, stepAloud, toggleAloud, useAloud } from '../state/aloud'
import { Button, IconButton, Progress } from './ui'

const select = 'h-9 rounded-md bg-raised px-3 outline-none focus-visible:outline-2 focus-visible:outline-bulb'

/** The controls while something is being read out loud. */
export function AloudBar() {
  const { open, playing, waiting, index, parts, voice, speed, packs } = useAloud()
  const [system, setSystem] = useState<SpeechSynthesisVoice[]>([])
  useEffect(() => {
    const list = () => setSystem(speechSynthesis.getVoices())
    list()
    speechSynthesis.addEventListener('voiceschanged', list)
    return () => speechSynthesis.removeEventListener('voiceschanged', list)
  }, [])
  // The page being read has gone, so stop talking about it.
  useEffect(() => closeAloud, [])
  if (!open) return null
  const pack = packs.find((p) => p.name === voice.split(':')[0])
  const missing = !!pack && !pack.installed
  return (
    <div role="region" aria-label="Read aloud" className="flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-t border-line bg-card px-4 py-2">
      {missing ? (
        <>
          <p className="min-w-0 flex-1 text-dim">{pack.progress === null ? `${pack.label}s sound like a person and work offline after one ${pack.mb} MB download.` : `Downloading the ${pack.label.toLowerCase()}: ${Math.round(pack.progress * 100)}%`}</p>
          {pack.progress === null ? <Button tone="bulb" icon={Download} onClick={() => api.installSpeechPack(pack.name).then(() => canUse(voice) && toggleAloud(), fail)}>Download voice</Button> : <Progress value={pack.progress} className="w-40" />}
        </>
      ) : (
        <>
          <IconButton icon={SkipBack} label="Previous sentence" onClick={() => stepAloud(-1)} />
          <button type="button" aria-label={playing ? 'Pause reading' : 'Read aloud'} onClick={toggleAloud} className="flex size-9 items-center justify-center rounded-full bg-text text-black hover:bg-bulb">
            {waiting ? <LoaderCircle size={18} className="animate-spin" /> : playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" className="ml-0.5" />}
          </button>
          <IconButton icon={SkipForward} label="Next sentence" onClick={() => stepAloud(1)} />
          <p className="min-w-0 flex-1 truncate px-2 text-dim">{parts[index]?.text ?? 'There’s nothing to read here.'}</p>
        </>
      )}
      <select aria-label="Voice" value={voice} onChange={(e) => setVoice(e.target.value)} className={select}>
        {(['voice', 'voice-plus'] as SpeechPackName[]).map((name) => (
          <optgroup key={name} label={name === 'voice' ? 'Natural voices' : 'Studio voices (needs a fast PC)'}>
            {NATURAL.filter((v) => v.id.startsWith(`${name}:`)).map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </optgroup>
        ))}
        {system.length > 0 && <optgroup label="Windows voices">{system.map((v) => <option key={v.voiceURI} value={`system:${v.voiceURI}`}>{v.name.replace(/^Microsoft /, '')}</option>)}</optgroup>}
      </select>
      <select aria-label="Reading speed" value={speed} onChange={(e) => setAloudSpeed(Number(e.target.value))} className={select}>
        {[0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2].map((s) => <option key={s} value={s}>{s}×</option>)}
      </select>
      <IconButton icon={X} label="Stop reading aloud" onClick={closeAloud} />
    </div>
  )
}
