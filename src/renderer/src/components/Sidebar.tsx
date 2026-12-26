import { ArrowRightLeft, BookHeadphones, BookOpen, Clapperboard, Download, FileStack, FileText, GraduationCap, House, Images, KeyRound, ListTodo, Mail, Music2, NotebookPen, Paintbrush, Palette, Podcast, Presentation, Radio, ReceiptText, Scissors, Settings, Table2, WalletCards, type LucideIcon } from 'lucide-react'
import { api } from '../api'
import { fail, useData } from '../state/data'
import { go, useNav, type View } from '../state/nav'
import { Button, Progress } from './ui'

interface Link { label: string; icon: LucideIcon; view: View; also?: View['name'][] }

const GROUPS: Link[][] = [
  [{ label: 'Home', icon: House, view: { name: 'home' } }],
  [
    { label: 'Music', icon: Music2, view: { name: 'music', tab: 'songs' }, also: ['playlist', 'artist'] },
    { label: 'Radio', icon: Radio, view: { name: 'radio' } },
    { label: 'Podcasts', icon: Podcast, view: { name: 'podcasts' }, also: ['podcast'] },
    { label: 'Audiobooks', icon: BookHeadphones, view: { name: 'books' }, also: ['book'] }
  ],
  [
    { label: 'Movies & TV', icon: Clapperboard, view: { name: 'video' } },
    { label: 'Reading', icon: BookOpen, view: { name: 'reading' } },
    { label: 'Photos', icon: Images, view: { name: 'photos' } }
  ],
  [
    { label: 'Documents', icon: FileText, view: { name: 'documents' } },
    { label: 'Spreadsheets', icon: Table2, view: { name: 'sheets' } },
    { label: 'Presentations', icon: Presentation, view: { name: 'slides' } },
    { label: 'PDF tools', icon: FileStack, view: { name: 'pdf' } },
    { label: 'Photo editor', icon: Paintbrush, view: { name: 'studio' } },
    { label: 'Video editor', icon: Scissors, view: { name: 'tools' } },
    { label: 'Convert files', icon: ArrowRightLeft, view: { name: 'convert' } }
  ],
  [
    { label: 'Email', icon: Mail, view: { name: 'mail' } },
    { label: 'Notes', icon: NotebookPen, view: { name: 'notes' } },
    { label: 'Tasks', icon: ListTodo, view: { name: 'tasks' } },
    { label: 'Flashcards', icon: GraduationCap, view: { name: 'study' } },
    { label: 'Budget', icon: WalletCards, view: { name: 'budget' } },
    { label: 'Passwords', icon: KeyRound, view: { name: 'vault' } },
    { label: 'Subscriptions', icon: ReceiptText, view: { name: 'subscriptions' } }
  ],
  [
    { label: 'Downloads', icon: Download, view: { name: 'downloads' } },
    { label: 'Themes', icon: Palette, view: { name: 'themes' } },
    { label: 'Settings', icon: Settings, view: { name: 'settings' } }
  ]
]

export function Sidebar() {
  const here = useNav((s) => s.view.name)
  const active = useData((s) => s.downloads.filter((d) => ['queued', 'downloading', 'processing'].includes(d.status)).length)
  return (
    <nav aria-label="Main" className="flex w-56 shrink-0 flex-col border-r border-line">
      <div className="drag display flex h-16 items-center px-6 text-lg">Marquee</div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {GROUPS.map((links) => (
      <ul key={links[0].label} className="flex flex-col px-3 pb-2.5">
        {links.map(({ label, icon: Icon, view, also }) => {
          const on = here === view.name || !!also?.includes(here)
          return (
            <li key={label}>
              <button type="button" onClick={() => go(view)} aria-current={on ? 'page' : undefined}
                className={`flex h-8 w-full items-center gap-3 rounded-md px-3 font-semibold ${on ? 'bg-card text-text' : 'text-dim hover:text-text'}`}>
                <Icon size={18} aria-hidden className={on ? 'text-bulb' : ''} />
                {label}
                {label === 'Downloads' && active > 0 && <span className="ml-auto rounded-full bg-bulb px-2 text-xs leading-5 text-ink tabular-nums">{active}</span>}
              </button>
            </li>
          )
        })}
      </ul>
      ))}
      </div>
      <Background />
    </nav>
  )
}

/** Quiet status for work that happens on its own: first-launch setup and folder scans. */
function Background() {
  const update = useData((s) => s.update)
  if (update?.state === 'ready') {
    return (
      <div className="flex flex-col gap-2.5 border-t border-line p-4 text-xs text-dim">
        <p>Marquee {update.next} is ready. It installs when you close the app.</p>
        <Button tone="bulb" onClick={() => api.restartToUpdate().catch(fail)}>Restart now</Button>
      </div>
    )
  }
  return <Work />
}

function Work() {
  const helpers = useData((s) => s.helpers)
  const scans = useData((s) => s.scans)
  const busy = helpers.filter((h) => h.state === 'downloading' || h.state === 'installing')
  const failed = helpers.filter((h) => h.state === 'error')
  const scan = Object.values(scans).find((s) => s.running && s.total > 0)
  if (busy.length) {
    return (
      <div className="flex flex-col gap-2 p-5 text-xs text-dim">
        <p>First-time setup. Downloads and MKV files work once this finishes.</p>
        {busy.map((h) => <div key={h.name} className="flex flex-col gap-1"><span>{h.name}</span><Progress value={h.progress} /></div>)}
      </div>
    )
  }
  if (failed.length) {
    return (
      <button type="button" onClick={() => go({ name: 'settings' })} className="p-5 text-left text-xs text-bad hover:underline">
        Setup didn’t finish for {failed.map((h) => h.name).join(' and ')}. Open Settings to retry.
      </button>
    )
  }
  if (!scan) return null
  return (
    <div className="flex flex-col gap-2 p-5 text-xs text-dim">
      <p>{scan.message}</p>
      <Progress value={scan.done / scan.total} />
    </div>
  )
}
