import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Color, Pick, Row } from '../film/controls'
import { Button, FormModal, IconButton, Modal, TextInput } from '../components/ui'
import { cellKey } from './formula'
import type { Area, Rule, RuleKind } from './book'

export const areaText = (a: Area) => (a.r1 === a.r2 && a.c1 === a.c2 ? cellKey(a.r1, a.c1) : `${cellKey(a.r1, a.c1)}:${cellKey(a.r2, a.c2)}`)
const RULES: readonly (readonly [RuleKind, string])[] = [['greater', 'is more than'], ['less', 'is less than'], ['between', 'is between'], ['equal', 'is'], ['text', 'contains'], ['repeat', 'appears more than once'], ['top', 'is in the highest'], ['scale', 'shade by size'], ['bar', 'show a bar']]

export function RuleDialog({ area, rules, onClose, onChange }: { area: Area; rules: Rule[]; onClose: () => void; onChange: (r: Rule[]) => void }) {
  const [kind, setKind] = useState<RuleKind>('greater')
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [color, setColor] = useState('#1f6b45')
  const needs = ['greater', 'less', 'between', 'equal', 'text', 'top'].includes(kind)
  return (
    <FormModal title="Color cells by rule" action="Add rule" onClose={onClose} onSubmit={() => { if (!needs || a.trim()) { onChange([...rules, { ...area, id: crypto.randomUUID(), kind, a: a.trim(), b: b.trim(), color }]); onClose() } }}>
      <p className="text-dim">Color cells in {areaText(area)} when the value</p>
      <Pick label="Rule" value={kind} options={RULES} onChange={(k) => { setKind(k); if (k === 'top') setA('10') }} />
      {needs && <div className="flex items-center gap-2"><TextInput autoFocus aria-label="Compare with" placeholder={kind === 'text' ? 'Text' : kind === 'top' ? 'How many' : 'Value'} value={a} onChange={(e) => setA(e.target.value)} />{kind === 'between' && <>and<TextInput aria-label="And" placeholder="Value" value={b} onChange={(e) => setB(e.target.value)} /></>}</div>}
      <Row label="Color"><Color label="Rule color" value={color} onChange={setColor} /></Row>
      {rules.length > 0 && <ul className="flex max-h-40 flex-col overflow-y-auto border-t border-line pt-3">{rules.map((r) => <li key={r.id} className="flex items-center gap-3"><span className="size-4 rounded" style={{ background: r.color }} /><span className="min-w-0 flex-1 truncate">{areaText(r)} {RULES.find((x) => x[0] === r.kind)![1]} {r.a}{r.kind === 'between' ? ` and ${r.b}` : ''}</span><IconButton icon={Trash2} size={15} label="Remove rule" onClick={() => onChange(rules.filter((x) => x !== r))} /></li>)}</ul>}
    </FormModal>
  )
}

export function ListDialog({ area, now, onClose, onDone }: { area: Area; now: string[]; onClose: () => void; onDone: (o: string[]) => void }) {
  const [text, setText] = useState(now.join('\n'))
  return (
    <FormModal title="Drop-down list" action="Save list" onClose={onClose} onSubmit={() => onDone([...new Set(text.split(/[\n,]/).map((t) => t.trim()).filter(Boolean))])}>
      <p className="text-dim">Choices for {areaText(area)}, one on each line. Clear them to remove the list.</p>
      <textarea autoFocus aria-label="Choices" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Paid\nDue\nLate'} className="resize-none rounded-md border border-line bg-bg p-3 outline-none focus:border-bulb" />
    </FormModal>
  )
}

export function NoteDialog({ at, now, onClose, onDone }: { at: string; now: string; onClose: () => void; onDone: (t: string) => void }) {
  const [text, setText] = useState(now)
  return <FormModal title={`Note on ${at}`} action="Save note" onClose={onClose} onSubmit={() => onDone(text.trim())}><textarea autoFocus aria-label="Note" rows={4} value={text} onChange={(e) => setText(e.target.value)} className="resize-none rounded-md border border-line bg-bg p-3 outline-none focus:border-bulb" /></FormModal>
}

export function FilterDialog({ title, values, hidden, onClose, onDone }: { title: string; values: string[]; hidden: string[]; onClose: () => void; onDone: (hide: string[]) => void }) {
  const [hide, setHide] = useState(new Set(hidden))
  const [query, setQuery] = useState('')
  const shown = values.filter((v) => v.toLowerCase().includes(query.toLowerCase()))
  const flip = (v: string) => setHide((h) => { const n = new Set(h); if (!n.delete(v)) n.add(v); return n })
  return (
    <FormModal title={`Filter ${title}`} action="Apply" onClose={onClose} onSubmit={() => onDone([...hide])}>
      <TextInput autoFocus placeholder="Search values" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="flex gap-2"><Button onClick={() => setHide((h) => { const n = new Set(h); shown.forEach((v) => n.delete(v)); return n })}>Show all</Button><Button onClick={() => setHide((h) => new Set([...h, ...shown]))}>Hide all</Button></div>
      <div className="flex max-h-60 flex-col overflow-y-auto">{shown.slice(0, 500).map((v) => <label key={v} className="flex h-8 items-center gap-3"><input type="checkbox" checked={!hide.has(v)} onChange={() => flip(v)} className="size-4 accent-bulb" /><span className="truncate">{v || 'Empty'}</span></label>)}</div>
    </FormModal>
  )
}

export function FindDialog({ onClose, onFind, onReplace }: { onClose: () => void; onFind: (text: string, back?: boolean) => boolean; onReplace: (text: string, to: string) => number }) {
  const [text, setText] = useState('')
  const [to, setTo] = useState('')
  const [said, setSaid] = useState('')
  return (
    <form className="flex items-center gap-2 border-b border-line px-5 py-2" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onClose() }} onSubmit={(e) => { e.preventDefault(); setSaid(text && !onFind(text) ? 'No matches' : '') }}>
      <TextInput autoFocus className="w-48" placeholder="Find" value={text} onChange={(e) => setText(e.target.value)} /><Button onClick={() => setSaid(text && !onFind(text, true) ? 'No matches' : '')}>Previous</Button><Button type="submit">Next</Button>
      <TextInput className="ml-4 w-48" placeholder="Replace with" value={to} onChange={(e) => setTo(e.target.value)} /><Button disabled={!text} onClick={() => { const n = onReplace(text, to); setSaid(n ? `Changed ${n} ${n === 1 ? 'cell' : 'cells'}` : 'No matches') }}>Replace all</Button>
      <span className="text-dim">{said}</span><Button tone="ghost" className="ml-auto" onClick={onClose}>Done</Button>
    </form>
  )
}

export function FunctionsDialog({ names, onClose, onPick }: { names: string[]; onClose: () => void; onPick: (n: string) => void }) {
  const [query, setQuery] = useState('')
  return <Modal title="Functions" onClose={onClose} className="w-[560px]"><div className="flex flex-col gap-4 p-6"><h2 className="display text-lg">Functions</h2><TextInput autoFocus placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} /><div className="grid max-h-80 grid-cols-4 gap-1 overflow-y-auto">{names.filter((n) => n.includes(query.toUpperCase())).map((n) => <button key={n} type="button" onClick={() => onPick(n)} className="truncate rounded px-2 py-1.5 text-left hover:bg-raised">{n}</button>)}</div></div></Modal>
}
