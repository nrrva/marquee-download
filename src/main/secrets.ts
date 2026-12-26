import { safeStorage } from 'electron'
import { get, run } from './db'

// Passwords and keys are encrypted with this Windows account's own key, and never
// reach the interface. A copy of the database is no use on another PC.

export function setSecret(name: string, value: string | null): void {
  if (!value) return void run('DELETE FROM secrets WHERE name = ?', name)
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows couldn’t protect the password, so it wasn’t saved.')
  run('INSERT OR REPLACE INTO secrets (name, value) VALUES (?, ?)', name, safeStorage.encryptString(value))
}

export function getSecret(name: string): string | null {
  const row = get('SELECT value FROM secrets WHERE name = ?', name)
  if (!row) return null
  try {
    return safeStorage.decryptString(Buffer.from(row.value))
  } catch {
    return null
  }
}
export const hasSecret = (name: string): boolean => getSecret(name) !== null
