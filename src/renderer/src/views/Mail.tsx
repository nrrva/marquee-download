import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import { StarterKit } from '@tiptap/starter-kit'
import { Archive, Bold, Inbox, Italic, List, ListOrdered, Mail, MailOpen, Paperclip, PenLine, Plus, RefreshCw, Reply, ReplyAll, Send, Settings2, Star, Trash2, X, Forward, FileText, Folder, OctagonAlert, type LucideIcon } from 'lucide-react'
import type { MailAccount, MailAddress, MailDraft, MailFolder, MailMessage, MailSummary } from '@shared/types'
import { api } from '../api'
import { Button, Empty, FormModal, IconButton, Modal, Page, SearchBox, TextInput } from '../components/ui'
import { fail, notify } from '../state/data'

const PROVIDERS: { name: string; match: RegExp; imap: string; smtp: string; smtpPort: number; help?: string; steps?: string }[] = [
  { name: 'Gmail', match: /@(gmail|googlemail)\.com$/i, imap: 'imap.gmail.com', smtp: 'smtp.gmail.com', smtpPort: 465, help: 'https://myaccount.google.com/apppasswords', steps: 'Gmail needs an app password: a 16-letter password just for Marquee. Google asks you to turn on 2-Step Verification first.' },
  { name: 'Yahoo', match: /@(yahoo|ymail|rocketmail)\./i, imap: 'imap.mail.yahoo.com', smtp: 'smtp.mail.yahoo.com', smtpPort: 465, help: 'https://login.yahoo.com/account/security', steps: 'Yahoo needs an app password. Choose “Generate app password” on this page.' },
  { name: 'iCloud', match: /@(icloud|me|mac)\.com$/i, imap: 'imap.mail.me.com', smtp: 'smtp.mail.me.com', smtpPort: 587, help: 'https://account.apple.com', steps: 'iCloud needs an app-specific password. Find it under Sign-In and Security.' },
  { name: 'AOL', match: /@aol\.com$/i, imap: 'imap.aol.com', smtp: 'smtp.aol.com', smtpPort: 465, help: 'https://login.aol.com/account/security', steps: 'AOL needs an app password. Choose “Generate app password” on this page.' },
  { name: 'Fastmail', match: /@fastmail\./i, imap: 'imap.fastmail.com', smtp: 'smtp.fastmail.com', smtpPort: 465, help: 'https://app.fastmail.com/settings/security', steps: 'Fastmail needs an app password.' },
  { name: 'GMX', match: /@gmx\./i, imap: 'imap.gmx.com', smtp: 'mail.gmx.com', smtpPort: 587 }
]
const MICROSOFT = /@(outlook|hotmail|live|msn)\./i
const ICONS: Record<string, LucideIcon> = { inbox: Inbox, sent: Send, drafts: FileText, archive: Archive, junk: OctagonAlert, trash: Trash2 }

const when = (at: number) => {
  const d = new Date(at)
  const now = new Date()
  return d.toDateString() === now.toDateString() ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })
}
const line = (a: MailAddress) => (a.name && a.name !== a.email ? `"${a.name.replace(/["\\]/g, '')}" <${a.email}>` : a.email)
const size = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`)

export default function MailView() {
  const [accounts, setAccounts] = useState<MailAccount[] | null>(null)
  const [account, setAccount] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const load = useCallback(async (pick?: number) => {
    const list = await api.getMailAccounts()
    setAccounts(list)
    setAccount((now) => pick ?? (list.some((a) => a.id === now) ? now : list[0]?.id ?? null))
  }, [])
  useEffect(() => { load().catch(fail) }, [load])
  if (!accounts) return null
  const here = accounts.find((a) => a.id === account)
  return (
    <>
      {here ? <Box key={here.id} account={here} accounts={accounts} onAccount={setAccount} onAdd={() => setAdding(true)} onRemoved={() => void load()} />
        : <Page title="Email"><Empty icon={Mail} title="All your email in one place" actions={<Button tone="bulb" icon={Plus} onClick={() => setAdding(true)}>Add an account</Button>}>Works with Gmail, Yahoo, iCloud and most others. Marquee talks straight to your email provider, and nobody else sees it.</Empty></Page>}
      {adding && <AddAccount onClose={() => setAdding(false)} onAdded={(id) => { setAdding(false); void load(id) }} />}
    </>
  )
}

function AddAccount({ onClose, onAdded }: { onClose: () => void; onAdded: (id: number) => void }) {
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [servers, setServers] = useState({ imap: '', imapPort: '993', smtp: '', smtpPort: '465' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const provider = PROVIDERS.find((p) => p.match.test(email.trim()))
  const microsoft = MICROSOFT.test(email)
  const domain = email.trim().split('@')[1] ?? ''
  const own = !provider && /\.\w{2,}$/.test(domain) && !microsoft
  const add = async () => {
    if (microsoft) return
    setBusy(true)
    setError('')
    try {
      onAdded(await api.addMailAccount({
        email: email.trim(), name: name.trim() || email.trim().split('@')[0], imapHost: provider?.imap ?? (servers.imap.trim() || `imap.${domain}`), imapPort: provider ? 993 : Number(servers.imapPort) || 993,
        smtpHost: provider?.smtp ?? (servers.smtp.trim() || `smtp.${domain}`), smtpPort: provider?.smtpPort ?? (Number(servers.smtpPort) || 465)
      }, password))
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <FormModal title="Add an email account" action={busy ? 'Signing in…' : 'Add account'} onClose={onClose} onSubmit={() => !busy && void add()}>
      <TextInput autoFocus type="email" required aria-label="Email address" placeholder="Email address" value={email} onChange={(e) => setEmail(e.target.value)} />
      {microsoft ? <p className="leading-relaxed text-dim">Outlook, Hotmail and Live accounts only allow mail apps that Microsoft has registered, so they can’t be added here. Every other provider works.</p> : <>
        <TextInput aria-label="Your name" placeholder="Your name, as others see it" value={name} onChange={(e) => setName(e.target.value)} />
        {provider?.steps && <p className="leading-relaxed text-dim">{provider.steps} <a href={provider.help} target="_blank" rel="noreferrer" className="text-bulb hover:underline">Make one now</a></p>}
        <TextInput type="password" required aria-label="Password" placeholder={provider?.steps ? 'App password' : 'Password'} value={password} onChange={(e) => setPassword(e.target.value)} />
        {own && <div className="grid grid-cols-[1fr_90px] gap-2">
          <TextInput aria-label="Incoming mail server" placeholder={`imap.${domain}`} value={servers.imap} onChange={(e) => setServers({ ...servers, imap: e.target.value })} /><TextInput aria-label="Incoming port" value={servers.imapPort} onChange={(e) => setServers({ ...servers, imapPort: e.target.value })} />
          <TextInput aria-label="Outgoing mail server" placeholder={`smtp.${domain}`} value={servers.smtp} onChange={(e) => setServers({ ...servers, smtp: e.target.value })} /><TextInput aria-label="Outgoing port" value={servers.smtpPort} onChange={(e) => setServers({ ...servers, smtpPort: e.target.value })} />
          <p className="col-span-2 text-xs text-dim">Your provider lists these as IMAP and SMTP.</p>
        </div>}
        {error && <p role="alert" className="text-bad">{error}</p>}
      </>}
    </FormModal>
  )
}

function Box({ account, accounts, onAccount, onAdd, onRemoved }: { account: MailAccount; accounts: MailAccount[]; onAccount: (id: number) => void; onAdd: () => void; onRemoved: () => void }) {
  const [folders, setFolders] = useState<MailFolder[]>([])
  const [folder, setFolder] = useState('INBOX')
  const [list, setList] = useState<MailSummary[] | null>(null)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<MailMessage | null>(null)
  const [uid, setUid] = useState<number | null>(null)
  const [draft, setDraft] = useState<Partial<MailDraft> | null>(null)
  const [removing, setRemoving] = useState(false)
  const turn = useRef(0)
  const id = account.id
  const here = folders.find((f) => f.path === folder)

  const refresh = useCallback(async (search: string) => {
    const mine = ++turn.current
    setBusy(true)
    try {
      const got = await api.getMail(id, folder, 0, search)
      if (mine !== turn.current) return
      setList(got.messages)
      setMore(got.more)
      setFolders(await api.getMailFolders(id))
    } catch (e) { if (mine === turn.current) { fail(e); setList((l) => l ?? []) } } finally { if (mine === turn.current) setBusy(false) }
  }, [id, folder])
  useEffect(() => { setList(null); setOpen(null); setUid(null); setQuery(''); void refresh('') }, [refresh])
  useEffect(() => window.marquee.on('mail-new', (e) => { if (e.accountId === id && e.folder === folder && !query) void refresh('') }), [id, folder, query, refresh])
  // Some servers don't say when mail arrives, so look every few minutes as well.
  useEffect(() => { const t = setInterval(() => !query && void refresh(''), 4 * 60_000); return () => clearInterval(t) }, [query, refresh])

  const show = async (m: MailSummary) => {
    setUid(m.uid)
    setOpen(null)
    try {
      const full = await api.getMailMessage(id, folder, m.uid)
      setUid((now) => { if (now === m.uid) setOpen({ ...full, flagged: m.flagged }); return now })
      setList((l) => l?.map((x) => (x.uid === m.uid ? { ...x, seen: true } : x)) ?? null)
      if (!m.seen) setFolders((f) => f.map((x) => (x.path === folder ? { ...x, unread: Math.max(0, x.unread - 1) } : x)))
    } catch (e) { fail(e) }
  }
  const next = async () => { setBusy(true); try { const got = await api.getMail(id, folder, list!.at(-1)!.uid, query); setList([...list!, ...got.messages]); setMore(got.more) } catch (e) { fail(e) } finally { setBusy(false) } }
  const move = (m: MailSummary, use: 'trash' | 'archive' | 'junk') => {
    const to = folders.find((f) => f.use === use)?.path
    if (!to) return notify(`This account has no ${use} folder.`, true)
    setList((l) => l?.filter((x) => x.uid !== m.uid) ?? null)
    if (uid === m.uid) { setOpen(null); setUid(null) }
    api.moveMail(id, folder, [m.uid], to).catch((e) => { fail(e); void refresh(query) })
  }
  const flag = (m: MailSummary, what: 'seen' | 'flagged', on: boolean) => {
    setList((l) => l?.map((x) => (x.uid === m.uid ? { ...x, [what]: on } : x)) ?? null)
    if (open?.uid === m.uid) setOpen({ ...open, [what]: on })
    api.flagMail(id, folder, [m.uid], what, on).catch(fail)
  }
  const answer = (m: MailMessage, all: boolean) => {
    const others = all ? [...m.to, ...m.cc].filter((a) => a.email.toLowerCase() !== account.email.toLowerCase() && a.email !== m.from.email) : []
    setDraft({ to: line(m.from), cc: others.map(line).join(', '), subject: /^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`, html: quote(m), inReplyTo: m.messageId || null, references: m.references })
  }
  const forward = (m: MailMessage) => setDraft({ subject: /^fwd?:/i.test(m.subject) ? m.subject : `Fwd: ${m.subject}`, html: quote(m) })

  return (
    <div className="flex h-full min-h-0 border-t border-line">
      <aside className="flex w-52 shrink-0 flex-col gap-1 overflow-y-auto border-r border-line p-3">
        <Button tone="bulb" icon={PenLine} className="mb-2" onClick={() => setDraft({})}>Write</Button>
        {folders.map((f) => { const Icon = ICONS[f.use ?? ''] ?? Folder; return (
          <button key={f.path} type="button" aria-current={f.path === folder || undefined} onClick={() => setFolder(f.path)} className={`flex h-8 items-center gap-2.5 rounded-md px-2.5 text-left ${f.path === folder ? 'bg-raised font-semibold' : 'text-dim hover:text-text'}`}><Icon size={16} className="shrink-0" aria-hidden /><span className="min-w-0 flex-1 truncate">{f.name}</span>{f.unread > 0 && f.use !== 'trash' && f.use !== 'junk' && <span className="text-xs text-bulb tabular-nums">{f.unread}</span>}</button>) })}
        <div className="mt-auto flex flex-col gap-1 pt-4">
          {accounts.length > 1 && <select aria-label="Account" value={id} onChange={(e) => onAccount(Number(e.target.value))} className="h-9 rounded-md bg-raised px-2">{accounts.map((a) => <option key={a.id} value={a.id}>{a.email}</option>)}</select>}
          <Button tone="ghost" icon={Plus} onClick={onAdd}>Add account</Button><Button tone="ghost" icon={Settings2} onClick={() => setRemoving(true)}>Remove account</Button>
        </div>
      </aside>
      <section className="flex w-90 shrink-0 flex-col border-r border-line" aria-label="Messages">
        <form className="flex gap-1 p-3" onSubmit={(e) => { e.preventDefault(); setList(null); void refresh(query) }}><SearchBox className="min-w-0 flex-1" value={query} onChange={(v) => { setQuery(v); if (!v) void refresh('') }} placeholder="Search mail" /><IconButton icon={RefreshCw} label="Check for mail" disabled={busy} onClick={() => void refresh(query)} className={busy ? 'animate-spin' : ''} /></form>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {!list ? <li className="p-4 text-dim">Loading…</li> : !list.length ? <li className="p-4 text-dim">{query ? 'Nothing matches.' : 'Nothing here.'}</li> : list.map((m) => (
            <li key={m.uid}><button type="button" aria-pressed={m.uid === uid} onClick={() => void show(m)} className={`flex w-full flex-col gap-0.5 border-b border-line px-4 py-2.5 text-left ${m.uid === uid ? 'bg-raised' : 'hover:bg-card'}`}>
              <span className="flex items-baseline gap-2"><span className={`min-w-0 flex-1 truncate ${m.seen ? 'text-dim' : 'font-bold'}`}>{here?.use === 'sent' ? `To ${m.to.map((a) => a.name).join(', ')}` : m.from.name}</span>{m.flagged && <Star size={12} className="self-center text-bulb" fill="currentColor" aria-label="Starred" />}{m.attachment && <Paperclip size={12} className="self-center text-dim" aria-label="Has an attachment" />}<span className="text-xs text-dim">{when(m.date)}</span></span>
              <span className={`truncate ${m.seen ? 'text-dim' : ''}`}>{!m.seen && <span className="mr-1.5 inline-block size-2 rounded-full bg-bulb" aria-label="Unread" />}{m.subject}</span>
            </button></li>))}
          {more && <li className="p-3"><Button className="w-full" disabled={busy} onClick={() => void next()}>Show older</Button></li>}
        </ul>
      </section>
      <section className="flex min-w-0 flex-1 flex-col" aria-label="Message">
        {!open ? <p className="m-auto text-dim">{uid ? 'Opening…' : 'Choose a message to read it.'}</p> : <>
          <header className="flex flex-col gap-2 border-b border-line px-6 py-4">
            <div className="flex items-start gap-3"><h2 className="min-w-0 flex-1 text-lg font-bold selectable">{open.subject}</h2>
              <div className="flex">
                <IconButton icon={Reply} label="Reply" onClick={() => answer(open, false)} /><IconButton icon={ReplyAll} label="Reply to all" onClick={() => answer(open, true)} /><IconButton icon={Forward} label="Forward" onClick={() => forward(open)} />
                <IconButton icon={Star} label={open.flagged ? 'Remove star' : 'Star'} active={open.flagged} filled={open.flagged} onClick={() => flag(open, 'flagged', !open.flagged)} /><IconButton icon={MailOpen} label="Mark as unread" onClick={() => { flag(open, 'seen', false); setOpen(null); setUid(null) }} />
                {here?.use !== 'archive' && <IconButton icon={Archive} label="Archive" onClick={() => move(open, 'archive')} />}<IconButton icon={Trash2} label={here?.use === 'trash' ? 'Delete for good' : 'Move to trash'} onClick={() => move(open, 'trash')} />
              </div></div>
            <p className="text-dim selectable"><b className="text-text">{open.from.name}</b> {open.from.email !== open.from.name && open.from.email}<br />To {open.to.map((a) => a.name).join(', ') || 'you'}{open.cc.length > 0 && `, cc ${open.cc.map((a) => a.name).join(', ')}`} · {new Date(open.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</p>
            {open.attachments.length > 0 && <div className="flex flex-wrap gap-2">{open.attachments.map((a) => <Button key={a.index} icon={Paperclip} onClick={() => api.saveMailAttachment(id, folder, open.uid, a.index).then((n) => n && notify(`Saved ${n}`), fail)}><span className="max-w-52 truncate">{a.name}</span><span className="font-normal text-dim">{size(a.bytes)}</span></Button>)}</div>}
          </header>
          <Body key={open.uid} message={open} />
        </>}
      </section>
      {draft && <Compose account={account} start={draft} onClose={() => setDraft(null)} />}
      {removing && <FormModal title={`Remove ${account.email}?`} action="Remove" danger onClose={() => setRemoving(false)} onSubmit={() => { setRemoving(false); api.removeMailAccount(id).then(onRemoved, fail) }}><p className="text-dim">Your email stays with your provider. Marquee just forgets the account and its password.</p></FormModal>}
    </div>
  )
}

/** Takes out anything that can run or load. The frame it's shown in blocks scripts as well. */
function tidy(html: string): HTMLElement {
  const body = new DOMParser().parseFromString(html, 'text/html')
  body.querySelectorAll('script, iframe, frame, object, embed, form, input, button, link, meta, base').forEach((n) => (n.tagName === 'FORM' ? n.replaceWith(...n.childNodes) : n.remove()))
  body.querySelectorAll('*').forEach((n) => { for (const a of [...n.attributes]) if (/^on/i.test(a.name) || (/^(href|src|action|formaction)$/i.test(a.name) && /^\s*(javascript|vbscript|data:text)/i.test(a.value))) n.removeAttribute(a.name) })
  return body.documentElement
}

function quote(m: MailMessage): string {
  const box = document.createElement('div')
  if (m.html) { const page = tidy(m.html); page.querySelectorAll('style, title, img').forEach((n) => n.remove()); box.textContent = '' ; box.append(...(page.querySelector('body')?.childNodes ?? [])) } else for (const l of m.text.split('\n')) { const p = document.createElement('p'); p.textContent = l; box.append(p) }
  const intro = document.createElement('p')
  intro.textContent = `On ${new Date(m.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}, ${m.from.name} wrote:`
  return `<p></p><p></p>${intro.outerHTML}<blockquote>${box.innerHTML}</blockquote>`
}

function Body({ message }: { message: MailMessage }) {
  const [pictures, setPictures] = useState(false)
  const remote = !!message.html && /(src|background)\s*=\s*["']?\s*https?:|url\(\s*["']?https?:/i.test(message.html)
  const page = useMemo(() => {
    let inner: string
    if (message.html) {
      const html = tidy(message.html)
      html.querySelectorAll('a').forEach((a) => { a.target = '_blank'; a.rel = 'noreferrer noopener'; a.title = a.href })
      inner = `${[...html.querySelectorAll('head style')].map((s) => s.outerHTML).join('')}${html.querySelector('body')?.innerHTML ?? ''}`
    } else {
      const pre = document.createElement('pre')
      pre.textContent = message.text
      inner = pre.outerHTML.replace(/https?:\/\/[^\s<>"]+/g, (u) => `<a href="${u}" target="_blank" rel="noreferrer noopener">${u}</a>`)
    }
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:${pictures ? ' https: http:' : ''}"><style>body{margin:20px 24px;font:15px/1.5 Archivo,Segoe UI,Arial,sans-serif;color:#1b1b1b;background:#fff;overflow-wrap:break-word}img{max-width:100%;height:auto}pre{white-space:pre-wrap;font:inherit;margin:0}blockquote{border-left:3px solid #ccc;margin:0;padding-left:1em;color:#555}</style></head><body>${inner}</body></html>`
  }, [message, pictures])
  return (
    <>
      {remote && !pictures && <div className="flex items-center gap-3 border-b border-line bg-card px-6 py-2 text-dim"><span className="flex-1">Pictures are hidden, because loading them tells the sender you opened this.</span><Button onClick={() => setPictures(true)}>Show pictures</Button></div>}
      <iframe title="Message text" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={page} className="min-h-0 flex-1 bg-white" />
    </>
  )
}

function Compose({ account, start, onClose }: { account: MailAccount; start: Partial<MailDraft>; onClose: () => void }) {
  const [to, setTo] = useState(start.to ?? '')
  const [cc, setCc] = useState(start.cc ?? '')
  const [bcc, setBcc] = useState('')
  const [copies, setCopies] = useState(!!start.cc)
  const [subject, setSubject] = useState(start.subject ?? '')
  const [files, setFiles] = useState(start.attachments ?? [])
  const [busy, setBusy] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const editor = useEditor({ extensions: [StarterKit.configure({ link: { openOnClick: false } })], content: start.html ?? '', autofocus: start.to ? 'start' : false, editorProps: { attributes: { class: 'paper min-h-full outline-none', 'aria-label': 'Message' } } })
  if (!editor) return null
  const total = files.reduce((n, f) => n + f.data.length, 0)
  const send = async () => {
    if (!to.trim() && !cc.trim() && !bcc.trim()) return notify('Add who it’s to.', true)
    if (total > 24e6) return notify('Attachments can’t be bigger than 24 MB together.', true)
    setBusy(true)
    try {
      await api.sendMail(account.id, { to, cc, bcc, subject, html: editor.getHTML(), text: editor.getText(), inReplyTo: start.inReplyTo ?? null, references: start.references ?? [], attachments: files })
      notify('Sent')
      onClose()
    } catch (e) { fail(e); setBusy(false) }
  }
  const field = (label: string, value: string, set: (v: string) => void) => <label className="flex h-10 items-center gap-3 border-b border-line text-dim"><span className="w-14">{label}</span><input value={value} onChange={(e) => set(e.target.value)} autoFocus={label === 'To' && !value} className="min-w-0 flex-1 bg-transparent text-text outline-none" /></label>
  const written = editor.getText().trim() !== '' || files.length > 0
  return (
    <Modal title="New message" onClose={() => (written && !busy ? setLeaving(true) : onClose())} className="w-[760px]">
      <form className="flex h-[78vh] flex-col px-6 py-5" onSubmit={(e) => { e.preventDefault(); void send() }}>
        <div className="relative">{field('To', to, setTo)}{!copies && <button type="button" onClick={() => setCopies(true)} className="absolute top-2.5 right-0 text-dim hover:text-text">Cc and Bcc</button>}</div>
        {copies && <>{field('Cc', cc, setCc)}{field('Bcc', bcc, setBcc)}</>}{field('Subject', subject, setSubject)}
        <div className="my-3 min-h-0 flex-1 overflow-y-auto rounded-md bg-white p-5 text-black" onClick={() => editor.commands.focus()}><EditorContent editor={editor} className="h-full" /></div>
        {files.length > 0 && <ul className="flex flex-wrap gap-2 pb-3">{files.map((f, n) => <li key={n} className="flex items-center gap-1 rounded-md bg-raised pl-3"><span className="max-w-52 truncate">{f.name}</span><span className="text-dim">{size(f.data.length)}</span><IconButton icon={X} size={14} label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, i) => i !== n))} /></li>)}</ul>}
        <div className="flex items-center gap-1">
          <IconButton icon={Bold} label="Bold" onClick={() => editor.chain().focus().toggleBold().run()} /><IconButton icon={Italic} label="Italic" onClick={() => editor.chain().focus().toggleItalic().run()} /><IconButton icon={List} label="List" onClick={() => editor.chain().focus().toggleBulletList().run()} /><IconButton icon={ListOrdered} label="Numbered list" onClick={() => editor.chain().focus().toggleOrderedList().run()} />
          <IconButton icon={Paperclip} label="Attach files" onClick={() => api.pickFiles('Attach files', [], true).then((f) => setFiles([...files, ...f]), fail)} />
          <span className="ml-auto pr-2 text-dim">From {account.email}</span><Button tone="ghost" onClick={() => (written ? setLeaving(true) : onClose())}>Cancel</Button><Button type="submit" tone="bulb" icon={Send} disabled={busy}>{busy ? 'Sending…' : 'Send'}</Button>
        </div>
      </form>
      {leaving && <FormModal title="Throw this message away?" action="Throw away" danger onClose={() => setLeaving(false)} onSubmit={onClose}><p className="text-dim">It hasn’t been sent, and it isn’t saved.</p></FormModal>}
    </Modal>
  )
}
