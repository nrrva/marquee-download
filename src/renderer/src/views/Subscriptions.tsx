import { useEffect, useState } from 'react'
import { Pencil, Plus, ReceiptText, RotateCcw, Trash2 } from 'lucide-react'
import type { Subscription } from '@shared/types'
import { api } from '../api'
import { Button, Empty, FormModal, IconButton, Page, TextInput } from '../components/ui'
import { fail } from '../state/data'
import { go, type View } from '../state/nav'

const money = (n: number) => n.toLocaleString(undefined, { style: 'currency', currency: 'USD' })
const monthly = (s: Subscription) => (s.cycle === 'year' ? s.price / 12 : s.price)
const total = (list: Subscription[]) => list.reduce((sum, s) => sum + monthly(s), 0)

/** Which part of Marquee covers a service, matched by name. */
const COVERS: { match: RegExp; label: string; view: View }[] = [
  { match: /spotify|youtube|music|tidal|deezer|pandora|sirius/i, label: 'Music', view: { name: 'music', tab: 'songs' } },
  { match: /audible|audiobook/i, label: 'Audiobooks', view: { name: 'books' } },
  { match: /kindle|scribd|everand|kobo|comixology|shonen|manga/i, label: 'Reading', view: { name: 'reading' } },
  { match: /icloud|google one|photos|dropbox/i, label: 'Photos', view: { name: 'photos' } },
  { match: /adobe acrobat|smallpdf|ilovepdf|docusign|pdf/i, label: 'PDF tools', view: { name: 'pdf' } },
  { match: /1password|lastpass|dashlane|nordpass|keeper|bitwarden/i, label: 'Passwords', view: { name: 'vault' } },
  { match: /backblaze|carbonite|idrive/i, label: 'Backup', view: { name: 'settings', tab: 'backup' } },
  { match: /superhuman|spark mail|outlook/i, label: 'Email', view: { name: 'mail' } },
  { match: /powerpoint|prezi|pitch|beautiful\.ai/i, label: 'Presentations', view: { name: 'slides' } },
  { match: /remove\.?bg/i, label: 'the Photo editor', view: { name: 'studio' } },
  { match: /otter|rev$|descript/i, label: 'the Video editor', view: { name: 'tools' } },
  { match: /microsoft 365|office|word/i, label: 'Documents', view: { name: 'documents' } },
  { match: /excel/i, label: 'Spreadsheets', view: { name: 'sheets' } },
  { match: /photoshop|adobe|canva|lightroom/i, label: 'the Photo editor', view: { name: 'studio' } },
  { match: /capcut|loom|premiere|camtasia/i, label: 'the Video editor', view: { name: 'tools' } },
  { match: /todoist|ticktick|calendar/i, label: 'Tasks', view: { name: 'tasks' } },
  { match: /quizlet|anki|chegg|brainscape/i, label: 'Flashcards', view: { name: 'study' } },
  { match: /ynab|rocket money|copilot money|monarch|everydollar|simplifi|quicken/i, label: 'Budget', view: { name: 'budget' } },
  { match: /speechify|natural ?reader/i, label: 'read aloud in Reading', view: { name: 'reading' } },
  { match: /notion|evernote|notes/i, label: 'Notes', view: { name: 'notes' } },
  { match: /netflix|hulu|disney|max$|hbo|paramount|peacock|prime video|apple tv|crunchyroll|plex/i, label: 'Movies & TV', view: { name: 'video' } }
]

type Draft = Omit<Subscription, 'id' | 'price'> & { id: number | null; price: string }
const blank: Draft = { id: null, name: '', price: '', cycle: 'month', renewsOn: null, canceledAt: null }

/** The next renewal on or after today, rolled forward from the date given. */
export function nextRenewal(renewsOn: string, cycle: 'month' | 'year', now = new Date()): Date {
  const [y, m, d] = renewsOn.split('-').map(Number)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  for (let step = 0; ; step++) {
    const month = m - 1 + (cycle === 'month' ? step : 0)
    const year = y + (cycle === 'year' ? step : 0)
    // The 31st becomes the last day of shorter months.
    const at = new Date(year, month, Math.min(d, new Date(year, month + 1, 0).getDate()))
    if (at >= today || step > 2400) return at
  }
}

function renewalText(s: Subscription): string | null {
  if (!s.renewsOn) return null
  const at = nextRenewal(s.renewsOn, s.cycle)
  const now = new Date()
  const days = Math.round((at.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000)
  return days === 0 ? 'Renews today' : days === 1 ? 'Renews tomorrow' : days <= 7 ? `Renews in ${days} days` : `Renews ${at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
}

export function SubscriptionsView() {
  const [items, setItems] = useState<Subscription[] | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const refresh = () => api.getSubscriptions().then(setItems, fail)
  useEffect(() => { void refresh() }, [])
  if (!items) return null
  const active = items.filter((s) => !s.canceledAt).sort((a, b) => monthly(b) - monthly(a))
  const canceled = items.filter((s) => s.canceledAt)
  const save = (s: Omit<Subscription, 'id'> & { id: number | null }) => api.saveSubscription(s).then(() => { setDraft(null); return refresh() }, fail)

  return (
    <Page title="Subscriptions" actions={<Button tone="bulb" icon={Plus} onClick={() => setDraft(blank)}>Add subscription</Button>}>
      {!items.length ? <Empty icon={ReceiptText} title="What are you paying for?">List each subscription and its price. When you cancel one, mark it here and watch the savings add up.</Empty> : (
        <div className="flex max-w-3xl flex-col gap-8">
          <p className="text-xl leading-relaxed">
            You pay <strong className="tabular-nums">{money(total(active))}</strong> a month, or {money(total(active) * 12)} a year.
            {canceled.length > 0 && <span className="text-bulb"> Canceling has cut {money(total(canceled))} a month.</span>}
          </p>
          <ul>
            {active.map((s) => {
              const cover = COVERS.find((c) => c.match.test(s.name))
              const renews = renewalText(s)
              return (
                <li key={s.id} className="flex items-center gap-4 border-t border-line py-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-base font-semibold">{s.name}</div>
                    <div className="flex gap-4 text-dim">{renews && <span>{renews}</span>}{cover && <button type="button" onClick={() => go(cover.view)} className="text-bulb hover:underline">Try {cover.label} instead</button>}</div>
                  </div>
                  <div className="text-right tabular-nums"><div className="font-semibold">{money(s.price)}</div><div className="text-xs text-dim">per {s.cycle}</div></div>
                  <Button onClick={() => save({ ...s, canceledAt: Date.now() })}>I canceled this</Button>
                  <IconButton icon={Pencil} label={`Edit ${s.name}`} onClick={() => setDraft({ ...s, price: String(s.price) })} />
                </li>
              )
            })}
          </ul>
          {canceled.length > 0 && (
            <section><h2 className="mb-2 text-base font-bold">Canceled</h2>
              <ul>{canceled.map((s) => (
                <li key={s.id} className="flex items-center gap-4 border-t border-line py-2.5 text-dim">
                  <span className="flex-1 truncate">{s.name}</span><span className="tabular-nums">{money(monthly(s))} a month saved</span>
                  <IconButton icon={RotateCcw} label={`${s.name} is active again`} onClick={() => save({ ...s, canceledAt: null })} />
                  <IconButton icon={Trash2} label={`Remove ${s.name}`} onClick={() => api.deleteSubscription(s.id).then(refresh, fail)} />
                </li>
              ))}</ul>
            </section>
          )}
          <p className="text-dim">This list only keeps track. Cancel with each service itself.</p>
        </div>
      )}
      {draft && (
        <FormModal title={draft.id ? `Edit ${draft.name}` : 'Add subscription'} action="Save" onClose={() => setDraft(null)} onSubmit={() => void save({ ...draft, price: draft.price.trim() ? Number(draft.price.replace(/[$,\s]/g, '')) : NaN })}>
          <label className="flex flex-col gap-1.5 text-dim">Name<TextInput autoFocus className="w-full text-text" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
          <div className="flex gap-3">
            <label className="flex flex-1 flex-col gap-1.5 text-dim">Price<TextInput inputMode="decimal" className="w-full text-text" value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value })} /></label>
            <label className="flex flex-col gap-1.5 text-dim">Billed
              <select value={draft.cycle} onChange={(e) => setDraft({ ...draft, cycle: e.target.value as Draft['cycle'] })} className="h-9 rounded-md border border-line bg-bg px-3 text-text outline-none focus:border-bulb"><option value="month">Monthly</option><option value="year">Yearly</option></select>
            </label>
          </div>
          <label className="flex flex-col gap-1.5 text-dim">Next renewal (optional)<TextInput type="date" className="w-full text-text" value={draft.renewsOn ?? ''} onChange={(e) => setDraft({ ...draft, renewsOn: e.target.value || null })} /></label>
          {draft.id && <button type="button" onClick={() => api.deleteSubscription(draft.id!).then(() => { setDraft(null); return refresh() }, fail)} className="self-start text-bad hover:underline">Remove from list</button>}
        </FormModal>
      )}
    </Page>
  )
}
