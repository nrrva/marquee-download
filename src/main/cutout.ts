import { existsSync } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { emit, throttle } from './events'
import { ensure } from './files'
import { downloadFile } from './helpers'
import { paths } from './paths'
import { modelUrl } from './server'

// Finds the subject of a photo. The models run on this PC; a photo is never uploaded.
const FROM = 'https://github.com/danielgatis/rembg/releases/download/v0.0.0'
const MODELS = {
  fast: { file: 'u2netp.onnx', sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8' },
  best: { file: 'isnet-general-use.onnx', sha256: '60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a' }
}
let busy: Promise<string> | null = null

export function prepareCutout(quality: 'fast' | 'best'): Promise<string> {
  const { file, sha256 } = MODELS[quality]
  const path = join(paths.models, file)
  if (existsSync(path)) return Promise.resolve(modelUrl(file))
  return (busy ??= (async () => {
    let value = 0
    const announce = throttle(() => emit('cutout-progress', value), 200)
    try {
      await ensure(paths.models)
      const hash = await downloadFile(`${FROM}/${file}`, `${path}.part`, (p) => { value = p; announce() })
      if (hash !== sha256) throw new Error('The download was damaged. Try again.')
      await rename(`${path}.part`, path)
      return modelUrl(file)
    } finally { busy = null; await rm(`${path}.part`, { force: true }) }
  })())
}
