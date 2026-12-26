import { copyFile, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { existsSync, renameSync, rmSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { app } from 'electron'
import type { BackupStatus } from '@shared/types'
import { run } from './db'
import { emit } from './events'
import { ensure, measure } from './files'
import { paths } from './paths'
import { getSettings } from './settings'
import { isInside } from './walk'

// A backup is a plain folder: dated copies of the library, and one copy of every file.
// Files already copied are skipped, so after the first time it takes seconds.

const KEEP = 14
const NAME = /^marquee-(\d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2})\.db$/
let running = false
let message: string | null = null
let bad = false
const root = () => { const { backupFolder } = getSettings(); return backupFolder ? join(backupFolder, 'Marquee backup') : null }
const announce = () => void getBackup().then((status) => emit('backup', status))

export async function getBackup(): Promise<BackupStatus> {
  const folder = root()
  const names = folder ? (await readdir(folder).catch(() => [])).filter((n) => NAME.test(n)).sort().reverse() : []
  const copies = await Promise.all(names.map(async (name) => {
    const [day, time] = NAME.exec(name)![1].split(' ')
    return { name, at: new Date(`${day}T${time.replaceAll('-', ':')}`).getTime(), bytes: (await stat(join(folder!, name))).size }
  }))
  return { copies, running, message, error: bad }
}

/** Copies what's new or changed. Nothing in the backup is ever deleted here. */
async function mirror(from: string, to: string): Promise<number> {
  let copied = 0
  for (const file of (await measure(from)).files) {
    const target = join(to, relative(from, file.path))
    const there = await stat(target).catch(() => null)
    if (there && there.size === file.bytes && Math.abs(there.mtimeMs - file.changed) < 2500) continue
    await ensure(dirname(target))
    // Copied under another name first, so a pulled-out drive never leaves half a file.
    await copyFile(file.path, `${target}.copying`)
    await utimes(`${target}.copying`, new Date(), new Date(file.changed))
    await rename(`${target}.copying`, target)
    if (++copied % 20 === 0) { message = `Copying ${basename(file.path)}`; announce() }
  }
  return copied
}

const OWN = () => ({ designs: paths.designs, film: paths.film, backdrop: paths.backdrop, images: paths.images })

export async function backupNow(): Promise<void> {
  const folder = root()
  if (!folder || running) return
  running = true
  bad = false
  message = 'Copying your library'
  announce()
  try {
    await ensure(folder)
    const at = new Date()
    const two = (n: number) => String(n).padStart(2, '0')
    const name = `marquee-${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}-${two(at.getMinutes())}-${two(at.getSeconds())}.db`
    const part = join(folder, 'copying.db')
    await rm(part, { force: true })
    run('VACUUM INTO ?', part)
    await rename(part, join(folder, name))
    let copied = 0
    for (const [id, from] of Object.entries(OWN())) copied += await mirror(from, join(folder, 'projects', id))
    const settings = getSettings()
    if (settings.backupFiles) {
      const roots = [...new Set([settings.musicFolder, ...settings.extraMusicFolders, settings.bookFolder, ...settings.readingFolders, ...settings.audiobookFolders, ...settings.photoFolders])]
        // A backup kept inside one of these folders must not copy itself.
        .filter((r) => existsSync(r) && !isInside(folder, r) && r !== folder)
      const places = roots.map((from, i) => ({ from, to: `${i + 1} ${basename(from).replace(/[<>:"/\\|?*]/g, '')}` }))
      const known: { from: string; to: string }[] = JSON.parse(await readFile(join(folder, 'files.json'), 'utf8').catch(() => '[]'))
      for (const place of places) {
        const before = known.find((k) => k.from === place.from)
        if (before) place.to = before.to
        else { while (known.some((k) => k.to === place.to)) place.to += ' (2)'; known.push(place) }
        copied += await mirror(place.from, join(folder, 'files', place.to))
      }
      await writeFile(join(folder, 'files.json'), JSON.stringify(known, null, 2))
    }
    const old = (await readdir(folder)).filter((n) => NAME.test(n)).sort().reverse().slice(KEEP)
    for (const n of old) await rm(join(folder, n), { force: true })
    message = copied ? `Backed up, with ${copied} new ${copied === 1 ? 'file' : 'files'}` : 'Backed up'
  } catch (error) {
    bad = true
    const code = (error as NodeJS.ErrnoException).code
    message = code === 'ENOSPC' ? 'The backup drive is full.' : code === 'ENOENT' || code === 'EACCES' ? 'The backup folder can’t be reached. If it’s on a USB drive, plug it in.' : `The backup didn’t finish: ${(error as Error).message}`
  } finally {
    running = false
    announce()
  }
}

/** Once a day, a few minutes after opening. */
export function startBackups(): void {
  const check = async () => {
    const folder = getSettings().backupFolder
    if (!folder || !existsSync(folder)) return
    const [last] = (await getBackup()).copies
    if (!last || Date.now() - last.at > 20 * 3600_000) await backupNow()
  }
  setTimeout(() => void check(), 3 * 60_000).unref()
  setInterval(() => void check(), 3600_000).unref()
}

const waiting = () => `${paths.database}.restore`

export async function restoreBackup(name: string): Promise<void> {
  const folder = root()
  if (!folder || !NAME.test(name) || running) throw new Error('That backup can’t be used right now.')
  running = true
  try {
    for (const [id, to] of Object.entries(OWN())) await mirror(join(folder, 'projects', id), to)
    const places: { from: string; to: string }[] = JSON.parse(await readFile(join(folder, 'files.json'), 'utf8').catch(() => '[]'))
    for (const { from, to } of places) {
      // Only brings back what's gone. A song or photo still on this PC is left alone.
      for (const file of (await measure(join(folder, 'files', to))).files) {
        const target = join(from, relative(join(folder, 'files', to), file.path))
        if (existsSync(target)) continue
        try { await ensure(dirname(target)); await copyFile(file.path, target) } catch { /* A folder that can't exist on this PC. */ }
      }
    }
    await copyFile(join(folder, name), waiting())
    app.relaunch()
  } finally { running = false }
}

/** Swaps in a restored library before it's opened. The one it replaces is kept beside it. */
export function finishRestore(): void {
  if (!existsSync(waiting())) return
  for (const tail of ['-wal', '-shm']) rmSync(`${paths.database}${tail}`, { force: true })
  rmSync(`${paths.database}.before-restore`, { force: true })
  if (existsSync(paths.database)) renameSync(paths.database, `${paths.database}.before-restore`)
  renameSync(waiting(), paths.database)
}
