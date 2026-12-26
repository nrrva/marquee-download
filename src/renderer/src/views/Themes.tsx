import { useEffect } from 'react'
import { Check, ImagePlus } from 'lucide-react'
import { api } from '../api'
import { BACKDROPS, SceneCanvas } from '../components/Backdrop'
import { Button, Page, Range } from '../components/ui'
import { fail } from '../state/data'
import { accentOf, DEFAULT_LOOK, loadBackdropFile, setLook, themeOf, THEMES, useLook } from '../theme'

const ACCENTS = ['#ffbf47', '#ff7a3d', '#ff4d6d', '#ff5fc4', '#a98bff', '#6ea8ff', '#3fe0d0', '#5ddc7a', '#c6e84a']

export function ThemesView() {
  const { look, fileUrl } = useLook()
  useEffect(() => { loadBackdropFile().catch(fail) }, [])
  const { colors, light } = themeOf(look)
  const scene = { bg: colors.bg, accent: accentOf(look), text: colors.text, light: !!light }
  const own = () => api.pickBackdrop().then(async (picked) => { if (picked) { await loadBackdropFile(); setLook({ backdrop: 'file' }) } }).catch(fail)
  const ring = (on: boolean) => (on ? 'outline-2 outline-offset-2 outline-bulb' : 'hover:outline-2 hover:outline-offset-2 hover:outline-track')
  return (
    <Page title="Themes" actions={<Button onClick={() => setLook(DEFAULT_LOOK)}>Reset</Button>}>
      <section className="flex flex-col gap-3"><h2 className="text-base font-bold">Colors</h2>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-4">
          {THEMES.map((t) => (
            <button key={t.id} type="button" aria-pressed={t.id === look.theme} onClick={() => setLook({ theme: t.id })} className="text-left">
              <span className={`flex h-22 overflow-hidden rounded-lg ${ring(t.id === look.theme)}`} style={{ background: t.colors.bg }}>
                <span className="flex w-1/4 flex-col gap-1.5 p-2" style={{ borderRight: `1px solid ${t.colors.line}` }}>{[1, 2, 3].map((n) => <span key={n} className="h-1 rounded-full" style={{ background: n === 1 ? t.colors.bulb : t.colors.faint }} />)}</span>
                <span className="flex flex-1 flex-col gap-1.5 p-2"><span className="h-2 w-3/5 rounded-sm" style={{ background: t.colors.text }} /><span className="flex-1 rounded" style={{ background: t.colors.card }} /><span className="h-2.5 w-2/5 self-end rounded-sm" style={{ background: t.colors.bulb }} /></span>
              </span>
              <span className="mt-1.5 flex items-center gap-1.5 font-semibold">{t.name}{t.id === look.theme && <Check size={14} className="text-bulb" />}</span>
            </button>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2.5"><span className="mr-1 text-dim">Accent</span>
          <button type="button" aria-pressed={!look.accent} onClick={() => setLook({ accent: null })} className={`h-8 rounded-md px-3 font-semibold ${look.accent ? 'text-dim hover:text-text' : 'bg-raised'}`}>Theme’s own</button>
          {ACCENTS.map((a) => <button key={a} type="button" aria-label={`Accent ${a}`} aria-pressed={look.accent === a} onClick={() => setLook({ accent: a })} className={`size-7 rounded-full ${ring(look.accent === a)}`} style={{ background: a }} />)}
          <input type="color" aria-label="Your own accent" title="Your own accent" value={look.accent ?? colors.bulb} onChange={(e) => setLook({ accent: e.target.value })} className="h-8 w-11 rounded bg-transparent" />
        </div>
      </section>
      <section className="flex flex-col gap-3"><h2 className="text-base font-bold">Background</h2>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-4">
          {BACKDROPS.map(([id, name]) => (
            <button key={id} type="button" aria-pressed={look.backdrop === id} onClick={() => (id === 'file' && !fileUrl ? own() : setLook({ backdrop: id }))} className="text-left">
              <span className={`flex h-22 items-center justify-center overflow-hidden rounded-lg bg-page text-dim ${ring(look.backdrop === id)}`}>
                {id === 'none' ? null : id === 'cover' ? <span className="size-full bg-linear-to-br from-bulb/60 via-raised to-page" /> : id === 'file' ? fileUrl && !/\.(mp4|webm|mov|m4v)/i.test(fileUrl) ? <img src={fileUrl} alt="" className="size-full object-cover" /> : <ImagePlus size={24} /> : <SceneCanvas name={id} colors={scene} moving={false} />}
              </span>
              <span className="mt-1.5 flex items-center gap-1.5 font-semibold">{name}{look.backdrop === id && <Check size={14} className="text-bulb" />}</span>
            </button>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-8 gap-y-3">
          <Button icon={ImagePlus} onClick={own}>Choose a picture or video</Button>
          {look.backdrop !== 'none' && <>
            <label className="flex items-center gap-3 text-dim">Dim<Range label="Dim" step={1} value={look.dim} max={90} onChange={(dim) => setLook({ dim: Math.round(dim) })} className="w-32" /></label>
            <label className="flex items-center gap-3 text-dim">Blur<Range label="Blur" step={1} value={look.blur} max={40} onChange={(blur) => setLook({ blur: Math.round(blur) })} className="w-32" /></label>
            <label className="flex items-center gap-2 text-dim"><input type="checkbox" className="size-4 accent-bulb" checked={look.motion} onChange={(e) => setLook({ motion: e.target.checked })} />Movement</label>
          </>}
        </div>
        <p className="text-dim">Music pulse moves with your songs. Album cover follows what’s playing. The photo and video editors stay dark so colors look right.</p>
      </section>
    </Page>
  )
}
