import { create } from 'zustand'
import type { Look } from '@shared/types'
import { api } from './api'

type Colors = Record<'bg' | 'card' | 'raised' | 'hover' | 'line' | 'track' | 'text' | 'dim' | 'faint' | 'bulb' | 'bad', string>
export interface Theme { id: string; name: string; light?: boolean; colors: Colors }

const theme = (id: string, name: string, list: string, light = false): Theme => {
  const [bg, card, raised, hover, line, track, text, dim, faint, bulb, bad] = list.split(' ').map((c) => `#${c}`)
  return { id, name, light, colors: { bg, card, raised, hover, line, track, text, dim, faint, bulb, bad } }
}

//                                       bg     card   raised hover  line   track  text   dim    faint  accent bad
export const THEMES: Theme[] = [
  theme('marquee', 'Marquee',           '0b0b0d 141418 1d1d23 2a2a32 26262d 3a3a43 f2f0f5 a5a3ad 7d7b86 ffbf47 ff8a80'),
  theme('black', 'Pure black',          '000000 0d0d0d 181818 262626 222222 383838 ffffff a8a8a8 808080 ffffff ff8a80'),
  theme('synthwave', 'Synthwave',       '160b2b 211040 2e1957 3d2370 3a2168 54358c fbeaff c3a4e6 9a7bc4 ff5fc4 ff9a8f'),
  theme('midnight', 'Midnight',         '0a1020 111a30 1a2643 243356 21304f 354a75 e8eefc 9fb0d3 7688b0 6ea8ff ff9a8f'),
  theme('ocean', 'Deep ocean',          '051a1f 0a272e 103841 184a55 164550 24626f e2f7f7 93c1c6 6b9ba1 3fe0d0 ffa08f'),
  theme('forest', 'Forest',             '0c1610 132219 1c3124 274231 244030 375c46 e9f5ea a2c0a8 7b9a82 8ee06a ffa08f'),
  theme('ember', 'Ember',               '1a0c08 28140e 3a1f16 4d2b20 452619 6a3d2c fff0e8 d9ad9a ae8371 ff7a3d ff9d9d'),
  theme('cherry', 'Cherry cola',        '1b080d 2a0f17 3c1722 50212f 471c29 6d3142 ffecef dba5b0 b07c88 ff4d6d ffab8f'),
  theme('grape', 'Grape soda',          '120d1f 1c1530 291f45 372b5b 332753 4e3e7d f1ecff b5a8d9 8d80b3 a98bff ff9a9a'),
  theme('arctic', 'Arctic',             '1a202b 232b38 2e3848 3b475a 384356 516078 edf2f8 aebacb 8794a8 88c9e8 f2a0a0'),
  theme('mocha', 'Mocha',               '18120e 241b15 33271f 44352a 3d2f25 5d493a f6ebe0 c6b09c 9c8673 e0a96d ff9d8f'),
  theme('terminal', 'Terminal',         '030803 081208 0e1f0e 163016 143014 245024 b9ffb9 6fc46f 4f964f 39ff6a ff8080'),
  theme('daylight', 'Daylight',         'f6f7f9 ffffff eceef2 dfe2e8 dcdfe5 c3c8d1 16181d 565c68 6f7581 b85c00 b3261e', true),
  theme('paper', 'Paper',               'f5efe3 fdf9f0 ece3d1 e0d5bf ddd2bd c4b79d 2a231a 665a49 7c6f5c 9a4a12 a8261e', true),
  theme('blossom', 'Blossom',           'fdf0f3 ffffff fae0e7 f4cfd9 f1cfd8 dfafbb 35181f 7c4d59 91626e c2255c a61b1b', true),
  theme('mint', 'Mint',                 'eef8f3 ffffff dcf0e6 cbe5d8 c9e2d6 a9cbbb 11251c 456355 5c7a6c 0a7a4b ae261c', true)
]

export const DEFAULT_LOOK: Look = { theme: 'marquee', accent: null, backdrop: 'none', dim: 45, blur: 0, motion: true }
export const useLook = create<{ look: Look; fileUrl: string | null }>(() => {
  try { return { look: { ...DEFAULT_LOOK, ...JSON.parse(localStorage.getItem('look') ?? '{}') }, fileUrl: null } } catch { return { look: DEFAULT_LOOK, fileUrl: null } }
})

const channel = (hex: string, at: number) => parseInt(hex.slice(at, at + 2), 16) / 255
const luminance = (hex: string) => [1, 3, 5].map((i) => channel(hex, i)).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0)
export const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
/** Moves a color toward black or white until it can be read on the background. */
export function readable(color: string, on: string, least = 3.6): string {
  const goal = luminance(on) > 0.3 ? 0 : 255
  let c = color
  for (let i = 0; i < 20 && contrast(c, on) < least; i++) c = `#${[1, 3, 5].map((p) => Math.round(channel(c, p) * 255 + (goal - channel(c, p) * 255) * 0.12).toString(16).padStart(2, '0')).join('')}`
  return c
}

export const themeOf = (look: Look) => THEMES.find((t) => t.id === look.theme) ?? THEMES[0]
export const accentOf = (look: Look) => { const { colors } = themeOf(look); return look.accent ? readable(look.accent, colors.bg) : colors.bulb }

export function applyLook(look: Look): void {
  const { colors, light } = themeOf(look)
  const accent = accentOf(look)
  const root = document.documentElement
  const set = (name: string, value: string) => root.style.setProperty(name, value)
  for (const [name, value] of Object.entries(colors)) set(`--color-${name}`, value)
  set('--color-bulb', accent)
  set('--color-page', colors.bg)
  set('--color-stage', light ? colors.raised : `color-mix(in srgb, ${colors.bg} 88%, white 3%)`)
  set('--color-bulb-hi', `color-mix(in srgb, ${accent} 82%, ${light ? 'black' : 'white'})`)
  set('--color-bad-bg', `color-mix(in srgb, ${colors.bad} 20%, ${colors.raised})`)
  // Whichever of black and white reads better on the accent.
  set('--color-ink', contrast(accent, '#000000') >= contrast(accent, '#ffffff') ? '#000000' : '#ffffff')
  set('--solid-card', colors.card)
  root.style.colorScheme = light ? 'light' : 'dark'
  // With a backdrop, panels let some of it through.
  root.classList.toggle('has-backdrop', look.backdrop !== 'none')
  void api.setWindowColors(colors.bg, colors.dim).catch(() => {})
}

export function setLook(patch: Partial<Look>): void {
  const look = { ...useLook.getState().look, ...patch }
  useLook.setState({ look })
  localStorage.setItem('look', JSON.stringify(look))
  applyLook(look)
}

export async function loadBackdropFile(): Promise<void> {
  useLook.setState({ fileUrl: await api.getBackdropUrl() })
}
