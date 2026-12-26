import { create } from 'zustand'
import type { SpeechPack } from '@shared/types'
import { sentences } from '@shared/captions'
import { api } from '../api'
import { fail } from './data'
import { pause as pauseMusic } from './player'

/** "voice:12" and "voice-plus:3" are natural voices; "system:…" is one that came with Windows. */
export const NATURAL: { id: string; label: string }[] = [
  ...[['0', 'Clara'], ['3', 'Owen'], ['12', 'June'], ['36', 'Miles'], ['79', 'Ruth'], ['112', 'Theo']].map(([n, name]) => ({ id: `voice:${n}`, label: name })),
  ...[['1', 'Bella'], ['2', 'Nicole'], ['3', 'Sarah'], ['4', 'Sky'], ['5', 'Adam'], ['6', 'Michael'], ['7', 'Emma, British'], ['9', 'George, British']].map(([n, name]) => ({ id: `voice-plus:${n}`, label: name }))
]

interface Aloud {
  open: boolean
  playing: boolean
  waiting: boolean
  index: number
  parts: { text: string; from: number; to: number }[]
  voice: string
  speed: number
  packs: SpeechPack[]
}
export const useAloud = create<Aloud>(() => ({
  open: false, playing: false, waiting: false, index: 0, parts: [], voice: localStorage.getItem('aloud-voice') ?? '', speed: Number(localStorage.getItem('aloud-speed') ?? 1), packs: []
}))
const get = useAloud.getState
const set = useAloud.setState

export const refreshPacks = () => api.getSpeechPacks().then((packs) => set({ packs }), fail)
window.marquee.on('speech-packs', (packs) => set({ packs }))

interface Source { onPart?: (from: number, to: number) => void; onEnd?: () => void }
let source: Source = {}
let turn = 0
const audio = new Audio()
const ready = new Map<number, Promise<string>>()

const forgetSounds = () => { for (const url of ready.values()) url.then(URL.revokeObjectURL, () => {}); ready.clear() }

function sound(index: number): Promise<string> {
  const { parts, voice, speed } = get()
  const [pack, n] = voice.split(':')
  let made = ready.get(index)
  if (!made) {
    made = api.speak(parts[index].text, pack as 'voice', Number(n), speed).then((wav) => URL.createObjectURL(new Blob([wav as Uint8Array<ArrayBuffer>], { type: 'audio/wav' })))
    made.catch(() => {})
    ready.set(index, made)
  }
  return made
}

async function say(index: number): Promise<void> {
  const mine = ++turn
  const { parts, voice, speed } = get()
  audio.pause()
  speechSynthesis.cancel()
  if (index >= parts.length) {
    set({ playing: false })
    return source.onEnd?.()
  }
  set({ index, playing: true })
  source.onPart?.(parts[index].from, parts[index].to)
  const next = () => mine === turn && get().playing && void say(index + 1)
  if (voice.startsWith('system:')) {
    const words = new SpeechSynthesisUtterance(parts[index].text)
    words.voice = speechSynthesis.getVoices().find((v) => v.voiceURI === voice.slice(7)) ?? null
    words.rate = speed
    words.onend = next
    words.onerror = (e) => { if (mine === turn && !['canceled', 'interrupted'].includes(e.error)) { set({ playing: false }); fail(new Error('That voice didn’t work. Choose another one.')) } }
    return speechSynthesis.speak(words)
  }
  try {
    set({ waiting: !ready.has(index) })
    const url = await sound(index)
    if (mine !== turn) return
    set({ waiting: false })
    audio.src = url
    audio.onended = next
    await audio.play()
    // Stay two sentences ahead so there's no gap.
    for (const n of [index + 1, index + 2]) if (n < parts.length) void sound(n).catch(() => {})
    for (const [n, old] of ready) if (n < index - 1) { ready.delete(n); old.then(URL.revokeObjectURL, () => {}) }
  } catch (error) {
    if (mine === turn && (error as Error).name !== 'AbortError') { set({ playing: false, waiting: false }); fail(error) }
  }
}

/** Reads `text` from a character position. Says which part it's on, so the page can follow along. */
export async function readAloud(text: string, from: number, how: Source): Promise<void> {
  pauseMusic()
  forgetSounds()
  source = how
  const parts = sentences(text)
  if (!get().packs.length) await refreshPacks()
  set({ open: true, parts, index: Math.max(0, parts.findIndex((p) => p.to > from)) })
  if (!get().voice) chooseDefault()
  const { voice } = get()
  if (voice && canUse(voice)) void say(get().index)
  else set({ playing: false })
}
export const canUse = (voice: string) => voice.startsWith('system:') || !!get().packs.find((p) => p.name === voice.split(':')[0])?.installed
function chooseDefault(): void {
  const pack = get().packs.find((p) => p.installed && p.name.startsWith('voice'))
  set({ voice: pack ? NATURAL.find((v) => v.id.startsWith(`${pack.name}:`))!.id : NATURAL[0].id })
}

export function toggleAloud(): void {
  const { playing, voice, index } = get()
  if (!canUse(voice)) return
  if (playing) { turn++; audio.pause(); speechSynthesis.cancel(); set({ playing: false, waiting: false }) } else void say(index)
}
export const stepAloud = (by: number) => { const { index, parts } = get(); void say(Math.max(0, Math.min(parts.length - 1, index + by))) }
export function closeAloud(): void {
  turn++
  audio.pause()
  speechSynthesis.cancel()
  forgetSounds()
  set({ open: false, playing: false, waiting: false, parts: [] })
}
export function setVoice(voice: string): void {
  localStorage.setItem('aloud-voice', voice)
  forgetSounds()
  set({ voice })
  if (canUse(voice) && get().open) void say(get().index)
}
export function setAloudSpeed(speed: number): void {
  localStorage.setItem('aloud-speed', String(speed))
  forgetSounds()
  set({ speed })
  if (get().playing) void say(get().index)
}
