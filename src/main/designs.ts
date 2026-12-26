import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DesignContent, DesignInfo } from '@shared/types'
import { all, get, run } from './db'
import { paths } from './paths'
import { designUrl } from './server'

const SAFE = /^[\w-]+\.(png|jpg)$/
const folderOf = (id: number | string) => join(paths.designs, String(Number(id) || 0))

export function designImage(id: string, name: string): string {
  if (!SAFE.test(name)) throw new Error('Bad image name.')
  return join(folderOf(id), name)
}

export const getDesigns = (): DesignInfo[] =>
  all('SELECT id, name, thumb, updated_at FROM designs ORDER BY updated_at DESC')
    .map((r) => ({ id: r.id, name: r.name, thumb: r.thumb ? `${designUrl(r.id)}/${r.thumb}` : null, updatedAt: r.updated_at }))

export function getDesign(id: number): { name: string; content: DesignContent; imageBase: string } | null {
  const row = get('SELECT * FROM designs WHERE id = ?', id)
  return row ? { name: row.name, content: JSON.parse(row.content), imageBase: designUrl(id) } : null
}

export const createDesign = (name: string): number =>
  run('INSERT INTO designs (name, content, updated_at) VALUES (?, ?, ?)', name, JSON.stringify({ width: 0, height: 0, layers: [] }), Date.now()).id

/** Only layers that changed are sent. The project is updated last, so a crash midway keeps the old version. */
export async function saveDesign(id: number, name: string, content: DesignContent, images: { name: string; data: Uint8Array }[], thumb: Uint8Array): Promise<void> {
  const folder = folderOf(id)
  await mkdir(folder, { recursive: true })
  const thumbName = `thumb-${Date.now()}.jpg`
  for (const image of [...images, { name: thumbName, data: thumb }]) {
    if (!SAFE.test(image.name)) throw new Error('Bad image name.')
    await writeFile(join(folder, image.name), image.data)
  }
  if (!run('UPDATE designs SET name = ?, content = ?, thumb = ?, updated_at = ? WHERE id = ?', name, JSON.stringify(content), thumbName, Date.now(), id).changes) return
  const keep = new Set([thumbName, ...content.layers.flatMap((l) => [l.image, l.maskImage as string])])
  for (const file of await readdir(folder)) if (!keep.has(file)) await rm(join(folder, file), { force: true }).catch(() => {})
}

export async function deleteDesign(id: number): Promise<void> {
  run('DELETE FROM designs WHERE id = ?', id)
  await rm(folderOf(id), { recursive: true, force: true })
}
