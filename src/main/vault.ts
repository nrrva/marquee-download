import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt } from 'node:crypto'
import { clipboard, powerMonitor } from 'electron'
import type { VaultItem } from '@shared/types'
import { get, run } from './db'
import { emit } from './events'

// Everything in the vault is one encrypted block. The master password is never stored:
// it's stretched into a key, and the key lives only in this process while the vault is open.

let key: Buffer | null = null
let salt: Buffer | null = null

const stretch = (password: string, with_: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) => scrypt(password.normalize('NFKC'), with_, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }, (error, k) => (error ? reject(error) : resolve(k))))

export function seal(items: VaultItem[], with_: Buffer): Buffer {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', with_, iv)
  const data = Buffer.concat([cipher.update(JSON.stringify(items), 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data])
}

export function unseal(block: Buffer, with_: Buffer): VaultItem[] {
  const decipher = createDecipheriv('aes-256-gcm', with_, block.subarray(0, 12))
  decipher.setAuthTag(block.subarray(12, 28))
  return JSON.parse(Buffer.concat([decipher.update(block.subarray(28)), decipher.final()]).toString('utf8'))
}

const row = () => get('SELECT salt, data FROM vault WHERE id = 1')
const write = (items: VaultItem[]) => void run('INSERT OR REPLACE INTO vault (id, salt, data) VALUES (1, ?, ?)', salt!, seal(items, key!))

export const getVaultState = (): 'none' | 'locked' | 'open' => (key ? 'open' : row() ? 'locked' : 'none')

export async function createVault(password: string): Promise<void> {
  if (row()) throw new Error('There’s already a vault.')
  if (password.length < 8) throw new Error('Use at least 8 characters.')
  const fresh = randomBytes(16)
  key = await stretch(password, fresh)
  salt = fresh
  write([])
}

let failures = 0
export async function openVault(password: string): Promise<VaultItem[]> {
  const saved = row()
  if (!saved) throw new Error('There’s no vault yet.')
  // Each wrong try makes the next one slower.
  if (failures > 3) await new Promise((r) => setTimeout(r, Math.min(15, failures - 3) * 1000))
  const its = Buffer.from(saved.salt)
  const k = await stretch(password, its)
  try {
    const items = unseal(Buffer.from(saved.data), k)
    failures = 0
    key = k
    salt = its
    return items
  } catch {
    failures++
    throw new Error('That’s not the master password.')
  }
}

export function readVault(): VaultItem[] {
  if (!key) throw new Error('The vault is locked.')
  return unseal(Buffer.from(row()!.data), key)
}

export function saveVault(items: VaultItem[]): void {
  if (!key) throw new Error('The vault is locked.')
  write(items)
}

export function lockVault(): void {
  key?.fill(0)
  key = null
  emit('vault-locked', null)
}

export async function changeVaultPassword(before: string, after: string): Promise<void> {
  if (after.length < 8) throw new Error('Use at least 8 characters.')
  const items = await openVault(before)
  const fresh = randomBytes(16)
  key = await stretch(after, fresh)
  salt = fresh
  write(items)
}

export function eraseVault(): void {
  lockVault()
  run('DELETE FROM vault')
}

export const watchForLock = (): void => void powerMonitor.on('lock-screen', () => key && lockVault())

let wipe: NodeJS.Timeout | undefined
export function copySecret(text: string): void {
  clipboard.writeText(text)
  clearTimeout(wipe)
  wipe = setTimeout(() => void Promise.resolve(clipboard.readText()).then((now) => { if (now === text) clipboard.clear() }), 30_000)
}
export const wipeClipboard = (): void => { if (wipe) { clearTimeout(wipe); clipboard.clear() } }

export async function countLeaks(passwords: string[]): Promise<number[]> {
  const seen = new Map<string, Promise<Map<string, number>>>()
  const lookUp = (start: string) => {
    if (!seen.has(start)) {
      seen.set(start, fetch(`https://api.pwnedpasswords.com/range/${start}`, { headers: { 'Add-Padding': 'true' }, signal: AbortSignal.timeout(15_000) }).then(async (r) => {
        if (!r.ok) throw new Error('The leak list didn’t answer. Try again later.')
        return new Map((await r.text()).split(/\r?\n/).map((l) => { const [tail, n] = l.split(':'); return [tail, Number(n)] as const }))
      }))
    }
    return seen.get(start)!
  }
  const out: number[] = []
  for (let i = 0; i < passwords.length; i += 8) {
    out.push(...await Promise.all(passwords.slice(i, i + 8).map(async (p) => {
      if (!p) return 0
      const hash = createHash('sha1').update(p).digest('hex').toUpperCase()
      return (await lookUp(hash.slice(0, 5))).get(hash.slice(5)) ?? 0
    })))
  }
  return out
}
