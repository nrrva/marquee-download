import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { join, normalize } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createWriteStream } from 'node:fs'
import { app, utilityProcess, type UtilityProcess } from 'electron'
import tar from 'tar-stream'
import bunzip from 'unbzip2-stream'
import type { SpeechPack, SpeechPackName, Word } from '@shared/types'
import { pathOf } from './convert'
import { emit, throttle } from './events'
import { filmPath } from './film'
import { downloadFile, helperPath, requireHelper } from './helpers'
import { paths } from './paths'
import { exec } from './proc'
import type { Job, Reply } from './speechWorker'

// Speech runs on this PC. Each pack is downloaded once, the first time it's wanted.

const FROM = 'https://github.com/k2-fsa/sherpa-onnx/releases/download'
const PACKS: Record<SpeechPackName, { label: string; mb: number; path: string; sha256: string; check: string }> = {
  voice: { label: 'Natural voice', mb: 82, path: 'tts-models/vits-piper-en_US-libritts_r-medium', sha256: '10dc268f3e371696d721486123e2705a9fc1faa113491979fde4d88dba1f1b1c', check: 'en_US-libritts_r-medium.onnx' },
  'voice-plus': { label: 'Studio voice', mb: 103, path: 'tts-models/kokoro-int8-en-v0_19', sha256: 'c9f0dd393615805b0bab050c340834d5e684e732aec91c0e860cd30e982c08bd', check: 'model.int8.onnx' },
  captions: { label: 'English speech recognition', mb: 104, path: 'asr-models/sherpa-onnx-nemo-parakeet_tdt_ctc_110m-en-36000-int8', sha256: '17f945007b52ccd8b7200ffc7c5652e9e8e961dfdf479cefcabd06cf5703630b', check: 'model.int8.onnx' },
  'captions-plus': { label: 'Speech recognition in 25 languages', mb: 488, path: 'asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8', sha256: '45894326b0394a80b928be7f80dad937e94275acd0ebbd8de356c95f4d539f9d', check: 'encoder.int8.onnx' }
}
const NAMES = Object.keys(PACKS) as SpeechPackName[]
const busy = new Map<SpeechPackName, number>()

const folderOf = (name: SpeechPackName) => join(paths.models, PACKS[name].path.split('/')[1])
const installed = (name: SpeechPackName) => existsSync(join(folderOf(name), PACKS[name].check))
const announce = throttle(() => emit('speech-packs', getSpeechPacks()), 200)
export const getSpeechPacks = (): SpeechPack[] =>
  NAMES.map((name) => ({ name, label: PACKS[name].label, mb: PACKS[name].mb, installed: installed(name), progress: busy.get(name) ?? null }))

export async function installSpeechPack(name: SpeechPackName): Promise<void> {
  if (installed(name) || busy.has(name)) return
  const pack = PACKS[name]
  const archive = join(paths.models, `${name}.part`)
  const unpacked = join(paths.models, `${name}.new`)
  busy.set(name, 0)
  announce()
  try {
    await mkdir(paths.models, { recursive: true })
    const hash = await downloadFile(`${FROM}/${pack.path}.tar.bz2`, archive, (p) => { busy.set(name, p * 0.9); announce() })
    if (hash !== pack.sha256) throw new Error('The download was damaged. Try again.')
    await rm(unpacked, { recursive: true, force: true })
    await unpack(archive, unpacked)
    await rm(folderOf(name), { recursive: true, force: true })
    await rename(join(unpacked, pack.path.split('/')[1]), folderOf(name))
  } finally {
    busy.delete(name)
    await rm(archive, { force: true })
    await rm(unpacked, { recursive: true, force: true })
    announce()
  }
}

async function unpack(archive: string, folder: string): Promise<void> {
  const extract = tar.extract()
  const reading = pipeline(createReadStream(archive), bunzip(), extract)
  for await (const entry of extract) {
    const target = normalize(join(folder, entry.header.name))
    if (!target.startsWith(normalize(folder)) || entry.header.type !== 'file' || /test_wavs/.test(entry.header.name)) { entry.resume(); continue }
    await mkdir(join(target, '..'), { recursive: true })
    await pipeline(entry, createWriteStream(target))
  }
  await reading
}

export async function removeSpeechPack(name: SpeechPackName): Promise<void> {
  worker?.kill()
  await rm(folderOf(name), { recursive: true, force: true })
  announce()
}

// ---------------------------------------------------------------- the worker

let worker: UtilityProcess | null = null
let resting: NodeJS.Timeout | undefined
let nextId = 1
const waiting = new Map<number, { resolve: (reply: Reply) => void; reject: (error: Error) => void; progress?: (value: number) => void }>()
type Draft = Job extends infer J ? J extends Job ? Omit<J, 'id'> : never : never

function ask(job: Draft, progress?: (value: number) => void): Promise<Reply> {
  if (!worker) {
    const mine = (worker = utilityProcess.fork(join(__dirname, 'speechWorker.js'), [], { serviceName: 'Marquee speech' }))
    mine.on('message', (reply: Reply) => {
      const job = waiting.get(reply.id)
      if (!job) return
      if (reply.progress !== undefined) return job.progress?.(reply.progress)
      waiting.delete(reply.id)
      reply.error ? job.reject(new Error(reply.error)) : job.resolve(reply)
      rest()
    })
    mine.on('exit', () => {
      if (worker === mine) worker = null
      for (const job of waiting.values()) job.reject(new Error('Canceled'))
      waiting.clear()
    })
  }
  clearTimeout(resting)
  const id = nextId++
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject, progress })
    worker!.postMessage({ ...job, id })
  })
}

/** The models take several hundred megabytes of memory, so they're let go when idle. */
function rest(): void {
  clearTimeout(resting)
  if (!waiting.size) resting = setTimeout(() => worker?.kill(), 120_000)
}
export const stopSpeech = (): void => { worker?.kill() }

export async function speak(text: string, pack: 'voice' | 'voice-plus', voice: number, speed: number): Promise<Uint8Array> {
  if (!installed(pack)) throw new Error('That voice isn’t downloaded yet.')
  const { samples, rate } = await ask({ kind: 'speak', folder: folderOf(pack), engine: pack === 'voice' ? 'piper' : 'kokoro', text: text.slice(0, 1200), voice, speed })
  return toWav(samples!, rate!)
}

function toWav(samples: Float32Array, rate: number): Uint8Array {
  const wav = Buffer.alloc(44 + samples.length * 2)
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + samples.length * 2, 4); wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34)
  wav.write('data', 36); wav.writeUInt32LE(samples.length * 2, 40)
  samples.forEach((s, i) => wav.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s * 32767))), 44 + i * 2))
  return new Uint8Array(wav.buffer, wav.byteOffset, wav.length)
}

/** Every word spoken in a file, with when it was said. */
export async function transcribe(file: string, anyLanguage: boolean, from: number, duration: number | null, progress: (value: number) => void): Promise<Word[]> {
  requireHelper('ffmpeg')
  const pack = anyLanguage ? 'captions-plus' : 'captions'
  if (!installed(pack)) throw new Error('Speech recognition isn’t downloaded yet.')
  const raw = join(paths.temp, `${randomUUID()}.f32`)
  try {
    await exec(helperPath('ffmpeg'), ['-y', '-v', 'error', '-nostdin', '-ss', from.toFixed(3), ...(duration ? ['-t', duration.toFixed(3)] : []), '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-f', 'f32le', raw])
    const vad = join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'models', 'silero_vad.onnx')
    const { words } = await ask({ kind: 'listen', folder: folderOf(pack), engine: anyLanguage ? 'transducer' : 'ctc', vad, file: raw }, progress)
    return words!
  } finally {
    await rm(raw, { force: true })
  }
}

export const transcribeConvert = (id: string, anyLanguage: boolean): Promise<Word[]> =>
  transcribe(pathOf(id), anyLanguage, 0, null, (value) => emit('convert-progress', { id, value }))

export const transcribeFilm = (mediaId: string, anyLanguage: boolean, from: number, duration: number): Promise<Word[]> =>
  transcribe(filmPath(mediaId), anyLanguage, from, duration, (value) => emit('speech-progress', value))
