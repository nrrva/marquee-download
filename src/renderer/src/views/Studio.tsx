import { useEffect, useRef, useState } from 'react'
import { ImagePlus, Paintbrush, Plus, Trash2 } from 'lucide-react'
import type { DesignInfo } from '@shared/types'
import { api } from '../api'
import { Art, Button, Empty, FormModal, IconButton, Page, TextInput } from '../components/ui'
import { date } from '../format'
import { fail } from '../state/data'
import { imageToCanvas, loadDoc, makeCanvas, newLayer, pen, type Doc } from '../studio/engine'
import { openPsd } from '../studio/psd'
import { StudioEditor } from '../studio/Editor'
import { isRaw, RAW_TYPES } from '../studio/smart'
import { RawDialog } from '../studio/SmartDialogs'
import { incoming } from '../studio/incoming'

interface Open { id: number; name: string; doc: Doc }

export default function StudioView() {
  const [designs, setDesigns] = useState<DesignInfo[] | null>(null)
  const [open, setOpen] = useState<Open | null>(null)
  const [raw, setRaw] = useState<File | null>(null)
  const [creating, setCreating] = useState(false)
  const [size, setSize] = useState({ width: '1920', height: '1080', fill: 'white' })
  const [deleting, setDeleting] = useState<DesignInfo | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const refresh = () => api.getDesigns().then(setDesigns, fail)

  const openImage = async (source: Blob | string, fileName: string) => {
    const name = fileName.replace(/\.\w+$/, '')
    if (source instanceof Blob && /\.psd$/i.test(fileName)) return setOpen({ id: await api.createDesign(name), name, doc: openPsd(await source.arrayBuffer()) })
    if (source instanceof File && isRaw(fileName)) return setRaw(source)
    await startWith(await imageToCanvas(source), name)
  }
  const startWith = async (canvas: HTMLCanvasElement, name: string) => {
    setOpen({ id: await api.createDesign(name), name, doc: { width: canvas.width, height: canvas.height, layers: [newLayer('Photo', canvas)] } })
  }
  useEffect(() => {
    void refresh()
    const photo = incoming.current
    incoming.current = null
    if (photo) openImage(photo.url, photo.name).catch(fail)
  }, [])

  const create = async () => {
    const [width, height] = [size.width, size.height].map((n) => Math.round(Number(n)))
    if (!(width >= 1 && height >= 1 && width <= 8000 && height <= 8000)) return fail(new Error('Use sizes from 1 to 8000 pixels.'))
    const canvas = makeCanvas(width, height)
    if (size.fill === 'white') { pen(canvas).fillStyle = '#fff'; pen(canvas).fillRect(0, 0, width, height) }
    setCreating(false)
    setOpen({ id: await api.createDesign('Untitled'), name: 'Untitled', doc: { width, height, layers: [newLayer('Background', canvas)] } })
  }

  if (open) return <StudioEditor key={open.id} {...open} onClose={() => { setOpen(null); void refresh() }} />
  if (!designs) return null
  const presets: [string, number, number][] = [['Wallpaper', 1920, 1080], ['Square post', 1080, 1080], ['Phone', 1080, 1920], ['Letter page', 2550, 3300], ['Thumbnail', 1280, 720]]
  return (
    <Page title="Photo editor" actions={<>
      <Button icon={ImagePlus} onClick={() => picker.current?.click()}>Open a picture, RAW or PSD</Button>
      <Button tone="bulb" icon={Plus} onClick={() => setCreating(true)}>New project</Button>
    </>}>
      <input ref={picker} type="file" hidden accept={`image/*,.psd,${RAW_TYPES.map((t) => `.${t}`).join(',')}`} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) openImage(f, f.name).catch(fail) }} />
      {!designs.length ? <Empty icon={Paintbrush} title="Edit a picture">Open a photo or start with a blank canvas. Projects keep their layers, and your original photo is never changed.</Empty> : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-5">
          {designs.map((d) => (
            <div key={d.id} className="group relative">
              <button type="button" onClick={() => loadDoc(d.id).then(({ name, doc }) => (doc.width ? setOpen({ id: d.id, name, doc }) : fail(new Error('That project was never saved.'))), fail)} className="w-full text-left">
                <Art src={d.thumb} icon={Paintbrush} size={32} className="mb-2 aspect-[4/3] w-full rounded-lg ring-bulb group-hover:ring-2" />
                <div className="truncate pr-9 font-semibold">{d.name}</div><div className="text-xs text-dim">{date(d.updatedAt)}</div>
              </button>
              <IconButton icon={Trash2} label={`Delete ${d.name}`} onClick={() => setDeleting(d)} className="absolute! right-0 bottom-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" />
            </div>
          ))}
        </div>
      )}
      {raw && <RawDialog file={raw} onClose={() => setRaw(null)} onDone={(canvas) => { const name = raw.name.replace(/\.\w+$/, ''); setRaw(null); startWith(canvas, name).catch(fail) }} />}
      {creating && (
        <FormModal title="New project" action="Create" onClose={() => setCreating(false)} onSubmit={() => create().catch(fail)}>
          <div className="flex flex-wrap gap-2">{presets.map(([name, w, h]) => <Button key={name} onClick={() => setSize({ ...size, width: String(w), height: String(h) })}>{name}</Button>)}</div>
          <div className="flex gap-3 text-dim">
            <label className="flex flex-1 flex-col gap-1.5">Width<TextInput className="w-full text-text" value={size.width} onChange={(e) => setSize({ ...size, width: e.target.value })} /></label>
            <label className="flex flex-1 flex-col gap-1.5">Height<TextInput className="w-full text-text" value={size.height} onChange={(e) => setSize({ ...size, height: e.target.value })} /></label>
            <label className="flex flex-1 flex-col gap-1.5">Background<select value={size.fill} onChange={(e) => setSize({ ...size, fill: e.target.value })} className="h-9 rounded-md border border-line bg-bg px-2 text-text"><option value="white">White</option><option value="none">Transparent</option></select></label>
          </div>
        </FormModal>
      )}
      {deleting && <FormModal title="Delete this project?" action="Delete project" danger onClose={() => setDeleting(null)} onSubmit={() => { api.deleteDesign(deleting.id).then(refresh, fail); setDeleting(null) }}><p className="text-dim">“{deleting.name}” and its layers can’t be recovered. Pictures you exported aren’t affected.</p></FormModal>}
    </Page>
  )
}
