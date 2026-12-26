import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { app, BrowserWindow, dialog } from 'electron'
import type { PickedFile } from '@shared/types'
import { safeFileName } from './parse'

const NAMES: Record<string, string> = { pdf: 'PDF', pptx: 'PowerPoint', docx: 'Word', xlsx: 'Excel', csv: 'CSV', txt: 'Text', srt: 'Subtitles', png: 'PNG', jpg: 'JPG' }

export async function pickFiles(title: string, extensions: string[], many: boolean): Promise<PickedFile[]> {
  const options: Electron.OpenDialogOptions = { title, properties: ['openFile', ...(many ? ['multiSelections' as const] : [])], filters: extensions.length ? [{ name: NAMES[extensions[0]] ?? 'Files', extensions }] : [] }
  const parent = BrowserWindow.getFocusedWindow()
  const { filePaths } = await (parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options))
  const files: PickedFile[] = []
  for (const path of filePaths) {
    if ((await stat(path)).size > 1e9) throw new Error(`${basename(path)} is too big to open here.`)
    files.push({ name: basename(path), data: new Uint8Array(await readFile(path)) })
  }
  return files
}

export async function saveFileAs(name: string, data: Uint8Array): Promise<string | null> {
  const extension = extname(name).slice(1).toLowerCase()
  const stem = basename(name, extname(name))
  const options: Electron.SaveDialogOptions = { defaultPath: join(app.getPath('documents'), `${safeFileName(stem || 'Untitled')}.${extension}`), filters: [{ name: NAMES[extension] ?? extension.toUpperCase(), extensions: [extension] }] }
  const parent = BrowserWindow.getFocusedWindow()
  const { filePath } = await (parent ? dialog.showSaveDialog(parent, options) : dialog.showSaveDialog(options))
  if (!filePath) return null
  await writeFile(filePath, data)
  return basename(filePath)
}

export async function saveFilesAs(files: PickedFile[]): Promise<string | null> {
  const parent = BrowserWindow.getFocusedWindow()
  const options: Electron.OpenDialogOptions = { title: 'Choose where to save them', properties: ['openDirectory', 'createDirectory'] }
  const [folder] = (await (parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options))).filePaths
  if (!folder) return null
  for (const file of files) {
    const extension = extname(file.name)
    const stem = safeFileName(basename(file.name, extension))
    // Never writes over anything already there.
    for (let n = 1; ; n++) {
      try { await writeFile(join(folder, `${stem}${n > 1 ? ` (${n})` : ''}${extension}`), file.data, { flag: 'wx' }); break } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n > 999) throw e }
    }
  }
  return basename(folder)
}

export interface Tree { files: { path: string; bytes: number; changed: number }[]; bytes: number }

/** Every file in a folder and the folders in it, with sizes. */
export async function measure(folder: string): Promise<Tree> {
  const out: Tree = { files: [], bytes: 0 }
  const queue = [folder]
  while (queue.length) {
    const here = queue.pop()!
    for (const entry of await readdir(here, { withFileTypes: true }).catch(() => [])) {
      const path = join(here, entry.name)
      if (entry.isDirectory()) queue.push(path)
      else if (entry.isFile()) {
        const info = await stat(path).catch(() => null)
        if (info) { out.files.push({ path, bytes: info.size, changed: info.mtimeMs }); out.bytes += info.size }
      }
    }
  }
  return out
}

export const ensure = (folder: string) => mkdir(folder, { recursive: true })
