import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { Settings } from '@shared/types'
import { all, run, tx } from './db'

function defaults(): Settings {
  return {
    musicFolder: join(app.getPath('music'), 'Marquee'),
    extraMusicFolders: [],
    movieFolders: [],
    tvFolders: [],
    audiobookFolders: [],
    readingFolders: [],
    bookFolder: join(app.getPath('documents'), 'Marquee Books'),
    photoFolders: [],
    clipFolder: join(app.getPath('videos'), 'Marquee'),
    tmdbKey: '',
    audioFormat: 'm4a',
    autoUpdate: true,
    backupFolder: null,
    backupFiles: false,
    phoneAccess: false
  }
}

export function getSettings(): Settings {
  const saved = Object.fromEntries(all('SELECT key, value FROM settings').map((r) => [r.key, JSON.parse(r.value)]))
  return { ...defaults(), ...saved }
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const known = Object.keys(defaults())
  tx(() => {
    for (const [key, value] of Object.entries(patch)) {
      if (!known.includes(key) || value === undefined) continue
      run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        key, JSON.stringify(value))
    }
  })
  return getSettings()
}

/** The download folder, created if it doesn't exist yet. */
export function ensureMusicFolder(): string {
  const { musicFolder } = getSettings()
  mkdirSync(musicFolder, { recursive: true })
  return musicFolder
}
