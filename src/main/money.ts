import { CATEGORIES, payeeKey, type BankRow } from '@shared/money'
import type { MoneyAccount, MoneyCategory, MoneyEntry } from '@shared/types'
import { all, get, run, tx, type Row } from './db'

function ensureCategories(): void {
  if (get('SELECT 1 AS yes FROM money_categories LIMIT 1')) return
  tx(() => CATEGORIES.forEach((c) => run('INSERT INTO money_categories (name, income) VALUES (?, ?)', c.name, c.income ? 1 : 0)))
}

export const getMoneyAccounts = (): MoneyAccount[] => all(`
  SELECT a.id, a.name, a.opening, a.opening + COALESCE(SUM(e.amount), 0) AS balance, COUNT(e.id) AS count
  FROM money_accounts a LEFT JOIN money_entries e ON e.account_id = a.id GROUP BY a.id ORDER BY a.name COLLATE NOCASE`) as unknown as MoneyAccount[]
export function saveMoneyAccount(id: number | null, name: string, opening: number): number {
  if (!name.trim()) throw new Error('Give the account a name.')
  if (!Number.isFinite(opening)) throw new Error('Enter the starting balance as a number.')
  if (id === null) return run('INSERT INTO money_accounts (name, opening) VALUES (?, ?)', name.trim(), opening).id
  run('UPDATE money_accounts SET name = ?, opening = ? WHERE id = ?', name.trim(), opening, id)
  return id
}
export const deleteMoneyAccount = (id: number): void => void run('DELETE FROM money_accounts WHERE id = ?', id)

export function getMoneyCategories(): MoneyCategory[] {
  ensureCategories()
  return all('SELECT * FROM money_categories ORDER BY income DESC, name COLLATE NOCASE').map((r) => ({ id: r.id, name: r.name, budget: r.budget, income: !!r.income }))
}
export function saveMoneyCategory(c: Omit<MoneyCategory, 'id'> & { id: number | null }): void {
  if (!c.name.trim()) throw new Error('Give the category a name.')
  if (c.budget !== null && !(c.budget >= 0)) throw new Error('Enter the budget as a number.')
  if (get('SELECT 1 AS yes FROM money_categories WHERE name = ? AND id IS NOT ?', c.name.trim(), c.id)) throw new Error('There’s already a category with that name.')
  if (c.id === null) run('INSERT INTO money_categories (name, budget, income) VALUES (?, ?, ?)', c.name.trim(), c.budget, c.income ? 1 : 0)
  else run('UPDATE money_categories SET name = ?, budget = ?, income = ? WHERE id = ?', c.name.trim(), c.budget, c.income ? 1 : 0, c.id)
}
export const deleteMoneyCategory = (id: number): void => void run('DELETE FROM money_categories WHERE id = ?', id)

const toEntry = (r: Row): MoneyEntry => ({ id: r.id, accountId: r.account_id, date: r.date, payee: r.payee, amount: r.amount, categoryId: r.category_id, note: r.note })
export const getMoneyEntries = (): MoneyEntry[] => all('SELECT * FROM money_entries ORDER BY date DESC, id DESC').map(toEntry)

/** What this payee was sorted into before, or a guess from its name. */
function guess(): (payee: string, amount: number) => number | null {
  const rules = new Map(all('SELECT pattern, category_id FROM money_rules').map((r) => [r.pattern.toLowerCase(), r.category_id]))
  const ids = new Map(getMoneyCategories().map((c) => [c.name, c]))
  return (payee, amount) => rules.get(payeeKey(payee)) ?? ids.get(CATEGORIES.find((c) => c.match.test(payee) && (!c.income || amount > 0))?.name ?? '')?.id ?? null
}

export function saveMoneyEntry(e: Omit<MoneyEntry, 'id'> & { id: number | null }): void {
  if (!/^\d{4}-\d\d-\d\d$/.test(e.date)) throw new Error('Choose a date.')
  if (!Number.isFinite(e.amount) || !e.amount) throw new Error('Enter the amount as a number.')
  const payee = e.payee.trim() || 'Unknown'
  const category = e.categoryId ?? (e.id === null ? guess()(payee, e.amount) : null)
  if (e.id === null) run('INSERT INTO money_entries (account_id, date, payee, amount, category_id, note) VALUES (?, ?, ?, ?, ?, ?)', e.accountId, e.date, payee, e.amount, category, e.note)
  else run('UPDATE money_entries SET account_id = ?, date = ?, payee = ?, amount = ?, category_id = ?, note = ? WHERE id = ?', e.accountId, e.date, payee, e.amount, category, e.note, e.id)
}
export const deleteMoneyEntries = (ids: number[]): void => tx(() => ids.forEach((id) => run('DELETE FROM money_entries WHERE id = ?', id)))

/** Sorts entries into a category, and does the same for that payee from now on. */
export function sortMoneyEntries(ids: number[], categoryId: number | null): void {
  tx(() => {
    for (const id of ids) {
      const row = get('SELECT payee FROM money_entries WHERE id = ?', id)
      if (!row) continue
      run('UPDATE money_entries SET category_id = ? WHERE id = ?', categoryId, id)
      const key = payeeKey(row.payee)
      if (!key || categoryId === null) continue
      run('INSERT OR REPLACE INTO money_rules (pattern, category_id) VALUES (?, ?)', key, categoryId)
      for (const other of all('SELECT id, payee FROM money_entries WHERE category_id IS NULL')) if (payeeKey(other.payee) === key) run('UPDATE money_entries SET category_id = ? WHERE id = ?', categoryId, other.id)
    }
  })
}

/** Adds a bank's rows, leaving out the ones already there from an overlapping file. */
export function importMoneyRows(accountId: number, rows: BankRow[]): { added: number; known: number } {
  const sort = guess()
  let added = 0
  tx(() => {
    const seen = new Map<string, number>()
    const key = (r: { date: string; payee: string; amount: number }) => `${r.date}|${r.amount.toFixed(2)}|${r.payee.toLowerCase()}`
    for (const r of all('SELECT date, payee, amount FROM money_entries WHERE account_id = ?', accountId)) seen.set(key(r as never), (seen.get(key(r as never)) ?? 0) + 1)
    for (const r of rows) {
      const left = seen.get(key(r)) ?? 0
      if (left) { seen.set(key(r), left - 1); continue }
      run('INSERT INTO money_entries (account_id, date, payee, amount, category_id) VALUES (?, ?, ?, ?, ?)', accountId, r.date, r.payee, r.amount, sort(r.payee, r.amount))
      added++
    }
  })
  return { added, known: rows.length - added }
}
