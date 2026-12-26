// Music runs through a ten-band equalizer. Two decks take turns so that one song can
// fade out while the next fades in. Radio, podcasts and audiobooks play directly:
// most of their servers don't allow a page to process the sound.

export const BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
export const PRESETS: Record<string, number[]> = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Bass boost': [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  'Treble boost': [0, 0, 0, 0, 0, 0, 1, 3, 5, 6],
  Vocals: [-2, -2, -1, 1, 3, 4, 3, 2, 0, -1],
  Rock: [4, 3, 2, 0, -1, -1, 1, 2, 3, 4],
  'Hip-hop': [5, 4, 2, 2, -1, -1, 1, 0, 1, 2],
  Electronic: [5, 4, 1, 0, -2, 1, 0, 1, 4, 5],
  Acoustic: [3, 3, 2, 0, 1, 1, 2, 2, 2, 1],
  Classical: [3, 2, 1, 1, -1, -1, 0, 1, 2, 3],
  'Small speakers': [-6, 2, 5, 4, 1, 0, 1, 2, 3, 2],
  'Late night': [-4, -3, -1, 1, 2, 2, 2, 1, -1, -3]
}

const make = (routed: boolean) => {
  const el = new Audio()
  el.preload = 'auto'
  if (routed) el.crossOrigin = 'anonymous'
  return el
}
export const decks = [make(true), make(true)]
export const direct = make(false)

let context: AudioContext | null = null
let fades: GainNode[] = []
let filters: BiquadFilterNode[] = []
let preamp: GainNode
let ear: AnalyserNode | null = null

/** How loud each part of the sound is now, low notes first, 0..1. Null in silence. */
export function levels(count: number): number[] | null {
  if (!ear || !decks.some((d) => !d.paused)) return null
  const data = new Uint8Array(ear.frequencyBinCount)
  ear.getByteFrequencyData(data)
  return Array.from({ length: count }, (_, i) => {
    const at = (n: number) => Math.floor(2 * (340 ** (n / count)))
    const part = data.subarray(at(i), Math.max(at(i) + 1, at(i + 1)))
    return part.reduce((m, v) => Math.max(m, v), 0) / 255
  })
}

/** Builds the sound path on first use. */
export function openSound(): void {
  if (context) return void (context.state === 'suspended' && context.resume())
  context = new AudioContext({ latencyHint: 'playback' })
  preamp = context.createGain()
  // Boosted bands can go past full volume; this catches the peaks.
  const limiter = new DynamicsCompressorNode(context, { threshold: -1, knee: 0, ratio: 20, attack: 0.002, release: 0.1 })
  filters = BANDS.map((frequency, i) => new BiquadFilterNode(context!, { frequency, Q: 1.41, type: i === 0 ? 'lowshelf' : i === BANDS.length - 1 ? 'highshelf' : 'peaking' }))
  let node: AudioNode = preamp
  for (const filter of filters) node = node.connect(filter)
  node.connect(limiter).connect(context.destination)
  ear = new AnalyserNode(context, { fftSize: 2048, smoothingTimeConstant: 0.6 })
  limiter.connect(ear)
  fades = decks.map((deck) => {
    const gain = context!.createGain()
    context!.createMediaElementSource(deck).connect(gain).connect(preamp)
    return gain
  })
  setBands(wanted)
}

let wanted = PRESETS.Flat
export function setBands(gains: number[]): void {
  wanted = gains
  if (!context) return
  filters.forEach((filter, i) => filter.gain.setTargetAtTime(gains[i] ?? 0, context!.currentTime, 0.03))
  // Making room for the loudest band keeps the sound clean.
  preamp.gain.setTargetAtTime(10 ** (-Math.max(0, ...gains) * 0.6 / 20), context.currentTime, 0.03)
}

/** Glides a deck to a loudness over some seconds; 0 seconds sets it at once. */
export function fadeDeck(deck: HTMLAudioElement, from: number, to: number, seconds: number): void {
  const gain = fades[decks.indexOf(deck)]
  if (!gain || !context) return
  const now = context.currentTime
  gain.gain.cancelScheduledValues(now)
  if (!seconds) return void gain.gain.setValueAtTime(to, now)
  // An equal-power curve: the pair never dips in the middle.
  const curve = Float32Array.from({ length: 33 }, (_, i) => from < to ? to * Math.sin((i / 32) * Math.PI / 2) : from * Math.cos((i / 32) * Math.PI / 2))
  gain.gain.setValueCurveAtTime(curve, now, seconds)
}
