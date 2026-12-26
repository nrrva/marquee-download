import type { Note, SheetInfo, Subscription } from '@shared/types'
import { all, get, run } from './db'

export const getNotes = (): Note[] =>
  all('SELECT * FROM notes ORDER BY pinned DESC, updated_at DESC').map((r) => ({ id: r.id, body: r.body, pinned: !!r.pinned, updatedAt: r.updated_at }))
export const createNote = (): number => run('INSERT INTO notes (updated_at) VALUES (?)', Date.now()).id
export const saveNote = (id: number, body: string): void => void run('UPDATE notes SET body = ?, updated_at = ? WHERE id = ?', body, Date.now(), id)
export const setNotePinned = (id: number, pinned: boolean): void => void run('UPDATE notes SET pinned = ? WHERE id = ?', pinned ? 1 : 0, id)
export const deleteNote = (id: number): void => void run('DELETE FROM notes WHERE id = ?', id)

export const getSubscriptions = (): Subscription[] =>
  all('SELECT * FROM subscriptions ORDER BY name COLLATE NOCASE')
    .map((r) => ({ id: r.id, name: r.name, price: r.price, cycle: r.cycle, renewsOn: r.renews_on, canceledAt: r.canceled_at }))

export function saveSubscription(s: Omit<Subscription, 'id'> & { id: number | null }): void {
  if (!s.name.trim()) throw new Error('Give the subscription a name.')
  if (!Number.isFinite(s.price) || s.price < 0) throw new Error('Enter the price as a number.')
  run('INSERT OR REPLACE INTO subscriptions (id, name, price, cycle, renews_on, canceled_at) VALUES (?, ?, ?, ?, ?, ?)',
    s.id, s.name.trim(), s.price, s.cycle, s.renewsOn || null, s.canceledAt)
}
export const deleteSubscription = (id: number): void => void run('DELETE FROM subscriptions WHERE id = ?', id)

export const getSheets = (): SheetInfo[] =>
  all('SELECT id, title, updated_at FROM sheets ORDER BY updated_at DESC').map((r) => ({ id: r.id, title: r.title, updatedAt: r.updated_at }))
export function getSheet(id: number): { title: string; content: string } | null {
  const row = get('SELECT title, content FROM sheets WHERE id = ?', id)
  return row ? { title: row.title, content: row.content } : null
}
export const createSheet = (title: string, content: string): number =>
  run('INSERT INTO sheets (title, content, updated_at) VALUES (?, ?, ?)', title, content, Date.now()).id
export const saveSheet = (id: number, title: string, content: string): void =>
  void run('UPDATE sheets SET title = ?, content = ?, updated_at = ? WHERE id = ?', title, content, Date.now(), id)
export const deleteSheet = (id: number): void => void run('DELETE FROM sheets WHERE id = ?', id)
