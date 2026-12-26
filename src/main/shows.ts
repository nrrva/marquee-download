import type { ShowInfo } from '@shared/types'
import { all, get, run } from './db'

/** The list only needs the first slide, which is stored first in the file. */
export const getShows = (): ShowInfo[] => all('SELECT id, title, updated_at, content FROM decks_of_slides ORDER BY updated_at DESC').map((r) => {
  let first: string | null = null
  try { const { theme, slides } = JSON.parse(r.content); first = JSON.stringify({ theme, slide: slides[0] }) } catch { /* Shown without a picture. */ }
  return { id: r.id, title: r.title, updatedAt: r.updated_at, first }
})
export const getShow = (id: number): { title: string; content: string } | null => {
  const row = get('SELECT title, content FROM decks_of_slides WHERE id = ?', id)
  return row ? { title: row.title, content: row.content } : null
}
export const createShow = (title: string, content: string): number => run('INSERT INTO decks_of_slides (title, content, updated_at) VALUES (?, ?, ?)', title, content, Date.now()).id
export const saveShow = (id: number, title: string, content: string): void => void run('UPDATE decks_of_slides SET title = ?, content = ?, updated_at = ? WHERE id = ?', title, content, Date.now(), id)
export const deleteShow = (id: number): void => void run('DELETE FROM decks_of_slides WHERE id = ?', id)
