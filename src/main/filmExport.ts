import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { app, BrowserWindow, dialog, shell } from 'electron'
import type { ExportSpec, SoundPiece } from '@shared/types'
import { filmPath } from './film'
import { helperPath, requireHelper } from './helpers'
import { safeFileName } from './parse'
import { paths } from './paths'
import { exec, killTree, track } from './proc'

const AT_ONCE = 32

/** FFmpeg's instructions for mixing some sounds into one track `duration` seconds long. */
export function mixArgs(sounds: SoundPiece[], duration: number, pathOf: (id: string) => string): string[] {
  const inputs = sounds.flatMap((s) => ['-ss', s.in.toFixed(4), '-t', (s.duration * s.speed).toFixed(4), '-i', pathOf(s.mediaId)])
  const chains = sounds.map((s, i) => {
    const tempo: string[] = []
    let rest = s.speed
    while (rest > 2) { tempo.push('atempo=2'); rest /= 2 }
    while (rest < 0.5) { tempo.push('atempo=0.5'); rest /= 0.5 }
    if (Math.abs(rest - 1) > 0.001) tempo.push(`atempo=${rest.toFixed(4)}`)
    return `[${i}:a:0]${[
      'aresample=48000:async=1:first_pts=0', 'aformat=sample_fmts=fltp:channel_layouts=stereo', ...tempo, `atrim=0:${s.duration.toFixed(4)}`, `volume=${s.gain.toFixed(4)}`,
      ...(s.fadeIn > 0 ? [`afade=t=in:d=${s.fadeIn.toFixed(4)}`] : []),
      ...(s.fadeOut > 0 ? [`afade=t=out:st=${Math.max(0, s.duration - s.fadeOut).toFixed(4)}:d=${s.fadeOut.toFixed(4)}`] : []),
      `adelay=${Math.round(s.start * 1000)}:all=1`
    ].join(',')}[s${i}]`
  })
  const mix = `${sounds.map((_, i) => `[s${i}]`).join('')}amix=inputs=${sounds.length}:normalize=0:duration=longest,apad,atrim=0:${duration.toFixed(4)}[out]`
  return [...inputs, '-filter_complex', [...chains, mix].join(';'), '-map', '[out]']
}

/** Mixes in batches, because Windows limits how long one command can be. */
export async function mixSounds(sounds: SoundPiece[], duration: number, output: string, signal?: AbortSignal): Promise<void> {
  const ffmpeg = (args: string[]) => exec(helperPath('ffmpeg'), ['-y', '-v', 'error', '-nostdin', ...args], { signal })
  const silence = ['-f', 'lavfi', '-t', duration.toFixed(4), '-i', 'anullsrc=r=48000:cl=stereo']
  if (!sounds.length) {
    await ffmpeg([...silence, '-c:a', 'pcm_s16le', output])
    return
  }
  const parts: string[] = []
  try {
    for (let i = 0; i < sounds.length; i += AT_ONCE) {
      const part = `${output}.${parts.length}.wav`
      parts.push(part)
      await ffmpeg([...mixArgs(sounds.slice(i, i + AT_ONCE), duration, filmPath), '-c:a', 'pcm_f32le', part])
    }
    await ffmpeg([...parts.flatMap((p) => ['-i', p]), '-filter_complex', `amix=inputs=${parts.length}:normalize=0,alimiter=limit=0.97:level=0[out]`, '-map', '[out]', '-ar', '48000', '-c:a', 'pcm_s16le', output])
  } finally {
    for (const part of parts) await rm(part, { force: true }).catch(() => {})
  }
}

interface Job {
  encoder: ChildProcess | null
  done: Promise<void>
  target: string
  sound: string
  abort: AbortController
  problem: string
}
let job: Job | null = null

export async function startExport(spec: ExportSpec): Promise<boolean> {
  requireHelper('ffmpeg')
  await cancelExport()
  const options = { defaultPath: join(app.getPath('videos'), `${safeFileName(spec.name || 'Video')}.${spec.format}`), filters: [{ name: spec.format.toUpperCase(), extensions: [spec.format] }] }
  const parent = BrowserWindow.getFocusedWindow()
  const { filePath } = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
  if (!filePath) return false

  const sound = join(paths.temp, `mix-${Date.now()}.wav`)
  const mine: Job = { encoder: null, done: Promise.resolve(), target: filePath, sound, abort: new AbortController(), problem: '' }
  job = mine
  const silent = spec.format === 'gif'
  if (!silent) await mixSounds(spec.sounds, spec.duration, sound, mine.abort.signal)
  if (mine.abort.signal.aborted) throw new Error('Canceled')

  const soundCodec = { mp4: ['-c:a', 'aac', '-b:a', '256k'], webm: ['-c:a', 'libopus', '-b:a', '160k'], mp3: ['-c:a', 'libmp3lame', '-q:a', '1'], wav: ['-c:a', 'pcm_s16le'], gif: [] }[spec.format]
  if (spec.format === 'mp3' || spec.format === 'wav') {
    await exec(helperPath('ffmpeg'), ['-y', '-v', 'error', '-nostdin', '-i', sound, ...soundCodec, filePath], { signal: mine.abort.signal })
    return true
  }

  const crf = { high: 17, medium: 21, small: 27 }[spec.quality]
  const color = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709'
  const video = {
    mp4: ['-vf', color, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-movflags', '+faststart'],
    webm: ['-vf', color, '-c:v', 'libvpx-vp9', '-crf', String(crf + 10), '-b:v', '0', '-row-mt', '1', '-cpu-used', '5', '-deadline', 'realtime'],
    gif: ['-vf', 'split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4']
  }[spec.format]
  const encoder = track(spawn(helperPath('ffmpeg'), [
    '-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-video_size', `${spec.width}x${spec.height}`, '-framerate', String(spec.fps), '-i', 'pipe:0',
    ...(silent ? [] : ['-i', sound, '-map', '0:v', '-map', '1:a']), ...video, ...soundCodec, '-t', spec.duration.toFixed(4), filePath
  ], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] }))
  mine.encoder = encoder
  encoder.stderr!.setEncoding('utf8').on('data', (text: string) => (mine.problem = (mine.problem + text).slice(-2000)))
  encoder.stdin!.on('error', () => {}) // Reported through the exit code instead.
  mine.done = new Promise((resolve, reject) => {
    encoder.once('error', reject)
    encoder.once('close', (code) => (code === 0 ? resolve() : reject(new Error(/No space left/i.test(mine.problem) ? 'The disk is full.' : mine.problem.trim() || 'The export stopped.'))))
  })
  mine.done.catch(() => {})
  return true
}

export async function exportFrame(pixels: Uint8Array): Promise<void> {
  const mine = job
  if (!mine?.encoder) throw new Error('Canceled')
  if (mine.encoder.exitCode !== null) return mine.done
  if (!mine.encoder.stdin!.write(pixels)) await Promise.race([once(mine.encoder.stdin!, 'drain'), mine.done])
}

export async function finishExport(): Promise<string> {
  const mine = job
  if (!mine) throw new Error('Canceled')
  try {
    mine.encoder?.stdin!.end()
    await mine.done
    shell.showItemInFolder(mine.target)
    return basename(mine.target)
  } finally {
    job = null
    await rm(mine.sound, { force: true }).catch(() => {})
  }
}

export async function cancelExport(): Promise<void> {
  const mine = job
  if (!mine) return
  job = null
  mine.abort.abort()
  if (mine.encoder) killTree(mine.encoder)
  await mine.done.catch(() => {})
  const force = { force: true, maxRetries: 5, retryDelay: 200 }
  await rm(mine.sound, force).catch(() => {})
  if (mine.encoder) await rm(mine.target, force).catch(() => {})
}
