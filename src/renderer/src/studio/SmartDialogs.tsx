import { useEffect, useRef, useState } from 'react'
import type { RawLook } from '@shared/types'
import { api } from '../api'
import { Button, Modal, Progress } from '../components/ui'
import { Pick, Slide } from '../film/controls'
import { fail } from '../state/data'
import { RAW_LOOK, rawToCanvas, subjectOf } from './smart'

export type SubjectUse = 'hide' | 'layer' | 'select'
export function SubjectDialog({ picture, onClose, onDone }: { picture: HTMLCanvasElement; onClose: () => void; onDone: (subject: HTMLCanvasElement, use: SubjectUse) => void }) {
  const [quality, setQuality] = useState<'fast' | 'best'>('best')
  const [use, setUse] = useState<SubjectUse>('hide')
  const [have, setHave] = useState({ fast: false, best: false })
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  useEffect(() => {
    void Promise.all([api.hasSubjectFinder('fast'), api.hasSubjectFinder('best')]).then(([fast, best]) => setHave({ fast, best }), fail)
    return window.marquee.on('cutout-progress', setProgress)
  }, [])
  const open = useRef(true)
  useEffect(() => { open.current = true; return () => { open.current = false } }, [])
  const go = async () => {
    setBusy(true)
    try { const found = await subjectOf(picture, quality); if (open.current) onDone(found, use) } catch (error) { fail(error) } finally { if (open.current) setBusy(false) }
  }
  return (
    <Modal title="Remove background" onClose={onClose} className="w-[440px]">
      <div className="flex flex-col gap-4 p-6">
        <h2 className="display text-lg">Remove background</h2>
        <p className="text-dim">Finds the person, animal or thing the photo is about. It runs on this PC and your photo is never uploaded.</p>
        <Pick label="Quality" value={quality} options={[['best', `Best${have.best ? '' : ' (179 MB, once)'}`], ['fast', `Quick${have.fast ? '' : ' (5 MB, once)'}`]] as const} onChange={setQuality} />
        <Pick label="Then" value={use} options={[['hide', 'Hide the background'], ['layer', 'Copy the subject to a new layer'], ['select', 'Just select the subject']] as const} onChange={setUse} />
        {use === 'hide' && <p className="text-dim">Nothing is erased. It adds a mask you can paint on to fix an edge.</p>}
        {busy && (!have[quality] && progress < 1 ? <Progress value={progress} /> : <p role="status" className="text-dim">Looking for the subject…</p>)}
        <div className="flex justify-end gap-2"><Button tone="ghost" onClick={onClose}>Cancel</Button><Button tone="bulb" disabled={busy} onClick={() => void go()}>{busy ? 'Working…' : have[quality] ? 'Remove background' : 'Download and start'}</Button></div>
      </div>
    </Modal>
  )
}

export function RawDialog({ file, onClose, onDone }: { file: File; onClose: () => void; onDone: (canvas: HTMLCanvasElement) => void }) {
  const [look, setLook] = useState<RawLook>(RAW_LOOK)
  const [camera, setCamera] = useState('')
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState(false)
  const box = useRef<HTMLCanvasElement>(null)
  const sent = useRef(false)
  useEffect(() => {
    let old = false
    const timer = setTimeout(async () => {
      try {
        const data = sent.current ? null : new Uint8Array(await file.arrayBuffer())
        sent.current = true
        const photo = await api.developRaw(data, look, true)
        if (old || !box.current) return
        const canvas = rawToCanvas(photo)
        const s = Math.min(1, 1200 / Math.max(canvas.width, canvas.height))
        box.current.width = Math.round(canvas.width * s)
        box.current.height = Math.round(canvas.height * s)
        const ctx = box.current.getContext('2d')!
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(canvas, 0, 0, box.current.width, box.current.height)
        setCamera(photo.camera)
        setShown(true)
      } catch (error) { if (!old) { fail(error); if (!shown) onClose() } }
    }, 250)
    return () => { old = true; clearTimeout(timer) }
  }, [file, look]) // eslint-disable-line
  const change = (p: Partial<RawLook>) => setLook({ ...look, ...p })
  const open = async () => {
    setBusy(true)
    try { onDone(rawToCanvas(await api.developRaw(new Uint8Array(await file.arrayBuffer()), look, false))) } catch (error) { fail(error); setBusy(false) }
  }
  return (
    <Modal title="Open RAW photo" onClose={onClose} className="w-[900px]">
      <div className="flex gap-6 p-6">
        <div className="flex h-[440px] min-w-0 flex-1 items-center justify-center rounded bg-bg">{!shown && <span className="absolute text-dim">Opening…</span>}<canvas ref={box} className="max-h-full max-w-full" /></div>
        <div className="flex w-64 flex-col gap-4">
          <div><h2 className="display truncate text-lg">{file.name}</h2><p className="text-dim">{camera}</p></div>
          <Slide label="Brightness" value={Math.round(look.bright * 100)} min={25} max={400} onChange={(v) => change({ bright: v / 100 })} />
          <Pick label="White balance" value={look.whiteBalance} options={[['camera', 'As shot'], ['auto', 'Automatic'], ['daylight', 'Daylight']] as const} onChange={(whiteBalance) => change({ whiteBalance })} />
          <Slide label="Reduce noise" value={look.denoise} min={0} max={100} onChange={(denoise) => change({ denoise })} />
          <label className="flex items-center gap-2 text-dim"><input type="checkbox" checked={look.highlights} onChange={(e) => change({ highlights: e.target.checked })} className="size-4 accent-bulb" />Rescue bright areas</label>
          <p className="text-dim">Everything else, like color and curves, is under Adjust once it’s open.</p>
          <div className="mt-auto flex justify-end gap-2"><Button tone="ghost" onClick={onClose}>Cancel</Button><Button tone="bulb" disabled={busy || !shown} onClick={() => void open()}>{busy ? 'Opening…' : 'Open photo'}</Button></div>
        </div>
      </div>
    </Modal>
  )
}
