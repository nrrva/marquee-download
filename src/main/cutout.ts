import { existsSync } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { RawLook, RawPhoto } from '@shared/types'
import { emit, throttle } from './events'
import { ensure } from './files'
import { downloadFile } from './helpers'
import { paths } from './paths'
import type { PhotoJob, PhotoReply } from './photoWorker'
import { makeWorker } from './worker'

const { ask } = makeWorker<PhotoJob, PhotoReply>('photoWorker', 'Marquee photos')

// Finds the subject of a photo. The models run on this PC; a photo is never uploaded.
const FROM = 'https://github.com/danielgatis/rembg/releases/download/v0.0.0'
const MODELS = {
  fast: { file: 'u2netp.onnx', sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8', size: 320, mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225] },
  best: { file: 'isnet-general-use.onnx', sha256: '60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a', size: 1024, mean: [0.5, 0.5, 0.5], std: [1, 1, 1] }
}
let busy: Promise<void> | null = null

async function download(file: string, sha256: string): Promise<void> {
  const path = join(paths.models, file)
  let value = 0
  const announce = throttle(() => emit('cutout-progress', value), 200)
  try {
    await ensure(paths.models)
    const hash = await downloadFile(`${FROM}/${file}`, `${path}.part`, (p) => { value = p; announce() })
    if (hash !== sha256) throw new Error('The download was damaged. Try again.')
    await rename(`${path}.part`, path)
  } finally { await rm(`${path}.part`, { force: true }) }
}

export const hasSubjectFinder = (quality: 'fast' | 'best'): boolean => existsSync(join(paths.models, MODELS[quality].file))

/** `pixels` is the picture squeezed into a square. Answers how much each pixel belongs to the subject. */
export async function findSubject(quality: 'fast' | 'best', pixels: Uint8Array): Promise<Uint8Array> {
  const { file, sha256, size, mean, std } = MODELS[quality]
  if (pixels.length !== size * size * 4) throw new Error('That picture is the wrong size.')
  if (busy) await busy.catch(() => {})
  if (!hasSubjectFinder(quality)) await (busy = download(file, sha256).finally(() => { busy = null }))
  return (await ask({ kind: 'subject', model: join(paths.models, file), size, mean, std, pixels })).data!
}

/** Null data means the same photo as last time, with other settings. */
export async function developRaw(data: Uint8Array | null, look: RawLook, small: boolean): Promise<RawPhoto> {
  const { width, height, data: pixels, camera } = await ask({ kind: 'raw', data, look, small })
  return { width: width!, height: height!, data: pixels!, camera: camera ?? '' }
}

export const fillHole = async (width: number, height: number, pixels: Uint8Array, hole: Uint8Array): Promise<Uint8Array> => (await ask({ kind: 'fill', width, height, pixels, hole })).data!

export const checkPhotos = () => ask({ kind: 'check' })
