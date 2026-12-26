import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Circle, CircleCheck, ListTodo, Plus, Repeat } from 'lucide-react'
import type { Task } from '@shared/types'
import { api } from '../api'
import { Button, Empty, FormModal, IconButton, Page, Tabs, TextInput } from '../components/ui'
import { fail } from '../state/data'

type Draft = Omit<Task, 'doneAt' | 'id'> & { id: number | null }
const pad = (n: number) => String(n).padStart(2, '0')
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const parse = (day: string) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d) }
const clockText = (time: string) => { const [h, m] = time.split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) }
const select = 'h-9 rounded-md border border-line bg-bg px-3 text-text outline-none focus:border-bulb'

/** The day a repeating task lands on, within one month. */
export function daysInMonth(task: Task, year: number, month: number): number[] {
  if (!task.due) return []
  const due = parse(task.due)
  const last = new Date(year, month + 1, 0).getDate()
  return Array.from({ length: last }, (_, i) => i + 1).filter((d) => {
    const at = new Date(year, month, d)
    if (at < due) return false
    if (task.repeat === 'none') return at.getTime() === due.getTime()
    if (task.repeat === 'day') return true
    if (task.repeat === 'week') return Math.round((at.getTime() - due.getTime()) / 86_400_000) % 7 === 0
    return d === Math.min(due.getDate(), last) && (task.repeat === 'month' || month === due.getMonth())
  })
}

export function TasksView() {
  const [tasks, setTasks] = useState<Task[] | null>(null)
  const [tab, setTab] = useState<'list' | 'calendar'>('list')
  const [quick, setQuick] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const refresh = () => api.getTasks().then(setTasks, fail)
  useEffect(() => { void refresh(); return window.marquee.on('tasks-changed', () => void refresh()) }, [])
  if (!tasks) return null

  const today = dayOf(new Date())
  const soon = dayOf(new Date(Date.now() + 7 * 86_400_000))
  const open = tasks.filter((t) => !t.doneAt)
  const groups: [string, Task[]][] = [
    ['Overdue', open.filter((t) => t.due && t.due < today)], ['Today', open.filter((t) => t.due === today)], ['Next 7 days', open.filter((t) => t.due && t.due > today && t.due <= soon)],
    ['Later', open.filter((t) => t.due && t.due > soon)], ['No date', open.filter((t) => !t.due)], ['Done', tasks.filter((t) => t.doneAt).sort((a, b) => b.doneAt! - a.doneAt!).slice(0, 50)]
  ]
  const blank = (due: string | null = null): Draft => ({ id: null, title: '', due, time: null, repeat: 'none' })

  return (
    <Page title="Tasks" actions={<><Tabs value={tab} onChange={setTab} options={[{ value: 'list', label: 'List' }, { value: 'calendar', label: 'Calendar' }]} /><Button tone="bulb" icon={Plus} onClick={() => setDraft(blank())}>New task</Button></>}>
      {tab === 'calendar' ? <Calendar tasks={open} onAdd={(day) => setDraft(blank(day))} onOpen={setDraft} /> : (
        <div className="flex max-w-3xl flex-col gap-7">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (quick.trim()) api.saveTask({ ...blank(), title: quick }).then(() => setQuick(''), fail) }}>
            <TextInput aria-label="Add a task" placeholder="Add a task and press Enter" value={quick} onChange={(e) => setQuick(e.target.value)} className="h-11! w-full" />
          </form>
          {!tasks.length && <Empty icon={ListTodo} title="Nothing to do">Add a date and time to a task and Windows reminds you while Marquee is open.</Empty>}
          {groups.filter(([, list]) => list.length).map(([name, list]) => (
            <section key={name}>
              <h2 className={`mb-1 font-bold ${name === 'Overdue' ? 'text-bad' : ''}`}>{name}</h2>
              <ul>{list.map((t) => (
                <li key={t.id} className="flex items-center rounded-md hover:bg-card">
                  <IconButton icon={t.doneAt ? CircleCheck : Circle} active={!!t.doneAt} label={t.doneAt ? `Mark ${t.title} not done` : `Finish ${t.title}`} onClick={() => api.setTaskDone(t.id, !t.doneAt).catch(fail)} />
                  <button type="button" onClick={() => setDraft(t)} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-3 text-left">
                    <span className={`truncate ${t.doneAt ? 'text-faint line-through' : ''}`}>{t.title}</span>{t.repeat !== 'none' && <Repeat size={13} className="shrink-0 text-faint" aria-label={`Repeats every ${t.repeat}`} />}
                    <span className="ml-auto shrink-0 text-dim">{t.due && name !== 'Today' && parse(t.due).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}{t.time && <span className="ml-2">{clockText(t.time)}</span>}</span>
                  </button>
                </li>
              ))}</ul>
            </section>
          ))}
        </div>
      )}
      {draft && (
        <FormModal title={draft.id ? 'Edit task' : 'New task'} action="Save" onClose={() => setDraft(null)} onSubmit={() => api.saveTask({ id: draft.id, title: draft.title, due: draft.due, time: draft.time, repeat: draft.repeat }).then(() => setDraft(null), fail)}>
          <TextInput autoFocus aria-label="Task" placeholder="What needs doing?" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          <div className="flex gap-3 text-dim">
            <label className="flex flex-1 flex-col gap-1.5">Date<input type="date" value={draft.due ?? ''} onChange={(e) => setDraft({ ...draft, due: e.target.value || null })} className={`${select} scheme-dark`} /></label>
            <label className="flex flex-1 flex-col gap-1.5">Time<input type="time" value={draft.time ?? ''} onChange={(e) => setDraft({ ...draft, time: e.target.value || null })} className={`${select} scheme-dark`} /></label>
          </div>
          <label className="flex flex-col gap-1.5 text-dim">Repeat<select value={draft.repeat} onChange={(e) => setDraft({ ...draft, repeat: e.target.value as Task['repeat'] })} className={select}><option value="none">Never</option><option value="day">Every day</option><option value="week">Every week</option><option value="month">Every month</option><option value="year">Every year</option></select></label>
          {draft.id && <button type="button" onClick={() => api.deleteTask(draft.id!).then(() => setDraft(null), fail)} className="self-start text-bad hover:underline">Delete task</button>}
        </FormModal>
      )}
    </Page>
  )
}

function Calendar({ tasks, onAdd, onOpen }: { tasks: Task[]; onAdd: (day: string) => void; onOpen: (t: Task) => void }) {
  const now = new Date()
  const [at, setAt] = useState({ year: now.getFullYear(), month: now.getMonth() })
  const move = (step: number) => setAt(({ year, month }) => { const d = new Date(year, month + step, 1); return { year: d.getFullYear(), month: d.getMonth() } })
  const first = new Date(at.year, at.month, 1).getDay()
  const last = new Date(at.year, at.month + 1, 0).getDate()
  const byDay = new Map<number, Task[]>()
  for (const t of tasks) for (const d of daysInMonth(t, at.year, at.month)) byDay.set(d, [...(byDay.get(d) ?? []), t])
  const weeks = Math.ceil((first + last) / 7)
  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex items-center gap-1"><h2 className="w-52 text-lg font-bold">{new Date(at.year, at.month).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>
        <IconButton icon={ChevronLeft} label="Previous month" onClick={() => move(-1)} /><IconButton icon={ChevronRight} label="Next month" onClick={() => move(1)} /><Button tone="ghost" onClick={() => setAt({ year: now.getFullYear(), month: now.getMonth() })}>Today</Button></div>
      <div className="grid flex-1 grid-cols-7 gap-px overflow-hidden rounded-lg border border-line bg-line" style={{ gridTemplateRows: `28px repeat(${weeks}, minmax(92px, 1fr))` }}>
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} className="bg-card text-center text-xs leading-7 text-dim">{d}</div>)}
        {Array.from({ length: weeks * 7 }, (_, i) => {
          const day = i - first + 1
          if (day < 1 || day > last) return <div key={i} className="bg-bg" />
          const list = byDay.get(day) ?? []
          const key = `${at.year}-${pad(at.month + 1)}-${pad(day)}`
          const isToday = key === dayOf(now)
          return (
            <div key={i} onDoubleClick={() => onAdd(key)} className="flex min-w-0 flex-col gap-0.5 bg-bg p-1.5 hover:bg-card">
              <button type="button" onClick={() => onAdd(key)} aria-label={`Add a task on ${key}`} className={`flex size-6 items-center justify-center self-start rounded-full text-xs tabular-nums ${isToday ? 'bg-bulb font-bold text-black' : 'text-dim hover:bg-raised'}`}>{day}</button>
              {list.slice(0, 4).map((t) => <button key={t.id} type="button" onClick={() => onOpen(t)} className="truncate rounded bg-raised px-1.5 py-0.5 text-left text-xs hover:text-bulb">{t.time && <span className="mr-1 text-dim">{clockText(t.time)}</span>}{t.title}</button>)}
              {list.length > 4 && <span className="px-1.5 text-xs text-faint">{list.length - 4} more</span>}
            </div>
          )
        })}
      </div>
    </div>
  )
}
