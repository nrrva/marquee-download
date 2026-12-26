import type { FilmMedia, SoundPiece } from '@shared/types'
import { compose, visibleAt, type Picture } from './compose'
import { endOf, gainAt, isTimed, lengthOf, soundsOf, tailOf, type Clip, type Film } from './model'

interface Voice {
  element: HTMLMediaElement
  gain: GainNode
  mediaUrl: string
  ready: boolean
}

const AHEAD = 1.5

/** Plays a film live: keeps a media element per nearby clip, in step with one clock. */
export class FilmPlayer {
  time = 0
  playing = false
  onTime: (time: number) => void = () => {}
  onPlaying: (playing: boolean) => void = () => {}
  private film: Film | null = null
  private media = new Map<string, FilmMedia>()
  private sounds: SoundPiece[] = []
  private voices = new Map<string, Voice>()
  private stills = new Map<string, HTMLImageElement>()
  private audio: AudioContext | null = null
  private master: GainNode | null = null
  private frame = 0
  private last = 0
  private stalled = 0
  private dirty = false

  constructor(private canvas: HTMLCanvasElement) {}

  update(film: Film, media: Map<string, FilmMedia>): void {
    this.film = film
    this.media = media
    this.sounds = soundsOf(film, (id) => !!media.get(id)?.hasAudio)
    this.redraw()
  }

  resize(width: number, height: number): void {
    if (this.canvas.width === width && this.canvas.height === height) return
    this.canvas.width = width
    this.canvas.height = height
    this.redraw()
  }

  play(): void {
    if (this.playing || !this.film || !lengthOf(this.film)) return
    if (this.time >= lengthOf(this.film) - 0.05) this.time = 0
    this.context().resume().catch(() => {})
    this.playing = true
    this.last = performance.now()
    this.stalled = 0
    this.onPlaying(true)
    this.loop()
  }

  pause(): void {
    if (!this.playing) return
    this.playing = false
    cancelAnimationFrame(this.frame)
    this.voices.forEach((v) => v.element.pause())
    this.onPlaying(false)
    this.redraw()
  }

  seek(time: number): void {
    this.time = Math.max(0, time)
    this.last = performance.now()
    this.onTime(this.time)
    this.redraw()
  }

  setVolume(volume: number): void {
    this.context()
    this.master!.gain.value = volume
  }

  destroy(): void {
    this.playing = false
    cancelAnimationFrame(this.frame)
    ;[...this.voices.keys()].forEach((id) => this.drop(id))
    void this.audio?.close()
    this.film = null
  }

  /** The picture behind a clip right now, for hit testing. */
  pictureOf(clip: Clip): { width: number; height: number } | null {
    const media = clip.mediaId ? this.media.get(clip.mediaId) : undefined
    return media?.width ? { width: media.width, height: media.height } : null
  }

  private context(): AudioContext {
    if (!this.audio) {
      this.audio = new AudioContext({ latencyHint: 'interactive' })
      this.master = this.audio.createGain()
      // Keeps several loud clips together from crackling, like the export's limiter.
      const limit = this.audio.createDynamicsCompressor()
      limit.threshold.value = -1.5
      limit.knee.value = 0
      limit.ratio.value = 20
      limit.attack.value = 0.002
      this.master.connect(limit).connect(this.audio.destination)
    }
    return this.audio
  }

  private voice(clip: Clip, media: FilmMedia): Voice {
    const known = this.voices.get(clip.id)
    if (known?.mediaUrl === media.url) return known
    if (known) this.drop(clip.id)
    const element = document.createElement(clip.kind === 'video' ? 'video' : 'audio')
    element.crossOrigin = 'anonymous'
    element.preload = 'auto'
    element.src = media.url
    const gain = this.context().createGain()
    gain.gain.value = 0
    this.context().createMediaElementSource(element).connect(gain).connect(this.master!)
    const voice: Voice = { element, gain, mediaUrl: media.url, ready: false }
    const show = () => { voice.ready = true; if (!this.playing) this.redraw() }
    element.addEventListener('seeked', show)
    element.addEventListener('loadeddata', show)
    this.voices.set(clip.id, voice)
    return voice
  }

  private drop(id: string): void {
    const voice = this.voices.get(id)
    if (!voice) return
    voice.element.pause()
    voice.element.removeAttribute('src')
    voice.element.load()
    voice.gain.disconnect()
    this.voices.delete(id)
  }

  private loop = (): void => {
    if (!this.playing || !this.film) return
    this.frame = requestAnimationFrame(this.loop)
    const now = performance.now()
    const step = Math.min(0.25, (now - this.last) / 1000)
    this.last = now
    // Wait for a clip that isn't ready, but never for long.
    if (this.sync(true) || this.stalled > 1.5) {
      this.time += step
      this.stalled = 0
    } else this.stalled += step
    const length = lengthOf(this.film)
    if (this.time >= length) {
      this.time = length
      this.pause()
      this.onTime(this.time)
      return
    }
    this.draw()
    this.onTime(this.time)
  }

  redraw(): void {
    if (this.playing || this.dirty) return
    this.dirty = true
    requestAnimationFrame(() => {
      this.dirty = false
      if (!this.film || this.playing) return
      this.sync(false)
      this.draw()
    })
  }

  /** Lines every element up with the clock. Returns false while something on screen is still loading. */
  private sync(running: boolean): boolean {
    const film = this.film!
    let ready = true
    const wanted = new Set<string>()
    for (const clip of film.clips) {
      if (!isTimed(clip) || !clip.mediaId) continue
      const media = this.media.get(clip.mediaId)
      const end = endOf(clip) + tailOf(film, clip)
      if (!media || media.preparing !== null || media.missing || this.time < clip.start - AHEAD || this.time >= end) continue
      wanted.add(clip.id)
      const voice = this.voice(clip, media)
      const { element } = voice
      const on = this.time >= clip.start - 0.001
      const local = Math.max(0, this.time - clip.start)
      const target = Math.min(clip.in + local * clip.speed, Math.max(0, media.duration - 0.02))
      const over = clip.in + local * clip.speed >= media.duration - 0.02
      const sound = this.sounds.find((s) => s.id === clip.id)
      voice.gain.gain.value = on && running && sound && !over ? gainAt(sound, this.time) : 0
      if (element.playbackRate !== clip.speed) element.playbackRate = Math.min(16, Math.max(0.0625, clip.speed))
      if (running && on && !over) {
        const off = element.currentTime - target
        if (element.paused) {
          if (Math.abs(off) > 0.04) element.currentTime = target
          void element.play().catch(() => {})
        } else if (Math.abs(off) > 0.18 * Math.max(1, clip.speed) && !element.seeking) element.currentTime = target
        if (clip.kind === 'video' && element.readyState < 2) ready = false
      } else {
        if (!element.paused) element.pause()
        // Aim at the middle of the frame so rounding never shows the one before.
        const aim = Math.min(target + 0.5 / film.fps / 2, media.duration)
        if (Math.abs(element.currentTime - aim) > 0.4 / film.fps && !element.seeking) element.currentTime = aim
      }
    }
    for (const id of [...this.voices.keys()]) if (!wanted.has(id)) this.drop(id)
    return ready
  }

  private source = (clip: Clip): Picture | null => {
    const media = clip.mediaId ? this.media.get(clip.mediaId) : undefined
    if (!media || media.missing) return null
    if (clip.kind === 'image') return this.still(media)
    const element = this.voices.get(clip.id)?.element as HTMLVideoElement | undefined
    return element && element.readyState >= 2 && element.videoWidth ? { image: element, width: element.videoWidth, height: element.videoHeight } : null
  }

  private still(media: FilmMedia): Picture | null {
    let image = this.stills.get(media.id)
    if (!image) {
      image = new Image()
      image.crossOrigin = 'anonymous'
      image.onload = () => this.redraw()
      image.src = media.url
      this.stills.set(media.id, image)
    }
    return image.complete && image.naturalWidth ? { image, width: image.naturalWidth, height: image.naturalHeight } : null
  }

  private draw(): void {
    const film = this.film!
    const ctx = this.canvas.getContext('2d')!
    compose(ctx, film, Math.min(this.time, Math.max(0, lengthOf(film) - 0.5 / film.fps)), this.source, this.canvas.width / film.width)
  }

  /** True when every picture at this moment has loaded. */
  settled(): boolean {
    return !this.film || visibleAt(this.film, this.time).every((c) => c.kind !== 'video' || (!!this.source(c) && !this.voices.get(c.id)!.element.seeking))
  }
}
