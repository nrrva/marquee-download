import { spawn } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { basename, dirname, extname, join } from 'node:path'
import type { Cue, MediaTrack, StreamInfo, StreamOptions, SubtitleTrack } from '@shared/types'
import { helperPath, isReady, requireHelper } from './helpers'
import { decodeText, parseSubtitles } from './parse'
import { exec, killTree, track } from './proc'
import { liveUrl, videoUrl } from './server'

export interface Probe {
  duration: number
  startTime: number
  container: string
  video: { codec: string; pixelFormat: string } | null
  audio: { codec: string; label: string }[]
  /** Text subtitles only; picture-based ones (PGS, VobSub) can't be shown as text. */
  subtitles: { index: number; label: string }[]
}

const TEXT_SUBTITLES = ['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text']
const languages = new Intl.DisplayNames(['en'], { type: 'language' })

function trackLabel(tags: Record<string, string> = {}, fallback: string): string {
  const code = tags.language ?? tags.LANGUAGE
  let language = ''
  try {
    if (code && code !== 'und') language = languages.of(code) ?? code
  } catch {
    language = code
  }
  return [language, tags.title].filter(Boolean).join(': ') || fallback
}

const cache = new Map<string, Promise<Probe>>()

export function probe(file: string): Promise<Probe> {
  let result = cache.get(file)
  if (!result) {
    result = runProbe(file)
    result.catch(() => cache.delete(file))
    cache.set(file, result)
    if (cache.size > 50) cache.delete(cache.keys().next().value!)
  }
  return result
}

async function runProbe(file: string): Promise<Probe> {
  const output = await exec(helperPath('ffprobe'),
    ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file], { timeoutMs: 60_000 })
  const data = JSON.parse(output)
  const streams: any[] = data.streams ?? []
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  return {
    duration: Number(data.format?.duration) || 0,
    startTime: Number(data.format?.start_time) || 0,
    container: data.format?.format_name ?? '',
    video: video ? { codec: video.codec_name, pixelFormat: video.pix_fmt ?? '' } : null,
    audio: streams.filter((s) => s.codec_type === 'audio')
      .map((s, i) => ({ codec: s.codec_name, label: trackLabel(s.tags, `Track ${i + 1}`) })),
    subtitles: streams.filter((s) => s.codec_type === 'subtitle')
      .map((s, i) => ({ index: i, codec: s.codec_name, label: trackLabel(s.tags, `Track ${i + 1}`) }))
      .filter((s) => TEXT_SUBTITLES.includes(s.codec))
      .map(({ index, label }) => ({ index, label }))
  }
}

export type Plan = 'direct' | 'remux' | 'transcode'

/** Chooses the cheapest way to get a file onto the screen. */
export function planPlayback(info: Probe, options: Pick<StreamOptions, 'audio' | 'hevc' | 'forceTranscode'>): Plan {
  if (options.forceTranscode || !info.video) return 'transcode'
  const { codec, pixelFormat } = info.video
  const videoPlays =
    (codec === 'h264' && /^yuvj?420p$/.test(pixelFormat)) ||
    codec === 'vp8' || codec === 'vp9' || codec === 'av1' ||
    (codec === 'hevc' && options.hevc)
  if (!videoPlays) return 'transcode'
  const audioCodec = info.audio[options.audio]?.codec
  const audioPlays = !audioCodec || ['aac', 'mp3', 'opus', 'flac', 'vorbis'].includes(audioCodec)
  const containerPlays = /mp4|mov|webm/.test(info.container) && !(info.container.includes('matroska') && ['h264', 'hevc'].includes(codec))
  if (containerPlays && audioPlays && options.audio === 0) return 'direct'
  return codec === 'vp8' ? 'transcode' : 'remux'
}

/** Copied video can only start on a keyframe, so find the one at or before `time`. */
async function keyframeBefore(file: string, time: number, startTime: number): Promise<number> {
  if (time <= 0) return 0
  const output = await exec(helperPath('ffprobe'), [
    '-v', 'error', '-select_streams', 'v:0', '-read_intervals', `${time + startTime}%+#1`,
    '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file
  ], { timeoutMs: 30_000 })
  const found = parseFloat(output) - startTime
  return Number.isFinite(found) ? Math.min(Math.max(0, found), time) : time
}

export async function prepareStream(id: number, file: string, options: StreamOptions): Promise<StreamInfo> {
  const beside = await subtitleFiles(file)
  if (!isReady('ffmpeg')) {
    if (options.forceTranscode) requireHelper('ffmpeg')
    // Helpers may still be downloading on first launch. Most .mp4 files play without them.
    return { mode: 'direct', url: videoUrl(id), offset: 0, duration: 0, audio: [], subtitles: beside }
  }
  const info = await probe(file)
  const mode = planPlayback(info, options)
  const audio: MediaTrack[] = info.audio.map((a, index) => ({ index, label: a.label }))
  const subtitles = [...beside, ...info.subtitles.map((s) => ({ ref: `stream:${s.index}`, label: s.label }))]
  const common = { mode, duration: info.duration, audio, subtitles }
  if (mode === 'direct') return { ...common, url: videoUrl(id), offset: 0 }

  const wanted = Math.max(0, Math.min(options.start, info.duration - 1))
  const offset = mode === 'remux' ? await keyframeBefore(file, wanted, info.startTime) : wanted
  const url = liveUrl(id, { mode, ss: offset.toFixed(3), audio: options.audio, codec: info.video?.codec ?? '' })
  return { ...common, url, offset }
}

/** Streams a file through FFmpeg as fragmented MP4. Ends with the connection. */
export function pipeLive(file: string, params: URLSearchParams, request: IncomingMessage, response: ServerResponse): void {
  const start = Number(params.get('ss')) || 0
  const audio = Number(params.get('audio')) || 0
  const copy = params.get('mode') === 'remux'
  const video = copy
    ? ['-c:v', 'copy', ...(params.get('codec') === 'hevc' ? ['-tag:v', 'hvc1'] : [])]
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p',
       '-vf', "scale='trunc(min(1920,iw)/2)*2':-2", '-g', '120']
  const args = [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    ...(start > 0 ? ['-ss', String(copy ? start + 0.001 : start)] : []),
    '-i', file,
    '-map', '0:v:0?', '-map', `0:a:${audio}?`, '-sn', '-dn', '-map_chapters', '-1',
    ...video,
    '-c:a', 'aac', '-ac', '2', '-b:a', '192k', '-af', 'aresample=async=1',
    '-max_muxing_queue_size', '2048',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '1000000',
    '-f', 'mp4', 'pipe:1'
  ]
  response.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' })
  if (request.method === 'HEAD') {
    response.end()
    return
  }
  const child = track(spawn(helperPath('ffmpeg'), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }))
  child.on('error', () => response.destroy())
  response.on('close', () => killTree(child))
  child.stdout!.pipe(response)
}

async function subtitleFiles(file: string): Promise<SubtitleTrack[]> {
  const stem = basename(file, extname(file)).toLowerCase()
  try {
    const names = await readdir(dirname(file))
    return names
      .filter((name) => /\.(srt|vtt)$/i.test(name) && name.toLowerCase().startsWith(stem))
      .map((name) => {
        const suffix = name.slice(stem.length).replace(/\.(srt|vtt)$/i, '').replace(/^[ ._-]+/, '')
        return { ref: `file:${name}`, label: suffix ? trackLabel({ language: suffix }, suffix) : 'Subtitle file' }
      })
  } catch {
    return []
  }
}

export async function readSubtitleFile(file: string): Promise<Cue[]> {
  return parseSubtitles(decodeText(await readFile(file)))
}

export async function loadSubtitles(file: string, ref: string): Promise<Cue[]> {
  const [kind, value] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)]
  if (kind === 'file') return readSubtitleFile(join(dirname(file), basename(value)))
  requireHelper('ffmpeg')
  const text = await exec(helperPath('ffmpeg'),
    ['-v', 'error', '-nostdin', '-i', file, '-map', `0:s:${Number(value)}`, '-f', 'webvtt', 'pipe:1'], { timeoutMs: 300_000 })
  return parseSubtitles(text)
}
