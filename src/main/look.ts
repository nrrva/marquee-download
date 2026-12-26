import { copyFile, mkdir, readdir, rm } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { BrowserWindow, dialog } from 'electron'
import { paths } from './paths'
import { backdropUrl } from './server'

export function setWindowColors(background: string, symbols: string): void {
  if (!/^#[0-9a-f]{6}$/i.test(background) || !/^#[0-9a-f]{6}$/i.test(symbols)) return
  const [window] = BrowserWindow.getAllWindows()
  window?.setBackgroundColor(background)
  // Clear, so a background picture carries on behind the window's buttons.
  if (process.platform === 'win32') window?.setTitleBarOverlay({ color: '#00000000', symbolColor: symbols, height: 40 })
}

/** Keeps a copy, so the background stays when the original is moved. */
export async function pickBackdrop(): Promise<boolean> {
  const options: Electron.OpenDialogOptions = { title: 'Choose a background', properties: ['openFile'], filters: [{ name: 'Pictures and videos', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp', 'mp4', 'webm', 'mov', 'm4v'] }] }
  const parent = BrowserWindow.getFocusedWindow()
  const [file] = (parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)).filePaths
  if (!file) return false
  await rm(paths.backdrop, { recursive: true, force: true })
  await mkdir(paths.backdrop, { recursive: true })
  await copyFile(file, join(paths.backdrop, `mine-${Date.now()}${extname(file).toLowerCase()}`))
  return true
}

export async function getBackdropUrl(): Promise<string | null> {
  const [name] = await readdir(paths.backdrop).catch(() => [])
  return name ? backdropUrl(name) : null
}
