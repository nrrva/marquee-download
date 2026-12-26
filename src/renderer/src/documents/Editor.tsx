import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Extension } from '@tiptap/core'
import { CharacterCount, Placeholder } from '@tiptap/extensions'
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react'
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, ArrowLeft, Bold, CaseSensitive, Check, FileCog, FileDown, FileText, Highlighter, ImagePlus, IndentDecrease, IndentIncrease, Italic, Link2, List, ListChecks,
  ListOrdered, ListTree, Mails, MessageSquarePlus, Minus, Omega, PaintBucket, Paintbrush, PanelRight, Printer, Quote, Redo2, RemoveFormatting, Search, SeparatorHorizontal, Strikethrough, Subscript, Superscript, Table2, Trash2, Underline, Undo2, UnfoldVertical, Volume2, X, type LucideIcon
} from 'lucide-react'
import { findNext, findPrev, replaceAll, replaceNext, search, SearchQuery, setSearchState } from 'prosemirror-search'
import { api } from '../api'
import { Button, FormModal, IconButton, Menu, TextInput, type MenuItem } from '../components/ui'
import { count } from '../format'
import { useBeforeClosing } from '../state/closing'
import { fail, notify } from '../state/data'
import { Pick, Slide } from '../film/controls'
import { AloudBar } from '../components/AloudBar'
import { closeAloud, readAloud, useAloud } from '../state/aloud'
import { changesIn, isTracking, setTracking, settle, TrackChanges, type Change } from './changes'
import { EXTENSIONS } from './extensions'
import { MergePanel } from './Merge'
import { pagesExtension } from './pages'
import { download, joinSetup, PAGE_CSS, printable, SETUP, SIZES as PAPER, splitSetup, type Setup } from './page'
import { toDocx } from './toDocx'

const Find = Extension.create({ name: 'find', addProseMirrorPlugins: () => [search()] })

const PAGE_GAP = 24
const FONTS = ['Calibri', 'Arial', 'Times New Roman', 'Georgia', 'Verdana', 'Cambria', 'Garamond', 'Trebuchet MS', 'Tahoma', 'Courier New', 'Comic Sans MS', 'Impact']
const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72]
const BLOCKS = [['p', 'Normal text'], ['1', 'Heading 1'], ['2', 'Heading 2'], ['3', 'Heading 3'], ['4', 'Heading 4']]
const select = 'h-8 rounded bg-raised px-2 outline-none focus-visible:outline-2 focus-visible:outline-bulb'

const readImage = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result as string)
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(file)
})

export function DocumentEditor({ id, onClose }: { id: number; onClose: () => void }) {
  const [title, setTitle] = useState('')
  const [ready, setReady] = useState(false)
  const [saved, setSaved] = useState(true)
  const [finding, setFinding] = useState(false)
  const timer = useRef(0)
  const latest = useRef({ title: '', dirty: false, setup: SETUP })
  const [setup, setSetupState] = useState<Setup>(SETUP)
  const [settingUp, setSettingUp] = useState(false)
  const [side, setSide] = useState(false)
  const [merging, setMerging] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [pages, setPages] = useState(1)
  const reading = useAloud((s) => s.open)
  const editorRef = useRef<Editor | null>(null)

  const save = useCallback(async () => {
    clearTimeout(timer.current)
    const editor = editorRef.current
    if (!latest.current.dirty || !editor || editor.isDestroyed) return
    latest.current.dirty = false
    try {
      await api.saveDocument(id, latest.current.title, joinSetup(editor.getHTML(), latest.current.setup), editor.getText({ blockSeparator: ' ' }).slice(0, 400))
      if (!latest.current.dirty) setSaved(true)
    } catch (error) { latest.current.dirty = true; fail(error) }
  }, [id])
  const touch = useCallback(() => {
    latest.current.dirty = true
    setSaved(false)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(save, 700)
  }, [save])

  const addImages = (files: File[]) => {
    const pictures = files.filter((f) => f.type.startsWith('image/'))
    pictures.forEach((f) => void readImage(f).then((src) => editorRef.current?.chain().focus().setImage({ src }).run(), fail))
    return pictures.length > 0
  }

  const editor = useEditor({
    extensions: [
      ...EXTENSIONS, CharacterCount, Placeholder.configure({ placeholder: 'Start writing' }), Find, TrackChanges,
      pagesExtension(() => { const s = latest.current.setup; const [w, h] = PAPER[s.size]; return { height: (s.landscape ? w : h) * 96, margin: s.margin * 96, gap: PAGE_GAP } }, setPages)
    ],
    editorProps: {
      attributes: { class: 'paper', spellcheck: 'true', 'aria-label': 'Document text' },
      handlePaste: (_view, event) => !event.clipboardData?.getData('text/html') && addImages([...(event.clipboardData?.files ?? [])]),
      handleDrop: (_view, event) => addImages([...(event.dataTransfer?.files ?? [])])
    },
    onUpdate: touch
  })
  editorRef.current = editor

  useEffect(() => {
    if (!editor) return
    api.getDocument(id).then((doc) => {
      if (!doc || editor.isDestroyed) return
      setTitle(doc.title)
      latest.current.title = doc.title
      const { html, setup: saved } = splitSetup(doc.html)
      setSetupState(saved)
      latest.current.setup = saved
      editor.chain().setMeta('addToHistory', false).setContent(html.replace(/>\s*\n\s*</g, '><'), { emitUpdate: false, parseOptions: { preserveWhitespace: true } }).run()
      setReady(true)
      if (doc.html) editor.commands.focus('start')
    }, fail)
  }, [id, editor])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey) return
      if (e.key === 'f' || e.key === 'h') { e.preventDefault(); setFinding(true) }
      if (e.key === 's') { e.preventDefault(); void save() }
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [save])
  useBeforeClosing(save)
  useEffect(() => () => closeAloud(), [])
  // Leaving through the sidebar skips the back button, so save here too. The editor still exists at this point.
  useEffect(() => () => void save(), [save])

  if (!editor) return null
  const name = title || 'Untitled document'
  const saveWord = () => toDocx(name, editor.getJSON(), setup).then((blob) => download(blob, `${name}.docx`), fail)
  const savePdf = () => api.savePdf(name, printable(name, editor.getHTML(), setup)).then((file) => file && notify(`Saved ${file}`), fail)

  /** Reads from the caret, selecting each sentence as it goes. */
  const aloud = () => {
    if (reading) return closeAloud()
    const spots: { at: number; pos: number }[] = []
    let text = ''
    let from = 0
    const { from: caret } = editor.state.selection
    editor.state.doc.descendants((n, pos) => { if (!n.isTextblock) return; if (caret >= pos && caret <= pos + n.nodeSize) from = text.length + Math.max(0, caret - pos - 1); spots.push({ at: text.length, pos: pos + 1 }); text += `${n.textBetween(0, n.content.size, '', ' ')}\n`; return false })
    if (!text.trim()) return
    const place = (n: number) => { const s = spots.findLast((x) => x.at <= n)!; return s.pos + n - s.at }
    void readAloud(text, text.slice(from).trim() ? from : 0, { onPart: (a, b) => { if (!editor.isDestroyed) editor.chain().setTextSelection({ from: place(a), to: Math.min(place(b), editor.state.doc.content.size) }).scrollIntoView().run() } }).catch(fail)
  }

  const [pw, ph] = setup.landscape ? [PAPER[setup.size][1], PAPER[setup.size][0]] : PAPER[setup.size]
  const changeSetup = (next: Setup) => { setSetupState(next); latest.current.setup = next; touch() }

  return (
    <div className="flex h-full flex-col">
      <style>{PAGE_CSS}</style>
      <header className="flex items-center gap-2 px-5 pb-2">
        <IconButton icon={ArrowLeft} label="All documents" onClick={() => void save().then(onClose)} />
        <input aria-label="Document title" value={title} placeholder="Untitled document" onChange={(e) => { setTitle(e.target.value); latest.current.title = e.target.value; touch() }}
          className="min-w-0 flex-1 rounded bg-transparent px-2 py-1 text-lg font-bold outline-none placeholder:text-faint focus:bg-card" />
        <span className="px-2 text-xs text-dim">{saved ? 'Saved' : 'Saving…'}</span>
        <IconButton icon={FileCog} label="Page setup, header and footer" onClick={() => setSettingUp(true)} /><IconButton icon={PanelRight} label="Outline and comments" active={side} onClick={() => { setSide(!side); setMerging(false) }} /><IconButton icon={Mails} label="Mail merge" active={merging} onClick={() => { setMerging(!merging); setSide(false) }} /><IconButton icon={Volume2} label="Read aloud" active={reading} onClick={aloud} />
        <IconButton icon={Printer} label="Print" onClick={() => api.printDocument(printable(name, editor.getHTML(), setup)).catch(fail)} />
        <Button icon={FileText} onClick={saveWord}>Save as Word</Button>
        <Button icon={FileDown} onClick={savePdf}>Save as PDF</Button>
      </header>
      <Toolbar editor={editor} onFind={() => setFinding(!finding)} finding={finding} onImages={addImages} onTrack={() => { setTracking(editor, !isTracking(editor.state)); if (isTracking(editor.state)) { setSide(true); setMerging(false) } }} />
      {finding && <FindBar editor={editor} onClose={() => { setFinding(false); editor.commands.focus() }} />}
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-auto bg-raised p-8" onWheel={(e) => { if (e.ctrlKey) setZoom((z) => Math.min(2.5, Math.max(0.4, z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)))) }} onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); editor.commands.focus('end') } }}>
          <div className={`relative mx-auto select-text ${ready ? '' : 'invisible'}`} style={{ zoom, width: pw * 96, height: pages * (ph * 96 + PAGE_GAP) - PAGE_GAP, padding: setup.margin * 96 }}>
            {Array.from({ length: pages }, (_, i) => <Sheet key={i} n={i + 1} pages={pages} setup={setup} top={i * (ph * 96 + PAGE_GAP)} height={ph * 96} onEdit={() => setSettingUp(true)} />)}
            <EditorContent editor={editor} className="relative" />
          </div>
        </div>
        {side && <Side editor={editor} />}
        {merging && <MergePanel editor={editor} name={name} setup={setup} onClose={() => setMerging(false)} />}
      </div>
      {settingUp && <SetupDialog now={setup} onClose={() => setSettingUp(false)} onSave={(next) => { setSettingUp(false); changeSetup(next) }} />}
      <AloudBar />
      <Words editor={editor} pages={pages} zoom={zoom} onZoom={setZoom} />
    </div>
  )
}

/** One sheet of paper behind the text, with its header, footer and number. */
function Sheet({ n, pages, setup, top, height, onEdit }: { n: number; pages: number; setup: Setup; top: number; height: number; onEdit: () => void }) {
  const show = !(setup.skipFirst && n === 1)
  const edge = Math.max(8, setup.margin * 48 - 8)
  const number = setup.total ? `${n} of ${pages}` : n
  const spot = { left: setup.margin * 96, right: setup.margin * 96 }
  return (
    <div className="absolute inset-x-0 bg-white shadow-xl" style={{ top, height }} onMouseDown={(e) => e.target === e.currentTarget && e.preventDefault()}>
      {show && setup.header && <button type="button" onClick={onEdit} className="absolute truncate text-left text-[12px] text-[#666]" style={{ ...spot, top: edge }}>{setup.header}</button>}
      {show && (setup.footer || setup.numbers !== 'none') && (
        <button type="button" onClick={onEdit} className="absolute flex justify-between text-[12px] text-[#666]" style={{ ...spot, bottom: edge }}>
          {setup.numbers === 'left' ? <><span>{number}</span><span>{setup.footer}</span></> : <><span>{setup.footer}</span>{setup.numbers !== 'none' && <span className={setup.numbers === 'center' ? 'absolute left-1/2 -translate-x-1/2' : ''}>{number}</span>}</>}
        </button>
      )}
    </div>
  )
}

function Words({ editor, pages, zoom, onZoom }: { editor: Editor; pages: number; zoom: number; onZoom: (z: number) => void }) {
  const words = useEditorState({ editor, selector: ({ editor: e }) => {
    const { from, to } = e.state.selection
    const picked = from === to ? '' : e.state.doc.textBetween(from, to, ' ')
    return { all: e.storage.characterCount.words() as number, letters: e.storage.characterCount.characters() as number, picked: picked.split(/\s+/).filter(Boolean).length }
  } })
  return (
    <footer className="flex h-8 shrink-0 items-center gap-5 border-t border-line px-5 text-xs text-dim tabular-nums">
      <span>{words.picked ? `${words.picked} of ${count(words.all, 'word')}` : count(words.all, 'word')}</span><span>{count(words.letters, 'character')}</span><span>{count(pages, 'page')}</span><span>{Math.max(1, Math.round(words.all / 230))} min to read</span>
      <label className="ml-auto flex items-center gap-2">Zoom<input type="range" aria-label="Zoom" className="range w-28" min={40} max={250} value={Math.round(zoom * 100)} style={{ '--fill': `${((zoom * 100 - 40) / 210) * 100}%` } as React.CSSProperties} onChange={(e) => onZoom(Number(e.target.value) / 100)} /><button type="button" onClick={() => onZoom(1)} className="w-10 text-right hover:text-text">{Math.round(zoom * 100)}%</button></label>
    </footer>
  )
}

function SetupDialog({ now, onClose, onSave }: { now: Setup; onClose: () => void; onSave: (s: Setup) => void }) {
  const [s, set] = useState(now)
  const change = (p: Partial<Setup>) => set({ ...s, ...p })
  const check = (label: string, key: 'landscape' | 'total' | 'skipFirst') => <label className="flex items-center gap-2 text-dim"><input type="checkbox" checked={s[key]} onChange={(e) => change({ [key]: e.target.checked })} className="size-4 accent-bulb" />{label}</label>
  return (
    <FormModal title="Page setup" action="Save" onClose={onClose} onSubmit={() => onSave(s)}>
      <Pick label="Paper" value={s.size} options={[['Letter', 'Letter 8.5 × 11'], ['Legal', 'Legal 8.5 × 14'], ['A4', 'A4'], ['A5', 'A5']] as const} onChange={(size) => change({ size })} />
      <Slide label="Margins" value={s.margin} min={0.4} max={2} step={0.1} unit=" in" onChange={(margin) => change({ margin: Math.round(margin * 100) / 100 })} />
      {check('Turn the page sideways', 'landscape')}
      <TextInput aria-label="Header" placeholder="Header, on every page" value={s.header} onChange={(e) => change({ header: e.target.value })} /><TextInput aria-label="Footer" placeholder="Footer, on every page" value={s.footer} onChange={(e) => change({ footer: e.target.value })} />
      <Pick label="Page numbers" value={s.numbers} options={[['none', 'None'], ['left', 'Bottom left'], ['center', 'Bottom center'], ['right', 'Bottom right']] as const} onChange={(numbers) => change({ numbers })} />
      {s.numbers !== 'none' && check('Show the total, like 2 of 5', 'total')}{(s.numbers !== 'none' || s.header || s.footer) && check('Leave them off the first page', 'skipFirst')}
    </FormModal>
  )
}

interface Found { heads: { pos: number; level: number; text: string }[]; comments: { from: number; to: number; text: string; on: string }[]; changes: Change[] }
/** Headings to jump to, every comment and every tracked change. */
function Side({ editor }: { editor: Editor }) {
  const found = useEditorState({ editor, equalityFn: (a, b) => JSON.stringify(a) === JSON.stringify(b), selector: ({ editor: e }): Found => {
    const heads: { pos: number; level: number; text: string }[] = []
    const comments: { from: number; to: number; text: string; on: string }[] = []
    e.state.doc.descendants((n, pos) => {
      if (n.type.name === 'heading' && n.textContent) heads.push({ pos, level: n.attrs.level, text: n.textContent })
      const mark = n.marks.find((m) => m.type.name === 'comment')
      if (mark) { const last = comments.at(-1); if (last?.to === pos && last.text === mark.attrs.text) { last.to += n.nodeSize; last.on += n.text ?? '' } else comments.push({ from: pos, to: pos + n.nodeSize, text: mark.attrs.text, on: n.text ?? '' }) }
    })
    return { heads, comments, changes: changesIn(e.state.doc) }
  } })
  const { heads, comments, changes } = found as Found
  const [author, setAuthor] = useState(localStorage.getItem('author') ?? '')
  return (
    <aside className="flex w-72 shrink-0 flex-col gap-1 overflow-y-auto border-l border-line p-4">
      {changes.length > 0 && <div className="mb-5 flex flex-col gap-2">
        <h3 className="font-bold">{count(changes.length, 'change')}</h3>
        <div className="flex gap-2"><Button onClick={() => settle(editor, changes, true)}>Keep all</Button><Button onClick={() => settle(editor, changes, false)}>Undo all</Button></div>
        {changes.slice(0, 200).map((c) => (
          <div key={`${c.kind}${c.from}`} className="flex items-start gap-1 rounded-md bg-card p-3">
            <button type="button" onClick={() => editor.chain().focus().setTextSelection({ from: c.from, to: c.to }).scrollIntoView().run()} className="min-w-0 flex-1 text-left"><span className="block text-xs text-dim">{c.author || 'Someone'} {c.kind === 'insertion' ? 'added' : 'deleted'}</span><span className={`line-clamp-3 break-words ${c.kind === 'deletion' ? 'line-through' : ''}`}>{c.text.trim() || 'A space'}</span></button>
            <IconButton icon={Check} label="Keep this change" size={16} className="size-7!" onClick={() => settle(editor, [c], true)} /><IconButton icon={X} label="Undo this change" size={16} className="size-7!" onClick={() => settle(editor, [c], false)} />
          </div>
        ))}
        <TextInput aria-label="Your name on changes" placeholder="Your name on changes" value={author} onChange={(e) => { setAuthor(e.target.value); localStorage.setItem('author', e.target.value) }} />
      </div>}
      <h3 className="pb-1 font-bold">Outline</h3>
      {!heads.length && <p className="text-dim">Use heading styles and they’ll show here.</p>}
      {heads.map((h) => <button key={h.pos} type="button" onClick={() => { editor.chain().focus().setTextSelection(h.pos + 1).run(); (editor.view.nodeDOM(h.pos) as HTMLElement | null)?.scrollIntoView({ block: 'start' }) }} className="truncate rounded py-1 text-left text-dim hover:text-text" style={{ paddingLeft: (h.level - 1) * 14 }}>{h.text}</button>)}
      <h3 className="pt-5 pb-1 font-bold">Comments</h3>
      {!comments.length && <p className="text-dim">Select some text, then choose the comment button.</p>}
      {comments.map((c) => <div key={c.from} className="rounded-md bg-card p-3"><button type="button" onClick={() => editor.chain().focus().setTextSelection({ from: c.from, to: c.to }).scrollIntoView().run()} className="block w-full truncate text-left text-xs text-dim hover:text-text">{c.on}</button><div className="flex items-start gap-2"><p className="min-w-0 flex-1 pt-1 select-text">{c.text}</p><IconButton icon={Trash2} size={14} label="Delete comment" className="size-7!" onClick={() => editor.view.dispatch(editor.state.tr.removeMark(c.from, c.to, editor.schema.marks.comment))} /></div></div>)}
    </aside>
  )
}

const SYMBOLS = [...'©®™°±×÷≈≠≤≥∞√πΩµαβγδθλσ½¼¾²³†‡§¶•…–—“”‘’«»€£¥¢¿¡éèêëáàâäñöóôüúçåøæß←→↑↓✓✗★☆♥']

function Toolbar({ editor, onFind, finding, onImages, onTrack }: { editor: Editor; onTrack: () => void; onFind: () => void; finding: boolean; onImages: (files: File[]) => void }) {
  const picker = useRef<HTMLInputElement>(null)
  const [link, setLink] = useState<string | null>(null)
  const [asking, setAsking] = useState<{ kind: 'footnote' | 'comment'; text: string } | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [symbols, setSymbols] = useState(false)
  const [painting, setPainting] = useState(false)
  // Format painter: the next text selected takes on the look that was copied.
  useEffect(() => {
    if (!painting) return
    const marks = editor.state.selection.$from.marks().filter((m) => !['link', 'comment'].includes(m.type.name))
    const paint = () => setTimeout(() => {
      const { from, to } = editor.state.selection
      if (from === to) return
      const tr = editor.state.tr
      for (const name of ['bold', 'italic', 'underline', 'strike', 'textStyle', 'highlight', 'subscript', 'superscript']) tr.removeMark(from, to, editor.schema.marks[name])
      marks.forEach((m) => tr.addMark(from, to, m))
      editor.view.dispatch(tr)
      setPainting(false)
    })
    editor.view.dom.style.cursor = 'copy'
    editor.view.dom.addEventListener('mouseup', paint)
    return () => { editor.view.dom.style.cursor = ''; editor.view.dom.removeEventListener('mouseup', paint) }
  }, [painting, editor])
  const changeCase = (how: (t: string) => string) => {
    const { from, to } = editor.state.selection
    const tr = editor.state.tr
    editor.state.doc.nodesBetween(from, to, (n, pos) => {
      if (!n.isText) return
      const [a, b] = [Math.max(from, pos), Math.min(to, pos + n.nodeSize)]
      const next = how(n.text!.slice(a - pos, b - pos))
      if (next.length === b - a) tr.replaceWith(a, b, editor.schema.text(next, n.marks))
    })
    editor.view.dispatch(tr)
    editor.commands.setTextSelection({ from, to })
  }
  const open = (items: MenuItem[]) => (e: React.MouseEvent) => { const at = e.currentTarget.getBoundingClientRect(); setMenu({ x: at.left, y: at.bottom + 4, items }) }
  const block = (attrs: Record<string, string | null>) => { const { $from, $to } = editor.state.selection; const tr = editor.state.tr; editor.state.doc.nodesBetween($from.pos, $to.pos, (n, pos) => { if (n.isTextblock && 'lineHeight' in n.attrs) tr.setNodeMarkup(pos, undefined, { ...n.attrs, ...attrs }) }); editor.view.dispatch(tr); editor.commands.focus() }
  const indent = (by: number) => { if (s.bullet || s.ordered) return void (by > 0 ? run().sinkListItem('listItem').run() : run().liftListItem('listItem').run()); const now = parseFloat(editor.state.selection.$from.parent.attrs.indent ?? '0') || 0; const next = Math.max(0, Math.min(4, now + by * 0.5)); block({ indent: next ? `${next}in` : null }) }
  const s = useEditorState({ editor, selector: ({ editor: e }) => {
    const style = e.getAttributes('textStyle')
    return {
      tracking: isTracking(e.state), bold: e.isActive('bold'), sub: e.isActive('subscript'), sup: e.isActive('superscript'), empty: e.state.selection.empty, italic: e.isActive('italic'), underline: e.isActive('underline'), strike: e.isActive('strike'), link: e.isActive('link'),
      bullet: e.isActive('bulletList'), ordered: e.isActive('orderedList'), task: e.isActive('taskList'), quote: e.isActive('blockquote'), table: e.isActive('table'),
      block: e.isActive('heading') ? String(e.getAttributes('heading').level) : 'p',
      align: ['center', 'right', 'justify'].find((a) => e.isActive({ textAlign: a })) ?? 'left',
      font: (style.fontFamily as string | undefined)?.split(',')[0].replace(/["']/g, '') || 'Calibri', size: parseInt(style.fontSize ?? '') || null,
      color: (style.color as string | undefined) ?? '#1b1b1b', undo: e.can().undo(), redo: e.can().redo()
    }
  } })
  const run = () => editor.chain().focus()
  const tool = (icon: LucideIcon, label: string, action: (e: React.MouseEvent) => void, active?: boolean, disabled?: boolean) => (
    <IconButton icon={icon} label={label} size={17} active={active} disabled={disabled} className="size-8! hover:bg-raised" onMouseDown={(e) => e.preventDefault()} onClick={action} />
  )
  const headingSize = { 1: 22, 2: 16, 3: 13, 4: 11 }[s.block]
  return (
    <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-0.5 border-y border-line px-5 py-1.5">
      {tool(Undo2, 'Undo', () => run().undo().run(), false, !s.undo)}{tool(Redo2, 'Redo', () => run().redo().run(), false, !s.redo)}<Gap />
      <select aria-label="Paragraph style" className={select} value={s.block} onChange={(e) => (e.target.value === 'p' ? run().setParagraph().run() : run().setHeading({ level: Number(e.target.value) as 1 | 2 | 3 | 4 }).run())}>{BLOCKS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <select aria-label="Font" className={`${select} mx-1 w-36`} value={s.font} onChange={(e) => run().setFontFamily(`"${e.target.value}"`).run()}>{[...new Set([s.font, ...FONTS])].map((f) => <option key={f}>{f}</option>)}</select>
      <select aria-label="Text size" className={select} value={s.size ?? headingSize ?? 11} onChange={(e) => run().setFontSize(`${e.target.value}pt`).run()}>{[...new Set([s.size ?? headingSize ?? 11, ...SIZES])].sort((a, b) => a - b).map((n) => <option key={n}>{n}</option>)}</select><Gap />
      {tool(Bold, 'Bold', () => run().toggleBold().run(), s.bold)}{tool(Italic, 'Italic', () => run().toggleItalic().run(), s.italic)}{tool(Underline, 'Underline', () => run().toggleUnderline().run(), s.underline)}{tool(Strikethrough, 'Strikethrough', () => run().toggleStrike().run(), s.strike)}{tool(Subscript, 'Subscript', () => run().toggleMark('subscript').run(), s.sub)}{tool(Superscript, 'Superscript', () => run().toggleMark('superscript').run(), s.sup)}
      <Swatch label="Text color" value={s.color} onChange={(c) => editor.chain().setColor(c).run()}><span className="text-base leading-none font-bold">A</span></Swatch>
      <Swatch label="Highlight" value="#ffe45c" onChange={(c) => editor.chain().setHighlight({ color: c }).run()}><Highlighter size={16} /></Swatch>
      {tool(CaseSensitive, 'Change capitals', open([['UPPERCASE', (t: string) => t.toUpperCase()], ['lowercase', (t: string) => t.toLowerCase()], ['Capitalize Each Word', (t: string) => t.toLowerCase().replace(/(^|[\s(“"-])\p{L}/gu, (c) => c.toUpperCase())]].map(([label, how]) => ({ label: label as string, icon: CaseSensitive, run: () => changeCase(how as (t: string) => string) }))), false, s.empty)}{tool(Paintbrush, 'Copy formatting, then select where it goes', () => setPainting(!painting), painting)}
      {tool(RemoveFormatting, 'Clear formatting', () => run().unsetAllMarks().clearNodes().run())}<Gap />
      {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight], ['justify', AlignJustify]] as const).map(([a, icon]) => <span key={a}>{tool(icon, `Align ${a}`, () => run().setTextAlign(a).run(), s.align === a)}</span>)}
      {tool(UnfoldVertical, 'Line and paragraph spacing', open([...[1, 1.15, 1.5, 2, 2.5].map((n) => ({ label: `${n === 1 ? 'Single' : n === 2 ? 'Double' : n} spacing`, icon: UnfoldVertical, run: () => block({ lineHeight: String(n) }) })), { label: 'Space after paragraphs', icon: UnfoldVertical, run: () => block({ spaceAfter: '10pt' }) }, { label: 'No space after', icon: UnfoldVertical, run: () => block({ spaceAfter: null }) }, { label: 'Indent the first line', icon: IndentIncrease, run: () => block({ firstLine: '0.5in' }) }, { label: 'No first-line indent', icon: IndentDecrease, run: () => block({ firstLine: null }) }]))}
      {tool(IndentDecrease, 'Indent less (Shift+Tab)', () => indent(-1))}{tool(IndentIncrease, 'Indent more (Tab)', () => indent(1))}<Gap />
      {tool(List, 'Bulleted list', () => run().toggleBulletList().run(), s.bullet)}{tool(ListOrdered, 'Numbered list', () => run().toggleOrderedList().run(), s.ordered)}{tool(ListChecks, 'Checklist', () => run().toggleTaskList().run(), s.task)}{tool(Quote, 'Quote', () => run().toggleBlockquote().run(), s.quote)}<Gap />
      {tool(Link2, 'Link', () => setLink(editor.getAttributes('link').href ?? ''), s.link)}{tool(ImagePlus, 'Picture', () => picker.current?.click())}{tool(Table2, 'Table', () => run().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(), s.table)}
      {tool(Minus, 'Line', () => run().setHorizontalRule().run())}{tool(SeparatorHorizontal, 'Page break', () => run().insertContent([{ type: 'pageBreak' }, { type: 'paragraph' }]).run())}{tool(ListTree, 'Table of contents', () => run().insertContent([{ type: 'contents' }, { type: 'paragraph' }]).run())}{tool(Omega, 'Special characters', () => setSymbols(!symbols), symbols)}
      <button type="button" title="Add a footnote" onMouseDown={(e) => e.preventDefault()} onClick={() => setAsking({ kind: 'footnote', text: '' })} className="h-8 rounded px-1.5 text-dim hover:bg-raised hover:text-text">Note<sup>1</sup></button><button type="button" aria-pressed={s.tracking} title="Mark what you add and delete, so it can be kept or undone later" onMouseDown={(e) => e.preventDefault()} onClick={onTrack} className={`h-8 rounded px-1.5 hover:bg-raised ${s.tracking ? 'bg-raised text-bulb' : 'text-dim hover:text-text'}`}>Track changes</button>{tool(MessageSquarePlus, 'Comment on the selection', () => setAsking({ kind: 'comment', text: '' }), false, s.empty)}{tool(Search, 'Find and replace', onFind, finding)}
      {s.table && (
        <div className="flex w-full items-center gap-1 pt-1.5 text-dim">
          {([['Row above', () => run().addRowBefore().run()], ['Row below', () => run().addRowAfter().run()], ['Column left', () => run().addColumnBefore().run()], ['Column right', () => run().addColumnAfter().run()], ['Heading row', () => run().toggleHeaderRow().run()], ['Delete row', () => run().deleteRow().run()], ['Delete column', () => run().deleteColumn().run()], ['Merge or split cells', () => run().mergeOrSplit().run()], ['Delete table', () => run().deleteTable().run()]] as [string, () => void][])
            .map(([label, action]) => <button key={label} type="button" onMouseDown={(e) => e.preventDefault()} onClick={action} className="h-7 rounded px-2.5 hover:bg-raised hover:text-text">{label}</button>)}
          <Swatch label="Cell color" value="#ffffff" onChange={(c) => editor.chain().setCellAttribute('backgroundColor', c).run()}><PaintBucket size={15} /></Swatch>
        </div>
      )}
      {symbols && <div className="flex w-full flex-wrap gap-0.5 pt-1.5">{SYMBOLS.map((c) => <button key={c} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => run().insertContent(c).run()} className="size-8 rounded text-base text-dim hover:bg-raised hover:text-text">{c}</button>)}</div>}
      {menu && <Menu at={menu} items={menu.items} onClose={() => setMenu(null)} />}
      {asking && <FormModal title={asking.kind === 'footnote' ? 'Footnote' : 'Comment'} action="Add" onClose={() => setAsking(null)} onSubmit={() => { const { kind, text } = asking; setAsking(null); if (!text.trim()) return; if (kind === 'footnote') run().insertContent({ type: 'footnote', attrs: { text: text.trim() } }).run(); else run().setMark('comment', { text: text.trim() }).run() }}><TextInput autoFocus value={asking.text} onChange={(e) => setAsking({ ...asking, text: e.target.value })} /></FormModal>}
      <input ref={picker} type="file" hidden multiple accept="image/*" onChange={(e) => { onImages([...(e.target.files ?? [])]); e.target.value = '' }} />
      {link !== null && (
        <FormModal title="Link" action={link ? 'Save link' : 'Remove link'} onClose={() => setLink(null)} onSubmit={() => {
          const href = link.trim() && !/^(https?:|mailto:|tel:)/i.test(link.trim()) ? `https://${link.trim()}` : link.trim()
          setLink(null)
          if (!href) run().extendMarkRange('link').unsetLink().run()
          else if (editor.state.selection.empty && !s.link) run().insertContent([{ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }]).run()
          else run().extendMarkRange('link').setLink({ href }).run()
        }}><TextInput autoFocus placeholder="example.com" value={link} onChange={(e) => setLink(e.target.value)} /></FormModal>
      )}
    </div>
  )
}

const Gap = () => <span className="mx-1.5 h-5 w-px bg-line" />

const Swatch = ({ label, value, onChange, children }: { label: string; value: string; onChange: (c: string) => void; children: ReactNode }) => (
  <label title={label} className="relative flex size-8 flex-col items-center justify-center rounded text-dim hover:bg-raised hover:text-text">
    {children}<span className="mt-0.5 h-1 w-4 rounded-sm" style={{ background: value }} />
    <input type="color" aria-label={label} value={/^#[\da-f]{6}$/i.test(value) ? value : '#1b1b1b'} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 opacity-0" />
  </label>
)

function FindBar({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const [text, setText] = useState('')
  const [replacement, setReplacement] = useState('')
  useEffect(() => {
    editor.view.dispatch(setSearchState(editor.state.tr, new SearchQuery({ search: text, replace: replacement, literal: true })))
  }, [editor, text, replacement])
  useEffect(() => () => { if (!editor.isDestroyed) editor.view.dispatch(setSearchState(editor.state.tr, new SearchQuery({ search: '' }))) }, [editor])
  const act = (command: typeof findNext) => { command(editor.state, editor.view.dispatch); editor.commands.scrollIntoView() }
  return (
    <form className="flex items-center gap-2 border-b border-line px-5 py-2" onSubmit={(e) => { e.preventDefault(); act(findNext) }} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <TextInput autoFocus className="w-52" placeholder="Find" value={text} onChange={(e) => setText(e.target.value)} />
      <Button onClick={() => act(findPrev)} disabled={!text}>Previous</Button><Button type="submit" disabled={!text}>Next</Button>
      <TextInput className="ml-4 w-52" placeholder="Replace with" value={replacement} onChange={(e) => setReplacement(e.target.value)} />
      <Button onClick={() => act(replaceNext)} disabled={!text}>Replace</Button><Button onClick={() => act(replaceAll)} disabled={!text}>Replace all</Button>
      <Button tone="ghost" className="ml-auto" onClick={onClose}>Done</Button>
    </form>
  )
}
