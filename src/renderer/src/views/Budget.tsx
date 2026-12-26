import { useEffect, useMemo, useState, type DragEvent } from 'react'
import { ChevronLeft, ChevronRight, FileUp, Pencil, Plus, Trash2, WalletCards } from 'lucide-react'
import type { MoneyAccount, MoneyCategory, MoneyEntry } from '@shared/types'
import { findRepeating, readAmount, readBankRows, type BankRow } from '@shared/money'
import { api } from '../api'
import { Button, Empty, FormModal, IconButton, Page, SearchBox, Tabs, TextInput } from '../components/ui'
import { count } from '../format'
import { fail, notify } from '../state/data'
import { parseCsv } from '../sheets/files'

const money = (n: number, cents = true) => n.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: cents ? 2 : 0, minimumFractionDigits: cents ? 2 : 0 })
const monthName = (m: string, long = true) => new Date(`${m}-02T00:00`).toLocaleDateString(undefined, { month: long ? 'long' : 'short', year: long ? 'numeric' : undefined })
const shift = (m: string, by: number) => { const [y, n] = m.split('-').map(Number); const d = new Date(y, n - 1 + by, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const select = 'h-9 rounded-md border border-line bg-bg px-3 text-text outline-none focus:border-bulb'

type Data = { accounts: MoneyAccount[]; categories: MoneyCategory[]; entries: MoneyEntry[] }
type EntryDraft = { id: number | null; accountId: number; date: string; payee: string; amount: string; out: boolean; categoryId: number | null; note: string }

export default function BudgetView() {
  const [data, setData] = useState<Data | null>(null)
  const [tab, setTab] = useState<'month' | 'entries' | 'accounts'>('month')
  const [month, setMonth] = useState(today().slice(0, 7))
  const [draft, setDraft] = useState<EntryDraft | null>(null)
  const [account, setAccount] = useState<{ id: number | null; name: string; opening: string } | null>(null)
  const [incoming, setIncoming] = useState<{ rows: BankRow[]; name: string; accountId: number } | null>(null)
  const refresh = async () => { const [accounts, categories, entries] = await Promise.all([api.getMoneyAccounts(), api.getMoneyCategories(), api.getMoneyEntries()]); setData({ accounts, categories, entries }) }
  useEffect(() => { refresh().catch(fail) }, [])
  if (!data) return null
  const act = (work: Promise<unknown>) => work.then(refresh).catch(fail)

  const readFile = async (file: File) => {
    const text = await file.text()
    const comma = parseCsv(text, ',')
    const rows = readBankRows(comma.some((r) => r.length > 2) ? comma : parseCsv(text, text.includes('\t') ? '\t' : ';'))
    if (!rows.length) return notify('No transactions were found in that file. Download it from your bank as a CSV.', true)
    let accountId = data.accounts[0]?.id
    if (!accountId) { accountId = await api.saveMoneyAccount(null, 'Checking', 0); await refresh() }
    setIncoming({ rows, name: file.name, accountId })
  }
  const pick = () => { const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.csv,.tsv,.txt' }); input.onchange = () => input.files?.[0] && void readFile(input.files[0]).catch(fail); input.click() }
  const drop = (e: DragEvent) => { e.preventDefault(); const file = e.dataTransfer.files[0]; if (file) void readFile(file).catch(fail) }
  const newEntry = async () => {
    let accountId = data.accounts[0]?.id
    if (!accountId) { accountId = await api.saveMoneyAccount(null, 'Checking', 0); await refresh() }
    setDraft({ id: null, accountId, date: today(), payee: '', amount: '', out: true, categoryId: null, note: '' })
  }

  return (
    <div className="min-h-full" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
      <Page title="Budget" actions={<>
        <Tabs value={tab} onChange={setTab} options={[{ value: 'month', label: 'Month' }, { value: 'entries', label: 'Transactions' }, { value: 'accounts', label: 'Accounts' }]} />
        <Button icon={FileUp} onClick={pick}>Import from bank</Button><Button tone="bulb" icon={Plus} onClick={() => void newEntry().catch(fail)}>Add transaction</Button></>}>
        {tab === 'accounts' ? <Accounts accounts={data.accounts} onEdit={(a) => setAccount(a ? { id: a.id, name: a.name, opening: String(a.opening) } : { id: null, name: '', opening: '' })} />
          : !data.entries.length ? <Empty icon={WalletCards} title="See where your money goes" actions={<Button tone="bulb" onClick={pick}>Import from bank</Button>}>On your bank’s website, download your transactions as a CSV file, then drop it here. Marquee sorts them for you. Nothing leaves your PC.</Empty>
          : tab === 'month' ? <Month data={data} month={month} setMonth={setMonth} act={act} />
          : <Entries data={data} act={act} onEdit={(e) => setDraft({ ...e, amount: String(Math.abs(e.amount)), out: e.amount < 0 })} />}
      </Page>
      {draft && (
        <FormModal title={draft.id ? 'Edit transaction' : 'Add transaction'} action="Save" onClose={() => setDraft(null)} onSubmit={() => {
          const amount = readAmount(draft.amount)
          api.saveMoneyEntry({ ...draft, amount: amount === null ? NaN : draft.out ? -Math.abs(amount) : Math.abs(amount) }).then(() => { setDraft(null); return refresh() }).catch(fail)
        }}>
          <Tabs value={draft.out ? 'out' : 'in'} onChange={(v) => setDraft({ ...draft, out: v === 'out' })} options={[{ value: 'out', label: 'Money out' }, { value: 'in', label: 'Money in' }]} />
          <div className="flex gap-3"><label className="flex flex-1 flex-col gap-1.5 text-dim">Amount<TextInput autoFocus inputMode="decimal" className="w-full text-text" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} /></label>
            <label className="flex flex-1 flex-col gap-1.5 text-dim">Date<TextInput type="date" className="w-full text-text scheme-dark" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} /></label></div>
          <label className="flex flex-col gap-1.5 text-dim">Paid to or from<TextInput className="w-full text-text" value={draft.payee} onChange={(e) => setDraft({ ...draft, payee: e.target.value })} /></label>
          <div className="flex gap-3"><label className="flex flex-1 flex-col gap-1.5 text-dim">Category<CategoryPick categories={data.categories} value={draft.categoryId} empty="Choose for me" onChange={(categoryId) => setDraft({ ...draft, categoryId })} /></label>
            <label className="flex flex-1 flex-col gap-1.5 text-dim">Account<select className={select} value={draft.accountId} onChange={(e) => setDraft({ ...draft, accountId: Number(e.target.value) })}>{data.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label></div>
          <label className="flex flex-col gap-1.5 text-dim">Note (optional)<TextInput className="w-full text-text" value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} /></label>
        </FormModal>
      )}
      {account && (
        <FormModal title={account.id ? 'Edit account' : 'Add account'} action="Save" onClose={() => setAccount(null)} onSubmit={() => api.saveMoneyAccount(account.id, account.name, account.opening.trim() ? (readAmount(account.opening) ?? NaN) : 0).then(() => { setAccount(null); return refresh() }).catch(fail)}>
          <label className="flex flex-col gap-1.5 text-dim">Name<TextInput autoFocus className="w-full text-text" value={account.name} onChange={(e) => setAccount({ ...account, name: e.target.value })} /></label>
          <label className="flex flex-col gap-1.5 text-dim">Balance before the first transaction<TextInput inputMode="decimal" className="w-full text-text" value={account.opening} onChange={(e) => setAccount({ ...account, opening: e.target.value })} /></label>
          {account.id && <button type="button" onClick={() => act(api.deleteMoneyAccount(account.id!).then(() => setAccount(null)))} className="self-start text-bad hover:underline">Delete this account and its transactions</button>}
        </FormModal>
      )}
      {incoming && (
        <FormModal title={`Import ${count(incoming.rows.length, 'transaction')}`} action="Import" onClose={() => setIncoming(null)} onSubmit={() => {
          const { accountId, rows } = incoming
          setIncoming(null)
          api.importMoneyRows(accountId, rows).then(({ added, known }) => { notify(`${count(added, 'transaction')} added${known ? `, ${known} already here` : ''}`); const newest = rows.reduce((m, r) => (r.date > m ? r.date : m), ''); setMonth(newest.slice(0, 7)); return refresh() }).catch(fail)
        }}>
          <label className="flex flex-col gap-1.5 text-dim">Into account<select className={select} value={incoming.accountId} onChange={(e) => setIncoming({ ...incoming, accountId: Number(e.target.value) })}>{data.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
          <table className="w-full"><tbody>{incoming.rows.slice(0, 5).map((r, i) => <tr key={i} className="border-t border-line"><td className="py-1.5 pr-3 text-dim tabular-nums">{r.date}</td><td className="max-w-48 truncate">{r.payee}</td><td className="text-right tabular-nums">{money(r.amount)}</td></tr>)}</tbody></table>
          <button type="button" className="self-start text-dim hover:text-text hover:underline" onClick={() => setIncoming({ ...incoming, rows: incoming.rows.map((r) => ({ ...r, amount: -r.amount })) })}>Money in and out are the wrong way around</button>
        </FormModal>
      )}
    </div>
  )
}

function CategoryPick({ categories, value, onChange, empty = 'Unsorted', className = select, label }: { categories: MoneyCategory[]; value: number | null; onChange: (id: number | null) => void; empty?: string; className?: string; label?: string }) {
  return <select aria-label={label} className={className} value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}><option value="">{empty}</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
}

function Month({ data, month, setMonth, act }: { data: Data; month: string; setMonth: (m: string) => void; act: (work: Promise<unknown>) => void }) {
  const { categories, entries } = data
  const [editing, setEditing] = useState<{ id: number | null; name: string; budget: string; income: boolean } | null>(null)
  const transfers = categories.find((c) => c.name === 'Transfers')?.id
  const here = entries.filter((e) => e.date.startsWith(month) && e.categoryId !== transfers)
  const isIncome = (e: MoneyEntry) => (e.categoryId === null ? e.amount > 0 : !!categories.find((c) => c.id === e.categoryId)?.income)
  const income = here.filter(isIncome).reduce((n, e) => n + e.amount, 0)
  const spent = -here.filter((e) => !isIncome(e)).reduce((n, e) => n + e.amount, 0)
  const rows = [...categories.filter((c) => !c.income && c.id !== transfers).map((c) => ({ c: c as MoneyCategory | null, used: -here.filter((e) => e.categoryId === c.id).reduce((n, e) => n + e.amount, 0) })),
    { c: null, used: -here.filter((e) => e.categoryId === null && e.amount < 0).reduce((n, e) => n + e.amount, 0) }]
    .filter((r) => r.used > 0.005 || r.c?.budget).sort((a, b) => b.used - a.used)
  const planned = categories.reduce((n, c) => n + (c.income ? 0 : (c.budget ?? 0)), 0)
  const most = Math.max(1, ...rows.map((r) => Math.max(r.used, r.c?.budget ?? 0)))
  const months = Array.from({ length: 12 }, (_, i) => shift(month, i - 11))
  const history = months.map((m) => -entries.filter((e) => e.date.startsWith(m) && e.categoryId !== transfers && !isIncome(e)).reduce((n, e) => n + e.amount, 0))
  const repeating = useMemo(() => findRepeating(entries), [entries])
  const [known, setKnown] = useState<string[]>([])
  useEffect(() => { api.getSubscriptions().then((list) => setKnown(list.map((s) => s.name.toLowerCase())), fail) }, [])
  const unknown = repeating.filter((r) => !known.some((n) => r.payee.toLowerCase().includes(n) || n.includes(r.payee.toLowerCase())) && r.last >= `${shift(today().slice(0, 7), -2)}-01`)
  const open = (c: MoneyCategory | null) => setEditing(c ? { id: c.id, name: c.name, budget: c.budget === null ? '' : String(c.budget), income: c.income } : { id: null, name: '', budget: '', income: false })
  return (
    <div className="flex max-w-5xl flex-col gap-9">
      <div className="flex flex-wrap items-center gap-x-10 gap-y-3">
        <div className="flex items-center gap-1"><IconButton icon={ChevronLeft} label="Previous month" onClick={() => setMonth(shift(month, -1))} /><h2 className="display w-44 text-center text-lg">{monthName(month)}</h2><IconButton icon={ChevronRight} label="Next month" onClick={() => setMonth(shift(month, 1))} disabled={month >= today().slice(0, 7)} /></div>
        {[['Came in', money(income)], ['Spent', money(spent)], [income - spent >= 0 ? 'Left over' : 'Short by', money(Math.abs(income - spent))], ...(planned ? [['Budgeted', money(planned)]] : [])].map(([label, value]) => <div key={label}><div className="text-dim">{label}</div><div className="text-xl font-semibold">{value}</div></div>)}
      </div>

      <section>
        <div className="mb-3 flex items-center justify-between"><h3 className="text-base font-bold">Where it went</h3><Button tone="ghost" icon={Plus} onClick={() => open(null)}>Add category</Button></div>
        {rows.length ? <ul className="flex flex-col">
          {rows.map(({ c, used }) => {
            const over = c?.budget ? used - c.budget : 0
            return (
              <li key={c?.id ?? 0}>
                <button type="button" disabled={!c} onClick={() => c && open(c)} className="grid w-full grid-cols-[150px_1fr_210px] items-center gap-4 rounded-md px-2 py-2 text-left enabled:hover:bg-card" title={c ? `Edit ${c.name}` : 'Sort these under Transactions'}>
                  <span className="truncate font-semibold">{c?.name ?? 'Unsorted'}</span>
                  <span className="relative block h-4"><span className="absolute inset-y-0 left-0 rounded-r bg-bulb" style={{ width: `${Math.max(0, used / most) * 100}%` }} />{c?.budget ? <span className="absolute -inset-y-1 w-0.5 bg-text" style={{ left: `${(c.budget / most) * 100}%` }} /> : null}</span>
                  <span className="text-right text-dim tabular-nums"><span className="text-text">{money(used)}</span>{c?.budget ? over > 0.005 ? <span className="text-bad"> over by {money(over)}</span> : ` of ${money(c.budget, false)}` : ''}</span>
                </button>
              </li>
            )
          })}
        </ul> : <p className="text-dim">No spending in {monthName(month)}.</p>}
        {!planned && rows.length > 0 && <p className="mt-3 text-dim">Select a category to set a monthly limit. A white line marks it on the bar.</p>}
      </section>

      <History months={months} values={history} month={month} onPick={setMonth} />

      {unknown.length > 0 && (
        <section><h3 className="mb-1 text-base font-bold">You pay these every month</h3><p className="mb-3 text-dim">They aren’t on your Subscriptions page yet.</p>
          <ul>{unknown.slice(0, 12).map((r) => (
            <li key={r.payee} className="flex items-center gap-4 border-t border-line py-2.5"><span className="min-w-0 flex-1 truncate">{r.payee}</span><span className="tabular-nums">{money(r.amount)}</span>
              <Button onClick={() => { setKnown([...known, r.payee.toLowerCase()]); const [y, m, d] = r.last.split('-').map(Number); const next = new Date(y, m, Math.min(d, new Date(y, m + 1, 0).getDate())); act(api.saveSubscription({ id: null, name: r.payee, price: r.amount, cycle: 'month', renewsOn: `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`, canceledAt: null }).then(() => notify('Added to Subscriptions'))) }}>Track it</Button></li>
          ))}</ul></section>
      )}
      {editing && (
        <FormModal title={editing.id ? `Edit ${editing.name}` : 'Add category'} action="Save" onClose={() => setEditing(null)} onSubmit={() => act(api.saveMoneyCategory({ ...editing, budget: editing.budget.trim() ? (readAmount(editing.budget) ?? NaN) : null }).then(() => setEditing(null)))}>
          <label className="flex flex-col gap-1.5 text-dim">Name<TextInput autoFocus={!editing.id} className="w-full text-text" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></label>
          <label className="flex flex-col gap-1.5 text-dim">Monthly limit (optional)<TextInput autoFocus={!!editing.id} inputMode="decimal" className="w-full text-text" value={editing.budget} onChange={(e) => setEditing({ ...editing, budget: e.target.value })} /></label>
          {editing.id && <button type="button" onClick={() => act(api.deleteMoneyCategory(editing.id!).then(() => setEditing(null)))} className="self-start text-bad hover:underline">Delete category</button>}
        </FormModal>
      )}
    </div>
  )
}

/** Spending for each of the last twelve months. Selecting a bar opens that month. */
function History({ months, values, month, onPick }: { months: string[]; values: number[]; month: string; onPick: (m: string) => void }) {
  const [over, setOver] = useState<number | null>(null)
  const top = Math.max(1, ...values)
  if (values.filter((v) => v > 0).length < 2) return null
  const shown = over ?? months.indexOf(month)
  return (
    <section>
      <div className="mb-3 flex items-baseline justify-between"><h3 className="text-base font-bold">Spending by month</h3><p className="text-dim">{monthName(months[shown])}: <span className="text-text tabular-nums">{money(Math.max(0, values[shown]))}</span></p></div>
      <div className="flex h-36 items-stretch border-b border-line" onMouseLeave={() => setOver(null)}>
        {months.map((m, i) => (
          <button key={m} type="button" aria-label={`${monthName(m)}: ${money(Math.max(0, values[i]))}`} onClick={() => onPick(m)} onMouseEnter={() => setOver(i)} onFocus={() => setOver(i)} onBlur={() => setOver(null)} className="flex flex-1 items-end justify-center">
            <span className={`w-6 rounded-t ${m === month ? 'bg-bulb' : i === over ? 'bg-[#9c7a3c]' : 'bg-[#6e5830]'}`} style={{ height: `${(Math.max(0, values[i]) / top) * 100}%` }} />
          </button>
        ))}
      </div>
      <div className="flex pt-1.5 text-xs text-dim">{months.map((m) => <span key={m} className="flex-1 text-center">{monthName(m, false)}</span>)}</div>
    </section>
  )
}

function Entries({ data, act, onEdit }: { data: Data; act: (work: Promise<unknown>) => void; onEdit: (e: MoneyEntry) => void }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<number | null | 'all'>('all')
  const [limit, setLimit] = useState(200)
  const [picked, setPicked] = useState<number[]>([])
  const q = query.toLowerCase()
  const list = data.entries.filter((e) => (filter === 'all' || e.categoryId === filter) && (!q || `${e.payee} ${e.note} ${Math.abs(e.amount).toFixed(2)}`.toLowerCase().includes(q)))
  const total = list.reduce((n, e) => n + e.amount, 0)
  return (
    <div className="max-w-5xl">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <SearchBox value={query} onChange={setQuery} placeholder="Search payee, note or amount" className="w-72" />
        <select aria-label="Show category" className={select} value={String(filter)} onChange={(e) => setFilter(e.target.value === 'all' ? 'all' : e.target.value === 'null' ? null : Number(e.target.value))}><option value="all">Every category</option><option value="null">Unsorted</option>{data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <span className="ml-auto text-dim tabular-nums">{count(list.length, 'transaction')}, {money(total)}</span>
        {picked.length > 0 && <><CategoryPick label="Move selected to" categories={data.categories} value={null} empty={`Move ${picked.length} to…`} onChange={(id) => { act(api.sortMoneyEntries(picked, id)); setPicked([]) }} /><Button tone="bad" icon={Trash2} onClick={() => { act(api.deleteMoneyEntries(picked)); setPicked([]) }}>Delete {picked.length}</Button></>}
      </div>
      <ul>
        {list.slice(0, limit).map((e) => (
          <li key={e.id} className="flex items-center gap-4 border-t border-line px-1 py-1.5">
            <input type="checkbox" aria-label={`Select ${e.payee}`} className="size-4 accent-bulb" checked={picked.includes(e.id)} onChange={() => setPicked((p) => (p.includes(e.id) ? p.filter((x) => x !== e.id) : [...p, e.id]))} />
            <span className="w-24 text-dim tabular-nums">{e.date}</span>
            <span className="min-w-0 flex-1 truncate">{e.payee}{e.note && <span className="text-dim"> {e.note}</span>}</span>
            <CategoryPick label={`Category for ${e.payee}`} categories={data.categories} value={e.categoryId} onChange={(id) => act(api.sortMoneyEntries([e.id], id))} className={`h-8 w-36 rounded bg-card px-2 outline-none focus-visible:outline-2 focus-visible:outline-bulb ${e.categoryId === null ? 'text-bulb' : 'text-dim'}`} />
            <span className={`w-28 text-right tabular-nums ${e.amount > 0 ? 'font-semibold' : ''}`}>{e.amount > 0 ? '+' : ''}{money(e.amount)}</span>
            <IconButton icon={Pencil} size={15} label={`Edit ${e.payee}`} onClick={() => onEdit(e)} />
          </li>
        ))}
      </ul>
      {list.length > limit && <Button className="mt-4" onClick={() => setLimit(limit + 400)}>Show more</Button>}
    </div>
  )
}

function Accounts({ accounts, onEdit }: { accounts: MoneyAccount[]; onEdit: (a: MoneyAccount | null) => void }) {
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      {accounts.length > 0 && <p className="text-xl">Together: <strong>{money(accounts.reduce((n, a) => n + a.balance, 0))}</strong></p>}
      <ul>{accounts.map((a) => <li key={a.id} className="flex items-center gap-4 border-t border-line py-3"><div className="min-w-0 flex-1"><div className="truncate font-semibold">{a.name}</div><div className="text-dim">{count(a.count, 'transaction')}</div></div><span className="tabular-nums">{money(a.balance)}</span><IconButton icon={Pencil} label={`Edit ${a.name}`} onClick={() => onEdit(a)} /></li>)}</ul>
      <Button icon={Plus} className="self-start" onClick={() => onEdit(null)}>Add account</Button>
    </div>
  )
}
