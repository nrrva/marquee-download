import { useEffect, useRef, useState } from 'react'
import { NotebookPen, Pin, Plus, Trash2 } from 'lucide-react'
import type { Note } from '@shared/types'
import { api } from '../api'
import { Button, Empty, FormModal, IconButton, SearchBox } from '../components/ui'
import { date } from '../format'
import { beforeClosing } from '../state/closing'
import { fail } from '../state/data'

const heading = (body: string) => body.split('\n').find((l) => l.trim())?.trim() || 'New note'
const preview = (body: string) => body.split('\n').filter((l) => l.trim()).slice(1).join(' ')

export function NotesView() {
  const [notes, setNotes] = useState<Note[]>([])
  const [openId, setOpenId] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [deleting, setDeleting] = useState(false)
  const unsaved = useRef<{ id: number; body: string } | null>(null)
  const timer = useRef(0)
  const note = notes.find((n) => n.id === openId)

  const flush = () => {
    clearTimeout(timer.current)
    const change = unsaved.current
    unsaved.current = null
    return change ? api.saveNote(change.id, change.body).catch(fail) : Promise.resolve()
  }
  const refresh = () => api.getNotes().then((all) => { setNotes(all); return all }, (e) => { fail(e); return [] as Note[] })

  useEffect(() => {
    void refresh().then((all) => setOpenId(all[0]?.id ?? null))
    const leave = () => void flush()
    const stop = beforeClosing(flush)
    return () => { stop(); leave() }
  }, [])

  const edit = (body: string) => {
    if (!note) return
    setNotes((all) => all.map((n) => (n.id === note.id ? { ...n, body, updatedAt: Date.now() } : n)))
    unsaved.current = { id: note.id, body }
    clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, 400)
  }
  const create = async () => {
    await flush()
    const id = await api.createNote()
    await refresh()
    setQuery('')
    setOpenId(id)
  }
  const select = (id: number) => void flush().then(() => setOpenId(id))
  const shown = notes.filter((n) => n.body.toLowerCase().includes(query.trim().toLowerCase()))

  if (!notes.length) return <div className="px-8"><h1 className="display text-3xl">Notes</h1><Empty icon={NotebookPen} title="Write something down" actions={<Button tone="bulb" icon={Plus} onClick={() => create().catch(fail)}>New note</Button>}>Notes save as you type and stay on this PC.</Empty></div>

  return (
    <div className="flex h-full">
      <div className="flex w-72 shrink-0 flex-col gap-3 pl-8">
        <div className="flex items-center justify-between"><h1 className="display text-3xl">Notes</h1><IconButton icon={Plus} label="New note" onClick={() => create().catch(fail)} /></div>
        <SearchBox value={query} onChange={setQuery} placeholder="Search notes" />
        <ul className="min-h-0 flex-1 overflow-y-auto pb-6">
          {shown.map((n) => (
            <li key={n.id}>
              <button type="button" onClick={() => select(n.id)} aria-current={n.id === openId} className={`w-full rounded-md px-3 py-2.5 text-left ${n.id === openId ? 'bg-raised' : 'hover:bg-card'}`}>
                <div className="flex items-center gap-2 font-semibold"><span className="truncate">{heading(n.body)}</span>{n.pinned && <Pin size={12} className="ml-auto shrink-0 text-bulb" fill="currentColor" />}</div>
                <div className="truncate text-xs text-dim">{date(n.updatedAt)}<span className="ml-2">{preview(n.body)}</span></div>
              </button>
            </li>
          ))}
        </ul>
      </div>
      {note && (
        <div className="flex min-w-0 flex-1 flex-col px-8">
          <div className="flex h-9 justify-end">
            <IconButton icon={Pin} label={note.pinned ? 'Unpin' : 'Pin to top'} active={note.pinned} filled={note.pinned} onClick={() => void flush().then(() => api.setNotePinned(note.id, !note.pinned)).then(refresh, fail)} />
            <IconButton icon={Trash2} label="Delete note" onClick={() => setDeleting(true)} />
          </div>
          <textarea key={note.id} aria-label="Note" autoFocus={!note.body} value={note.body} onChange={(e) => edit(e.target.value)} placeholder="Start typing. The first line becomes the title."
            className="mx-auto w-full max-w-[68ch] flex-1 resize-none bg-transparent py-3 text-[16px] leading-relaxed outline-none placeholder:text-faint" />
        </div>
      )}
      {deleting && note && (
        <FormModal title="Delete this note?" action="Delete note" danger onClose={() => setDeleting(false)} onSubmit={() => {
          setDeleting(false)
          unsaved.current = null
          api.deleteNote(note.id).then(refresh).then((all) => setOpenId(all[0]?.id ?? null), fail)
        }}><p className="text-dim">“{heading(note.body)}” can’t be recovered.</p></FormModal>
      )}
    </div>
  )
}
