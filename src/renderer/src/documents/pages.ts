import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'

/** Everything in CSS pixels at 100% zoom. */
export interface PageShape { height: number; margin: number; gap: number }
interface Gap { pos: number; height: number; kind: 'block' | 'line' | 'row'; cols?: number }
const key = new PluginKey<DecorationSet>('pages')

const spacer = (g: Gap) => () => {
  const box = document.createElement(g.kind === 'row' ? 'tr' : 'div')
  box.className = 'page-gap'
  box.contentEditable = 'false'
  if (g.kind === 'row') { const cell = document.createElement('td'); cell.colSpan = g.cols ?? 1; cell.style.height = `${g.height}px`; box.append(cell) } else box.style.height = `${g.height}px`
  return box
}

/** Works out where each page ends by looking at where every block and line really sits. */
function measure(view: EditorView, { height, margin, gap }: PageShape): { gaps: Gap[]; pages: number } {
  const root = view.dom
  const box = root.getBoundingClientRect()
  const scale = box.width / root.offsetWidth || 1
  const y = (n: number) => (n - box.top) / scale
  const usable = height - margin * 2
  const between = margin * 2 + gap
  const gaps: Gap[] = []
  let shift = 0
  let page = 0
  const start = () => page * (usable + between)
  const limit = () => start() + usable
  const turn = (pos: number, top: number, kind: Gap['kind'], cols?: number) => {
    page++
    const height = start() - (top + shift)
    if (height <= 0) return
    gaps.push({ pos, height, kind, cols })
    shift += height
  }
  // A line is taller than its letters, by the space shared above and below them.
  const lineAt = (pos: number, tall: number) => { const r = view.coordsAtPos(pos, 1); const spare = Math.max(0, tall - (r.bottom - r.top) / scale) / 2; return { top: y(r.top) - spare, bottom: y(r.bottom) + spare } }
  const lineHeight = (dom: HTMLElement) => parseFloat(getComputedStyle(dom).lineHeight) || 0
  /** Splits a paragraph between lines, never leaving one line by itself. False means the whole paragraph should move. */
  const splitText = (from: number, to: number, tall: number, mayMove: boolean): boolean => {
    let begin = lineAt(from, tall).top
    const end = lineAt(to, tall).bottom
    for (let guard = 0; guard < 500 && end + shift > limit() + 0.5; guard++) {
      const past = (edge: number) => { let [low, high] = [from, to]; while (low < high) { const mid = (low + high) >> 1; if (lineAt(mid, tall).bottom + shift > edge + 0.5) high = mid; else low = mid + 1 } return low }
      let cut = past(limit())
      if (tall && end - lineAt(cut, tall).top < tall * 1.5) cut = past(limit() - tall)
      const top = lineAt(cut, tall).top
      if (cut <= from || (tall && top - begin < tall * 1.5)) { if (mayMove && !guard) return false; if (cut <= from) { page++; return true } }
      turn(cut, top, 'line')
      begin = top
    }
    return true
  }
  const walk = (parentPos: number, parent: { forEach: EditorView['state']['doc']['forEach'] }) => {
    let heading: { pos: number; top: number } | null = null
    parent.forEach((node, offset) => {
      const pos = parentPos + offset
      const dom = view.nodeDOM(pos) as HTMLElement | null
      if (!(dom instanceof HTMLElement)) return
      const rect = dom.getBoundingClientRect()
      const [top, bottom] = [y(rect.top), y(rect.bottom)]
      if (node.type.name === 'pageBreak') { turn(pos + node.nodeSize, bottom, 'block'); heading = null; return }
      const row = node.type.name === 'tableRow'
      if (bottom + shift > limit() + 0.5) {
        const first = top + shift <= start() + 40
        const inner = !node.isTextblock && !node.isAtom && !row && !['tableCell', 'tableHeader'].includes(node.type.name)
        const text = [pos + 1, pos + node.nodeSize - 1, lineHeight(dom)] as const
        if (node.isTextblock && node.type.name !== 'heading' && splitText(...text, !first)) { /* It continues on the next page. */ }
        else if (inner) walk(pos + 1, node)
        else {
          if (!first) { const at = heading && heading.top + shift > start() + 40 ? heading : { pos, top }; turn(at.pos, at.top, row ? 'row' : 'block', row ? node.childCount : undefined) }
          if (node.isTextblock) splitText(...text, false)
          else while (bottom + shift > limit() + 0.5) page++
        }
      }
      heading = node.type.name === 'heading' ? heading ?? { pos, top } : null
    })
  }
  walk(0, view.state.doc)
  return { gaps, pages: page + 1 }
}

export function pagesExtension(shape: () => PageShape, onPages: (count: number) => void) {
  return Extension.create({
    name: 'pages',
    addProseMirrorPlugins: () => [new Plugin<DecorationSet>({
      key,
      state: { init: () => DecorationSet.empty, apply: (tr, old) => tr.getMeta(key) ?? old.map(tr.mapping, tr.doc) },
      props: { decorations: (state) => key.getState(state) },
      view(view) {
        let timer = 0
        let last = ''
        let width = 0
        const run = () => {
          if (view.isDestroyed || !view.dom.offsetWidth || view.composing) return
          const holder = view.dom.parentElement!
          // The gaps are hidden only while measuring, before anything is drawn.
          holder.classList.add('measuring')
          let result: ReturnType<typeof measure> | null = null
          try { result = measure(view, shape()) } catch { /* The page changed under us. The next change measures again. */ } finally { holder.classList.remove('measuring') }
          if (!result) return
          const now = JSON.stringify(result.gaps)
          onPages(result.pages)
          const live = key.getState(view.state)!.find()
          if (now === last && live.length === result.gaps.length && live.every((d, i) => d.from === result.gaps[i].pos)) return
          last = now
          view.dispatch(view.state.tr.setMeta(key, DecorationSet.create(view.state.doc, result.gaps.map((g) => Decoration.widget(g.pos, spacer(g), { side: -1, key: `${g.kind}${g.height.toFixed(1)}`, ignoreSelection: true })))).setMeta('addToHistory', false))
        }
        const soon = (wait = 60) => { clearTimeout(timer); timer = window.setTimeout(run, wait) }
        const watcher = new ResizeObserver(() => { if (view.dom.offsetWidth !== width) { width = view.dom.offsetWidth; soon(0) } })
        watcher.observe(view.dom)
        const loaded = () => soon()
        view.dom.addEventListener('load', loaded, true)
        void document.fonts.ready.then(loaded)
        soon(0)
        return { update: (_v, before) => { if (!before.doc.eq(view.state.doc)) soon() }, destroy: () => { clearTimeout(timer); watcher.disconnect(); view.dom.removeEventListener('load', loaded, true) } }
      }
    })]
  })
}
