import { useEffect, useMemo, useRef, useState, type PointerEvent as Pointer } from 'react'
import { ArrowLeft, Copy, FileDown, FilePlus2, FileStack, Highlighter, ImagePlus, Keyboard, MousePointer2, PenLine, PenTool, RotateCcw, RotateCw, Scissors, Signature, Square, SquareDashed, SquareSlash, Trash2, Type, Undo2, Volume2, X } from 'lucide-react'
import type { PickedFile } from '@shared/types'
import { api } from '../api'
import { AloudBar } from '../components/AloudBar'
import { Button, Empty, FormModal, IconButton, Modal, Page, TextInput } from '../components/ui'
import { count } from '../format'
import { buildPdf, drawPage, fieldsOf, fontOf, LEADING, NeedsPassword, openPdf, PLAIN, textOf, wrap, type Field, type Mark, type PdfPage, type SaveOptions, type Source } from '../pdf/engine'
import { closeAloud, readAloud, useAloud } from '../state/aloud'
import { fail, notify } from '../state/data'

// Kept outside so leaving the page doesn't lose what's open.
let kept: { sources: Source[]; pages: PdfPage[] } = { sources: [], pages: [] }
const thumbs = new Map<string, Promise<string>>()
const thumb = (s: Source, index: number) => {
  const key = `${s.id}/${index}`
  if (!thumbs.has(key)) thumbs.set(key, s.doc.getPage(index + 1).then((p) => drawPage(s, index, 300 / Math.max(...p.view.slice(2)))).then((c) => c.toDataURL('image/jpeg', 0.8)))
  return thumbs.get(key)!
}

export default function PdfView() {
  const [{ sources, pages }, setState] = useState(kept)
  const [past, setPast] = useState<(typeof kept)[]>([])
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [anchor, setAnchor] = useState<number | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [locked, setLocked] = useState<PickedFile | null>(null)
  const [saving, setSaving] = useState(false)
  const [splitting, setSplitting] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [drop, setDrop] = useState<number | null>(null)
  const dragging = useRef(false)
  const talking = useAloud((s) => s.open)
  kept = { sources, pages }
  const change = (next: PdfPage[]) => { setPast((p) => [...p.slice(-40), { sources, pages }]); setState({ sources, pages: next }) }
  const add = async (files: PickedFile[], password?: string) => {
    for (const file of files) {
      try {
        if (!/\.pdf$/i.test(file.name)) { await addPicture(file); continue }
        const got = await openPdf(file, password)
        setState((s) => ({ sources: [...s.sources, got.source], pages: [...s.pages, ...got.pages] }))
        setLocked(null)
      } catch (e) { if (e instanceof NeedsPassword) { setLocked(file); if (password) notify(e.message, true) } else fail(e) }
    }
  }
  /** A picture becomes a page of its own. */
  const addPicture = async (file: PickedFile) => {
    const { PDFDocument } = await import('pdf-lib')
    const doc = await PDFDocument.create()
    const bitmap = await createImageBitmap(new Blob([file.data as Uint8Array<ArrayBuffer>]))
    const canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height })
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
    const image = await doc.embedJpg(canvas.toDataURL('image/jpeg', 0.92))
    const scale = Math.min(1, 792 / Math.max(image.width, image.height))
    doc.addPage([image.width * scale, image.height * scale]).drawImage(image, { x: 0, y: 0, width: image.width * scale, height: image.height * scale })
    await add([{ name: `${file.name}.pdf`, data: await doc.save() }])
  }
  const open = () => api.pickFiles('Open PDFs or pictures', ['pdf', 'jpg', 'jpeg', 'png', 'webp'], true).then((f) => add(f), fail)
  const undo = () => { const before = past.at(-1); if (before) { setPast(past.slice(0, -1)); setState((s) => ({ sources: s.sources, pages: before.pages })) } }
  const some = pages.filter((p) => chosen.has(p.id))
  const target = some.length ? some : pages
  const turn = (by: number) => change(pages.map((p) => (target.includes(p) ? { ...p, turn: (p.turn + by + 360) % 360 } : p)))
  const select = (e: React.MouseEvent, i: number) => {
    const next = new Set(e.ctrlKey || e.shiftKey ? chosen : [])
    if (e.shiftKey && anchor !== null) for (let n = Math.min(anchor, i); n <= Math.max(anchor, i); n++) next.add(pages[n].id)
    else if (next.has(pages[i].id)) next.delete(pages[i].id)
    else next.add(pages[i].id)
    if (!e.shiftKey) setAnchor(i)
    setChosen(next)
  }
  const place = (at: number) => { const moving = pages.filter((p) => chosen.has(p.id)); const before = pages.slice(0, at).filter((p) => !chosen.has(p.id)); change([...before, ...moving, ...pages.filter((p) => !chosen.has(p.id) && !before.includes(p))]) }
  const work = async (label: string, job: () => Promise<void>) => { setBusy(label); try { await job() } catch (e) { fail(e) } finally { setBusy(null) } }
  const name = sources[0]?.name.replace(/\.pdf$/i, '') ?? 'Document'
  const save = (list: PdfPage[], options: SaveOptions, tail = '') => work('Saving…', async () => {
    const data = await buildPdf(sources, list, options, (n) => setBusy(`Saving… ${Math.round(n * 100)}%`))
    const file = await api.saveFileAs(`${name}${tail || (sources.length > 1 ? ' (joined)' : ' (edited)')}.pdf`, data)
    if (file) notify(`Saved ${file}, ${data.length > 1e6 ? `${(data.length / 1e6).toFixed(1)} MB` : `${Math.round(data.length / 1e3)} KB`}`)
  })
  const split = (every: number) => work('Splitting…', async () => {
    const files: PickedFile[] = []
    for (let n = 0; n < pages.length; n += every) files.push({ name: `${name}, ${every === 1 ? `page ${n + 1}` : `pages ${n + 1} to ${Math.min(pages.length, n + every)}`}.pdf`, data: await buildPdf(sources, pages.slice(n, n + every)) })
    const folder = await api.saveFilesAs(files)
    if (folder) notify(`Saved ${count(files.length, 'PDF')} in ${folder}`)
  })
  const aloud = () => (talking ? closeAloud() : void textOf(sources, target).then((t) => (t.trim() ? readAloud(t, 0, {}) : notify('There’s no text in this PDF. It’s probably a scan.', true)), fail))

  const now = pages.find((p) => p.id === editing)
  if (now) return <PageEditor key={now.id} page={now} number={pages.indexOf(now)} total={pages.length} source={sources.find((s) => s.id === now.source)!} onGo={(by) => setEditing(pages[pages.indexOf(now) + by]?.id ?? editing)} onChange={(marks) => change(pages.map((p) => (p.id === now.id ? { ...p, marks } : p)))}
    onValue={(field, value) => setState((s) => ({ ...s, sources: s.sources.map((x) => (x.id === now.source ? { ...x, values: { ...x.values, [field]: value } } : x)) }))} onUndo={undo} onSave={() => setSaving(true)} onClose={() => setEditing(null)}>
    {saving && <SaveDialog count={pages.length} form={sources.some((s) => Object.keys(s.values).length > 0)} onClose={() => setSaving(false)} onSave={(o) => { setSaving(false); void save(pages, o) }} />}
  </PageEditor>

  return (
    <div className="flex h-full flex-col" onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()} onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); void Promise.all([...e.dataTransfer.files].map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) }))).then((f) => add(f)) }}
      onKeyDown={(e) => { if (e.key === 'Delete' && some.length) { change(pages.filter((p) => !chosen.has(p.id))); setChosen(new Set()) } else if (e.ctrlKey && e.key === 'z') undo(); else if (e.ctrlKey && e.key === 'a') { e.preventDefault(); setChosen(new Set(pages.map((p) => p.id))) } }}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Page title="PDF tools" actions={pages.length > 0 && <><Button onClick={() => { setState({ sources: [], pages: [] }); setPast([]); setChosen(new Set()); thumbs.clear() }}>Close all</Button><Button icon={FilePlus2} onClick={open}>Add files</Button><Button tone="bulb" icon={FileDown} disabled={!!busy} onClick={() => setSaving(true)}>{busy ?? 'Save as PDF'}</Button></>}>
          {!pages.length ? <Empty icon={FileStack} title="Open a PDF" actions={<Button tone="bulb" big icon={FilePlus2} onClick={open}>Choose files</Button>}>Join files, move and delete pages, fill in forms, sign, add text, highlight, black things out, or make a big PDF smaller. You can drop files here too.</Empty> : <>
            <div className="sticky top-0 z-10 -mx-2 flex flex-wrap items-center gap-1 rounded-lg bg-page px-2 py-1.5">
              <span className="min-w-32 pr-3 text-dim">{some.length ? `${count(some.length, 'page')} selected` : count(pages.length, 'page')}</span>
              <Button tone="ghost" icon={PenLine} onClick={() => setEditing((some[0] ?? pages[0]).id)}>Edit and sign</Button><IconButton icon={RotateCcw} label="Turn left" onClick={() => turn(-90)} /><IconButton icon={RotateCw} label="Turn right" onClick={() => turn(90)} />
              <IconButton icon={Copy} label="Duplicate" disabled={!some.length} onClick={() => change(pages.flatMap((p) => (chosen.has(p.id) ? [p, { ...p, id: crypto.randomUUID() }] : [p])))} /><IconButton icon={Trash2} label="Delete pages" disabled={!some.length} onClick={() => { change(pages.filter((p) => !chosen.has(p.id))); setChosen(new Set()) }} />
              <Button tone="ghost" icon={FileDown} disabled={!some.length || !!busy} onClick={() => void save(some, PLAIN, ' (pages)')}>Save selected</Button><Button tone="ghost" icon={Scissors} disabled={pages.length < 2 || !!busy} onClick={() => setSplitting(true)}>Split</Button><IconButton icon={Volume2} label="Read aloud" active={talking} onClick={aloud} /><IconButton icon={Undo2} label="Undo" disabled={!past.length} onClick={undo} />
            </div>
            <ol className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-4 gap-y-6" onDragOver={(e) => dragging.current && e.preventDefault()} onDrop={() => { if (dragging.current && drop !== null) place(drop); dragging.current = false; setDrop(null) }}>
              {pages.map((p, i) => (
                <li key={p.id} className="relative" onDragOver={(e) => { if (!dragging.current) return; const box = e.currentTarget.getBoundingClientRect(); setDrop(e.clientX > box.left + box.width / 2 ? i + 1 : i) }}>
                  {drop === i && <i className="absolute -left-2.5 h-44 w-1 rounded bg-bulb" />}{drop === i + 1 && i === pages.length - 1 && <i className="absolute -right-2.5 h-44 w-1 rounded bg-bulb" />}
                  <button type="button" draggable aria-pressed={chosen.has(p.id)} aria-label={`Page ${i + 1}`} onClick={(e) => select(e, i)} onDoubleClick={() => setEditing(p.id)} onDragStart={() => { dragging.current = true; if (!chosen.has(p.id)) setChosen(new Set([p.id])) }} onDragEnd={() => { dragging.current = false; setDrop(null) }}
                    className={`flex h-44 w-full items-center justify-center rounded-lg p-2 ${chosen.has(p.id) ? 'bg-raised outline-2 outline-bulb' : 'hover:bg-card'}`}><Thumb page={p} source={sources.find((s) => s.id === p.source)!} /></button>
                  <div className="pt-1 text-center text-dim tabular-nums">{i + 1}</div>
                </li>
              ))}
            </ol>
          </>}
        </Page>
      </div>
      <AloudBar />
      {locked && <Password file={locked} onClose={() => setLocked(null)} onOpen={(p) => void add([locked], p)} />}
      {saving && <SaveDialog count={pages.length} form={sources.some((s) => Object.keys(s.values).length > 0)} onClose={() => setSaving(false)} onSave={(o) => { setSaving(false); void save(pages, o) }} />}
      {splitting && <Split total={pages.length} onClose={() => setSplitting(false)} onSplit={(n) => { setSplitting(false); void split(n) }} />}
    </div>
  )
}

function Thumb({ page, source }: { page: PdfPage; source: Source }) {
  const [src, setSrc] = useState('')
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    // Long files only draw the pages that scroll into view.
    const watch = new IntersectionObserver(([e]) => { if (e.isIntersecting) { watch.disconnect(); thumb(source, page.index).then(setSrc, () => {}) } }, { rootMargin: '400px' })
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [source, page.index])
  const scale = 156 / Math.max(page.w, page.h)
  return <span ref={box} className="relative block bg-white shadow-lg" style={{ width: page.w * scale, height: page.h * scale, rotate: `${page.turn}deg`, ...(page.turn % 180 ? { scale: String(Math.min(1, 134 / (page.h * scale))) } : {}) }}>{src && <img src={src} alt="" draggable={false} className="size-full" />}<Marks marks={page.marks} w={page.w} h={page.h} /></span>
}

function Password({ file, onClose, onOpen }: { file: PickedFile; onClose: () => void; onOpen: (password: string) => void }) {
  const [password, setPassword] = useState('')
  return <FormModal title={`${file.name} is locked`} action="Open" onClose={onClose} onSubmit={() => onOpen(password)}><TextInput autoFocus type="password" aria-label="Password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} /><p className="text-dim">The copy you save won’t have a password.</p></FormModal>
}

function Split({ total, onClose, onSplit }: { total: number; onClose: () => void; onSplit: (every: number) => void }) {
  const [every, setEvery] = useState('1')
  const n = Math.max(1, Math.min(total, Math.floor(Number(every)) || 1))
  return <FormModal title="Split into several PDFs" action={`Make ${count(Math.ceil(total / n), 'PDF')}`} onClose={onClose} onSubmit={() => onSplit(n)}><label className="flex items-center gap-3">Pages in each file<TextInput autoFocus type="number" min={1} max={total} value={every} onChange={(e) => setEvery(e.target.value)} className="w-24" /></label></FormModal>
}

function SaveDialog({ count: pages, form, onClose, onSave }: { count: number; form: boolean; onClose: () => void; onSave: (options: SaveOptions) => void }) {
  const [o, set] = useState<SaveOptions>(PLAIN)
  const select = 'h-9 rounded-md bg-raised px-3'
  return (
    <FormModal title={`Save ${count(pages, 'page')}`} action="Save" onClose={onClose} onSubmit={() => onSave(o)}>
      <label className="flex items-center justify-between">File size<select className={select} value={o.smaller} onChange={(e) => set({ ...o, smaller: e.target.value as SaveOptions['smaller'] })}><option value="no">Keep full quality</option><option value="some">Smaller, good for email</option><option value="most">Smallest</option></select></label>
      <label className="flex items-center justify-between">Page numbers<select className={select} value={o.numbers} onChange={(e) => set({ ...o, numbers: e.target.value as SaveOptions['numbers'] })}><option value="none">None</option><option value="left">Bottom left</option><option value="center">Bottom center</option><option value="right">Bottom right</option></select></label>
      {o.numbers !== 'none' && <label className="flex items-center justify-between">Start at<TextInput type="number" className="w-24" value={o.from} onChange={(e) => set({ ...o, from: Math.floor(Number(e.target.value)) || 0 })} /></label>}
      <label className="flex items-center justify-between gap-4">Watermark<TextInput className="w-56" placeholder="DRAFT" value={o.stamp} onChange={(e) => set({ ...o, stamp: e.target.value })} /></label>
      {form && <label className="flex items-center gap-2.5"><input type="checkbox" className="size-4 accent-bulb" checked={o.flatten} onChange={(e) => set({ ...o, flatten: e.target.checked })} />Lock the form so answers can’t be changed</label>}
    </FormModal>
  )
}

// ---------------------------------------------------------------- one page, up close

type Tool = 'move' | 'text' | 'ink' | 'highlight' | 'cover' | 'redact' | 'box'
const TOOLS: [Tool, string, typeof Type][] = [['move', 'Select and fill in', MousePointer2], ['text', 'Text', Type], ['ink', 'Draw', PenTool], ['highlight', 'Highlight', Highlighter], ['box', 'Box', Square], ['cover', 'White out', SquareDashed], ['redact', 'Black out for good', SquareSlash]]
const measure = document.createElement('canvas').getContext('2d')!

/** Marks drawn over the page. */
function Marks({ marks, w, h, selected, onDown }: { marks: Mark[]; w: number; h: number; selected?: string | null; onDown?: (e: Pointer, m: Mark, corner: boolean) => void }) {
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="absolute inset-0 size-full" style={{ pointerEvents: 'none' }} aria-hidden={!onDown}>
      {marks.map((m) => {
        const box = { x: m.x, y: m.y, width: m.w, height: m.h }
        let shape
        if (m.kind === 'text') { measure.font = fontOf(m); shape = <g style={{ font: fontOf(m) }} fill={m.color}>{wrap(m.text, m.w, (s) => measure.measureText(s).width).map((l, i) => <text key={i} x={m.x} y={m.y + m.size * (0.93 + i * LEADING)} style={{ whiteSpace: 'pre' }}>{l}</text>)}</g> }
        else if (m.kind === 'image') shape = <image href={m.src} {...box} preserveAspectRatio="none" />
        else if (m.kind === 'ink') shape = <path d={m.points.map((s) => `M${s.map(([x, y]) => `${m.x + x} ${m.y + y}`).join('L')}${s.length === 1 ? 'h.01' : ''}`).join('')} fill="none" stroke={m.color} strokeWidth={m.width} strokeLinecap="round" strokeLinejoin="round" />
        else if (m.kind === 'box') shape = <rect {...box} fill="none" stroke={m.color} strokeWidth={1.5} />
        else shape = <rect {...box} fill={m.kind === 'redact' ? '#000' : m.color} style={m.kind === 'highlight' ? { mixBlendMode: 'multiply' } : undefined} />
        return (
          <g key={m.id}>{shape}
            {onDown && <rect {...box} fill="transparent" stroke={m.id === selected ? '#0b84ff' : 'none'} strokeDasharray="4 3" style={{ pointerEvents: 'all', cursor: 'move' }} onPointerDown={(e) => onDown(e, m, false)} />}
            {onDown && m.id === selected && <rect x={m.x + m.w - 5} y={m.y + m.h - 5} width={10} height={10} rx={2} fill="#0b84ff" style={{ pointerEvents: 'all', cursor: 'nwse-resize' }} onPointerDown={(e) => onDown(e, m, true)} />}
          </g>
        )
      })}
    </svg>
  )
}

function PageEditor({ page, number, total, source, onGo, onChange, onValue, onUndo, onSave, onClose, children }: { page: PdfPage; number: number; total: number; source: Source; onGo: (by: number) => void; onChange: (marks: Mark[]) => void; onValue: (field: string, value: string | boolean) => void; onUndo: () => void; onSave: () => void; onClose: () => void; children?: React.ReactNode }) {
  const [tool, setTool] = useState<Tool>('move')
  const [marks, setMarks] = useState(page.marks)
  const [selected, setSelected] = useState<string | null>(null)
  const [writing, setWriting] = useState<string | null>(null)
  const [color, setColor] = useState('#1a3fbf')
  const [size, setSize] = useState(12)
  const [font, setFont] = useState<'Helvetica' | 'Times' | 'Courier'>('Helvetica')
  const [picture, setPicture] = useState('')
  const [fields, setFields] = useState<Field[]>([])
  const [zoom, setZoom] = useState(1.25)
  const [signing, setSigning] = useState(false)
  const sheet = useRef<HTMLDivElement>(null)
  const act = useRef<{ kind: 'draw' | 'ink' | 'move' | 'size'; id: string; x: number; y: number; start: Mark } | null>(null)
  useEffect(() => setMarks(page.marks), [page.marks])
  useEffect(() => { let on = true; void (async () => {
    const list = source.locked ? [] : await fieldsOf(source, page.index).catch(() => [])
    const canvas = await drawPage(source, page.index, 2.2, list.length > 0)
    if (on) { setFields(list); setPicture(canvas.toDataURL('image/png')) }
  })().catch(fail); return () => { on = false } }, [source.id, page.index]) // eslint-disable-line react-hooks/exhaustive-deps

  const at = (e: Pointer) => {
    // The page may be turned, so go through its middle, which never moves.
    const box = sheet.current!.getBoundingClientRect()
    const [dx, dy] = [e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2]
    const a = (-page.turn * Math.PI) / 180
    return { x: (dx * Math.cos(a) - dy * Math.sin(a)) / zoom + page.w / 2, y: (dx * Math.sin(a) + dy * Math.cos(a)) / zoom + page.h / 2 }
  }
  const latest = useRef(marks)
  latest.current = marks
  const patch = (id: string, p: Partial<Mark>) => setMarks((l) => l.map((m) => (m.id === id ? ({ ...m, ...p } as Mark) : m)))
  const commit = (next: Mark[]) => { setMarks(next); onChange(next) }
  const down = (e: Pointer) => {
    if (e.button) return
    const { x, y } = at(e)
    if (writing) return void finish()
    if (tool === 'move') return setSelected(null)
    const id = crypto.randomUUID()
    if (tool === 'text') {
      // Otherwise the click takes the focus away from the new text box.
      e.preventDefault()
      const mark: Mark = { id, kind: 'text', x, y: y - size * 0.6, w: Math.min(260, page.w - x - 8), h: size * LEADING, text: '', size, color, font, bold: false }
      setMarks([...marks, mark]); setSelected(id); setWriting(id); setTool('move')
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    const start: Mark = tool === 'ink' ? { id, kind: 'ink', x: 0, y: 0, w: 0, h: 0, points: [[[x, y]]], color, width: Math.max(1, size / 7) } : { id, kind: tool, x, y, w: 0, h: 0, color: tool === 'highlight' ? '#ffe45c' : tool === 'cover' ? '#ffffff' : color }
    act.current = { kind: tool === 'ink' ? 'ink' : 'draw', id, x, y, start }
    setMarks([...marks, start])
  }
  const grab = (e: Pointer, m: Mark, corner: boolean) => {
    if (tool !== 'move' || writing) return
    e.stopPropagation()
    sheet.current!.setPointerCapture(e.pointerId)
    act.current = { kind: corner ? 'size' : 'move', id: m.id, ...at(e), start: m }
    setSelected(m.id)
  }
  const drag = (e: Pointer) => {
    const a = act.current
    if (!a) return
    const { x, y } = at(e)
    if (a.kind === 'ink') setMarks((l) => l.map((m) => (m.id === a.id && m.kind === 'ink' ? { ...m, points: [[...m.points[0], [x, y]]] } : m)))
    else if (a.kind === 'draw') patch(a.id, { x: Math.min(a.x, x), y: Math.min(a.y, y), w: Math.abs(x - a.x), h: Math.abs(y - a.y) })
    else if (a.kind === 'move') patch(a.id, { x: a.start.x + x - a.x, y: a.start.y + y - a.y })
    else {
      const w = Math.max(8, a.start.w + x - a.x)
      const h = a.start.kind === 'image' ? (w * a.start.h) / a.start.w : Math.max(6, a.start.h + y - a.y)
      if (a.start.kind === 'ink') { const s = w / a.start.w; patch(a.id, { w, h: a.start.h * s, points: a.start.points.map((l) => l.map(([px, py]) => [px * s, py * s])) } as Partial<Mark>) } else patch(a.id, { w, h })
    }
  }
  const up = () => {
    const a = act.current
    act.current = null
    if (!a) return
    let next = latest.current
    if (a.kind === 'ink') next = next.map((m) => {
      if (m.id !== a.id || m.kind !== 'ink') return m
      const [xs, ys] = [m.points[0].map((p) => p[0]), m.points[0].map((p) => p[1])]
      const [x, y] = [Math.min(...xs), Math.min(...ys)]
      return { ...m, x, y, w: Math.max(4, Math.max(...xs) - x), h: Math.max(4, Math.max(...ys) - y), points: [m.points[0].map(([px, py]) => [px - x, py - y])] }
    })
    if (a.kind === 'draw') { const m = next.find((k) => k.id === a.id)!; if (m.w < 3 || m.h < 3) return setMarks(next.filter((k) => k !== m)) }
    commit(next)
  }
  const finish = () => {
    const id = writing
    setWriting(null)
    commit(latest.current.flatMap((m) => { if (m.id !== id || m.kind !== 'text') return [m]; if (!m.text.trim()) return []; measure.font = fontOf(m); return [{ ...m, h: wrap(m.text, m.w, (s) => measure.measureText(s).width).length * m.size * LEADING }] }))
  }
  const put = (src: string, wide: number) => {
    const image = new Image()
    image.onload = () => {
      const w = Math.min(wide, page.w * 0.6)
      const h = (w * image.naturalHeight) / image.naturalWidth
      const id = crypto.randomUUID()
      commit([...latest.current, { id, kind: 'image', src, x: (page.w - w) / 2, y: page.h * 0.6, w, h }])
      setSelected(id)
      setTool('move')
    }
    image.src = src
  }
  const mark = marks.find((m) => m.id === selected)
  const restyle = (p: object) => mark && commit(marks.map((m) => (m.id === mark.id ? ({ ...m, ...p } as Mark) : m)))
  const remove = () => { commit(marks.filter((m) => m.id !== selected)); setSelected(null) }
  const pickColor = (c: string) => { setColor(c); if (mark && mark.kind !== 'image') restyle({ color: c }) }
  const [w, h] = page.turn % 180 ? [page.h, page.w] : [page.w, page.h]
  const writingMark = marks.find((m) => m.id === writing)
  return (
    <div className="flex h-full flex-col" tabIndex={-1} onKeyDown={(e) => { if (/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) return; if (e.key === 'Delete' && mark) remove(); else if (e.ctrlKey && e.key === 'z') onUndo(); else if (e.key === 'Escape') { setSelected(null); setTool('move') } }}>
      <header className="flex flex-wrap items-center gap-1 border-b border-line px-5 pb-2">
        <IconButton icon={ArrowLeft} label="All pages" onClick={onClose} />
        {TOOLS.map(([id, label, icon]) => <IconButton key={id} icon={icon} label={label} active={tool === id} onClick={() => { setTool(id); if (id !== 'move') setSelected(null) }} />)}
        <Button tone="ghost" icon={Signature} onClick={() => setSigning(true)}>Sign</Button><IconButton icon={ImagePlus} label="Add a picture" onClick={() => api.pickFiles('Choose a picture', ['png', 'jpg', 'jpeg', 'webp'], false).then(([f]) => { if (f) { const reader = new FileReader(); reader.onload = () => put(reader.result as string, 220); reader.readAsDataURL(new Blob([f.data as Uint8Array<ArrayBuffer>], { type: /png$/i.test(f.name) ? 'image/png' : /webp$/i.test(f.name) ? 'image/webp' : 'image/jpeg' })) } }, fail)} />
        <i className="mx-1 h-6 w-px bg-line" />
        <input type="color" aria-label="Color" title="Color" value={mark && 'color' in mark ? mark.color : color} onChange={(e) => pickColor(e.target.value)} className="h-7 w-9 rounded bg-transparent" />
        <select aria-label="Text size" value={mark?.kind === 'text' ? mark.size : size} onChange={(e) => { const s = Number(e.target.value); setSize(s); if (mark?.kind === 'text') restyle({ size: s, h: (mark.h * s) / mark.size }) }} className="h-8 rounded bg-raised px-2">{[8, 9, 10, 11, 12, 14, 16, 18, 22, 28, 36, 48].map((s) => <option key={s}>{s}</option>)}</select>
        <select aria-label="Font" value={mark?.kind === 'text' ? mark.font : font} onChange={(e) => { const f = e.target.value as typeof font; setFont(f); if (mark?.kind === 'text') restyle({ font: f }) }} className="h-8 rounded bg-raised px-2"><option value="Helvetica">Plain</option><option value="Times">Serif</option><option value="Courier">Typewriter</option></select>
        <IconButton icon={Trash2} label="Delete" disabled={!mark} onClick={remove} /><IconButton icon={Undo2} label="Undo" onClick={onUndo} />
        <div className="ml-auto flex items-center gap-1"><button type="button" aria-label="Zoom out" className="size-8 rounded hover:bg-raised" onClick={() => setZoom(Math.max(0.5, zoom - 0.25))}>−</button><span className="w-12 text-center text-dim tabular-nums">{Math.round(zoom * 100)}%</span><button type="button" aria-label="Zoom in" className="size-8 rounded hover:bg-raised" onClick={() => setZoom(Math.min(4, zoom + 0.25))}>+</button>
          <Button disabled={number === 0} onClick={() => onGo(-1)}>Back a page</Button><span className="px-2 text-dim tabular-nums">{number + 1} of {total}</span><Button disabled={number === total - 1} onClick={() => onGo(1)}>Next page</Button><Button tone="bulb" icon={FileDown} onClick={onSave}>Save</Button></div>
      </header>
      {fields.length > 0 && <p className="flex items-center gap-2 bg-card px-6 py-2 text-dim"><Keyboard size={16} /> This page is a form. Click a blue box and type.</p>}
      <div className="min-h-0 flex-1 overflow-auto bg-raised p-8">
        <div className="relative mx-auto" style={{ width: w * zoom, height: h * zoom }}>
          <div ref={sheet} onPointerDown={down} onPointerMove={drag} onPointerUp={up} className="absolute top-1/2 left-1/2 bg-white shadow-xl" style={{ width: page.w * zoom, height: page.h * zoom, translate: '-50% -50%', rotate: `${page.turn}deg`, cursor: tool === 'move' ? 'default' : tool === 'text' ? 'text' : 'crosshair' }}>
            {picture && <img src={picture} alt={`Page ${number + 1}`} draggable={false} className="size-full" />}
            {fields.map((f, i) => <FormField key={i} field={f} value={source.values[f.name]} zoom={zoom} onChange={(v) => onValue(f.name, v)} />)}
            <Marks marks={writingMark ? marks.filter((m) => m !== writingMark) : marks} w={page.w} h={page.h} selected={selected} onDown={grab} />
            {mark?.kind === 'text' && !writing && <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => setWriting(mark.id)} className="absolute rounded bg-[#0b84ff] px-2 py-0.5 text-xs text-white" style={{ left: mark.x * zoom, top: mark.y * zoom - 24 }}>Edit text</button>}
            {writingMark?.kind === 'text' && <textarea autoFocus aria-label="Text" value={writingMark.text} onPointerDown={(e) => e.stopPropagation()} onChange={(e) => patch(writingMark.id, { text: e.target.value })} onBlur={finish} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') e.currentTarget.blur() }}
              className="absolute resize-none overflow-hidden bg-[#0b84ff14] outline-1 outline-[#0b84ff]" style={{ left: writingMark.x * zoom, top: writingMark.y * zoom, width: writingMark.w * zoom, height: Math.max(1, writingMark.text.split('\n').length + 1) * writingMark.size * LEADING * zoom, font: fontOf({ ...writingMark, size: writingMark.size * zoom }), lineHeight: LEADING, color: writingMark.color }} />}
          </div>
        </div>
      </div>
      {signing && <Sign onClose={() => setSigning(false)} onSign={(src) => { setSigning(false); put(src, 170) }} />}
      {children}
    </div>
  )
}

function FormField({ field: f, value, zoom, onChange }: { field: Field; value: string | boolean | undefined; zoom: number; onChange: (v: string | boolean) => void }) {
  const style = { left: f.x * zoom, top: f.y * zoom, width: f.w * zoom, height: f.h * zoom, fontSize: Math.min(f.lines ? 11 : f.h * 0.62, 12) * zoom }
  const common = { 'aria-label': f.name, style, onPointerDown: (e: Pointer) => e.stopPropagation() }
  const look = 'absolute bg-[#0b84ff1f] px-0.5 text-black outline-none focus:outline-2 focus:outline-[#0b84ff]'
  const now = value ?? (f.kind === 'check' ? f.value !== 'Off' && f.value !== '' : f.value)
  if (f.kind === 'check') return <input type="checkbox" {...common} className="absolute accent-[#0b84ff]" checked={!!now} onChange={(e) => onChange(e.target.checked)} />
  if (f.kind === 'radio') return <input type="radio" {...common} className="absolute accent-[#0b84ff]" name={f.name} checked={now === f.on} onChange={() => onChange(f.on)} />
  if (f.kind === 'choice') return <select {...common} className={look} value={String(now)} onChange={(e) => onChange(e.target.value)}><option value="" />{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
  return f.lines ? <textarea {...common} className={`${look} resize-none`} value={String(now)} onChange={(e) => onChange(e.target.value)} /> : <input {...common} className={look} value={String(now)} onChange={(e) => onChange(e.target.value)} />
}

const HANDS = ['"Segoe Script"', '"Ink Free"', '"Brush Script MT"', '"Lucida Handwriting"']

function Sign({ onClose, onSign }: { onClose: () => void; onSign: (src: string) => void }) {
  const [saved, setSaved] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('signatures') ?? '[]') } catch { return [] } })
  const [mode, setMode] = useState<'draw' | 'type'>('draw')
  const [strokes, setStrokes] = useState<[number, number][][]>([])
  const [text, setText] = useState('')
  const [hand, setHand] = useState(HANDS[0])
  const drawing = useRef(false)
  const path = useMemo(() => strokes.map((s) => `M${s.map((p) => p.join(' ')).join('L')}${s.length === 1 ? 'h.01' : ''}`).join(''), [strokes])
  const use = () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 1500, height: 480 })
    const c = canvas.getContext('2d')!
    c.fillStyle = c.strokeStyle = '#14285f'
    if (mode === 'draw') { c.scale(3, 3); c.lineWidth = 2.6; c.lineCap = c.lineJoin = 'round'; c.stroke(new Path2D(path)) } else { c.font = `190px ${hand}, cursive`; c.fillText(text, 40, 300, 1420) }
    // Trim to the ink.
    const { data } = c.getImageData(0, 0, 1500, 480)
    let [x1, y1, x2, y2] = [1500, 480, 0, 0]
    for (let i = 3; i < data.length; i += 4) if (data[i]) { const n = (i - 3) / 4; const [x, y] = [n % 1500, Math.floor(n / 1500)]; x1 = Math.min(x1, x); x2 = Math.max(x2, x); y1 = Math.min(y1, y); y2 = Math.max(y2, y) }
    if (x2 < x1) return notify('Sign first.', true)
    const out = Object.assign(document.createElement('canvas'), { width: x2 - x1 + 9, height: y2 - y1 + 9 })
    out.getContext('2d')!.drawImage(canvas, 4 - x1, 4 - y1)
    const src = out.toDataURL('image/png')
    const next = [src, ...saved].slice(0, 4)
    try { localStorage.setItem('signatures', JSON.stringify(next)) } catch { /* It still works this once. */ }
    onSign(src)
  }
  const spot = (e: Pointer<SVGSVGElement>): [number, number] => { const b = e.currentTarget.getBoundingClientRect(); return [+(((e.clientX - b.left) / b.width) * 500).toFixed(1), +(((e.clientY - b.top) / b.height) * 160).toFixed(1)] }
  return (
    <Modal title="Your signature" onClose={onClose} className="w-[580px]">
      <div className="flex flex-col gap-4 p-6">
        <h2 className="display text-lg">Your signature</h2>
        {saved.length > 0 && <div className="flex flex-wrap gap-2">{saved.map((s) => <span key={s} className="relative"><button type="button" aria-label="Use this signature" onClick={() => onSign(s)} className="flex h-16 w-36 items-center justify-center rounded-md bg-white p-2 hover:outline-2 hover:outline-bulb"><img src={s} alt="" className="max-h-full" /></button><button type="button" aria-label="Forget this signature" onClick={() => { const next = saved.filter((x) => x !== s); setSaved(next); localStorage.setItem('signatures', JSON.stringify(next)) }} className="absolute -top-1.5 -right-1.5 rounded-full bg-raised p-0.5"><X size={12} /></button></span>)}</div>}
        <div className="flex gap-1"><Button tone={mode === 'draw' ? 'plain' : 'ghost'} onClick={() => setMode('draw')}>Draw</Button><Button tone={mode === 'type' ? 'plain' : 'ghost'} onClick={() => setMode('type')}>Type</Button></div>
        {mode === 'draw' ? <svg viewBox="0 0 500 160" role="img" aria-label="Sign here with the mouse" className="w-full touch-none rounded-md bg-white" style={{ cursor: 'crosshair' }} onPointerDown={(e) => { drawing.current = true; e.currentTarget.setPointerCapture(e.pointerId); const p = spot(e); setStrokes((s) => [...s, [p]]) }} onPointerMove={(e) => { if (drawing.current) { const p = spot(e); setStrokes((s) => [...s.slice(0, -1), [...s.at(-1)!, p]]) } }} onPointerUp={() => (drawing.current = false)}><path d="M40 125H460" stroke="#ccc" /><path d={path} fill="none" stroke="#14285f" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          : <><TextInput autoFocus aria-label="Your name" placeholder="Your name" value={text} onChange={(e) => setText(e.target.value)} /><div className="grid grid-cols-2 gap-2">{HANDS.map((f) => <button key={f} type="button" aria-pressed={hand === f} onClick={() => setHand(f)} className={`h-16 truncate rounded-md bg-white px-3 text-2xl text-[#14285f] ${hand === f ? 'outline-2 outline-bulb' : ''}`} style={{ fontFamily: `${f}, cursive` }}>{text || 'Signature'}</button>)}</div></>}
        <div className="flex justify-end gap-2">{mode === 'draw' && <Button tone="ghost" onClick={() => setStrokes([])}>Clear</Button>}<Button tone="ghost" onClick={onClose}>Cancel</Button><Button tone="bulb" onClick={use}>Add to page</Button></div>
      </div>
    </Modal>
  )
}
