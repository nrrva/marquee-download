import { createHash } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { net } from 'electron'
import yauzl from 'yauzl'
import type { HelperName, HelperStatus } from '@shared/types'
import { emit, throttle } from './events'
import { paths } from './paths'
import { exec } from './proc'

interface Helper {
  purpose: string
  url: string
  /** Published checksum file, read to verify the download. */
  checksums: string
  /** Programs this download provides. A ZIP is searched for these names. */
  files: string[]
  versionArgs: string[]
  parseVersion: (output: string) => string
}

const HELPERS: Record<HelperName, Helper> = {
  'yt-dlp': {
    purpose: 'Searches and downloads from YouTube',
    url: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe',
    checksums: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS',
    files: ['yt-dlp.exe'],
    versionArgs: ['--version'],
    parseVersion: (out) => out.trim()
  },
  ffmpeg: {
    purpose: 'Converts audio, reads video details and plays MKV and AVI files',
    url: 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip',
    checksums: 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/checksums.sha256',
    files: ['ffmpeg.exe', 'ffprobe.exe'],
    versionArgs: ['-version'],
    parseVersion: (out) => /version (\S+)/.exec(out)?.[1] ?? 'installed'
  },
  deno: {
    purpose: 'Lets yt-dlp solve YouTube’s download checks',
    url: 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip',
    checksums: 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip.sha256sum',
    files: ['deno.exe'],
    versionArgs: ['--version'],
    parseVersion: (out) => /deno (\S+)/.exec(out)?.[1] ?? 'installed'
  }
}

const NAMES = Object.keys(HELPERS) as HelperName[]
const status = Object.fromEntries(
  NAMES.map((name) => [name, { name, purpose: HELPERS[name].purpose, version: null, state: 'missing', progress: 0, error: null }])
) as unknown as Record<HelperName, HelperStatus>

const announce = throttle(() => emit('helpers', getHelpers()), 150)
const readyListeners: (() => void)[] = []

export const getHelpers = (): HelperStatus[] => NAMES.map((name) => ({ ...status[name] }))
export const isReady = (name: HelperName): boolean => status[name].state === 'ready'
export const onHelpersReady = (listener: () => void): void => void readyListeners.push(listener)

/** Full path of a helper program. Outside Windows (development only) it comes from PATH. */
export function helperPath(program: 'yt-dlp' | 'ffmpeg' | 'ffprobe' | 'deno'): string {
  return process.platform === 'win32' ? join(paths.bin, `${program}.exe`) : program
}

export function requireHelper(name: HelperName): void {
  if (isReady(name)) return
  const { state } = status[name]
  throw new Error(
    state === 'downloading' || state === 'installing'
      ? `${name} is still being set up. Try again in a moment.`
      : `${name} isn't installed. Open Settings and choose “Re-download helpers”.`
  )
}

function update(name: HelperName, patch: Partial<HelperStatus>): void {
  Object.assign(status[name], patch)
  announce()
}

async function detect(name: HelperName): Promise<boolean> {
  const helper = HELPERS[name]
  if (process.platform === 'win32' && !helper.files.every((file) => existsSync(join(paths.bin, file)))) {
    update(name, { state: 'missing', version: null })
    return false
  }
  try {
    const output = await exec(helperPath(name), helper.versionArgs, { timeoutMs: 60_000 })
    update(name, { state: 'ready', version: helper.parseVersion(output), error: null, progress: 1 })
    return true
  } catch {
    update(name, { state: 'missing', version: null })
    return false
  }
}

export async function downloadFile(url: string, target: string, onProgress: (fraction: number) => void): Promise<string> {
  const abort = new AbortController()
  let stall = setTimeout(() => abort.abort(), 30_000)
  try {
    const response = await net.fetch(url, { signal: abort.signal })
    if (!response.ok || !response.body) throw new Error(`The download server answered ${response.status}.`)
    const total = Number(response.headers.get('content-length')) || 0
    const hash = createHash('sha256')
    let received = 0
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        clearTimeout(stall)
        stall = setTimeout(() => abort.abort(), 30_000)
        received += chunk.length
        hash.update(chunk)
        if (total) onProgress(received / total)
        done(null, chunk)
      }
    })
    await pipeline(Readable.fromWeb(response.body as never), meter, createWriteStream(target))
    if (total && received !== total) throw new Error('The download stopped early.')
    return hash.digest('hex')
  } catch (error) {
    if (abort.signal.aborted) throw new Error('The download stalled. Check your internet connection.')
    throw error
  } finally {
    clearTimeout(stall)
  }
}

async function expectedHash(helper: Helper): Promise<string> {
  const response = await net.fetch(helper.checksums, { cache: 'no-store' })
  if (!response.ok) throw new Error(`Couldn't read the published checksum (${response.status}).`)
  const text = await response.text()
  const file = basename(new URL(helper.url).pathname)
  const line = text.split(/\r?\n/).find((l) => l.trim().endsWith(` ${file}`) || l.trim().endsWith(`*${file}`))
  // Deno publishes one file per download, with the hash on a line of its own.
  const hash = /\b[0-9a-f]{64}\b/i.exec(line ?? '')?.[0] ?? (helper.checksums.endsWith('.sha256sum') ? /\b[0-9a-f]{64}\b/i.exec(text)?.[0] : undefined)
  if (!hash) throw new Error('No published checksum was found for this download.')
  return hash.toLowerCase()
}

export function extractFromZip(zipFile: string, names: string[], folder: string): Promise<void> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipFile, { lazyEntries: true }, (openError, zip) => {
      if (openError || !zip) return reject(openError)
      const missing = new Set(names)
      zip.on('error', reject)
      zip.on('end', () => (missing.size ? reject(new Error(`${[...missing].join(', ')} wasn't in the download.`)) : resolve()))
      zip.on('entry', (entry: yauzl.Entry) => {
        const name = basename(entry.fileName)
        if (!missing.has(name)) return zip.readEntry()
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) return reject(streamError)
          pipeline(stream, createWriteStream(join(folder, `${name}.new`))).then(() => {
            missing.delete(name)
            zip.readEntry()
          }, reject)
        })
      })
      zip.readEntry()
    })
  })
}

export async function install(name: HelperName): Promise<void> {
  const helper = HELPERS[name]
  const part = join(paths.bin, `${name}.part`)
  await mkdir(paths.bin, { recursive: true })
  try {
    for (let attempt = 1; ; attempt++) {
      update(name, { state: 'downloading', progress: 0, error: null })
      try {
        const expected = await expectedHash(helper)
        const actual = await downloadFile(helper.url, part, (progress) => update(name, { progress }))
        if (actual !== expected) throw new Error('The downloaded file didn’t match its published checksum.')
        break
      } catch (error) {
        if (attempt === 2) throw error
      }
    }
    update(name, { state: 'installing', progress: 1 })
    if (helper.url.endsWith('.zip')) await extractFromZip(part, helper.files, paths.bin)
    else await rename(part, join(paths.bin, `${helper.files[0]}.new`))
    for (const file of helper.files) await rename(join(paths.bin, `${file}.new`), join(paths.bin, file))
  } finally {
    await rm(part, { force: true })
  }
}

let installing: Promise<void> | null = null

/** Installs whatever is missing, or everything again when `force` is set. */
export function installHelpers(force: boolean): Promise<void> {
  installing ??= (async () => {
    await Promise.all(
      NAMES.map(async (name) => {
        if (!(await detect(name)) || force) {
          if (process.platform !== 'win32') return
          try {
            await install(name)
            if (!(await detect(name))) throw new Error('It was downloaded but wouldn’t start. Antivirus software may be blocking it.')
          } catch (error) {
            update(name, { state: 'error', error: friendly(error) })
          }
        }
      })
    )
    if (NAMES.every(isReady)) readyListeners.forEach((listener) => listener())
  })().finally(() => (installing = null))
  return installing
}

function friendly(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  if (/ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|fetch failed/.test(text)) return 'No internet connection.'
  if (/EBUSY|EPERM/.test(text)) return 'The program is in use. Wait for downloads to finish, then try again.'
  return text
}

export async function updateYtDlp(): Promise<string> {
  requireHelper('yt-dlp')
  const output = await exec(helperPath('yt-dlp'), ['-U'], { timeoutMs: 180_000 })
  await detect('yt-dlp')
  const lines = output.trim().split(/\r?\n/)
  return lines[lines.length - 1] || 'yt-dlp is up to date.'
}
