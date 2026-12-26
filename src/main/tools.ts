import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { BrowserWindow, dialog, shell } from 'electron'
import type { MediaFile, ToolJob } from '@shared/types'
import { emit } from './events'
import { helperPath, requireHelper } from './helpers'
import { exec } from './proc'
import { toolUrl } from './server'
import { probe } from './stream'

const picked = new Map<string, string>()

export function mediaPath(id: string): string {
  const path = picked.get(id)
  if (!path) throw new Error('Choose the file again.')
  return path
}

export async function pickMedia(): Promise<MediaFile | null> {
  requireHelper('ffmpeg')
  const parent = BrowserWindow.getFocusedWindow()
  const options: Electron.OpenDialogOptions = {
    properties: ['openFile'],
    filters: [{ name: 'Video and audio', extensions: ['mp4', 'mkv', 'mov', 'avi', 'webm', 'm4v', 'wmv', 'mp3', 'm4a', 'wav', 'flac', 'ogg'] }]
  }
  const { filePaths } = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
  return filePaths[0] ? describe(filePaths[0]) : null
}

export async function describe(path: string): Promise<MediaFile> {
  const [info, size] = await Promise.all([
    probe(path),
    exec(helperPath('ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', path]).catch(() => '')
  ])
  const [width = 0, height = 0] = size.trim().split(',').map(Number)
  const id = randomUUID()
  picked.set(id, path)
  return { id, name: basename(path), url: toolUrl(id), duration: info.duration, width, height, hasAudio: info.audio.length > 0 }
}

/** FFmpeg's arguments for a job, apart from the output file. */
export function toolArgs(job: ToolJob, input: string, media: { hasVideo: boolean; hasAudio: boolean }): string[] {
  const audioOnly = job.format === 'mp3' || job.format === 'wav'
  const speed = Math.min(4, Math.max(0.25, job.speed))
  const args = ['-y', '-v', 'error', '-nostdin', '-progress', 'pipe:1', '-ss', job.start.toFixed(3), '-t', Math.max(0.05, job.end - job.start).toFixed(3), '-i', input]

  if (audioOnly) args.push('-vn')
  else if (media.hasVideo) {
    const filters: string[] = []
    if (job.shape === 'vertical') filters.push("crop='min(iw,ih*9/16)':'min(ih,iw*16/9)'")
    if (job.shape === 'square') filters.push("crop='min(iw,ih)':'min(iw,ih)'")
    if (speed !== 1) filters.push(`setpts=PTS/${speed}`)
    if (job.format === 'gif') {
      filters.push('fps=12', `scale='min(${job.height || 480},iw)':-2:flags=lanczos`, 'split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4')
    } else if (job.height) filters.push(`scale=-2:'min(${job.height},ih)'`)
    else filters.push("scale='trunc(iw/2)*2':'trunc(ih/2)*2'")
    args.push('-vf', filters.join(','))
    const crf = { high: 19, medium: 24, small: 30 }[job.quality]
    if (job.format === 'mp4') args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart')
    if (job.format === 'webm') args.push('-c:v', 'libvpx-vp9', '-crf', String(crf + 9), '-b:v', '0', '-row-mt', '1', '-cpu-used', '4')
  }

  if (job.format === 'gif' || (job.mute && !audioOnly) || !media.hasAudio) args.push('-an')
  else {
    if (speed !== 1) {
      // One atempo step covers 0.5x to 2x; chain two for the rest.
      const steps = speed > 2 ? [2, speed / 2] : speed < 0.5 ? [0.5, speed / 0.5] : [speed]
      args.push('-af', steps.map((s) => `atempo=${s}`).join(','))
    }
    const codec = { mp4: ['aac', '-b:a', '160k'], webm: ['libopus', '-b:a', '128k'], mp3: ['libmp3lame', '-q:a', '2'], wav: ['pcm_s16le'], gif: [] }[job.format]
    args.push('-c:a', ...codec)
  }
  return args
}

let abort: AbortController | null = null

export async function runTool(job: ToolJob): Promise<string | null> {
  requireHelper('ffmpeg')
  const input = mediaPath(job.fileId)
  const info = await probe(input)
  const stem = basename(input, extname(input))
  const options = { defaultPath: join(dirname(input), `${stem} edited.${job.format}`), filters: [{ name: job.format.toUpperCase(), extensions: [job.format] }] }
  const parent = BrowserWindow.getFocusedWindow()
  const { filePath } = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
  if (!filePath) return null
  if (resolve(filePath).toLowerCase() === resolve(input).toLowerCase()) throw new Error('Choose a new name so the original stays as it is.')
  await convert(job, input, filePath, { hasVideo: !!info.video, hasAudio: info.audio.length > 0 })
  shell.showItemInFolder(filePath)
  return basename(filePath)
}

export async function convert(job: ToolJob, input: string, output: string, media: { hasVideo: boolean; hasAudio: boolean }): Promise<void> {
  abort?.abort()
  const mine = (abort = new AbortController())
  const length = (job.end - job.start) / job.speed
  try {
    await exec(helperPath('ffmpeg'), [...toolArgs(job, input, media), output], {
      signal: mine.signal,
      onLine: (line) => {
        const at = /^out_time_us=(\d+)/.exec(line)
        if (at) emit('tool-progress', Math.min(1, Number(at[1]) / 1e6 / length))
      }
    })
  } catch (error) {
    await rm(output, { force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
    throw mine.signal.aborted ? new Error('Canceled') : error
  } finally {
    if (abort === mine) abort = null
  }
}

export const cancelTool = (): void => abort?.abort()
