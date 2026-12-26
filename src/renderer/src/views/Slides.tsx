import { useEffect, useState } from 'react'
import { FolderOpen, ListTree, Plus, Presentation, Trash2 } from 'lucide-react'
import type { ShowInfo } from '@shared/types'
import { api } from '../api'
import { Button, Empty, FormModal, IconButton, Modal, Page } from '../components/ui'
import { date } from '../format'
import { SlidesEditor } from '../slides/Editor'
import { emptyShow, fromOutline, LOOKS, lookOf, slideFrom, type Show } from '../slides/model'
import { SLIDE_CSS, SlideView } from '../slides/View'
import { fail } from '../state/data'

export default function SlidesView() {
  const [shows, setShows] = useState<ShowInfo[] | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [making, setMaking] = useState<'blank' | 'outline' | null>(null)
  const [outline, setOutline] = useState('')
  const [deleting, setDeleting] = useState<ShowInfo | null>(null)
  const load = () => api.getShows().then(setShows, fail)
  useEffect(() => { void load() }, [])
  const create = (title: string, show: Show) => { setMaking(null); api.createShow(title, JSON.stringify(show)).then(setOpen, fail) }
  const bring = () => api.pickFiles('Open a PowerPoint file', ['pptx'], false).then(async ([f]) => { if (f) { const { fromPptx } = await import('../slides/pptx'); create(f.name.replace(/\.\w+$/, ''), await fromPptx(f.data)) } }).catch(fail)
  if (open !== null) return <SlidesEditor key={open} id={open} onClose={() => { setOpen(null); void load() }} />
  if (!shows) return null
  return (
    <Page title="Presentations" actions={<><Button icon={FolderOpen} onClick={bring}>Open a PowerPoint</Button><Button icon={ListTree} onClick={() => setMaking('outline')}>From an outline</Button><Button tone="bulb" icon={Plus} onClick={() => setMaking('blank')}>New presentation</Button></>}>
      <style>{SLIDE_CSS}</style>
      {!shows.length ? <Empty icon={Presentation} title="Make some slides">Start from a design, open a PowerPoint file, or paste an outline and get the slides made for you.</Empty> : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-6">{shows.map((s) => { const first = s.first ? JSON.parse(s.first) : null; return (
          <li key={s.id} className="group relative"><button type="button" onClick={() => setOpen(s.id)} className="w-full text-left"><span className="block w-fit overflow-hidden rounded-lg ring-bulb group-hover:ring-2">{first?.slide ? <SlideView slide={first.slide} look={lookOf(first.theme)} width={250} hints /> : <span className="block h-35 w-62 bg-raised" />}</span><span className="mt-2 block truncate pr-10 font-semibold">{s.title || 'Untitled presentation'}</span><span className="text-xs text-dim">{date(s.updatedAt)}</span></button>
            <IconButton icon={Trash2} label={`Delete ${s.title || 'presentation'}`} onClick={() => setDeleting(s)} className="absolute! right-0 bottom-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" /></li>) })}</ul>
      )}
      {making && <Modal title="New presentation" onClose={() => setMaking(null)} className="w-[780px]"><div className="flex flex-col gap-4 p-6">
        <h2 className="display text-lg">{making === 'outline' ? 'From an outline' : 'Pick a design'}</h2>
        {making === 'outline' && <textarea autoFocus aria-label="Outline" value={outline} onChange={(e) => setOutline(e.target.value)} placeholder={'Our trip to Colorado\nWhere we’re going\n- Denver\n- Rocky Mountain National Park\nWhat it costs\n- Flights\n- Hotel'} className="h-52 rounded-md border border-line bg-bg p-3 leading-relaxed outline-none focus:border-bulb" />}
        {making === 'outline' && <p className="text-dim">Each line becomes a slide. Lines that start with a dash go under the slide above. Then pick a design.</p>}
        <div className="grid grid-cols-4 gap-4">{LOOKS.map((l) => <button key={l.id} type="button" disabled={making === 'outline' && !outline.trim()} onClick={() => create(making === 'outline' ? outline.trim().split('\n')[0].replace(/^[#\s-]+/, '') : '', making === 'outline' ? fromOutline(outline, l.id) : emptyShow(l.id))} className="text-left hover:text-bulb disabled:opacity-40"><span className="block overflow-hidden rounded border border-line"><SlideView slide={slideFrom('title')} look={l} width={168} hints /></span><span className="mt-1 block font-semibold">{l.name}</span></button>)}</div>
      </div></Modal>}
      {deleting && <FormModal title="Delete this presentation?" action="Delete" danger onClose={() => setDeleting(null)} onSubmit={() => { api.deleteShow(deleting.id).then(load, fail); setDeleting(null) }}><p className="text-dim">“{deleting.title || 'Untitled presentation'}” can’t be recovered. Copies you saved as PowerPoint or PDF aren’t affected.</p></FormModal>}
    </Page>
  )
}
