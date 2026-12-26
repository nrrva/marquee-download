/** The same rules shape the page on screen, in print and in PDF. */
export const PAGE_CSS = `
.paper { font-family: Calibri, Carlito, Arial, sans-serif; font-size: 11pt; line-height: 1.5; color: #1b1b1b; overflow-wrap: break-word; }
.paper > * + * { margin-top: 0.55em; }
.paper h1 { font-size: 22pt; line-height: 1.2; font-weight: 700; margin-top: 0.7em; }
.paper h2 { font-size: 16pt; line-height: 1.25; font-weight: 700; margin-top: 0.9em; }
.paper h3 { font-size: 13pt; line-height: 1.3; font-weight: 700; margin-top: 0.9em; }
.paper h4 { font-size: 11pt; font-weight: 700; margin-top: 0.9em; }
.paper > :first-child { margin-top: 0; }
.paper ul, .paper ol { padding-left: 1.7em; }
.paper ul { list-style: disc; } .paper ul ul { list-style: circle; } .paper ol { list-style: decimal; } .paper ol ol { list-style: lower-alpha; }
.paper ul[data-type=taskList] { list-style: none; padding-left: 0.2em; }
.paper ul[data-type=taskList] li { display: flex; gap: 0.6em; } .paper ul[data-type=taskList] li > div { flex: 1; }
.paper a { color: #0b57c2; text-decoration: underline; }
.paper blockquote { border-left: 3px solid #c4c4c4; padding-left: 1em; color: #4a4a4a; }
.paper pre { background: #f2f2f2; padding: 0.7em 0.9em; border-radius: 4px; white-space: pre-wrap; }
.paper code { font-family: Consolas, monospace; font-size: 0.92em; }
.paper hr { border: 0; border-top: 1px solid #b8b8b8; margin: 1em 0; }
.paper img { max-width: 100%; height: auto; }
.paper table { border-collapse: collapse; width: 100%; table-layout: fixed; }
.paper td, .paper th { border: 1px solid #9c9c9c; padding: 5px 8px; vertical-align: top; position: relative; }
.paper th { background: #efefef; font-weight: 700; text-align: left; }
.paper sub, .paper sup { font-size: 0.72em; line-height: 0; }
.paper { counter-reset: note; } .paper sup[data-footnote] { counter-increment: note; color: #0b57c2; } .paper sup[data-footnote]::after { content: counter(note); }
.paper .notes { margin-top: 2em; border-top: 1px solid #b8b8b8; padding-top: 0.6em; font-size: 0.86em; }
.paper p:empty::after { content: '\\200b'; }
`

export interface Setup { size: 'Letter' | 'Legal' | 'A4' | 'A5'; landscape: boolean; margin: number; header: string; footer: string; numbers: 'none' | 'left' | 'center' | 'right'; total: boolean; skipFirst: boolean }
export const SETUP: Setup = { size: 'Letter', landscape: false, margin: 1, header: '', footer: '', numbers: 'none', total: false, skipFirst: false }
/** Inches. */
export const SIZES: Record<Setup['size'], [number, number]> = { Letter: [8.5, 11], Legal: [8.5, 14], A4: [8.27, 11.69], A5: [5.83, 8.27] }

// Page setup travels at the front of the saved document, so older documents simply don't have it.
export const joinSetup = (html: string, setup: Setup) => (JSON.stringify(setup) === JSON.stringify(SETUP) ? html : `<!--page:${encodeURIComponent(JSON.stringify(setup))}-->${html}`)
export function splitSetup(saved: string): { html: string; setup: Setup } {
  const m = /^<!--page:([^>]*)-->/.exec(saved)
  try { return m ? { html: saved.slice(m[0].length), setup: { ...SETUP, ...JSON.parse(decodeURIComponent(m[1])) } } : { html: saved, setup: SETUP } } catch { return { html: saved.slice(m![0].length), setup: SETUP } }
}

/** Fills in the contents list and puts the numbered notes at the end. */
export function finish(html: string): string {
  const body = new DOMParser().parseFromString(html, 'text/html').body
  body.querySelectorAll('script, iframe, object, embed').forEach((n) => n.remove())
  // Print and PDF show the document as if every suggested change were kept.
  body.querySelectorAll('del[data-author]').forEach((n) => { const line = n.closest('p, h1, h2, h3, h4'); n.remove(); if (line && !line.childNodes.length && line.parentElement!.children.length > 1) line.remove() })
  body.querySelectorAll('ins[data-author]').forEach((n) => n.replaceWith(...n.childNodes))
  const heads = [...body.querySelectorAll('h1, h2, h3, h4')].filter((h) => h.textContent)
  if (body.querySelector('[data-contents]')) {
    heads.forEach((h, i) => { h.id = `h${i}` })
    body.querySelectorAll('[data-contents]').forEach((box) => box.replaceChildren(...heads.map((h, i) => { const p = document.createElement('p'); const a = document.createElement('a'); a.href = `#h${i}`; a.textContent = h.textContent; a.style.cssText = 'color:inherit;text-decoration:none'; p.style.paddingLeft = `${(Number(h.tagName[1]) - 1) * 1.4}em`; p.append(a); return p })))
  }
  const notes = [...body.querySelectorAll('sup[data-footnote]')]
  if (notes.length) { const list = document.createElement('div'); list.className = 'notes'; notes.forEach((n, i) => { const p = document.createElement('p'); p.textContent = `${i + 1}. ${n.getAttribute('data-footnote')}`; list.append(p) }); body.append(list) }
  return body.innerHTML
}

const css = (text: string) => `"${text.replace(/[\\"]/g, '\\$&').replace(/[\n\r]/g, ' ').replace(/</g, '\\3c ')}"`

export function printable(title: string, html: string, setup: Setup = SETUP): string {
  const [w, h] = SIZES[setup.size]
  const number = setup.numbers === 'none' ? '' : setup.total ? 'counter(page) " of " counter(pages)' : 'counter(page)'
  const spot = (side: string) => { const text = side === 'left' && setup.footer ? css(setup.footer) : ''; const n = setup.numbers === side ? number : ''; return text || n ? `@bottom-${side} { content: ${[text, n].filter(Boolean).join(' "   " ')}; }` : '' }
  // With the page number on the left, the footer text moves to the right.
  const footer = setup.numbers === 'left' && setup.footer ? `@bottom-left { content: ${number}; } @bottom-right { content: ${css(setup.footer)}; }` : ['left', 'center', 'right'].map(spot).join(' ')
  return `<!doctype html><html><head><meta charset="utf-8">
<title>${title.replace(/[<&]/g, '')}</title><style>
@page { size: ${setup.landscape ? h : w}in ${setup.landscape ? w : h}in; margin: ${setup.margin}in; font: 9pt Calibri, Carlito, Arial, sans-serif; color: #555; ${setup.header ? `@top-left { content: ${css(setup.header)}; }` : ''} ${footer} }
${setup.skipFirst ? '@page :first { @top-left { content: none } @bottom-left { content: none } @bottom-center { content: none } @bottom-right { content: none } }' : ''}
* { box-sizing: border-box; margin: 0; padding: 0; } body { background: #fff; }
${PAGE_CSS}
.paper [data-page-break] { break-after: page; height: 0; margin: 0; }
.paper h1, .paper h2, .paper h3, .paper h4 { break-after: avoid; } .paper tr, .paper img { break-inside: avoid; } .paper p { orphans: 2; widows: 2; }
</style></head><body><div class="paper">${finish(html)}</div></body></html>`
}

export function download(data: Blob, name: string): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(data)
  link.download = name.replace(/[<>:"/\\|?*]/g, '')
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}
