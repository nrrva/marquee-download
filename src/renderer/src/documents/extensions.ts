import { Extension, Mark, Node, type AnyExtension } from '@tiptap/core'
import { Highlight } from '@tiptap/extension-highlight'
import { Image as Picture } from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { TextAlign } from '@tiptap/extension-text-align'
import { TextStyleKit } from '@tiptap/extension-text-style'
import { StarterKit } from '@tiptap/starter-kit'
import { Deletion, Insertion } from './changes'

const PageBreak = Node.create({ name: 'pageBreak', group: 'block', atom: true, parseHTML: () => [{ tag: 'div[data-page-break]' }], renderHTML: () => ['div', { 'data-page-break': '' }] })

/** A numbered note. The numbers come from their order on the page. */
const Footnote = Node.create({
  name: 'footnote', group: 'inline', inline: true, atom: true,
  addAttributes: () => ({ text: { default: '', parseHTML: (el) => el.getAttribute('data-footnote') ?? '', renderHTML: (a) => ({ 'data-footnote': a.text, title: a.text }) } }),
  parseHTML: () => [{ tag: 'sup[data-footnote]', priority: 60 }], renderHTML: ({ HTMLAttributes }) => ['sup', HTMLAttributes]
})

const Contents = Node.create({
  name: 'contents', group: 'block', atom: true,
  parseHTML: () => [{ tag: 'div[data-contents]' }], renderHTML: () => ['div', { 'data-contents': '' }],
  addNodeView() {
    return ({ editor }) => {
      const dom = document.createElement('div')
      dom.setAttribute('data-contents', '')
      const draw = () => {
        const lines: HTMLElement[] = []
        editor.state.doc.descendants((n) => { if (n.type.name === 'heading' && n.textContent) { const p = document.createElement('p'); p.textContent = n.textContent; p.style.paddingLeft = `${(n.attrs.level - 1) * 1.4}em`; lines.push(p) } return !n.isTextblock })
        if (!lines.length) { const p = document.createElement('p'); p.textContent = 'Headings you add will be listed here.'; p.style.opacity = '0.55'; lines.push(p) }
        dom.replaceChildren(...lines)
      }
      draw()
      editor.on('update', draw)
      return { dom, ignoreMutation: () => true, destroy: () => void editor.off('update', draw) }
    }
  }
})

const script = (name: 'subscript' | 'superscript', tag: 'sub' | 'sup', other: string) => Mark.create({ name, excludes: other, parseHTML: () => [{ tag: tag === 'sup' ? 'sup:not([data-footnote])' : tag }], renderHTML: ({ HTMLAttributes }) => [tag, HTMLAttributes, 0] })

const Comment = Mark.create({
  name: 'comment', inclusive: false,
  addAttributes: () => ({ text: { default: '', parseHTML: (el) => el.getAttribute('data-comment') ?? '', renderHTML: (a) => ({ 'data-comment': a.text, title: a.text }) } }),
  parseHTML: () => [{ tag: 'span[data-comment]' }], renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes, 0]
})

const style = (name: string, css: string, read: (el: HTMLElement) => string) => ({ default: null, parseHTML: (el: HTMLElement) => read(el) || null, renderHTML: (a: Record<string, unknown>) => (a[name] ? { style: `${css}: ${a[name]}` } : {}) })
const Spacing = Extension.create({
  name: 'spacing', priority: 50,
  addGlobalAttributes: () => [{ types: ['paragraph', 'heading'], attributes: {
    lineHeight: style('lineHeight', 'line-height', (el) => el.style.lineHeight), spaceBefore: style('spaceBefore', 'margin-top', (el) => el.style.marginTop), spaceAfter: style('spaceAfter', 'margin-bottom', (el) => el.style.marginBottom), indent: style('indent', 'margin-left', (el) => el.style.marginLeft), firstLine: style('firstLine', 'text-indent', (el) => el.style.textIndent)
  } }],
  addKeyboardShortcuts() {
    const step = (by: number) => () => {
      const { $from } = this.editor.state.selection
      if (this.editor.isActive('listItem') || this.editor.isActive('taskItem') || this.editor.isActive('table') || this.editor.isActive('codeBlock')) return false
      const now = parseFloat($from.parent.attrs.indent ?? '0') || 0
      const next = Math.max(0, Math.min(4, now + by))
      return this.editor.commands.updateAttributes($from.parent.type.name, { indent: next ? `${next}in` : null })
    }
    return { Tab: step(0.5), 'Shift-Tab': step(-0.5) }
  }
})

const background = { backgroundColor: { default: null, parseHTML: (el: HTMLElement) => el.style.backgroundColor || null, renderHTML: (a: Record<string, unknown>) => (a.backgroundColor ? { style: `background-color: ${a.backgroundColor}` } : {}) } }

export const EXTENSIONS: AnyExtension[] = [
  StarterKit.configure({ heading: { levels: [1, 2, 3, 4] }, link: { openOnClick: false } }), TextStyleKit, Highlight.configure({ multicolor: true }), TextAlign.configure({ types: ['heading', 'paragraph'] }),
  Table.configure({ resizable: true }), TableRow, TableHeader.extend({ addAttributes() { return { ...this.parent?.(), ...background } } }), TableCell.extend({ addAttributes() { return { ...this.parent?.(), ...background } } }),
  Picture.configure({ allowBase64: true, resize: { enabled: true, alwaysPreserveAspectRatio: true } }), TaskList, TaskItem.configure({ nested: true }),
  PageBreak, Footnote, Contents, script('subscript', 'sub', 'superscript'), script('superscript', 'sup', 'subscript'), Comment, Spacing, Insertion, Deletion
]
