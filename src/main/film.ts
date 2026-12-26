import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { rename, rm, writeFile } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { basename, extname, join } from 'node:path'
import { BrowserWindow, dialog } from 'electron'
import type { FilmInfo, FilmMedia, MediaProcess } from '@shared/types'
import { all, get, run, type Row } from './db'
import { emit } from './events'
import { helperPath, requireHelper } from './helpers'
import { paths } from './paths'
import { exec, killTree, track } from './proc'
import { filmFileUrl, filmUrl } from './server'
import { planPlayback, probe } from './stream'

// ---------------------------------------------------------------- projects

export const getFilms = (): FilmInfo[] =>
  all('SELECT id, name, thumb, duration, updated_at FROM films ORDER BY updated_at DESC')
    .map((r) => ({ id: r.id, name: r.name, thumb: filmFileUrl(r.thumb), duration: r.duration, updatedAt: r.updated_at }))

export function getFilm(id: number): { name: string; content: string } | null {
  const row = get('SELECT name, content FROM films WHERE id = ?', id)
  return row ? { name: row.name, content: row.content } : null
}

export const createFilm = (name: string, content: string): number =>
  run('INSERT INTO films (name, content, updated_at) VALUES (?, ?, ?)', name, content, Date.now()).id

export async function saveFilm(id: number, name: string, content: string, duration: number, thumb: Uint8Array | null): Promise<void> {
  const old = get('SELECT thumb FROM films WHERE id = ?', id)
  if (!old) return
  const file = thumb ? `film-${id}-${Date.now()}.jpg` : old.thumb
  if (thumb) await writeFile(join(paths.film, file), thumb)
  run('UPDATE films SET name = ?, content = ?, duration = ?, thumb = ?, updated_at = ? WHERE id = ?', name, content, duration, file, Date.now(), id)
  if (thumb && old.thumb) await rm(join(paths.film, old.thumb), { force: true }).catch(() => {})
}

export async function deleteFilm(id: number): Promise<void> {
  const row = get('SELECT thumb FROM films WHERE id = ?', id)
  run('DELETE FROM films WHERE id = ?', id)
  if (row?.thumb) await rm(join(paths.film, row.thumb), { force: true }).catch(() => {})
}

// ---------------------------------------------------------------- media

const IMAGES = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif']
const VIDEOS = ['mp4', 'mkv', 'mov', 'avi', 'webm', 'm4v', 'wmv', 'flv', 'mpg', 'mpeg', 'ts', '3gp']
const SOUNDS = ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'opus', 'aac', 'wma']

const preparing = new Map<string, number>()
const PEAKS_PER_SECOND = 50

const toMedia = (r: Row): FilmMedia => ({
  id: r.id, name: r.name, kind: r.kind, duration: r.duration, width: r.width, height: r.height, hasAudio: !!r.has_audio, url: filmUrl(r.id),
  preparing: preparing.get(r.id) ?? null, missing: !existsSync(r.play_path ?? r.path), strip: filmFileUrl(r.strip), stripCount: r.strip_n, peaks: r.peaks ?? null
})

const announce = (id: string) => {
  const row = get('SELECT * FROM film_media WHERE id = ?', id)
  if (row) emit('film-media', toMedia(row))
}

export function filmPath(id: string): string {
  const row = get('SELECT path, play_path FROM film_media WHERE id = ?', id)
  if (!row) throw new Error('That file isn’t part of a project.')
  return row.play_path ?? row.path
}

export const getFilmMedia = (ids: string[]): FilmMedia[] =>
  ids.flatMap((id) => {
    const row = get('SELECT * FROM film_media WHERE id = ?', id)
    return row ? [toMedia(row)] : []
  })

export async function importFilmMedia(files: string[] | null): Promise<FilmMedia[]> {
  requireHelper('ffmpeg')
  const chosen = files ?? (await pickFiles())
  const result: FilmMedia[] = []
  const problems: string[] = []
  for (const file of chosen) {
    try {
      result.push(await addMedia(file))
    } catch {
      problems.push(basename(file))
    }
  }
  if (problems.length && !result.length) throw new Error(`Couldn’t read ${problems.join(', ')}.`)
  return result
}

async function pickFiles(): Promise<string[]> {
  const options: Electron.OpenDialogOptions = {
    title: 'Add files', properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Video, sound and pictures', extensions: [...VIDEOS, ...SOUNDS, ...IMAGES] }]
  }
  const parent = BrowserWindow.getFocusedWindow()
  return (parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)).filePaths
}

/** Picture size as it appears, which for phone videos can be turned on its side. */
async function pictureSize(file: string): Promise<{ width: number; height: number; matrix: string }> {
  const data = JSON.parse(await exec(helperPath('ffprobe'), [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,color_space:stream_side_data=rotation:stream_tags=rotate', '-of', 'json', file
  ], { timeoutMs: 30_000 }))
  const stream = data.streams?.[0] ?? {}
  const turn = Math.abs(Number(stream.side_data_list?.find((s: any) => s.rotation !== undefined)?.rotation ?? stream.tags?.rotate ?? 0)) % 180
  const [width, height] = [stream.width ?? 0, stream.height ?? 0]
  return { ...(turn === 90 ? { width: height, height: width } : { width, height }), matrix: stream.color_space ?? '' }
}

/** Every copy Marquee makes is tagged BT.709, so nothing later has to guess its colors. */
const TAGS = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv']
const toHd = (matrix: string) => `scale='trunc(iw/2)*2':'trunc(ih/2)*2':in_color_matrix=${matrix}:out_color_matrix=bt709:out_range=tv,format=yuv420p`

async function addMedia(file: string): Promise<FilmMedia> {
  const known = get('SELECT * FROM film_media WHERE path = ?', file)
  if (known) return toMedia(known)
  const extension = extname(file).slice(1).toLowerCase()
  const id = randomUUID()
  const name = basename(file)
  if (IMAGES.includes(extension)) {
    const { width, height } = await pictureSize(file)
    if (!width) throw new Error('Unreadable picture')
    run('INSERT INTO film_media (id, path, name, kind, width, height) VALUES (?, ?, ?, ?, ?, ?)', id, file, name, 'image', width, height)
  } else {
    const info = await probe(file)
    if (!info.video && !info.audio.length) throw new Error('Nothing to play')
    const size = info.video ? await pictureSize(file) : { width: 0, height: 0, matrix: '' }
    // Untagged HD is BT.709 by convention, and FFmpeg would otherwise guess wrong.
    const hd = !size.matrix || size.matrix === 'unknown' ? Math.min(size.width, size.height) >= 700 : size.matrix === 'bt709'
    run('INSERT INTO film_media (id, path, name, kind, duration, width, height, has_audio, hd_color) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, file, name, info.video ? 'video' : 'audio', info.duration, size.width, size.height, info.audio.length ? 1 : 0, hd ? 1 : 0)
    if (info.video) {
      const plan = planPlayback(info, { audio: 0, hevc: false, forceTranscode: false })
      if (plan !== 'direct') preparing.set(id, 0)
      void prepare(id, file, plan, info.duration)
    } else if (!/mp3|mov|mp4|wav|flac|ogg|webm/.test(info.container)) {
      preparing.set(id, 0)
      void prepare(id, file, 'transcode', info.duration, true)
    } else void illustrate(id)
  }
  return toMedia(get('SELECT * FROM film_media WHERE id = ?', id)!)
}

/** Makes an editable copy of formats Chromium can't play, then the timeline pictures. */
async function prepare(id: string, file: string, plan: ReturnType<typeof planPlayback>, duration: number, sound = false): Promise<void> {
  try {
    if (plan !== 'direct') {
      const output = join(paths.film, `${id}.${sound ? 'm4a' : 'mp4'}`)
      const part = join(paths.film, `${id}.part.${sound ? 'm4a' : 'mp4'}`)
      const { width, height, matrix } = sound ? { width: 0, height: 0, matrix: '' } : await pictureSize(file)
      const untagged = !matrix || matrix === 'unknown' || matrix === 'gbr'
      const hd = Math.min(width, height) >= 700
      const video = sound ? ['-vn'] : plan === 'remux' ? ['-map', '0:v:0', '-c:v', 'copy']
        : ['-map', '0:v:0', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-g', '30', '-vf', toHd(untagged ? (hd ? 'bt709' : 'bt601') : 'auto'), ...TAGS]
      let last = 0
      await exec(helperPath('ffmpeg'), ['-y', '-v', 'error', '-nostdin', '-progress', 'pipe:1', '-i', file, ...video, '-map', '0:a:0?', '-c:a', 'aac', '-b:a', '256k', '-ac', '2', '-movflags', '+faststart', part], {
        onLine: (line) => {
          const at = /^out_time_us=(\d+)/.exec(line)
          if (!at || Date.now() - last < 300) return
          last = Date.now()
          preparing.set(id, Math.min(0.99, Number(at[1]) / 1e6 / (duration || 1)))
          announce(id)
        }
      })
      await rename(part, output)
      run('UPDATE film_media SET play_path = ?, hd_color = CASE WHEN ? THEN 1 ELSE hd_color END WHERE id = ?', output, plan === 'transcode' ? 1 : 0, id)
    }
  } catch {
    // The original may still partly work; the editor shows it as unreadable if not.
  }
  preparing.delete(id)
  announce(id)
  await illustrate(id)
}

/** Frame strip and waveform for the timeline. */
async function illustrate(id: string): Promise<void> {
  const row = get('SELECT * FROM film_media WHERE id = ?', id)
  if (!row) return
  const file = row.play_path ?? row.path
  if (row.has_audio && !row.peaks) {
    try {
      const rate = 8000
      const step = rate / PEAKS_PER_SECOND
      const peaks: number[] = []
      let high = 0
      let n = 0
      let odd: Buffer | null = null
      await exec(helperPath('ffmpeg'), ['-v', 'error', '-nostdin', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', String(rate), '-f', 's16le', 'pipe:1'], {
        onData: (chunk) => {
          const data: Buffer = odd ? Buffer.concat([odd, chunk]) : chunk
          odd = data.length % 2 ? data.subarray(data.length - 1) : null
          for (let i = 0; i + 1 < data.length; i += 2) {
            high = Math.max(high, Math.abs(data.readInt16LE(i)))
            if (++n === step) {
              peaks.push(Math.min(255, Math.round((high / 32768) * 255)))
              high = n = 0
            }
          }
        }
      })
      run('UPDATE film_media SET peaks = ? WHERE id = ?', Uint8Array.from(peaks), id)
      announce(id)
    } catch {
      // The clip still works without its waveform.
    }
  }
  if (row.kind === 'video' && !row.strip) {
    const count = Math.max(1, Math.min(80, Math.ceil(row.duration / 2)))
    const name = `${id}.strip.jpg`
    try {
      // Long films read only their keyframes, which is many times quicker.
      await exec(helperPath('ffmpeg'), ['-y', '-v', 'error', '-nostdin', ...(row.duration > 90 ? ['-skip_frame', 'nokey'] : []), '-i', file,
        '-vf', `fps=${(count / row.duration).toFixed(6)}:start_time=0:round=up,scale=-2:72,tile=${count}x1`, '-frames:v', '1', '-q:v', '5', join(paths.film, name)], { timeoutMs: 600_000 })
      run('UPDATE film_media SET strip = ?, strip_n = ? WHERE id = ?', name, count, id)
      announce(id)
    } catch {
      // Same here.
    }
  }
}

export async function relinkFilmMedia(id: string): Promise<FilmMedia | null> {
  const [file] = await pickFiles()
  if (!file) return null
  const info = await probe(file)
  run('DELETE FROM film_media WHERE path = ? AND id <> ?', file, id)
  run('UPDATE film_media SET path = ?, play_path = NULL, name = ?, strip = NULL, peaks = NULL, duration = CASE WHEN kind = \'image\' THEN 0 ELSE ? END WHERE id = ?', file, basename(file), info.duration, id)
  const plan = info.video ? planPlayback(info, { audio: 0, hevc: false, forceTranscode: false }) : 'direct'
  if (get('SELECT kind FROM film_media WHERE id = ?', id)!.kind !== 'image') {
    if (plan !== 'direct') preparing.set(id, 0)
    void prepare(id, file, plan, info.duration)
  }
  return getFilmMedia([id])[0]
}

export async function saveVoiceover(data: Uint8Array): Promise<FilmMedia[]> {
  requireHelper('ffmpeg')
  const stem = join(paths.film, `voice-${Date.now()}`)
  await writeFile(`${stem}.webm`, data)
  // Browser recordings have no length written in them; a WAV copy does.
  await exec(helperPath('ffmpeg'), ['-y', '-v', 'error', '-nostdin', '-i', `${stem}.webm`, '-ac', '2', '-ar', '48000', `${stem}.wav`])
  await rm(`${stem}.webm`, { force: true })
  const [media] = await importFilmMedia([`${stem}.wav`])
  run('UPDATE film_media SET name = ? WHERE id = ?', 'Voiceover', media.id)
  return [{ ...media, name: 'Voiceover' }]
}

export async function processFilmMedia(id: string, process: MediaProcess, from: number, duration: number): Promise<FilmMedia> {
  requireHelper('ffmpeg')
  const row = get('SELECT * FROM film_media WHERE id = ?', id)
  if (!row) throw new Error('That file isn’t part of a project.')
  const input = row.play_path ?? row.path
  const key = randomUUID()
  const ffmpeg = (args: string[], cwd?: string) => exec(helperPath('ffmpeg'), ['-y', '-v', 'error', '-nostdin', ...args], { cwd })
  const part = ['-ss', from.toFixed(3), '-t', duration.toFixed(3), '-i', input]
  const color = toHd(row.hd_color ? 'bt709' : 'bt601')
  const encode = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-g', '30', ...TAGS, '-movflags', '+faststart']
  const sound = ['-c:a', 'aac', '-b:a', '256k']
  const video = row.kind === 'video'
  let output = join(paths.film, `${process}-${key}.${process === 'frame' ? 'png' : video ? 'mp4' : 'm4a'}`)

  if (process === 'frame') await ffmpeg(['-ss', from.toFixed(3), '-i', input, '-frames:v', '1', '-vf', `scale=in_color_matrix=${row.hd_color ? 'bt709' : 'bt601'},format=rgb24`, output])
  else if (process === 'reverse') {
    // Reversing holds every frame in memory, so it's done in short stretches and joined back to front.
    if (duration > 300) throw new Error('Reversing works on clips up to 5 minutes. Split the clip first.')
    const parts: string[] = []
    const step = 6
    try {
      for (let at = Math.ceil(duration / step) * step - step; at >= 0; at -= step) {
        const name = `${key}-${parts.length}.ts`
        await ffmpeg(['-ss', (from + at).toFixed(3), '-t', Math.min(step, duration - at).toFixed(3), '-i', input,
          ...(video ? ['-vf', `reverse,${color}`, ...encode.slice(0, -2)] : []), ...(row.has_audio ? ['-af', 'areverse', '-c:a', 'aac', '-b:a', '256k'] : ['-an']), '-f', 'mpegts', name], paths.film)
        parts.push(name)
      }
      await writeFile(join(paths.film, `${key}.txt`), parts.map((p) => `file '${p}'`).join('\n'))
      await ffmpeg(['-f', 'concat', '-safe', '0', '-i', `${key}.txt`, '-c', 'copy', ...(row.has_audio ? ['-bsf:a', 'aac_adtstoasc'] : []), '-movflags', '+faststart', output], paths.film)
    } finally {
      for (const name of [...parts, `${key}.txt`]) await rm(join(paths.film, name), { force: true }).catch(() => {})
    }
  } else if (process === 'stabilize') {
    const moves = `${key}.trf`
    try {
      await ffmpeg([...part, '-vf', `vidstabdetect=shakiness=7:accuracy=12:result=${moves}`, '-an', '-f', 'null', '-'], paths.film)
      await ffmpeg([...part, '-vf', `vidstabtransform=input=${moves}:smoothing=24:optzoom=1,unsharp=5:5:0.4,${color}`, ...encode, ...sound, output], paths.film)
    } finally {
      await rm(join(paths.film, moves), { force: true }).catch(() => {})
    }
  } else {
    const filter = process === 'denoise' ? 'highpass=f=70,afftdn=nr=18:nf=-32:tn=1' : 'loudnorm=I=-15:TP=-1.5:LRA=11,aresample=48000'
    await ffmpeg([...part, '-af', filter, ...(video ? ['-vf', color, ...encode] : ['-vn']), ...sound, output])
  }
  const media = await addMedia(output)
  const label = { reverse: 'reversed', stabilize: 'stabilized', denoise: 'cleaned up', loudness: 'evened out', frame: 'still' }[process]
  const name = `${row.name.replace(/\.\w+$/, '')} (${label})`
  run('UPDATE film_media SET name = ? WHERE id = ?', name, media.id)
  return { ...media, name }
}

/**
 * Sends part of a file as raw RGBA pictures at the project's frame rate. Exports
 * read every clip this way, so what's written is exact to the frame.
 */
export function pipeFrames(id: string, params: URLSearchParams, response: ServerResponse): void {
  const row = get('SELECT * FROM film_media WHERE id = ?', id)
  const n = (key: string) => Number(params.get(key)) || 0
  const [width, height, fps, speed] = [n('w'), n('h'), n('fps'), n('speed') || 1]
  if (!row || !width || !height || !fps) {
    response.writeHead(404).end()
    return
  }
  const matrix = row.hd_color ? 'bt709' : 'bt601'
  const child = track(spawn(helperPath('ffmpeg'), [
    '-v', 'error', '-nostdin', '-ss', n('in').toFixed(4), '-i', row.play_path ?? row.path, '-map', '0:v:0', '-an', '-sn',
    '-vf', `setpts=(PTS-STARTPTS)/${speed},fps=${fps}:start_time=0,scale=${width}:${height}:in_color_matrix=${matrix}:flags=bicubic,format=rgba`,
    '-t', n('dur').toFixed(4), '-f', 'rawvideo', 'pipe:1'
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }))
  response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' })
  child.on('error', () => response.destroy())
  response.on('close', () => killTree(child))
  child.stdout!.pipe(response)
}
