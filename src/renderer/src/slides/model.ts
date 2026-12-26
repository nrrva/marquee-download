/** Every slide is 1280 by 720, whatever size it's shown at. */
export const W = 1280
export const H = 720

/** A theme color by name, so changing the theme recolors everything, or a fixed hex color. */
export type Ink = 'bg' | 'text' | 'dim' | 'accent' | 'accent2' | 'panel' | `#${string}`
export type ShapeName = 'rect' | 'round' | 'ellipse' | 'triangle' | 'diamond' | 'star' | 'arrow' | 'chevron' | 'line'
export type Entrance = 'none' | 'fade' | 'rise' | 'zoom' | 'wipe'

interface Base { id: string; x: number; y: number; w: number; h: number; turn: number; opacity: number; entrance: Entrance }
export interface Words { html: string; size: number; color: Ink; font: 'heading' | 'body'; bold: boolean; align: 'left' | 'center' | 'right'; valign: 'top' | 'middle' | 'bottom'; leading: number }
export type Item = Base & (
  | ({ kind: 'text'; hint: string } & Words)
  | ({ kind: 'shape'; shape: ShapeName; fill: Ink | 'none'; stroke: Ink | 'none'; strokeWidth: number } & Words)
  | { kind: 'image'; src: string; fit: 'cover' | 'contain'; round: number }
  | { kind: 'table'; cells: string[][]; header: boolean; size: number }
  | { kind: 'chart'; type: 'bar' | 'line' | 'area' | 'pie'; labels: string[]; series: { name: string; values: number[] }[]; size: number }
)
export type Transition = 'none' | 'fade' | 'push' | 'wipe' | 'zoom'
export interface Slide { id: string; items: Item[]; notes: string; back: Ink | 'theme'; backImage: string | null; transition: Transition; hidden?: boolean }
export interface Show { theme: string; slides: Slide[] }

export interface Look { id: string; name: string; bg: string; back: string; text: string; dim: string; accent: string; accent2: string; panel: string; heading: string; body: string; caps?: boolean }
const look = (id: string, name: string, [bg, text, dim, accent, accent2, panel]: string[], heading: string, body: string, back = bg): Look => ({ id, name, bg, back, text, dim, accent, accent2, panel, heading, body })
export const LOOKS: Look[] = [
  look('paper', 'Clean', ['#ffffff', '#1c1c21', '#62626e', '#2856d6', '#e0592a', '#f0f2f7'], 'Segoe UI', 'Segoe UI'),
  look('night', 'Night', ['#101218', '#f4f4f7', '#a4a7b4', '#ffb938', '#5cc8ff', '#1d212c'], 'Segoe UI', 'Segoe UI'),
  look('ink', 'Newspaper', ['#f7f4ec', '#1e1b16', '#6a6354', '#a8321f', '#2f5d62', '#ebe5d6'], 'Georgia', 'Georgia'),
  look('ocean', 'Ocean', ['#06283d', '#eaf6fb', '#9cc3d5', '#47d7c7', '#ffd166', '#0d3b57'], 'Trebuchet MS', 'Segoe UI', 'linear-gradient(140deg,#06283d 30%,#0a4b66)'),
  look('forest', 'Forest', ['#f3f6ee', '#1d2a1e', '#5b6b5a', '#2f7a43', '#c77d12', '#e1ead8'], 'Georgia', 'Segoe UI'),
  look('sunset', 'Sunset', ['#2a1033', '#fff2ea', '#dbb3c6', '#ff8a4c', '#ffd166', '#431c4c'], 'Trebuchet MS', 'Segoe UI', 'linear-gradient(150deg,#2a1033 20%,#7a2450 75%,#c2493d)'),
  look('berry', 'Berry', ['#fff6f9', '#33121f', '#85556a', '#c2185b', '#5b3fc4', '#fbe3ec'], 'Verdana', 'Verdana'),
  look('mono', 'Black and white', ['#000000', '#ffffff', '#b0b0b0', '#ffffff', '#8a8a8a', '#1c1c1c'], 'Arial Black', 'Arial'),
  look('chalk', 'Chalkboard', ['#22352c', '#f5f3e7', '#b4c4b7', '#ffd95a', '#ff9d8a', '#2f473b'], 'Comic Sans MS', 'Comic Sans MS'),
  look('sky', 'Sky', ['#e9f3fc', '#10263c', '#4f6982', '#1769aa', '#e4572e', '#d3e6f7'], 'Segoe UI', 'Segoe UI', 'linear-gradient(180deg,#e9f3fc,#cfe4f8)')
]
export const lookOf = (id: string) => LOOKS.find((l) => l.id === id) ?? LOOKS[0]
export const ink = (color: Ink | 'none', l: Look): string => (color === 'none' ? 'transparent' : color.startsWith('#') ? color : l[color as 'text'])
/** Chart colors that go with the theme. */
export const seriesColors = (l: Look): string[] => [l.accent, l.accent2, l.dim, ...['#8b6fd8', '#3a9f8f', '#d45d8c', '#7f8c2e'].filter((c) => c !== l.accent)]

export const newId = () => crypto.randomUUID()
const base = (x: number, y: number, w: number, h: number): Base => ({ id: newId(), x, y, w, h, turn: 0, opacity: 1, entrance: 'none' })
const words: Words = { html: '', size: 26, color: 'text', font: 'body', bold: false, align: 'left', valign: 'top', leading: 1.35 }
export const text = (x: number, y: number, w: number, h: number, hint: string, more: Partial<Words> = {}): Item => ({ ...base(x, y, w, h), kind: 'text', hint, ...words, ...more })
export const shape = (name: ShapeName, x = 480, y = 260, w = 320, h = 200): Item => ({ ...base(x, y, w, name === 'line' ? 0 : h), kind: 'shape', shape: name, fill: name === 'line' ? 'none' : 'accent', stroke: name === 'line' ? 'accent' : 'none', strokeWidth: 4, ...words, color: 'bg', align: 'center', valign: 'middle', size: 24 })
export const picture = (src: string, w: number, h: number): Item => { const s = Math.min(1, 640 / w, 460 / h); return { ...base((W - w * s) / 2, (H - h * s) / 2, w * s, h * s), kind: 'image', src, fit: 'cover', round: 0 } }
export const table = (rows: number, columns: number): Item => ({ ...base(100, 200, 1080, rows * 58), kind: 'table', header: true, size: 22, cells: Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => (r ? '' : `Column ${c + 1}`))) })
export const chart = (): Item => ({ ...base(140, 180, 1000, 440), kind: 'chart', type: 'bar', size: 18, labels: ['Spring', 'Summer', 'Fall', 'Winter'], series: [{ name: 'This year', values: [12, 19, 15, 22] }, { name: 'Last year', values: [9, 14, 16, 17] }] })

const title = (hint = 'Title') => text(80, 50, 1120, 90, hint, { size: 46, font: 'heading', bold: true, valign: 'middle', leading: 1.15 })
export const LAYOUTS: { id: string; name: string; make: () => Item[] }[] = [
  { id: 'title', name: 'Opening', make: () => [text(120, 210, 1040, 170, 'Title', { size: 72, font: 'heading', bold: true, valign: 'bottom', leading: 1.08 }), { ...shape('rect', 120, 402, 120, 8) }, text(120, 430, 1040, 80, 'Your name or a short line', { size: 28, color: 'dim' })] },
  { id: 'content', name: 'Title and text', make: () => [title(), text(80, 170, 1120, 480, 'Type here', { size: 28 })] },
  { id: 'two', name: 'Two columns', make: () => [title(), text(80, 170, 540, 480, 'Type here', { size: 25 }), text(660, 170, 540, 480, 'Type here', { size: 25 })] },
  { id: 'picture', name: 'Text and picture', make: () => [text(80, 90, 540, 130, 'Title', { size: 44, font: 'heading', bold: true, valign: 'bottom', leading: 1.12 }), text(80, 240, 540, 400, 'Type here', { size: 25 }), { ...shape('rect', 700, 0, 580, 720), fill: 'panel', color: 'dim', html: '<p>Choose Picture to fill this side</p>' } as Item] },
  { id: 'section', name: 'New section', make: () => [{ ...shape('rect', 0, 0, W, H), fill: 'accent' } as Item, text(120, 240, 1040, 240, 'Section title', { size: 66, font: 'heading', bold: true, color: 'bg', valign: 'middle', leading: 1.1 })] },
  { id: 'number', name: 'Big number', make: () => [text(120, 150, 1040, 260, '87%', { size: 220, font: 'heading', bold: true, color: 'accent', align: 'center', valign: 'middle', leading: 1 }), text(220, 440, 840, 120, 'What the number means', { size: 30, align: 'center' })] },
  { id: 'quote', name: 'Quote', make: () => [text(160, 170, 960, 280, '“A sentence worth reading twice.”', { size: 46, font: 'heading', valign: 'middle', leading: 1.25 }), text(160, 480, 960, 60, 'Who said it', { size: 25, color: 'dim' })] },
  { id: 'chart', name: 'Title and chart', make: () => [title(), chart()] },
  { id: 'blank', name: 'Blank', make: () => [] }
]
export const slideFrom = (layout: string): Slide => ({ id: newId(), items: (LAYOUTS.find((l) => l.id === layout) ?? LAYOUTS[1]).make(), notes: '', back: 'theme', backImage: null, transition: 'fade' })
export const copySlide = (s: Slide): Slide => ({ ...structuredClone(s), id: newId(), items: s.items.map((i) => ({ ...structuredClone(i), id: newId() })) })
export const emptyShow = (theme = 'paper'): Show => ({ theme, slides: [slideFrom('title')] })

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** A pasted outline: a line starts a slide, and lines under it with a dash or a tab become its points. */
export function fromOutline(outline: string, theme: string): Show {
  const slides: { title: string; points: string[] }[] = []
  for (const raw of outline.split(/\r?\n/)) {
    if (!raw.trim()) continue
    const point = /^(\s+|\s*[-*•–]\s+)/.test(raw) && !/^\s*#/.test(raw)
    const line = raw.replace(/^\s*(#+|[-*•–])\s*/, '').trim()
    if (point && slides.length) slides.at(-1)!.points.push(line)
    else slides.push({ title: line, points: [] })
  }
  return { theme, slides: slides.map(({ title: t, points }, i) => {
    const slide = slideFrom(points.length ? 'content' : i ? 'section' : 'title')
    const boxes = slide.items.filter((x) => x.kind === 'text')
    boxes[0].html = `<p>${escapeHtml(t)}</p>`
    // The more there is to say, the smaller it gets, so it always fits.
    if (points.length && boxes[1]) { boxes[1].html = `<ul>${points.map((p) => `<li><p>${escapeHtml(p)}</p></li>`).join('')}</ul>`; boxes[1].size = points.length > 9 ? 20 : points.length > 6 ? 24 : 28 }
    return slide
  }) }
}
