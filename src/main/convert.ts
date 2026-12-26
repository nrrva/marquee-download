import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { BrowserWindow, dialog, nativeImage, shell } from 'electron'
import type { ConvertFile, ConvertKind, ConvertOptions } from '@shared/types'
import { toPdf } from './documents'
import { emit } from './events'
import { blocksToEpub, epubBlocks, htmlToBlocks } from './freeBooks'
import { helperPath, requireHelper } from './helpers'
import { paths } from './paths'
import { exec } from './proc'
import { probe } from './stream'

const KINDS: Record<ConvertKind, string[]> = {
  video: ['mp4', 'mkv', 'mov', 'avi', 'webm', 'm4v', 'wmv', 'flv', 'mpg', 'mpeg', 'ts', 'm2ts', 'mts', '3gp', 'ogv', 'vob'],
  audio: ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'opus', 'aac', 'wma', 'aiff', 'aif', 'm4b', 'ac3'],
  picture: ['jpg', 'jpeg', 'jfif', 'png', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'avif', 'heic', 'heif', 'svg', 'ico', 'psd', 'jxl', 'tga', 'arw', 'cr2', 'cr3', 'crw', 'dng', 'nef', 'nrw', 'orf', 'raf', 'rw2', 'pef', 'srw', 'rwl'],
  document: ['docx', 'txt', 'md', 'html', 'htm'],
  pdf: ['pdf'], sheet: ['xlsx', 'csv', 'tsv'], book: ['epub'], subtitle: ['srt', 'vtt', 'ass']
}
const files = new Map<string, string>()

export async function addConvertFiles(given: string[] | null): Promise<ConvertFile[]> {
  let list = given
  if (!list) {
    const options: Electron.OpenDialogOptions = { title: 'Choose files to convert', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Files Marquee can convert', extensions: Object.values(KINDS).flat() }] }
    const parent = BrowserWindow.getFocusedWindow()
    list = (parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)).filePaths
  }
  const out: ConvertFile[] = []
  for (const path of list) {
    const extension = extname(path).slice(1).toLowerCase()
    const info = await stat(path).catch(() => null)
    if (!info?.isFile()) continue
    const kind = (Object.keys(KINDS) as ConvertKind[]).find((k) => KINDS[k].includes(extension)) ?? null
    const id = randomUUID()
    files.set(id, path)
    out.push({ id, name: basename(path), extension, kind, bytes: info.size })
  }
  return out
}

export const pathOf = (id: string): string => { const path = files.get(id); if (!path) throw new Error('Add that file again.'); return path }

/** Never writes over anything: a second copy becomes "name (2)". */
function freeName(id: string, extension: string, folder: string | null, tail = ''): string {
  const source = pathOf(id)
  const [where, stem] = [folder ?? dirname(source), basename(source, extname(source)) + tail]
  for (let n = 1; ; n++) { const path = join(where, `${stem}${n > 1 ? ` (${n})` : ''}.${extension}`); if (!existsSync(path)) return path }
}

export const readConvertFile = async (id: string): Promise<Uint8Array> => {
  if ((await stat(pathOf(id))).size > 500e6) throw new Error('That file is too big for this kind of conversion.')
  return new Uint8Array(await readFile(pathOf(id)))
}

export async function writeConverted(id: string, extension: string, data: Uint8Array, folder: string | null, tail = ''): Promise<string> {
  if (!/^[a-z0-9]{1,5}$/.test(extension)) throw new Error('Unknown format.')
  const path = freeName(id, extension, folder, tail.replace(/[<>:"/\\|?*]/g, ''))
  await writeFile(path, data)
  return path
}

export async function convertHtml(id: string, html: string, to: 'pdf' | 'epub', folder: string | null): Promise<string> {
  const path = freeName(id, to, folder)
  if (to === 'pdf') await writeFile(path, await toPdf(html))
  else {
    const { title, blocks } = htmlToBlocks(html)
    if (!blocks.length) throw new Error('There’s no text in that file.')
    await writeFile(path, blocksToEpub(title || basename(path, '.epub'), '', blocks, null))
  }
  return path
}

export const readEpubText = (id: string) => epubBlocks(pathOf(id))

/** iPhone photos. */
async function decodeHeic(data: Buffer): Promise<Uint8Array> {
  const { default: heif } = await import('libheif-js/wasm-bundle')
  const [image] = new heif.HeifDecoder().decode(data)
  if (!image) throw new Error('That photo couldn’t be read.')
  const [width, height] = [image.get_width(), image.get_height()]
  const pixels = await new Promise<{ data: Uint8ClampedArray }>((resolve, reject) => image.display({ data: new Uint8ClampedArray(width * height * 4), width, height }, (d: any) => (d ? resolve(d) : reject(new Error('That photo couldn’t be read.')))))
  const bitmap = Buffer.from(pixels.data.buffer)
  for (let i = 0; i < bitmap.length; i += 4) { const red = bitmap[i]; bitmap[i] = bitmap[i + 2]; bitmap[i + 2] = red }
  return new Uint8Array(nativeImage.createFromBitmap(bitmap, { width, height }).toPNG())
}

/** Reads picture formats the window can't, such as TIFF. */
export async function decodePicture(id: string): Promise<Uint8Array> {
  if (/\.hei[cf]$/i.test(pathOf(id))) return decodeHeic(await readFile(pathOf(id)))
  requireHelper('ffmpeg')
  const temp = join(paths.temp, `${randomUUID()}.png`)
  try {
    await exec(helperPath('ffmpeg'), ['-v', 'error', '-nostdin', '-i', pathOf(id), '-frames:v', '1', temp])
    return new Uint8Array(await readFile(temp))
  } finally { await rm(temp, { force: true }) }
}

/** Writes picture formats the window can't make. */
export async function encodePicture(id: string, png: Uint8Array, to: 'bmp' | 'tiff' | 'gif' | 'avif' | 'ico', quality: ConvertOptions['quality'], folder: string | null): Promise<string> {
  requireHelper('ffmpeg')
  const temp = join(paths.temp, `${randomUUID()}.png`)
  const output = freeName(id, to, folder)
  const args = {
    bmp: ['-pix_fmt', 'bgr24'], tiff: ['-compression_algo', 'lzw'], gif: ['-vf', 'split[a][b];[a]palettegen=reserve_transparent=1[p];[b][p]paletteuse'],
    avif: ['-c:v', 'libaom-av1', '-still-picture', '1', '-cpu-used', '6', '-crf', String({ high: 18, medium: 27, small: 38 }[quality]), '-vf', "scale='trunc(iw/2)*2':'trunc(ih/2)*2'"], ico: ['-vf', "scale='min(256,iw)':'min(256,ih)':force_original_aspect_ratio=decrease"]
  }[to]
  try {
    await writeFile(temp, png)
    await exec(helperPath('ffmpeg'), ['-v', 'error', '-nostdin', '-i', temp, ...args, output])
    return output
  } catch (error) { await rm(output, { force: true }); throw error } finally { await rm(temp, { force: true }) }
}

const AUDIO: Record<string, (q: ConvertOptions['quality']) => string[]> = {
  mp3: (q) => ['-c:a', 'libmp3lame', '-q:a', { high: '0', medium: '3', small: '6' }[q]], m4a: (q) => ['-c:a', 'aac', '-b:a', { high: '256k', medium: '160k', small: '96k' }[q]],
  wav: () => ['-c:a', 'pcm_s16le'], flac: () => ['-c:a', 'flac'], ogg: (q) => ['-c:a', 'libvorbis', '-q:a', { high: '7', medium: '4', small: '1' }[q]], opus: (q) => ['-c:a', 'libopus', '-b:a', { high: '192k', medium: '112k', small: '56k' }[q]]
}

/** FFmpeg's arguments between the input and the output. */
export function mediaArgs(to: string, { quality, height }: ConvertOptions, media: { video: string | null; audio: string | null; tenBit?: boolean }): string[] {
  if (AUDIO[to]) return ['-map', '0:a:0', '-vn', '-sn', '-dn', ...AUDIO[to](quality), ...(to === 'mp3' ? ['-id3v2_version', '3'] : [])]
  if (to === 'gif') return ['-an', '-vf', `fps=12,scale=-2:'min(${height || 480},ih)':flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4`]
  if (['srt', 'vtt', 'ass'].includes(to)) return []
  const streams = ['-map', '0:v:0', '-map', '0:a?', '-dn']
  const scale = ['-vf', height ? `scale=-2:'min(${height},trunc(ih/2)*2)'` : "scale='trunc(iw/2)*2':'trunc(ih/2)*2'"]
  const crf = { high: 18, medium: 23, small: 29 }[quality]
  if (to === 'webm') return [...streams, '-sn', '-c:v', 'libvpx-vp9', '-crf', String(crf + 9), '-b:v', '0', '-row-mt', '1', '-cpu-used', '4', ...scale, '-pix_fmt', 'yuv420p', '-c:a', 'libopus', '-b:a', '128k']
  if (to === 'avi') return [...streams, '-sn', '-c:v', 'mpeg4', '-vtag', 'xvid', '-q:v', { high: '3', medium: '5', small: '9' }[quality], ...scale, '-c:a', 'libmp3lame', '-b:a', '192k']
  // The same picture in a new wrapper: instant, and nothing is lost.
  const copyVideo = !height && quality === 'high' && media.video === 'h264' && !media.tenBit
  const copyAudio = media.audio === 'aac' || (media.audio === 'mp3' && to !== 'mov')
  return [...streams, ...(to === 'mkv' ? ['-map', '0:s?', '-c:s', 'copy'] : ['-sn']), ...(copyVideo ? ['-c:v', 'copy'] : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p', ...scale]), '-c:a', ...(copyAudio && quality === 'high' ? ['copy'] : ['aac', '-b:a', '192k']), ...(to === 'mkv' ? [] : ['-movflags', '+faststart'])]
}

let abort: AbortController | null = null

export async function convertMedia(id: string, to: string, options: ConvertOptions, folder: string | null): Promise<string> {
  requireHelper('ffmpeg')
  if (!['mp4', 'mkv', 'mov', 'webm', 'avi', 'gif', 'srt', 'vtt', 'ass', ...Object.keys(AUDIO)].includes(to)) throw new Error('Unknown format.')
  const input = pathOf(id)
  const subtitle = ['srt', 'vtt', 'ass'].includes(to)
  const info = subtitle ? null : await probe(input)
  if (AUDIO[to] && !info?.audio.length) throw new Error('That video has no sound.')
  if (info && !AUDIO[to] && !info.video) throw new Error('That file has no picture.')
  const detail = subtitle ? '' : await exec(helperPath('ffprobe'), ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,pix_fmt', '-of', 'csv=p=0', input]).catch(() => '')
  const rows = detail.trim().split(/\r?\n/).map((l) => l.split(','))
  const video = rows.find((r) => r.includes('video'))
  const output = freeName(id, to, folder)
  const mine = (abort = new AbortController())
  const args = mediaArgs(to, options, { video: video?.[0] ?? null, audio: rows.find((r) => r.includes('audio'))?.[0] ?? null, tenBit: /10|12/.test(video?.[2]?.replace(/\d{3}/, '') ?? '') })
  try {
    await exec(helperPath('ffmpeg'), ['-v', 'error', '-nostdin', '-progress', 'pipe:1', ...(to === 'mkv' ? [] : ['-fflags', '+genpts']), '-i', input, ...args, output], {
      signal: mine.signal,
      onLine: (line) => { const at = /^out_time_us=(\d+)/.exec(line); if (at && info?.duration) emit('convert-progress', { id, value: Math.min(1, Number(at[1]) / 1e6 / info.duration) }) }
    })
    return output
  } catch (error) {
    await rm(output, { force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
    throw mine.signal.aborted ? new Error('Canceled') : error
  } finally { if (abort === mine) abort = null }
}
export const cancelConvert = (): void => abort?.abort()
const made = new Set<string>()
export const remember = (path: string): string => { made.add(path); return path }
export const showConverted = (path: string): void => { if (made.has(path)) shell.showItemInFolder(path) }
