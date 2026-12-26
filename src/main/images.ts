import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { nativeImage, net } from 'electron'
import { helperPath } from './helpers'
import { paths } from './paths'
import { exec } from './proc'

const nameFor = (source: string | Uint8Array, prefix: string) =>
  `${prefix}-${createHash('sha1').update(source).digest('hex').slice(0, 20)}.jpg`

/** Stores cover art as a square JPEG and returns its file name. */
export async function saveCover(data: Uint8Array): Promise<string | null> {
  const name = nameFor(data, 'cover')
  const file = join(paths.images, name)
  if (existsSync(file)) return name
  const image = nativeImage.createFromBuffer(Buffer.from(data))
  if (image.isEmpty()) return null
  const { width, height } = image.getSize()
  const side = Math.min(width, height)
  const square = image.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side })
  const sized = side > 600 ? square.resize({ width: 600, height: 600, quality: 'best' }) : square
  await writeFile(file, sized.toJPEG(88))
  return name
}

/** Stores a book cover as it is, whatever its shape. */
export async function saveImage(data: Buffer, prefix: string, extension: string): Promise<string> {
  const name = nameFor(data, prefix).replace(/\.jpg$/, extension.toLowerCase())
  await writeFile(join(paths.images, name), data)
  return name
}

/** Copies a picture file into the image store. */
export async function savePicture(source: string, prefix: string): Promise<string> {
  const name = nameFor(source + Date.now(), prefix)
  await copyFile(source, join(paths.images, name))
  return name
}

/** Saves one frame of a video, for titles with no artwork of their own. */
export async function grabFrame(video: string, at: number): Promise<string | null> {
  const name = nameFor(video, 'frame')
  const file = join(paths.images, name)
  if (existsSync(file)) return name
  try {
    await exec(helperPath('ffmpeg'), ['-y', '-v', 'error', '-nostdin', '-ss', at.toFixed(2), '-i', video, '-frames:v', '1', '-vf', "scale='min(960,iw)':-2", '-q:v', '4', file], { timeoutMs: 60_000 })
    return existsSync(file) ? name : null
  } catch {
    return null
  }
}

/** Downloads a picture once so the library looks the same offline. */
export async function cacheRemote(url: string, prefix: string): Promise<string | null> {
  const name = nameFor(url, prefix)
  const file = join(paths.images, name)
  if (existsSync(file)) return name
  try {
    const response = await net.fetch(url)
    if (!response.ok) return null
    await writeFile(file, Buffer.from(await response.arrayBuffer()))
    return name
  } catch {
    return null
  }
}
