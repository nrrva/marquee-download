import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { RawLook } from '@shared/types'
import { inpaint } from './inpaint'

// Opens RAW photos, finds the subject of a picture and fills holes, away from the rest of the app.

export type PhotoJob =
  | { id: number; kind: 'raw'; data: Uint8Array | null; look: RawLook; small: boolean }
  | { id: number; kind: 'subject'; model: string; size: number; mean: number[]; std: number[]; pixels: Uint8Array }
  | { id: number; kind: 'check' }
  | { id: number; kind: 'fill'; width: number; height: number; pixels: Uint8Array; hole: Uint8Array }
export interface PhotoReply { id: number; error?: string; progress?: number; width?: number; height?: number; data?: Uint8Array; camera?: string }

const folder = join(__dirname.replace('app.asar', 'app.asar.unpacked'), 'wasm')
const load = (file: string) => import(/* @vite-ignore */ pathToFileURL(join(folder, file)).href)

let bytes: Uint8Array | null = null
async function raw(job: Extract<PhotoJob, { kind: 'raw' }>): Promise<PhotoReply> {
  bytes = job.data ?? bytes
  if (!bytes) throw new Error('Open the photo again.')
  const { default: start } = await load('libraw.mjs')
  const { LibRaw } = await start({ wasmBinary: readFileSync(join(folder, 'libraw.wasm')), print: () => {}, printErr: () => {} })
  const photo = new LibRaw()
  const { bright, whiteBalance, highlights, denoise } = job.look
  photo.open(bytes, { useCameraWb: whiteBalance === 'camera', useAutoWb: whiteBalance === 'auto', bright, highlight: highlights ? 2 : 0, threshold: denoise * 8, fbddNoiserd: denoise > 40 ? 2 : denoise > 0 ? 1 : 0, halfSize: job.small, outputBps: 8 })
  const about = photo.metadata(false)
  const picture = photo.imageData()
  if (!picture?.data?.length || picture.colors !== 3) throw new Error('That camera’s RAW photos can’t be opened yet.')
  return { id: job.id, width: picture.width, height: picture.height, data: picture.data, camera: [about.camera_make, about.camera_model].filter(Boolean).join(' ') }
}

async function engine() {
  const ort = await load('ort.node.min.mjs')
  ort.env.wasm.wasmPaths = `${pathToFileURL(folder).href}/`
  ort.env.wasm.numThreads = Math.min(6, Math.max(1, (await import('node:os')).availableParallelism() - 1))
  return ort
}

/** Starts both engines, with a model that only hands back its input. The packaged app is tested this way. */
async function check(id: number): Promise<PhotoReply> {
  const { default: start } = await load('libraw.mjs')
  new (await start({ wasmBinary: readFileSync(join(folder, 'libraw.wasm')), print: () => {}, printErr: () => {} })).LibRaw()
  const ort = await engine()
  const made = await ort.InferenceSession.create(new Uint8Array(Buffer.from('CAg6NwoQCgF4EgF5IghJZGVudGl0eRIBZ1oPCgF4EgoKCAgBEgQKAggBYg8KAXkSCgoICAESBAoCCAFCAhAN', 'base64')))
  const { y } = await made.run({ x: new ort.Tensor('float32', new Float32Array([7]), [1]) })
  if (y.data[0] !== 7) throw new Error('The picture engine gave a wrong answer.')
  return { id }
}

let session: { model: string; run: (input: Float32Array, size: number) => Promise<Float32Array> } | null = null
async function subject(job: Extract<PhotoJob, { kind: 'subject' }>): Promise<PhotoReply> {
  if (session?.model !== job.model) {
    const ort = await engine()
    const made = await ort.InferenceSession.create(new Uint8Array(readFileSync(job.model)))
    session = { model: job.model, run: async (input, size) => (await made.run({ [made.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, size, size]) }))[made.outputNames[0]].data }
  }
  const { size, pixels, mean, std } = job
  const n = size * size
  const input = new Float32Array(n * 3)
  let top = 1
  for (let i = 0; i < pixels.length; i++) top = Math.max(top, pixels[i])
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) input[c * n + i] = (pixels[i * 4 + c] / top - mean[c]) / std[c]
  const out = await session.run(input, size)
  let [low, high] = [Infinity, -Infinity]
  for (let i = 0; i < n; i++) { low = Math.min(low, out[i]); high = Math.max(high, out[i]) }
  const data = new Uint8Array(n)
  for (let i = 0; i < n; i++) data[i] = Math.round(((out[i] - low) / (high - low || 1)) * 255)
  return { id: job.id, width: size, height: size, data }
}

process.parentPort.on('message', ({ data: job }: { data: PhotoJob }) => {
  void (async () => {
    try {
      process.parentPort.postMessage(job.kind === 'raw' ? await raw(job) : job.kind === 'subject' ? await subject(job) : job.kind === 'check' ? await check(job.id) : { id: job.id, data: inpaint(job.width, job.height, job.pixels, job.hole) })
    } catch (error) {
      process.parentPort.postMessage({ id: job.id, error: error instanceof Error ? error.message : 'That photo couldn’t be read.' })
    }
  })()
})
