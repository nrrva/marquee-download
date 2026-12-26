import { Extension, Mark, type Editor } from '@tiptap/core'
import type { Node as Doc } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { ReplaceStep, type Step } from '@tiptap/pm/transform'

const attributes = {
  author: { default: '', parseHTML: (el: HTMLElement) => el.getAttribute('data-author') ?? '', renderHTML: (a: Record<string, unknown>) => ({ 'data-author': a.author }) },
  date: { default: '', parseHTML: (el: HTMLElement) => el.getAttribute('data-date') ?? '', renderHTML: (a: Record<string, unknown>) => ({ 'data-date': a.date }) }
}
const change = (name: 'insertion' | 'deletion', tag: 'ins' | 'del') => Mark.create({
  name, inclusive: false, excludes: '', addAttributes: () => attributes,
  parseHTML: () => [{ tag: `${tag}[data-author]`, priority: 70 }],
  renderHTML: ({ HTMLAttributes }) => [tag, { ...HTMLAttributes, title: `${name === 'insertion' ? 'Added' : 'Deleted'} by ${HTMLAttributes['data-author'] || 'someone'}` }, 0]
})
export const Insertion = change('insertion', 'ins')
export const Deletion = change('deletion', 'del')

export const authorName = () => localStorage.getItem('author') || 'Me'
/** To the minute, so a line typed in one go is one change. */
const now = () => `${new Date().toISOString().slice(0, 16)}:00Z`

const key = new PluginKey<boolean>('tracking')
const SKIP = 'tracking-skip'
export const isTracking = (state: EditorState) => !!key.getState(state)
export const setTracking = (editor: Editor, on: boolean) => editor.view.dispatch(editor.state.tr.setMeta(key, on).setMeta('addToHistory', false))

const hasText = (doc: Doc, from: number, to: number) => { let found = false; if (to > from) doc.nodesBetween(from, to, (n) => { if (n.isInline) found = true; return !found }); return found }

/** Takes back what was just done, then does it again as marked changes. */
function track(trs: readonly Transaction[], before: EditorState, after: EditorState): Transaction | null {
  const changed = trs.filter((t) => t.docChanged)
  if (!changed.length || trs.some((t) => t.getMeta(SKIP) || t.getMeta('history$') || t.getMeta('preventUpdate') || t.getMeta('appendedTransaction')?.getMeta('history$'))) return null
  const steps: { step: Step; doc: Doc }[] = changed.flatMap((t) => t.steps.map((step, i) => ({ step, doc: t.docs[i] })))
  // Formatting, lists and other rearranging isn't tracked, only words coming and going.
  if (!steps.every(({ step }) => step instanceof ReplaceStep)) return null
  const { insertion, deletion } = after.schema.marks
  const stamp = { author: authorName(), date: now() }
  const tr = after.tr
  for (const { step, doc } of [...steps].reverse()) tr.step(step.invert(doc))
  const start = tr.steps.length
  let caret: number | null = null
  steps.forEach(({ step }, n) => {
    const { from, to, slice } = step as ReplaceStep
    const place = (pos: number, side: number) => {
      for (let j = n - 1; j >= 0; j--) pos = steps[j].step.getMap().invert().map(pos, side)
      return tr.mapping.slice(start).map(pos, side)
    }
    const [a, b] = [place(from, 1), Math.max(place(from, 1), place(to, -1))]
    let kept = false
    const mine: [number, number][] = []
    if (hasText(tr.doc, a, b)) tr.doc.nodesBetween(a, b, (node, pos) => {
      if (!node.isInline) return
      const range: [number, number] = [Math.max(a, pos), Math.min(b, pos + node.nodeSize)]
      if (node.marks.some((m) => m.type === insertion)) mine.push(range); else kept = true
    })
    if (!kept) {
      const size = tr.doc.content.size
      tr.replace(a, b, slice)
      caret = b + tr.doc.content.size - size
      if (caret > a) { tr.removeMark(a, caret, deletion); tr.addMark(a, caret, insertion.create(stamp)) }
      return
    }
    const marking = tr.steps.length
    tr.doc.nodesBetween(a, b, (node, pos) => {
      if (node.isInline && !node.marks.some((m) => m.type === insertion || m.type === deletion)) tr.addMark(Math.max(a, pos), Math.min(b, pos + node.nodeSize), deletion.create(stamp))
    })
    for (const [x, y] of mine.reverse()) tr.delete(x, y)
    const end = tr.mapping.slice(marking).map(b, -1)
    if (slice.size) {
      const size = tr.doc.content.size
      tr.replace(end, end, slice)
      caret = end + tr.doc.content.size - size
      tr.removeMark(end, caret, deletion)
      tr.addMark(end, caret, insertion.create(stamp))
    } else {
      // Backspace leaves the caret in front of the crossed-out letter, Delete leaves it after.
      const { empty, head } = before.selection
      caret = empty && head === from ? end : a
    }
  })
  if (caret !== null) tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(caret, tr.doc.content.size)), -1))
  return tr.setMeta(SKIP, true)
}

export const TrackChanges = Extension.create({
  name: 'trackChanges',
  addProseMirrorPlugins: () => [new Plugin<boolean>({
    key,
    state: { init: () => false, apply: (tr, on) => tr.getMeta(key) ?? on },
    appendTransaction: (trs, before, after) => (isTracking(after) ? track(trs, before, after) : null)
  })]
})

export interface Change { kind: 'insertion' | 'deletion'; from: number; to: number; author: string; date: string; text: string }
export function changesIn(doc: Doc): Change[] {
  const out: Change[] = []
  doc.descendants((n, pos) => {
    if (!n.isInline) return
    for (const mark of n.marks) {
      const kind = mark.type.name
      if (kind !== 'insertion' && kind !== 'deletion') continue
      const last = out.findLast((c) => c.kind === kind)
      if (last?.to === pos && last.author === mark.attrs.author) { last.to += n.nodeSize; last.text += n.text ?? '' }
      else out.push({ kind, from: pos, to: pos + n.nodeSize, author: mark.attrs.author, date: mark.attrs.date, text: n.text ?? '' })
    }
  })
  return out
}

/** Keeps or undoes changes. Removing all of a paragraph's words removes the paragraph. */
export function settle(editor: Editor, list: Change[], accept: boolean): void {
  const tr = editor.state.tr.setMeta(SKIP, true)
  const { insertion, deletion } = editor.schema.marks
  for (const c of [...list].sort((a, b) => b.from - a.from || b.to - a.to)) {
    const [from, to] = [tr.mapping.map(c.from, 1), tr.mapping.map(c.to, -1)]
    if (to <= from) continue
    if ((c.kind === 'insertion') === accept) { tr.removeMark(from, to, c.kind === 'insertion' ? insertion : deletion); continue }
    const at = tr.doc.resolve(from)
    const whole = at.parent.isTextblock && at.parentOffset === 0 && to === at.end() && at.node(-1).childCount > 1
    if (whole) tr.delete(at.before(), at.after()); else tr.delete(from, to)
  }
  editor.view.dispatch(tr)
}
