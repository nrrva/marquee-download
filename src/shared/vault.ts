import type { VaultItem, VaultKind } from './types'

export const blankItem = (kind: VaultKind): VaultItem => ({
  id: crypto.randomUUID(), kind, title: '', username: '', password: '', url: '', totp: '', notes: '', favorite: false,
  card: kind === 'card' ? { number: '', holder: '', expiry: '', code: '' } : null, history: [], updatedAt: Date.now()
})

export interface Recipe { length: number; upper: boolean; digits: boolean; symbols: boolean; words: boolean }

/** An even pick. Taking a remainder would make some letters likelier than others. */
export function pick(n: number): number {
  const limit = Math.floor(2 ** 32 / n) * n
  const box = new Uint32Array(1)
  do crypto.getRandomValues(box); while (box[0] >= limit)
  return box[0] % n
}

const SOUNDS = ['b', 'br', 'c', 'cl', 'cr', 'd', 'dr', 'f', 'fl', 'g', 'gl', 'gr', 'h', 'j', 'k', 'l', 'm', 'n', 'p', 'pl', 'pr', 'r', 's', 'sk', 'sl', 'sn', 'sp', 'st', 't', 'tr', 'v', 'w', 'z']
const VOWELS = ['a', 'e', 'i', 'o', 'u', 'ai', 'ee', 'oo', 'ou']
const ENDS = ['b', 'ck', 'd', 'ft', 'g', 'k', 'l', 'lt', 'm', 'mp', 'n', 'nd', 'nt', 'p', 'r', 'rk', 'sh', 'st', 't', 'x']

export function makePassword({ length, upper, digits, symbols, words }: Recipe): string {
  if (words) {
    // Made-up words that can be said out loud: each adds about 27 bits.
    const word = () => [SOUNDS, VOWELS, SOUNDS, VOWELS, ENDS].map((l) => l[pick(l.length)]).join('')
    const list = Array.from({ length: Math.max(3, Math.round(length / 7)) }, word)
    if (upper) list[0] = list[0][0].toUpperCase() + list[0].slice(1)
    return list.join('-') + (digits ? `-${10 + pick(90)}` : '')
  }
  // Letters and digits that look alike are left out.
  const sets = ['abcdefghijkmnopqrstuvwxyz', ...(upper ? ['ABCDEFGHJKLMNPQRSTUVWXYZ'] : []), ...(digits ? ['23456789'] : []), ...(symbols ? ['!@#$%^&*-_=+?'] : [])]
  const all = sets.join('')
  const out = [...sets.map((s) => s[pick(s.length)]), ...Array.from({ length: Math.max(0, length - sets.length) }, () => all[pick(all.length)])]
  for (let i = out.length - 1; i > 0; i--) { const j = pick(i + 1);[out[i], out[j]] = [out[j], out[i]] }
  return out.slice(0, length).join('')
}

const COMMON = /^(password|passw0rd|qwerty|letmein|welcome|admin|iloveyou|monkey|dragon|football|baseball|abc123|sunshine|princess|\d{4,8})[\d!@#$]*$/i

/** 0 weak, 1 okay, 2 strong. A rough guess from length, variety and habits. */
export function strength(password: string): 0 | 1 | 2 {
  if (!password || COMMON.test(password)) return 0
  const pool = (/[a-z]/.test(password) ? 26 : 0) + (/[A-Z]/.test(password) ? 26 : 0) + (/\d/.test(password) ? 10 : 0) + (/[^A-Za-z\d]/.test(password) ? 30 : 0)
  const repeats = new Set(password).size / password.length
  const bits = password.length * Math.log2(pool) * Math.min(1, repeats + 0.35)
  return bits < 45 ? 0 : bits < 70 ? 1 : 2
}

/** Accepts a bare secret or the whole otpauth:// link behind a QR code. */
export function readTotp(text: string): { secret: string; digits: number; period: number; algorithm: 'SHA-1' | 'SHA-256' | 'SHA-512' } | null {
  let secret = text.trim()
  let [digits, period, algorithm] = [6, 30, 'SHA1']
  if (/^otpauth:/i.test(secret)) {
    const params = new URLSearchParams(secret.slice(secret.indexOf('?') + 1))
    secret = params.get('secret') ?? ''
    digits = Number(params.get('digits')) || 6
    period = Number(params.get('period')) || 30
    algorithm = (params.get('algorithm') ?? 'SHA1').toUpperCase()
  }
  secret = secret.replace(/[\s=-]/g, '').toUpperCase()
  if (!/^[A-Z2-7]{8,}$/.test(secret)) return null
  return { secret, digits, period, algorithm: ({ SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' } as const)[algorithm as 'SHA1'] ?? 'SHA-1' }
}

export async function totpCode(text: string, at = Date.now()): Promise<{ code: string; left: number } | null> {
  const totp = readTotp(text)
  if (!totp) return null
  let bits = ''
  for (const c of totp.secret) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')
  const raw = Uint8Array.from({ length: Math.floor(bits.length / 8) }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2))
  const counter = new DataView(new ArrayBuffer(8))
  counter.setBigUint64(0, BigInt(Math.floor(at / 1000 / totp.period)))
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: totp.algorithm }, false, ['sign'])
  const mac = new DataView(await crypto.subtle.sign('HMAC', key, counter.buffer))
  const value = mac.getUint32(mac.getUint8(mac.byteLength - 1) & 15) & 0x7fffffff
  return { code: String(value % 10 ** totp.digits).padStart(totp.digits, '0'), left: totp.period - (Math.floor(at / 1000) % totp.period) }
}

/** Reads the CSV that Chrome, Edge, Firefox, Bitwarden, 1Password, LastPass and others export. */
export function fromCsv(rows: string[][]): VaultItem[] {
  const [head = [], ...rest] = rows
  const names = head.map((h) => h.trim().toLowerCase())
  const column = (...options: string[]) => names.findIndex((n) => options.includes(n))
  const at = {
    title: column('name', 'title', 'item name', 'account'), url: column('url', 'website', 'login_uri', 'web site', 'login url', 'hostname', 'urls'), username: column('username', 'login_username', 'login name', 'user name', 'login', 'email'),
    password: column('password', 'login_password'), notes: column('note', 'notes', 'extra', 'comments'), totp: column('totp', 'login_totp', 'otpauth', 'otp', 'otpsecret'), favorite: column('favorite', 'fav')
  }
  if (at.password < 0) return []
  return rest.flatMap((r) => {
    const cell = (i: number) => (i >= 0 ? (r[i] ?? '').trim() : '')
    const url = cell(at.url)
    const item: VaultItem = { ...blankItem('login'), title: cell(at.title) || hostOf(url) || cell(at.username), url, username: cell(at.username), password: exact(r, at.password), notes: cell(at.notes), totp: cell(at.totp), favorite: cell(at.favorite) === '1' }
    if (!item.password && !item.username && !item.notes) return []
    return [item.password || item.username ? item : { ...item, kind: 'note' as const }]
  })
}
// Passwords are kept exactly, spaces included.
const exact = (row: string[], at: number) => row[at] ?? ''

export const hostOf = (url: string): string => { try { return new URL(/^[a-z]+:/i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, '') } catch { return '' } }
export const sameLogin = (a: VaultItem, b: VaultItem) => a.kind === b.kind && a.username.toLowerCase() === b.username.toLowerCase() && a.password === b.password && (hostOf(a.url) === hostOf(b.url)) && (a.kind !== 'note' || a.notes === b.notes)
export const toCsv = (items: VaultItem[]): string => [['name', 'url', 'username', 'password', 'note', 'totp'], ...items.map((x) => [x.title, x.url, x.username, x.password, [x.notes, x.card && `Card ${x.card.number}, ${x.card.holder}, ${x.card.expiry}, ${x.card.code}`].filter(Boolean).join('\n'), x.totp])]
  .map((r) => r.map((c) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\r\n')
