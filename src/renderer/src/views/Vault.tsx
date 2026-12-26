import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Copy, CreditCard, Dices, ExternalLink, Eye, EyeOff, FileDown, FileUp, KeyRound, Lock, Plus, ShieldCheck, Star, StickyNote, Trash2 } from 'lucide-react'
import type { VaultItem, VaultKind } from '@shared/types'
import { blankItem, fromCsv, hostOf, makePassword, readTotp, sameLogin, strength, toCsv, totpCode, type Recipe } from '@shared/vault'
import { api } from '../api'
import { Button, Empty, FormModal, IconButton, Page, Range, SearchBox, TextInput } from '../components/ui'
import { count } from '../format'
import { parseCsv } from '../sheets/files'
import { fail, notify } from '../state/data'

const IDLE = 10 * 60_000
const ICONS = { login: KeyRound, card: CreditCard, note: StickyNote }
const copy = (text: string, what: string) => api.copySecret(text).then(() => notify(`${what} copied. It clears in 30 seconds.`), fail)

export function VaultView() {
  const [state, setState] = useState<'none' | 'locked' | 'open' | null>(null)
  const [items, setItems] = useState<VaultItem[]>([])
  const load = useCallback(async () => {
    const now = await api.getVaultState()
    if (now === 'open') setItems(await api.readVault())
    setState(now)
  }, [])
  useEffect(() => { load().catch(fail); return window.marquee.on('vault-locked', () => { setItems([]); setState((s) => (s === 'open' ? 'locked' : s)) }) }, [load])
  // Locks itself after ten minutes without a click or a key.
  useEffect(() => {
    if (state !== 'open') return
    let timer = setTimeout(() => void api.lockVault(), IDLE)
    const awake = () => { clearTimeout(timer); timer = setTimeout(() => void api.lockVault(), IDLE) }
    window.addEventListener('pointerdown', awake)
    window.addEventListener('keydown', awake)
    // Leaving the page doesn't lock it, but the clock keeps running.
    return () => { window.removeEventListener('pointerdown', awake); window.removeEventListener('keydown', awake) }
  }, [state])
  if (!state) return null
  if (state !== 'open') return <Gate fresh={state === 'none'} onOpen={load} />
  const save = (next: VaultItem[]) => { setItems(next); return api.saveVault(next).catch(fail) }
  return <Open items={items} save={save} />
}

function Gate({ fresh, onOpen }: { fresh: boolean; onOpen: () => Promise<void> }) {
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [erasing, setErasing] = useState(false)
  const submit = async () => {
    if (fresh && password.length < 8) return setError('Use at least 8 characters.')
    if (fresh && password !== again) return setError('The two passwords don’t match.')
    setBusy(true)
    setError('')
    try { await (fresh ? api.createVault(password) : api.openVault(password)); await onOpen() } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Page title="Passwords">
      <form className="mx-auto mt-10 flex w-full max-w-sm flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <Lock size={30} className="text-bulb" aria-hidden />
        <h2 className="display text-xl">{fresh ? 'Make a master password' : 'The vault is locked'}</h2>
        {fresh && <p className="leading-relaxed text-dim">It’s the one password you have to remember. Everything in the vault is scrambled with it on this PC. If you forget it, nobody can get your passwords back, including Marquee.</p>}
        <TextInput autoFocus type="password" aria-label="Master password" placeholder="Master password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {fresh && <><TextInput type="password" aria-label="Master password again" placeholder="Type it again" value={again} onChange={(e) => setAgain(e.target.value)} />{password && <Meter value={strength(password)} />}</>}
        {error && <p role="alert" className="text-bad">{error}</p>}
        <Button type="submit" tone="bulb" big disabled={busy || !password}>{busy ? 'One moment…' : fresh ? 'Create vault' : 'Unlock'}</Button>
        {!fresh && <button type="button" onClick={() => setErasing(true)} className="self-start text-dim hover:text-text hover:underline">I forgot it</button>}
      </form>
      {erasing && <FormModal title="Erase the vault?" action="Erase everything" danger onClose={() => setErasing(false)} onSubmit={() => { setErasing(false); api.eraseVault().then(onOpen).catch(fail) }}><p className="leading-relaxed text-dim">There’s no way to open a vault without its master password. Erasing it deletes every saved password so you can start again.</p></FormModal>}
    </Page>
  )
}

const Meter = ({ value }: { value: 0 | 1 | 2 }) => <span className={`text-sm ${value === 0 ? 'text-bad' : 'text-dim'}`}>{['Weak: easy to guess', 'Okay: longer is better', 'Strong'][value]}</span>

function Open({ items, save }: { items: VaultItem[]; save: (items: VaultItem[]) => Promise<void> }) {
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<string | null>(null)
  const [draft, setDraft] = useState<VaultItem | null>(null)
  const [checking, setChecking] = useState(false)
  const [changing, setChanging] = useState(false)
  const [exporting, setExporting] = useState(false)
  const words = query.toLowerCase()
  const shown = items.filter((i) => !words || `${i.title} ${i.username} ${i.url} ${i.notes}`.toLowerCase().includes(words)).sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.title.localeCompare(b.title))
  const item = items.find((i) => i.id === chosen) ?? null
  const bring = async () => {
    try {
      const [file] = await api.pickFiles('Choose the passwords you exported', ['csv'], false)
      if (!file) return
      const found = fromCsv(parseCsv(new TextDecoder().decode(file.data)))
      if (!found.length) return notify('No passwords were found in that file. Export it as a CSV.', true)
      const fresh = found.filter((f, n) => !items.some((i) => sameLogin(i, f)) && found.findIndex((g) => sameLogin(g, f)) === n)
      await save([...items, ...fresh])
      notify(`Added ${count(fresh.length, 'item')}. Delete the CSV file now, because anyone can read it.`)
    } catch (e) { fail(e) }
  }
  const put = (next: VaultItem) => {
    const before = items.find((i) => i.id === next.id)
    if (before && before.password && before.password !== next.password) next = { ...next, history: [{ password: before.password, at: Date.now() }, ...before.history].slice(0, 10) }
    next = { ...next, title: next.title.trim() || hostOf(next.url) || 'Untitled', updatedAt: Date.now() }
    void save(before ? items.map((i) => (i.id === next.id ? next : i)) : [...items, next])
    setChosen(next.id)
    setDraft(null)
  }
  return (
    <Page title="Passwords" actions={<><Button icon={ShieldCheck} disabled={!items.length} onClick={() => setChecking(true)}>Check-up</Button><Button icon={FileUp} onClick={bring}>Import</Button><IconButton icon={FileDown} label="Export" disabled={!items.length} onClick={() => setExporting(true)} /><Button icon={KeyRound} onClick={() => setChanging(true)}>Master password</Button><Button icon={Lock} onClick={() => api.lockVault().catch(fail)}>Lock</Button></>}>
      <div className="flex flex-wrap gap-2"><SearchBox className="w-72" value={query} onChange={setQuery} placeholder="Search passwords" />{(['login', 'card', 'note'] as VaultKind[]).map((k) => <Button key={k} icon={Plus} tone={k === 'login' ? 'bulb' : 'plain'} onClick={() => setDraft(blankItem(k))}>{{ login: 'Password', card: 'Card', note: 'Secure note' }[k]}</Button>)}</div>
      {!items.length ? <Empty icon={KeyRound} title="Nothing saved yet" actions={<Button icon={FileUp} onClick={bring}>Import from a browser</Button>}>To bring passwords from Chrome or Edge, open their password settings, choose Export, and import that CSV file here.</Empty> : (
        <div className="grid min-h-0 grid-cols-[minmax(240px,340px)_1fr] items-start gap-8">
          <ul>{shown.map((i) => { const Icon = ICONS[i.kind]; return (
            <li key={i.id}><button type="button" aria-pressed={i.id === chosen} onClick={() => setChosen(i.id)} className={`flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left ${i.id === chosen ? 'bg-raised' : 'hover:bg-card'}`}>
              <Icon size={18} className="shrink-0 text-dim" aria-hidden /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{i.title}</span><span className="block truncate text-xs text-dim">{i.kind === 'card' ? `•••• ${i.card?.number.slice(-4) ?? ''}` : i.username || hostOf(i.url) || 'Note'}</span></span>{i.favorite && <Star size={14} className="text-bulb" fill="currentColor" aria-label="Favorite" />}
            </button></li>) })}{!shown.length && <li className="px-3 py-2 text-dim">Nothing matches.</li>}</ul>
          {item ? <Detail key={item.id} item={item} onEdit={() => setDraft(item)} onStar={() => void save(items.map((i) => (i.id === item.id ? { ...i, favorite: !i.favorite } : i)))} onDelete={() => { void save(items.filter((i) => i.id !== item.id)); setChosen(null) }} /> : <p className="pt-3 text-dim">Choose one to see it.</p>}
        </div>
      )}
      {draft && <Editor start={draft} onClose={() => setDraft(null)} onSave={put} />}
      {checking && <CheckUp items={items} onClose={() => setChecking(false)} onOpen={(id) => { setChosen(id); setChecking(false) }} />}
      {changing && <Change onClose={() => setChanging(false)} />}
      {exporting && <FormModal title="Export your passwords?" action="Export" onClose={() => setExporting(false)} onSubmit={() => { setExporting(false); api.saveFileAs('Passwords.csv', new TextEncoder().encode(toCsv(items))).then((n) => n && notify(`Saved ${n}`), fail) }}><p className="leading-relaxed text-dim">The file isn’t protected. Anyone who opens it can read every password, so delete it when you’re done.</p></FormModal>}
    </Page>
  )
}

const Row = ({ label, children, actions }: { label: string; children: ReactNode; actions?: ReactNode }) => (
  <div className="flex min-h-13 items-center gap-2 border-b border-line py-1.5"><div className="min-w-0 flex-1"><div className="text-xs text-dim">{label}</div><div className="break-words selectable">{children}</div></div>{actions}</div>
)

function Secret({ label, value }: { label: string; value: string }) {
  const [seen, setSeen] = useState(false)
  return <Row label={label} actions={<><IconButton icon={seen ? EyeOff : Eye} label={seen ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`} onClick={() => setSeen(!seen)} /><IconButton icon={Copy} label={`Copy ${label.toLowerCase()}`} onClick={() => copy(value, label)} /></>}><span className={seen ? 'font-mono' : ''}>{seen ? value : '••••••••••'}</span></Row>
}

function Code({ totp }: { totp: string }) {
  const [now, setNow] = useState<{ code: string; left: number } | null>(null)
  useEffect(() => { const tick = () => void totpCode(totp).then(setNow); tick(); const t = setInterval(tick, 1000); return () => clearInterval(t) }, [totp])
  if (!now) return null
  return <Row label={`Sign-in code, ${now.left}s left`} actions={<IconButton icon={Copy} label="Copy sign-in code" onClick={() => copy(now.code, 'Code')} />}><span className="font-mono text-lg tabular-nums">{now.code.slice(0, 3)} {now.code.slice(3)}</span></Row>
}

function Detail({ item, onEdit, onStar, onDelete }: { item: VaultItem; onEdit: () => void; onStar: () => void; onDelete: () => void }) {
  const [deleting, setDeleting] = useState(false)
  const link = item.url && (/^https?:/i.test(item.url) ? item.url : /^[a-z]+:/i.test(item.url) ? '' : `https://${item.url}`)
  return (
    <section className="flex flex-col">
      <header className="flex items-center gap-1 pb-2"><h2 className="display min-w-0 flex-1 truncate text-xl">{item.title}</h2><IconButton icon={Star} label={item.favorite ? 'Remove from favorites' : 'Favorite'} active={item.favorite} filled={item.favorite} onClick={onStar} /><Button onClick={onEdit}>Edit</Button><IconButton icon={Trash2} label="Delete" onClick={() => setDeleting(true)} /></header>
      {item.username && <Row label="Username" actions={<IconButton icon={Copy} label="Copy username" onClick={() => copy(item.username, 'Username')} />}>{item.username}</Row>}
      {item.password && <Secret label="Password" value={item.password} />}
      {item.totp && <Code totp={item.totp} />}
      {item.card && <><Secret label="Card number" value={item.card.number} /><Row label="Name on card">{item.card.holder}</Row><Row label="Expires">{item.card.expiry}</Row><Secret label="Security code" value={item.card.code} /></>}
      {item.url && <Row label="Website" actions={link && <a href={link} target="_blank" rel="noreferrer" aria-label="Open website" title="Open website" className="inline-flex size-9 items-center justify-center text-dim hover:text-text"><ExternalLink size={18} /></a>}>{item.url}</Row>}
      {item.notes && <Row label="Notes"><span className="whitespace-pre-wrap">{item.notes}</span></Row>}
      {item.history.length > 0 && <details className="pt-3 text-dim"><summary className="cursor-pointer">Earlier passwords</summary>{item.history.map((h) => <Secret key={h.at} label={`Until ${new Date(h.at).toLocaleDateString()}`} value={h.password} />)}</details>}
      {deleting && <FormModal title={`Delete ${item.title}?`} action="Delete" danger onClose={() => setDeleting(false)} onSubmit={onDelete}><p className="text-dim">This can’t be undone.</p></FormModal>}
    </section>
  )
}

const area = 'min-h-20 rounded-md border border-line bg-bg p-3 outline-none focus:border-bulb'

function Editor({ start, onClose, onSave }: { start: VaultItem; onClose: () => void; onSave: (item: VaultItem) => void }) {
  const [item, setItem] = useState(start)
  const [recipe, setRecipe] = useState<Recipe>({ length: 18, upper: true, digits: true, symbols: true, words: false })
  const [making, setMaking] = useState(false)
  const set = (patch: Partial<VaultItem>) => setItem((i) => ({ ...i, ...patch }))
  const make = (r: Recipe) => { setRecipe(r); set({ password: makePassword(r) }) }
  const field = (label: string, value: string, change: (v: string) => void, extra: object = {}) => <label className="flex flex-col gap-1 text-dim">{label}<TextInput className="w-full text-text" value={value} onChange={(e) => change(e.target.value)} {...extra} /></label>
  const card = item.card
  const badCode = item.totp.trim() && !readTotp(item.totp)
  return (
    <FormModal title={start.title || { login: 'New password', card: 'New card', note: 'New secure note' }[item.kind]} action="Save" onClose={onClose} onSubmit={() => !badCode && onSave(item)}>
      {field('Name', item.title, (title) => set({ title }), { autoFocus: true })}
      {item.kind === 'login' && <>
        {field('Website', item.url, (url) => set({ url }))}
        {field('Username or email', item.username, (username) => set({ username }))}
        <div className="flex items-end gap-2"><div className="flex-1">{field('Password', item.password, (password) => set({ password }), { className: 'w-full font-mono text-text', spellCheck: false })}</div><Button icon={Dices} onClick={() => { setMaking(true); make(recipe) }}>Generate</Button></div>
        {item.password && <Meter value={strength(item.password)} />}
        {making && <div className="flex flex-col gap-2 rounded-md bg-raised p-3 text-dim">
          <label className="flex items-center gap-3">Length {recipe.length}<Range label="Length" step={1} value={recipe.length} max={48} onChange={(n) => make({ ...recipe, length: Math.max(10, n) })} className="flex-1" /></label>
          <div className="flex flex-wrap gap-x-4 gap-y-1">{([['upper', 'Capitals'], ['digits', 'Numbers'], ['symbols', 'Symbols'], ['words', 'Easy to say']] as const).map(([k, n]) => <label key={k} className="flex items-center gap-1.5"><input type="checkbox" className="accent-bulb" checked={recipe[k]} onChange={(e) => make({ ...recipe, [k]: e.target.checked })} />{n}</label>)}</div>
        </div>}
        {field('Sign-in code secret (optional)', item.totp, (totp) => set({ totp }), { placeholder: 'The key shown under “can’t scan the QR code?”', spellCheck: false })}
        {badCode && <p role="alert" className="text-bad">That isn’t a sign-in code secret.</p>}
      </>}
      {card && <>
        {field('Card number', card.number, (number) => set({ card: { ...card, number } }), { inputMode: 'numeric' })}
        {field('Name on card', card.holder, (holder) => set({ card: { ...card, holder } }))}
        <div className="grid grid-cols-2 gap-3">{field('Expires', card.expiry, (expiry) => set({ card: { ...card, expiry } }), { placeholder: 'MM/YY' })}{field('Security code', card.code, (code) => set({ card: { ...card, code } }))}</div>
      </>}
      <label className="flex flex-col gap-1 text-dim">Notes<textarea className={`${area} text-text`} value={item.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
    </FormModal>
  )
}

function CheckUp({ items, onClose, onOpen }: { items: VaultItem[]; onClose: () => void; onOpen: (id: string) => void }) {
  const [leaks, setLeaks] = useState<Map<string, number> | null>(null)
  const [busy, setBusy] = useState(false)
  const logins = useMemo(() => items.filter((i) => i.password), [items])
  const reused = logins.filter((i) => logins.some((o) => o !== i && o.password === i.password))
  const weak = logins.filter((i) => strength(i.password) === 0)
  const leaked = leaks ? logins.filter((i) => leaks.get(i.id)) : []
  const look = async () => {
    setBusy(true)
    try { const counts = await api.countLeaks(logins.map((i) => i.password)); setLeaks(new Map(logins.map((l, n) => [l.id, counts[n]]))) } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const list = (title: string, found: VaultItem[], note: string) => found.length > 0 && <div><h3 className="font-bold">{title} ({found.length})</h3><p className="text-dim">{note}</p><ul className="pt-1">{found.map((i) => <li key={i.id}><button type="button" onClick={() => onOpen(i.id)} className="py-1 text-bulb hover:underline">{i.title}</button></li>)}</ul></div>
  return (
    <FormModal title="Password check-up" action="Done" onClose={onClose} onSubmit={onClose}>
      <div className="flex max-h-[55vh] flex-col gap-4 overflow-y-auto">
        {list('Leaked', leaked, 'These are on lists that thieves use. Change them first.')}{list('Used more than once', reused, 'If one site is broken into, the others are open too.')}{list('Weak', weak, 'Easy for a computer to guess.')}
        {!reused.length && !weak.length && !leaked.length && <p>Every password is strong and used once.</p>}
        {leaks && !leaked.length && <p className="text-dim">None of them are on known leak lists.</p>}
        {!leaks && <div className="flex flex-col items-start gap-2 border-t border-line pt-4"><Button disabled={busy} onClick={look}>{busy ? 'Checking…' : 'Check for leaks online'}</Button><p className="text-dim">Uses Have I Been Pwned. Your passwords aren’t sent, only the first 5 characters of a scrambled version.</p></div>}
      </div>
    </FormModal>
  )
}

function Change({ onClose }: { onClose: () => void }) {
  const [[before, after, again], set] = useState<string[]>(['', '', ''])
  const [error, setError] = useState('')
  const box = (label: string, n: number) => <TextInput type="password" aria-label={label} placeholder={label} value={[before, after, again][n]} onChange={(e) => set((v) => v.map((x, i) => (i === n ? e.target.value : x)))} />
  return (
    <FormModal title="Change the master password" action="Change" onClose={onClose} onSubmit={() => { if (after !== again) return setError('The two new passwords don’t match.'); api.changeVaultPassword(before, after).then(() => { notify('Master password changed'); onClose() }, (e) => setError((e as Error).message)) }}>
      {box('Current master password', 0)}{box('New master password', 1)}{box('New master password again', 2)}{error && <p role="alert" className="text-bad">{error}</p>}
    </FormModal>
  )
}
