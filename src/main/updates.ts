import { app, net } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { UpdateStatus } from '@shared/types'
import { emit, throttle } from './events'
import { getSecret, setSecret } from './secrets'
import { getSettings } from './settings'

// New versions are releases in Noah's GitHub repository. While it's public nothing else is
// needed. If it's private, Marquee reads it with a key pasted into Settings. It fetches them in the background, and puts them in place the
// next time it closes.

const OWNER = 'nrrva'
const REPO = 'marquee-download'
const updateNow = process.argv.includes('--update-now')

const status: UpdateStatus = { state: 'idle', version: app.getVersion(), next: null, progress: 0, error: null, checkedAt: null, hasKey: false, needsKey: false }
const announce = throttle(() => emit('update', getUpdate()), 200)

export const getUpdate = (): UpdateStatus => ({ ...status })

function update(patch: Partial<UpdateStatus>): void {
  Object.assign(status, patch)
  announce()
}

/** Only an installed copy can replace itself. */
const canUpdate = () => app.isPackaged && process.platform === 'win32'
const readKey = () => process.env.MARQUEE_UPDATE_KEY || getSecret('update-key')

let restartAfter = false

function useKey(key: string | null): void {
  update({ hasKey: !!key, needsKey: false })
  autoUpdater.setFeedURL({ provider: 'github', owner: OWNER, repo: REPO, ...(key ? { private: true, token: key } : {}) })
}

export function startUpdates(restart: () => void): void {
  useKey(readKey())
  if (!canUpdate()) return update({ state: 'unsupported' })
  autoUpdater.logger = null
  autoUpdater.autoDownload = true
  // Marquee starts the installer itself, once everything is saved and closed.
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.on('checking-for-update', () => update({ state: 'checking', error: null }))
  autoUpdater.on('update-not-available', () => update({ state: 'current', checkedAt: Date.now() }))
  autoUpdater.on('update-available', (info) => update({ state: 'downloading', next: info.version, progress: 0, checkedAt: Date.now() }))
  autoUpdater.on('download-progress', (p) => update({ state: 'downloading', progress: p.percent / 100 }))
  autoUpdater.on('update-downloaded', (info) => {
    update({ state: 'ready', next: info.version, progress: 1 })
    if (updateNow && restartToUpdate()) restart()
  })
  autoUpdater.on('error', (error) => {
    // GitHub answers 404 for a private repository, as if it weren't there.
    const hidden = !status.hasKey && /\b404\b/.test(error.message)
    update(hidden ? { state: 'idle', needsKey: true, error: null } : { state: 'error', error: friendly(error) })
  })
  const quiet = () => (getSettings().autoUpdate || updateNow) && void checkForUpdate()
  setTimeout(quiet, updateNow ? 0 : 8000)
  setInterval(quiet, 4 * 3600_000)
}

export async function checkForUpdate(): Promise<UpdateStatus> {
  if (!canUpdate() || ['checking', 'downloading', 'ready'].includes(status.state)) return getUpdate()
  // The 'error' event has already recorded what went wrong.
  await autoUpdater.checkForUpdates().catch(() => {})
  return getUpdate()
}

/** Tries the key before keeping it. An empty key forgets the saved one. */
export async function setUpdateKey(text: string): Promise<void> {
  const key = text.trim()
  if (key) {
    const response = await net.fetch(`https://api.github.com/repos/${OWNER}/${REPO}/releases?per_page=1`, {
      headers: { authorization: `Bearer ${key}`, accept: 'application/vnd.github+json' }
    }).catch(() => { throw new Error('Couldn’t reach GitHub. Check your internet connection.') })
    if (response.status === 401) throw new Error('GitHub doesn’t recognize that key. Copy it again, or make a new one.')
    if (response.status === 403 || response.status === 404) throw new Error(`That key can’t read ${REPO}. Make one that has Contents access to that repository.`)
    if (!response.ok) throw new Error(`GitHub answered ${response.status}. Try again in a minute.`)
  }
  setSecret('update-key', key || null)
  useKey(key || null)
  update({ state: 'idle' })
  void checkForUpdate()
}

/** Asks for the new version to open again after it's installed. The caller then closes the window. */
export function restartToUpdate(): boolean {
  if (status.state !== 'ready') return false
  restartAfter = true
  return true
}

/** Called last, when files are closed. Returns true when the installer took over. */
export function installOnExit(): boolean {
  if (status.state !== 'ready') return false
  autoUpdater.quitAndInstall(true, restartAfter)
  return true
}

function friendly(error: Error): string {
  const text = error.message
  if (/ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ENOTFOUND|ERR_NETWORK/.test(text)) return 'No internet connection. Marquee will try again later.'
  if (/\b401\b|Bad credentials/.test(text)) return 'The update key has expired or was removed. Paste a new one below.'
  if (/\b404\b|LATEST_VERSION_NOT_FOUND|CHANNEL_FILE_NOT_FOUND/.test(text)) return 'No published version was found.'
  if (/sha512|checksum/i.test(text)) return 'The download was damaged. Marquee will try again later.'
  return text.split('\n')[0].slice(0, 200)
}
