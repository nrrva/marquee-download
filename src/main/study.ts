import type { Card, Deck } from '@shared/types'
import { schedule, type Grade } from '@shared/study'
import { all, get, run, tx, type Row } from './db'

export const getDecks = (): Deck[] => all(`
  SELECT d.id, d.name, COUNT(c.id) AS count, COALESCE(SUM(c.reps = 0 AND c.lapses = 0), 0) AS fresh,
    COALESCE(SUM(c.due_at <= ? AND (c.reps > 0 OR c.lapses > 0)), 0) AS due, COALESCE(SUM(c.interval >= 21), 0) AS known
  FROM decks d LEFT JOIN cards c ON c.deck_id = d.id GROUP BY d.id ORDER BY d.name COLLATE NOCASE`, Date.now()) as unknown as Deck[]

const toCard = (r: Row): Card => ({ id: r.id, front: r.front, back: r.back, dueAt: r.due_at, interval: r.interval, ease: r.ease, reps: r.reps, lapses: r.lapses })
export const getCards = (deckId: number): Card[] => all('SELECT * FROM cards WHERE deck_id = ? ORDER BY position, id', deckId).map(toCard)

export function saveDeck(id: number | null, name: string, cards: { id: number | null; front: string; back: string }[]): number {
  if (!name.trim()) throw new Error('Give the deck a name.')
  return tx(() => {
    const deck = id ?? run('INSERT INTO decks (name, created_at) VALUES (?, ?)', name.trim(), Date.now()).id
    run('UPDATE decks SET name = ? WHERE id = ?', name.trim(), deck)
    const kept = cards.filter((c) => c.front.trim() || c.back.trim())
    const ids = new Set(kept.map((c) => c.id))
    for (const row of all('SELECT id FROM cards WHERE deck_id = ?', deck)) if (!ids.has(row.id)) run('DELETE FROM cards WHERE id = ?', row.id)
    kept.forEach((c, i) => {
      if (c.id) run('UPDATE cards SET position = ?, front = ?, back = ? WHERE id = ? AND deck_id = ?', i, c.front.trim(), c.back.trim(), c.id, deck)
      else run('INSERT INTO cards (deck_id, position, front, back) VALUES (?, ?, ?, ?)', deck, i, c.front.trim(), c.back.trim())
    })
    return deck
  })
}
export const deleteDeck = (id: number): void => void run('DELETE FROM decks WHERE id = ?', id)

export function gradeCard(id: number, grade: Grade): Card {
  const row = get('SELECT * FROM cards WHERE id = ?', id)
  if (!row) throw new Error('That card was deleted.')
  const next = schedule(toCard(row), grade)
  run('UPDATE cards SET due_at = ?, interval = ?, ease = ?, reps = ?, lapses = ? WHERE id = ?', next.dueAt, next.interval, next.ease, next.reps, next.lapses, id)
  return { ...toCard(row), ...next }
}
export const resetDeck = (id: number): void => void run('UPDATE cards SET due_at = 0, interval = 0, ease = 2.5, reps = 0, lapses = 0 WHERE deck_id = ?', id)
