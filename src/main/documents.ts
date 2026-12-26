import { rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { app, BrowserWindow, dialog } from 'electron'
import type { DocumentFile, DocumentInfo } from '@shared/types'
import { all, get, run, type Row } from './db'
import { safeFileName } from './parse'
import { paths } from './paths'

const toInfo = (r: Row): DocumentInfo => ({ id: r.id, title: r.title, preview: r.preview, updatedAt: r.updated_at })

export const getDocuments = (): DocumentInfo[] => all('SELECT id, title, preview, updated_at FROM documents ORDER BY updated_at DESC').map(toInfo)

export function getDocument(id: number): DocumentFile | null {
  const row = get('SELECT * FROM documents WHERE id = ?', id)
  return row ? { ...toInfo(row), html: row.html } : null
}

export const createDocument = (title: string, html: string): number =>
  run('INSERT INTO documents (title, html, updated_at) VALUES (?, ?, ?)', title, html, Date.now()).id

export const saveDocument = (id: number, title: string, html: string, preview: string): void =>
  void run('UPDATE documents SET title = ?, html = ?, preview = ?, updated_at = ? WHERE id = ?', title, html, preview.slice(0, 200), Date.now(), id)

export const deleteDocument = (id: number): void => void run('DELETE FROM documents WHERE id = ?', id)

/** Loads a document in a hidden window with scripts off, does something with it, then closes it. */
async function withPage<T>(html: string, use: (page: Electron.WebContents) => Promise<T>): Promise<T> {
  const file = join(paths.temp, `print-${Date.now()}.html`)
  await writeFile(file, html)
  const window = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } })
  try {
    await window.loadFile(file)
    return await use(window.webContents)
  } finally {
    window.destroy()
    await rm(file, { force: true })
  }
}

export async function savePdf(title: string, html: string): Promise<string | null> {
  const options = { defaultPath: join(app.getPath('documents'), `${safeFileName(title || 'Document')}.pdf`), filters: [{ name: 'PDF', extensions: ['pdf'] }] }
  const parent = BrowserWindow.getFocusedWindow()
  const { filePath } = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
  if (!filePath) return null
  await writeFile(filePath, await toPdf(html))
  return basename(filePath)
}

export const toPdf = (html: string): Promise<Buffer> =>
  withPage(html, (page) => page.printToPDF({ preferCSSPageSize: true, printBackground: true }))

export const makePdf = async (html: string): Promise<Uint8Array> => new Uint8Array(await toPdf(html))

export const printDocument = (html: string): Promise<void> =>
  withPage(html, (page) => new Promise((resolve, reject) =>
    page.print({}, (ok, reason) => (ok || /cancel/i.test(reason) ? resolve() : reject(new Error(`Printing didn’t work: ${reason}`))))))
