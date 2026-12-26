import type { ExportSpec, FilmMedia } from '@shared/types'
import { api } from '../api'
import { compose, naturalSize, visibleAt, type Picture } from './compose'
import { endOf, lengthOf, soundsOf, tailOf, valueAt, type Clip, type Film } from './model'

/** Reads one clip as a run of raw pictures, always one step ahead of the encoder. */
class FrameReader {
  private canvas: HTMLCanvasElement
  private reader: Promise<ReadableStreamDefaultReader<Uint8Array>>
  private abort = new AbortController()
  private chunks: Uint8Array[] = []
  private held = 0
  private index = -1
  private ended = false

  constructor(url: string, private width: number, private height: number) {
    this.canvas = document.createElement('canvas')
    this.canvas.width = width
    this.canvas.height = height
    this.reader = fetch(url, { signal: this.abort.signal }).then((r) => r.body!.getReader())
  }

  /** Moves to picture number `index`, holding the last one when the file runs out. */
  async at(index: number): Promise<Picture> {
    while (this.index < index && !this.ended) {
      const pixels = await this.next()
      if (pixels) {
        this.index++
        if (this.index === index || this.ended) this.canvas.getContext('2d')!.putImageData(new ImageData(pixels, this.width, this.height), 0, 0)
        this.latest = pixels
      } else if (this.latest) this.canvas.getContext('2d')!.putImageData(new ImageData(this.latest, this.width, this.height), 0, 0)
    }
    return { image: this.canvas, width: this.width, height: this.height }
  }
  private latest: Uint8ClampedArray<ArrayBuffer> | null = null

  private async next(): Promise<Uint8ClampedArray<ArrayBuffer> | null> {
    const size = this.width * this.height * 4
    const reader = await this.reader
    while (this.held < size) {
      const { done, value } = await reader.read()
      if (done) {
        this.ended = true
        return null
      }
      this.chunks.push(value)
      this.held += value.length
    }
    const frame = new Uint8ClampedArray(size)
    let filled = 0
    while (filled < size) {
      const chunk = this.chunks[0]
      const take = Math.min(chunk.length, size - filled)
      frame.set(chunk.subarray(0, take), filled)
      filled += take
      if (take === chunk.length) this.chunks.shift()
      else this.chunks[0] = chunk.subarray(take)
    }
    this.held -= size
    return frame
  }

  close(): void {
    this.abort.abort()
    this.reader.then((r) => r.cancel()).catch(() => {})
  }
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

/** How big a clip ever gets on screen, so nothing is read larger than it's shown. */
function readSize(film: Film, clip: Clip, media: FilmMedia, size: number): { width: number; height: number } {
  const natural = naturalSize(film, clip, media)
  const biggest = Math.max(valueAt(clip, 'scale', 0), ...(clip.keys.scale ?? []).map((k) => k.v)) * (clip.animIn?.type === 'zoom' ? 1.4 : 1)
  const shown = (natural.width / (1 - clip.crop.l - clip.crop.r)) * biggest * size
  const share = Math.min(1, shown / media.width)
  return { width: even(media.width * share), height: even(media.height * share) }
}

export async function exportFilm(film: Film, media: Map<string, FilmMedia>, spec: Omit<ExportSpec, 'duration' | 'sounds'>, onProgress: (share: number) => void, signal: AbortSignal): Promise<string | null> {
  const duration = lengthOf(film)
  const started = await api.startExport({ ...spec, duration, sounds: soundsOf(film, (id) => !!media.get(id)?.hasAudio) })
  if (!started) return null
  if (spec.format === 'mp3' || spec.format === 'wav') return api.finishExport()

  const canvas = document.createElement('canvas')
  canvas.width = spec.width
  canvas.height = spec.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const size = spec.width / film.width
  const readers = new Map<string, FrameReader>()
  const stills = new Map<string, Picture>()
  const total = Math.max(1, Math.round(duration * spec.fps))
  let writing: Promise<void> = Promise.resolve()
  try {
    for (let n = 0; n < total; n++) {
      if (signal.aborted) throw new Error('Canceled')
      const time = n / spec.fps
      const pictures = new Map<string, Picture>()
      await Promise.all(visibleAt(film, time).map(async (clip) => {
        const file = clip.mediaId ? media.get(clip.mediaId) : undefined
        if (!file) return
        if (clip.kind === 'image') {
          let still = stills.get(file.id)
          if (!still) {
            const image = new Image()
            image.crossOrigin = 'anonymous'
            image.src = file.url
            await image.decode()
            stills.set(file.id, (still = { image, width: image.naturalWidth, height: image.naturalHeight }))
          }
          pictures.set(clip.id, still)
        } else if (clip.kind === 'video') {
          let reader = readers.get(clip.id)
          if (!reader) {
            const { width, height } = readSize(film, clip, file, size)
            const query = new URLSearchParams(Object.entries({ in: clip.in, dur: clip.duration + tailOf(film, clip) + 0.1, speed: clip.speed, fps: spec.fps, w: width, h: height }).map(([k, v]) => [k, String(v)]))
            readers.set(clip.id, (reader = new FrameReader(`${file.url.replace('/film/', '/frames/')}?${query}`, width, height)))
          }
          pictures.set(clip.id, await reader.at(Math.max(0, Math.round((time - clip.start) * spec.fps))))
        }
      }))
      compose(ctx, film, time, (clip) => pictures.get(clip.id) ?? null, size)
      const pixels = ctx.getImageData(0, 0, spec.width, spec.height).data
      await writing
      writing = api.exportFrame(new Uint8Array(pixels.buffer))
      for (const [id, reader] of readers) {
        const clip = film.clips.find((c) => c.id === id)!
        if (time > endOf(clip) + tailOf(film, clip)) { reader.close(); readers.delete(id) }
      }
      if (n % 5 === 0) {
        onProgress(n / total)
        await new Promise((resolve) => setTimeout(resolve)) // Lets the window repaint and Cancel work.
      }
    }
    await writing
    return await api.finishExport()
  } catch (error) {
    writing.catch(() => {})
    await api.cancelExport()
    throw signal.aborted ? new Error('Canceled') : error
  } finally {
    readers.forEach((r) => r.close())
  }
}
