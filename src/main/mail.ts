import { ImapFlow, type FetchMessageObject, type SearchObject } from 'imapflow'
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser'
import { createTransport } from 'nodemailer'
import MailComposer from 'nodemailer/lib/mail-composer'
import type { MailAccount, MailAddress, MailDraft, MailFolder, MailMessage, MailSummary } from '@shared/types'
import { all, get, run, type Row } from './db'
import { emit } from './events'
import { saveFileAs } from './files'
import { getSecret, setSecret } from './secrets'

// Email over IMAP and SMTP, straight from this PC to the mail provider. Mail stays on the
// provider's server; nothing is stored here but the account and its encrypted password.

const toAccount = (r: Row): MailAccount => ({ id: r.id, email: r.email, name: r.name, imapHost: r.imap_host, imapPort: r.imap_port, smtpHost: r.smtp_host, smtpPort: r.smtp_port })
export const getMailAccounts = (): MailAccount[] => all('SELECT * FROM mail_accounts ORDER BY id').map(toAccount)
const accountOf = (id: number): MailAccount => { const r = get('SELECT * FROM mail_accounts WHERE id = ?', id); if (!r) throw new Error('That account was removed.'); return toAccount(r) }

/** Only for tests, which talk to a pretend mail server without encryption. */
const plain = process.env.MARQUEE_PLAIN_MAIL === '1'

const connect = (account: Omit<MailAccount, 'id'>, pass: string) => new ImapFlow({
  host: account.imapHost, port: account.imapPort, secure: !plain && account.imapPort !== 143, ...(account.imapPort === 143 && !plain ? { doSTARTTLS: true } : {}),
  auth: { user: account.email, pass }, logger: false, clientInfo: { name: 'Marquee' }, connectionTimeout: 20_000
})
const mailer = (account: Omit<MailAccount, 'id'>, pass: string) => createTransport({
  host: account.smtpHost, port: account.smtpPort, secure: !plain && account.smtpPort === 465, requireTLS: !plain && account.smtpPort !== 465, ignoreTLS: plain,
  auth: { user: account.email, pass }, connectionTimeout: 20_000
})

function friendly(error: any, account: { imapHost: string }): Error {
  const text = `${error?.responseText ?? ''} ${error?.message ?? error}`
  if (error?.authenticationFailed || error?.code === 'EAUTH' || /auth|credential|login failed|password/i.test(text)) {
    return new Error(/gmail|yahoo|icloud|me\.com|aol/.test(account.imapHost) ? 'Sign-in was refused. This provider needs an app password, not your normal one.' : 'Sign-in was refused. Check the address and password.')
  }
  if (/ENOTFOUND|EAI_AGAIN/.test(text) || error?.code === 'ENOTFOUND') return new Error('The mail server wasn’t found. Check its name and your internet connection.')
  if (/timeout|ETIMEDOUT|ECONNREFUSED|ECONNRESET|not available|closed/i.test(text)) return new Error('The mail server didn’t answer. Try again.')
  return new Error(error?.responseText || error?.message || 'The mail server refused that.')
}

export async function addMailAccount(account: Omit<MailAccount, 'id'>, password: string): Promise<number> {
  const pass = /gmail/.test(account.imapHost) ? password.replace(/\s/g, '') : password
  const client = connect(account, pass)
  client.on('error', () => {})
  try {
    await client.connect()
    await client.logout()
    await mailer(account, pass).verify()
  } catch (error) { client.close(); throw friendly(error, account) }
  run('DELETE FROM mail_accounts WHERE email = ?', account.email)
  const { id } = run('INSERT INTO mail_accounts (email, name, imap_host, imap_port, smtp_host, smtp_port) VALUES (?, ?, ?, ?, ?, ?)', account.email, account.name, account.imapHost, account.imapPort, account.smtpHost, account.smtpPort)
  setSecret(`mail-${id}`, pass)
  return id
}

export async function removeMailAccount(id: number): Promise<void> {
  const open = clients.get(id)
  clients.delete(id)
  void open?.then((c) => c.logout()).catch(() => {})
  setSecret(`mail-${id}`, null)
  run('DELETE FROM mail_accounts WHERE id = ?', id)
}

// ---------------------------------------------------------------- connections

const clients = new Map<number, Promise<ImapFlow>>()

function clientOf(id: number): Promise<ImapFlow> {
  const open = clients.get(id)
  if (open) return open
  const account = accountOf(id)
  const pass = getSecret(`mail-${id}`)
  if (!pass) return Promise.reject(new Error('Sign in to this account again. Its password isn’t saved on this PC.'))
  const client = connect(account, pass)
  const gone = () => { if (clients.get(id) === mine) clients.delete(id) }
  client.on('error', gone)
  client.on('close', gone)
  // The server tells us when mail arrives in the folder that's open.
  client.on('exists', (e) => { if (e.count > e.prevCount) emit('mail-new', { accountId: id, folder: e.path }) })
  const mine = client.connect().then(() => client, (error) => { gone(); throw friendly(error, account) })
  clients.set(id, mine)
  return mine
}

/** Runs with one folder open. A connection that dropped while idle is opened again once. */
async function inFolder<T>(id: number, folder: string | null, work: (client: ImapFlow) => Promise<T>): Promise<T> {
  for (let again = false; ; again = true) {
    const client = await clientOf(id)
    try {
      if (!folder) return await work(client)
      const lock = await client.getMailboxLock(folder)
      try { return await work(client) } finally { lock.release() }
    } catch (error) {
      if (!client.usable && !again) { clients.delete(id); continue }
      throw friendly(error, accountOf(id))
    }
  }
}

const USES: Record<string, MailFolder['use']> = { '\\Inbox': 'inbox', '\\Sent': 'sent', '\\Drafts': 'drafts', '\\Archive': 'archive', '\\All': 'archive', '\\Junk': 'junk', '\\Trash': 'trash' }
const ORDER: MailFolder['use'][] = ['inbox', 'sent', 'drafts', 'archive', 'junk', 'trash']

export const getMailFolders = (id: number): Promise<MailFolder[]> => inFolder(id, null, async (client) => {
  const list = await client.list({ statusQuery: { unseen: true } })
  return list.filter((f) => !f.flags?.has('\\Noselect') && !f.flags?.has('\\NonExistent')).map((f): MailFolder => ({
    path: f.path, name: f.path.toUpperCase() === 'INBOX' ? 'Inbox' : f.name, use: f.path.toUpperCase() === 'INBOX' ? 'inbox' : USES[f.specialUse ?? ''] ?? null, unread: f.status?.unseen ?? 0
  })).sort((a, b) => (a.use ? ORDER.indexOf(a.use) : 9) - (b.use ? ORDER.indexOf(b.use) : 9) || a.name.localeCompare(b.name))
})

const person = (a?: { name?: string; address?: string }): MailAddress => ({ name: a?.name || a?.address || 'Unknown', email: a?.address ?? '' })
const hasFile = (part: any): boolean => !!part && (part.disposition === 'attachment' || (part.childNodes ?? []).some(hasFile))
const summary = (m: FetchMessageObject): MailSummary => ({
  uid: m.uid, from: person(m.envelope?.from?.[0]), to: (m.envelope?.to ?? []).map(person), subject: m.envelope?.subject || '(No subject)',
  date: new Date(m.envelope?.date ?? m.internalDate ?? 0).getTime(), seen: !!m.flags?.has('\\Seen'), flagged: !!m.flags?.has('\\Flagged'), attachment: hasFile(m.bodyStructure)
})

const PAGE = 50
/** Newest first. `before` is the lowest uid already shown, or 0. */
export const getMail = (id: number, folder: string, before: number, search: string): Promise<{ messages: MailSummary[]; more: boolean }> => inFolder(id, folder, async (client) => {
  const text = search.trim()
  const query: SearchObject = !text ? { all: true } : client.capabilities.has('X-GM-EXT-1') ? { gmraw: text } : { or: [{ from: text }, { to: text }, { subject: text }, { body: text }] }
  const found = ((await client.search(query, { uid: true })) || []).filter((uid) => !before || uid < before).sort((a, b) => b - a)
  const want = found.slice(0, PAGE)
  if (!want.length) return { messages: [], more: false }
  const rows = await client.fetchAll(want.join(','), { uid: true, envelope: true, flags: true, bodyStructure: true, internalDate: true }, { uid: true })
  return { messages: rows.map(summary).sort((a, b) => b.uid - a.uid), more: found.length > PAGE }
})

const opened = new Map<string, ParsedMail>()
async function parsed(id: number, folder: string, uid: number): Promise<ParsedMail> {
  const key = `${id}/${folder}/${uid}`
  const had = opened.get(key)
  if (had) return had
  const mail = await inFolder(id, folder, async (client) => {
    const { content } = await client.download(String(uid), undefined, { uid: true })
    if (!content) throw new Error('That message is gone.')
    return simpleParser(content)
  })
  opened.set(key, mail)
  if (opened.size > 12) opened.delete(opened.keys().next().value!)
  return mail
}

const people = (a?: AddressObject | AddressObject[]): MailAddress[] => (Array.isArray(a) ? a : a ? [a] : []).flatMap((x) => x.value).map(person)

export async function getMailMessage(id: number, folder: string, uid: number): Promise<MailMessage> {
  const mail = await parsed(id, folder, uid)
  await flagMail(id, folder, [uid], 'seen', true).catch(() => {})
  // Pictures inside the message are already put into the HTML by the parser.
  const files = mail.attachments.map((a, index) => ({ index, name: a.filename || 'Attachment', bytes: a.size, inside: a.related && !!a.cid && typeof mail.html === 'string' }))
  return {
    uid, from: person(mail.from?.value[0]), to: people(mail.to), cc: people(mail.cc), subject: mail.subject || '(No subject)', date: (mail.date ?? new Date(0)).getTime(), seen: true, flagged: false, attachment: files.length > 0,
    html: mail.html || null, text: mail.text ?? '', messageId: mail.messageId ?? '', references: ([] as string[]).concat(mail.references ?? []),
    attachments: files.filter((f) => !f.inside).map(({ index, name, bytes }) => ({ index, name, bytes }))
  }
}

export async function saveMailAttachment(id: number, folder: string, uid: number, index: number): Promise<string | null> {
  const file = (await parsed(id, folder, uid)).attachments[index]
  if (!file) throw new Error('That attachment is gone.')
  return saveFileAs(file.filename || 'Attachment.bin', new Uint8Array(file.content))
}

export const flagMail = (id: number, folder: string, uids: number[], flag: 'seen' | 'flagged', on: boolean): Promise<void> => inFolder(id, folder, async (client) => {
  await client[on ? 'messageFlagsAdd' : 'messageFlagsRemove'](uids.join(','), [flag === 'seen' ? '\\Seen' : '\\Flagged'], { uid: true })
})

/** Moving a message that's already in the trash to the trash deletes it for good. */
export const moveMail = (id: number, folder: string, uids: number[], to: string): Promise<void> => inFolder(id, folder, async (client) => {
  if (folder === to) await client.messageDelete(uids.join(','), { uid: true })
  else await client.messageMove(uids.join(','), to, { uid: true })
})

export async function sendMail(id: number, draft: MailDraft): Promise<void> {
  const account = accountOf(id)
  const pass = getSecret(`mail-${id}`)
  if (!pass) throw new Error('Sign in to this account again.')
  const mail = {
    from: { name: account.name, address: account.email }, to: draft.to, cc: draft.cc, bcc: draft.bcc, subject: draft.subject, html: draft.html, text: draft.text,
    ...(draft.inReplyTo ? { inReplyTo: draft.inReplyTo, references: [...draft.references, draft.inReplyTo] } : {}),
    attachments: draft.attachments.map((a) => ({ filename: a.name, content: Buffer.from(a.data) }))
  }
  const raw = await new MailComposer(mail).compile().build()
  try {
    const { rejected } = await mailer(account, pass).sendMail({ envelope: { from: account.email, to: [draft.to, draft.cc, draft.bcc].filter(Boolean).join(',') }, raw })
    if (rejected?.length) throw new Error(`The server refused ${rejected.join(', ')}.`)
  } catch (error) { throw friendly(error, account) }
  // Gmail files sent mail by itself. Everyone else expects the mail program to do it.
  if (/gmail|google/.test(account.imapHost)) return
  try {
    const sent = (await getMailFolders(id)).find((f) => f.use === 'sent')
    if (sent) await inFolder(id, null, (client) => client.append(sent.path, raw, ['\\Seen']))
  } catch { /* It was sent; only the copy is missing. */ }
}

export function closeMail(): void {
  for (const open of clients.values()) void open.then((c) => c.close()).catch(() => {})
  clients.clear()
}
