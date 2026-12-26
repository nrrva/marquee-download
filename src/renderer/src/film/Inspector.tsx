import { AlignCenter, AlignLeft, AlignRight, Bold, CaseUpper, FlipHorizontal2, FlipVertical2, Italic, Pipette, RotateCw } from 'lucide-react'
import { Button } from '../components/ui'
import { fail, notify } from '../state/data'
import { BLENDS } from '../studio/engine'
import { Chip, Color, Group, NumberBox, Pick, Row, Slide, Toggle } from './controls'
import { beforeClip, afterClip, isTimed, NO_ADJUST, setSpeed, setValue, toggleKey, valueAt, type AnimName, type Clip, type LoopName, type Prop, type TextStyle, type TransitionName } from './model'
import { Cameras, canJoin, Follow, JoinCameras, onScreen } from './Smart'
import { applyTransition, change, commit, detachSound, edit, freeze, patch, processClip, st, useFilm } from './store'

export const FONTS = ['Arial', 'Arial Black', 'Impact', 'Bahnschrift', 'Segoe UI', 'Verdana', 'Trebuchet MS', 'Tahoma', 'Georgia', 'Times New Roman', 'Garamond', 'Palatino Linotype', 'Courier New', 'Consolas', 'Comic Sans MS', 'Segoe Print', 'Segoe Script', 'Ink Free', 'Gabriola']
export const LOOKS: [string, Partial<Clip['adjust']> & { vignette?: number }][] = [
  ['None', {}], ['Vivid', { saturation: 145, contrast: 112 }], ['Cinema', { contrast: 118, saturation: 85, warmth: 12, vignette: 45 }], ['Golden', { warmth: 45, brightness: 106 }], ['Cold', { warmth: -45, contrast: 108 }], ['Faded', { contrast: 78, saturation: 75, brightness: 112 }],
  ['Noir', { grayscale: 100, contrast: 140, vignette: 50 }], ['Silver', { grayscale: 100, brightness: 110 }], ['Night', { brightness: 62, warmth: -35, contrast: 115, vignette: 60 }], ['Punch', { contrast: 135, saturation: 125 }], ['Retro', { warmth: 60, contrast: 90, saturation: 80, vignette: 40 }], ['Dream', { brightness: 114, contrast: 86, blur: 1.5, saturation: 115 }]
]
export const TRANSITIONS: [TransitionName, string][] = [['dissolve', 'Dissolve'], ['black', 'Fade through black'], ['white', 'Flash white'], ['push-left', 'Push left'], ['push-right', 'Push right'], ['push-up', 'Push up'], ['cover', 'Cover'], ['wipe', 'Wipe across'], ['wipe-down', 'Wipe down'], ['circle', 'Circle'], ['zoom', 'Zoom through'], ['blur', 'Blur'], ['spin', 'Spin'], ['glitch', 'Glitch']]
const ANIMS: [AnimName | '', string][] = [['', 'None'], ['fade', 'Fade'], ['pop', 'Pop'], ['up', 'Rise'], ['down', 'Drop'], ['left', 'Slide from right'], ['right', 'Slide from left'], ['zoom', 'Zoom'], ['spin', 'Spin'], ['blur', 'Blur'], ['type', 'Typewriter']]
const LOOPS: [LoopName | '', string][] = [['', 'None'], ['pulse', 'Pulse'], ['float', 'Float'], ['wiggle', 'Wiggle'], ['flicker', 'Flicker']]
const ADJUST: [keyof Clip['adjust'], string, number, number, number][] = [['brightness', 'Brightness', 0, 200, 100], ['contrast', 'Contrast', 0, 200, 100], ['saturation', 'Saturation', 0, 200, 100], ['warmth', 'Warmth', -100, 100, 0], ['hue', 'Hue', -180, 180, 0], ['blur', 'Blur', 0, 60, 0], ['grayscale', 'Black & white', 0, 100, 0]]

export function Inspector() {
  const { film, selected, media, playing } = useFilm()
  const list = film.clips.filter((c) => selected.includes(c.id))
  const angles = useFilm((s) => onScreen(s.film, s.time))
  if (!list.length || (list.every((c) => c.cams) && angles && (list.length > 1 || playing))) return angles ? <><Cameras clip={angles} /><FilmSettings /></> : <FilmSettings />
  if (list.length > 1) return <Several clips={list} />
  const clip = list[0]
  const file = clip.mediaId ? media.get(clip.mediaId) : undefined
  const visual = clip.kind !== 'audio'
  const sound = isTimed(clip) && !!file?.hasAudio
  const pic = clip.kind === 'video' || clip.kind === 'image'
  return (
    <div className="pb-8">
      {angles && clip.cams && <Cameras clip={angles} />}
      {clip.text && <TextGroup clip={clip} text={clip.text} />}
      {clip.shape && <Group title="Shape"><Pick label="Kind" value={clip.shape.type} options={[['rect', 'Rectangle'], ['ellipse', 'Ellipse'], ['arrow', 'Arrow'], ['star', 'Star'], ['heart', 'Heart'], ['blur', 'Blur what’s under it'], ['pixels', 'Pixelate what’s under it']] as const} onChange={(type) => patch(clip.id, { shape: { ...clip.shape!, type } })} />{clip.shape.type !== 'blur' && clip.shape.type !== 'pixels' && <Row label="Color"><Color label="Shape color" value={clip.shape.color} onChange={(color) => patch(clip.id, { shape: { ...clip.shape!, color } })} /></Row>}
        <Slide label="Width" value={clip.shape.w} min={10} max={2000} onChange={(w, d) => patch(clip.id, { shape: { ...clip.shape!, w } }, d)} /><Slide label="Height" value={clip.shape.h} min={10} max={2000} onChange={(h, d) => patch(clip.id, { shape: { ...clip.shape!, h } }, d)} /></Group>}
      {visual && clip.kind !== 'adjust' && <Transform clip={clip} />}
      {pic && <Frame clip={clip} />}
      {sound && <Sound clip={clip} />}
      {isTimed(clip) && <Speed clip={clip} />}
      {visual && <Group title="Color" action={<Reset onClick={() => patch(clip.id, { adjust: NO_ADJUST, vignette: 0 })} />}>
        <div className="flex flex-wrap gap-1.5 pb-1.5">{LOOKS.map(([name, look]) => <Chip key={name} onClick={() => { const { vignette = 0, ...adjust } = look; patch(clip.id, { adjust: { ...NO_ADJUST, ...adjust }, vignette }) }}>{name}</Chip>)}</div>
        {ADJUST.map(([key, label, min, max, reset]) => <Slide key={key} label={label} value={clip.adjust[key]} min={min} max={max} reset={reset} onChange={(v, d) => patch(clip.id, { adjust: { ...clip.adjust, [key]: v } }, d)} />)}
        {(pic || clip.kind === 'adjust') && <Slide label="Vignette" value={clip.vignette} min={0} max={100} reset={0} onChange={(vignette, d) => patch(clip.id, { vignette }, d)} />}
      </Group>}
      {clip.kind === 'video' && <Follow clip={clip} />}
      {pic && <GreenScreen clip={clip} />}
      {visual && clip.kind !== 'adjust' && <Motion clip={clip} />}
      {visual && <TransitionGroup clip={clip} />}
    </div>
  )
}

const Reset = ({ onClick }: { onClick: () => void }) => <button type="button" onClick={onClick} className="text-xs text-dim hover:text-text">Reset</button>

function Transform({ clip }: { clip: Clip }) {
  const time = useFilm((s) => s.time)
  const local = Math.max(0, Math.min(clip.duration, time - clip.start))
  const slide = (prop: Prop, label: string, min: number, max: number, by: number, reset: number, unit = '', step = 1) => (
    <Slide label={label} value={valueAt(clip, prop, local) * by} min={min} max={max} step={step} unit={unit} reset={reset}
      keyed={clip.keys[prop]?.some((k) => Math.abs(k.t - local) <= 0.03) ? 'here' : !!clip.keys[prop]?.length} onKey={() => change(clip.id, (c) => toggleKey(c, prop, local))} onChange={(v, d) => change(clip.id, (c) => setValue(c, prop, local, v / by), d)} />
  )
  return (
    <Group title="Position" action={<Reset onClick={() => patch(clip.id, { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, keys: {}, flipX: false, flipY: false })} />}>
      {slide('scale', 'Size', 1, 400, 100, 100, '%')}{slide('x', 'Across', -100, 100, 100, 0, '', 0.5)}{slide('y', 'Down', -100, 100, 100, 0, '', 0.5)}{slide('rotation', 'Turn', -180, 180, 1, 0, '°')}{slide('opacity', 'Opacity', 0, 100, 100, 100, '%')}
      <Row label="Flip"><Toggle label="Flip left to right" on={clip.flipX} onClick={() => patch(clip.id, { flipX: !clip.flipX })}><FlipHorizontal2 size={15} /></Toggle><Toggle label="Flip upside down" on={clip.flipY} onClick={() => patch(clip.id, { flipY: !clip.flipY })}><FlipVertical2 size={15} /></Toggle><Toggle label="Turn a quarter" on={false} onClick={() => patch(clip.id, { rotation: ((clip.rotation + 270) % 360) - 180 })}><RotateCw size={15} /></Toggle></Row>
      <Pick label="Blend" value={clip.blend} options={BLENDS} onChange={(blend) => patch(clip.id, { blend })} />
    </Group>
  )
}

function Frame({ clip }: { clip: Clip }) {
  const crop = (side: keyof Clip['crop'], other: keyof Clip['crop'], label: string) => <Slide label={label} value={clip.crop[side] * 100} min={0} max={90} unit="%" reset={0} onChange={(v, d) => patch(clip.id, { crop: { ...clip.crop, [side]: Math.max(0, Math.min(0.95 - clip.crop[other], v / 100)) } }, d)} />
  return (
    <Group title="Crop and frame" action={<Reset onClick={() => patch(clip.id, { crop: { l: 0, t: 0, r: 0, b: 0 }, corner: 0, border: 0, fit: 'fit' })} />}>
      <Pick label="Fill" value={clip.fit} options={[['fit', 'Fit inside'], ['fill', 'Fill the frame']] as const} onChange={(fit) => patch(clip.id, { fit })} />
      {crop('l', 'r', 'Left')}{crop('r', 'l', 'Right')}{crop('t', 'b', 'Top')}{crop('b', 't', 'Bottom')}
      <Slide label="Round" value={clip.corner} min={0} max={100} reset={0} onChange={(corner, d) => patch(clip.id, { corner }, d)} />
      <div className="flex items-center gap-2"><div className="flex-1"><Slide label="Border" value={clip.border} min={0} max={60} reset={0} onChange={(border, d) => patch(clip.id, { border }, d)} /></div></div>
      {clip.border > 0 && <Row label="Border color"><Color label="Border color" value={clip.borderColor} onChange={(borderColor) => patch(clip.id, { borderColor })} /></Row>}
    </Group>
  )
}

function Sound({ clip }: { clip: Clip }) {
  const working = useFilm((s) => s.working)
  const run = (p: 'denoise' | 'loudness') => processClip(clip, p).then(() => notify(p === 'denoise' ? 'Background noise reduced' : 'Loudness evened out'), fail)
  return (
    <Group title="Sound">
      <Slide label="Volume" value={Math.round(clip.volume * 100)} min={0} max={300} unit="%" reset={100} onChange={(v, d) => patch(clip.id, { volume: v / 100 }, d)} />
      <Slide label="Fade in" value={clip.fadeIn} min={0} max={Math.min(10, clip.duration)} step={0.1} unit="s" reset={0} onChange={(fadeIn, d) => patch(clip.id, { fadeIn }, d)} />
      <Slide label="Fade out" value={clip.fadeOut} min={0} max={Math.min(10, clip.duration)} step={0.1} unit="s" reset={0} onChange={(fadeOut, d) => patch(clip.id, { fadeOut }, d)} />
      <div className="flex flex-wrap gap-1.5 pt-1"><Chip on={clip.muted} onClick={() => patch(clip.id, { muted: !clip.muted })}>Mute</Chip>{clip.kind === 'video' && !clip.muted && <Chip onClick={() => detachSound(clip)}>Separate the sound</Chip>}{!working && <><Chip onClick={() => run('denoise')}>Remove noise</Chip><Chip onClick={() => run('loudness')}>Even out loudness</Chip></>}</div>
    </Group>
  )
}

function Speed({ clip }: { clip: Clip }) {
  const working = useFilm((s) => s.working)
  const go = (v: number) => edit((f) => setSpeed(f, clip.id, Math.max(0.1, Math.min(16, v))))
  return (
    <Group title="Speed">
      <div className="flex items-center gap-1.5"><div className="flex flex-1 flex-wrap gap-1.5">{[0.25, 0.5, 1, 1.5, 2, 4].map((s) => <Chip key={s} on={Math.abs(clip.speed - s) < 0.001} onClick={() => go(s)}>{s}×</Chip>)}</div><NumberBox label="Speed" value={+clip.speed.toFixed(2)} unit="×" onDone={go} className="w-14" /></div>
      {!working && clip.kind === 'video' && <div className="flex flex-wrap gap-1.5 pt-1"><Chip onClick={() => processClip(clip, 'reverse').catch(fail)}>Reverse</Chip><Chip onClick={() => freeze(clip).catch(fail)}>Freeze this frame</Chip><Chip onClick={() => processClip(clip, 'stabilize').catch(fail)}>Stabilize</Chip></div>}
      {!working && clip.kind === 'audio' && <div className="pt-1"><Chip onClick={() => processClip(clip, 'reverse').catch(fail)}>Reverse</Chip></div>}
    </Group>
  )
}

function GreenScreen({ clip }: { clip: Clip }) {
  const { chroma } = clip
  const pick = async () => {
    const picker = new (window as unknown as { EyeDropper: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper()
    await picker.open().then(({ sRGBHex }) => patch(clip.id, { chroma: { tolerance: 35, soft: 25, ...chroma, color: sRGBHex.slice(0, 7) } }), () => {})
  }
  return (
    <Group title="Green screen" action={<Chip on={!!chroma} onClick={() => patch(clip.id, { chroma: chroma ? null : { color: '#00b140', tolerance: 35, soft: 25 } })}>{chroma ? 'On' : 'Off'}</Chip>}>
      {chroma && <><Row label="Color to remove"><Toggle label="Pick from the screen" on={false} onClick={pick}><Pipette size={15} /></Toggle><Color label="Color to remove" value={chroma.color} onChange={(color) => patch(clip.id, { chroma: { ...chroma, color } })} /></Row>
        <Slide label="Strength" value={chroma.tolerance} min={0} max={100} onChange={(tolerance, d) => patch(clip.id, { chroma: { ...chroma, tolerance } }, d)} /><Slide label="Soft edge" value={chroma.soft} min={0} max={100} onChange={(soft, d) => patch(clip.id, { chroma: { ...chroma, soft } }, d)} /></>}
    </Group>
  )
}

function Motion({ clip }: { clip: Clip }) {
  const anim = (which: 'animIn' | 'animOut', label: string) => (
    <><Pick label={label} value={clip[which]?.type ?? ''} options={ANIMS.filter(([a]) => a !== 'type' || clip.text)} onChange={(type) => patch(clip.id, { [which]: type ? { type, duration: clip[which]?.duration ?? Math.min(type === 'type' ? 1.5 : 0.6, clip.duration / 2) } : null })} />
      {clip[which] && <Slide label="Lasts" value={clip[which]!.duration} min={0.1} max={Math.min(5, clip.duration)} step={0.1} unit="s" onChange={(duration, d) => patch(clip.id, { [which]: { ...clip[which]!, duration } }, d)} />}</>
  )
  const zoom = (from: number, to: number, pan = 0) => patch(clip.id, { keys: { ...clip.keys, scale: [{ t: 0, v: clip.scale * from }, { t: clip.duration, v: clip.scale * to }], ...(pan ? { x: [{ t: 0, v: -pan }, { t: clip.duration, v: pan }] } : {}) } })
  return (
    <Group title="Animation">
      {anim('animIn', 'In')}{anim('animOut', 'Out')}
      <Pick label="All the time" value={clip.loop ?? ''} options={LOOPS} onChange={(loop) => patch(clip.id, { loop: loop || null })} />
      <div className="flex flex-wrap gap-1.5 pt-1"><Chip onClick={() => zoom(1, 1.25)}>Slow zoom in</Chip><Chip onClick={() => zoom(1.25, 1)}>Slow zoom out</Chip><Chip onClick={() => zoom(1.2, 1.2, 0.08)}>Pan</Chip>{Object.keys(clip.keys).length > 0 && <Chip onClick={() => patch(clip.id, { keys: {} })}>Clear keyframes</Chip>}</div>
    </Group>
  )
}

function TransitionGroup({ clip }: { clip: Clip }) {
  const film = useFilm((s) => s.film)
  const before = beforeClip(film, clip)
  if (!before && !afterClip(film, clip)) return null
  if (!before) return <Group title="Transition"><p className="text-dim">Select the next clip to change how it comes in.</p></Group>
  return (
    <Group title="Transition in">
      <Pick label="Style" value={clip.transition?.type ?? ''} options={[['', 'Cut'], ...TRANSITIONS] as [TransitionName | '', string][]} onChange={(type) => applyTransition(type ? { type, duration: clip.transition?.duration ?? Math.min(0.8, clip.duration) } : null, false)} />
      {clip.transition && <Slide label="Lasts" value={clip.transition.duration} min={0.1} max={Math.min(4, clip.duration)} step={0.1} unit="s" onChange={(duration, d) => patch(clip.id, { transition: { ...clip.transition!, duration } }, d)} />}
    </Group>
  )
}

function TextGroup({ clip, text }: { clip: Clip; text: TextStyle }) {
  const set = (p: Partial<TextStyle>, done = true) => patch(clip.id, { text: { ...text, ...p } }, done)
  const others = st().film.clips.filter((c) => c.text && c.track === clip.track && c.id !== clip.id).length
  return (
    <Group title="Text">
      <textarea aria-label="Text" rows={3} value={text.text} onChange={(e) => set({ text: e.target.value }, false)} onBlur={() => commit()} onKeyDown={(e) => e.stopPropagation()} className="resize-none rounded-md border border-line bg-bg p-2 outline-none focus:border-bulb" />
      <Row label="Font"><select aria-label="Font" value={text.font} onChange={(e) => set({ font: e.target.value })} className="h-8 w-40 rounded bg-raised px-2" style={{ fontFamily: text.font }}>{FONTS.map((f) => <option key={f}>{f}</option>)}</select></Row>
      <Slide label="Size" value={text.size} min={10} max={400} onChange={(size, d) => set({ size }, d)} />
      <div className="flex gap-1.5"><Toggle label="Bold" on={text.bold} onClick={() => set({ bold: !text.bold })}><Bold size={15} /></Toggle><Toggle label="Italic" on={text.italic} onClick={() => set({ italic: !text.italic })}><Italic size={15} /></Toggle><Toggle label="All capitals" on={text.caps} onClick={() => set({ caps: !text.caps })}><CaseUpper size={17} /></Toggle><span className="flex-1" />{([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const).map(([a, Icon]) => <Toggle key={a} label={`Align ${a}`} on={text.align === a} onClick={() => set({ align: a })}><Icon size={15} /></Toggle>)}</div>
      <Row label="Color"><Color label="Text color" value={text.color} onChange={(color) => set({ color })} /></Row>
      <Slide label="Outline" value={text.outline} min={0} max={40} onChange={(outline, d) => set({ outline }, d)} />{text.outline > 0 && <Row label="Outline color"><Color label="Outline color" value={text.outlineColor} onChange={(outlineColor) => set({ outlineColor })} /></Row>}
      <Slide label="Shadow" value={text.shadow} min={0} max={100} onChange={(shadow, d) => set({ shadow }, d)} />
      <Slide label="Box" value={text.box} min={0} max={100} unit="%" onChange={(box, d) => set({ box }, d)} />{text.box > 0 && <Row label="Box color"><Color label="Box color" value={text.boxColor} onChange={(boxColor) => set({ boxColor })} /></Row>}
      <Slide label="Spacing" value={text.spacing} min={-10} max={80} onChange={(spacing, d) => set({ spacing }, d)} /><Slide label="Line height" value={text.lineHeight} min={0.7} max={2.5} step={0.05} onChange={(lineHeight, d) => set({ lineHeight }, d)} />
      {others > 0 && <Button className="mt-1" onClick={() => edit((f) => ({ ...f, clips: f.clips.map((c) => (c.text && c.track === clip.track ? { ...c, text: { ...text, text: c.text.text }, y: clip.y, x: clip.x, scale: clip.scale, animIn: clip.animIn, animOut: clip.animOut } : c)) }))}>Use this style on the whole track</Button>}
    </Group>
  )
}

function Several({ clips }: { clips: Clip[] }) {
  const all = (p: Partial<Clip>) => edit((f) => ({ ...f, clips: f.clips.map((c) => (clips.some((x) => x.id === c.id) ? { ...c, ...p } : c)) }))
  return (
    <div>{canJoin(clips) && <JoinCameras clips={clips} />}<Group title={`${clips.length} clips selected`}>
      <Slide label="Volume" value={Math.round(clips[0].volume * 100)} min={0} max={300} unit="%" onChange={(v, d) => { if (d) all({ volume: v / 100 }) }} /><Slide label="Opacity" value={Math.round(clips[0].opacity * 100)} min={0} max={100} unit="%" onChange={(v, d) => { if (d) all({ opacity: v / 100 }) }} />
      <div className="flex flex-wrap gap-1.5 pt-1"><Chip onClick={() => all({ muted: !clips.every((c) => c.muted) })}>{clips.every((c) => c.muted) ? 'Unmute' : 'Mute'}</Chip><Chip onClick={() => all({ fit: 'fill' })}>Fill the frame</Chip></div>
    </Group>
      <Group title="Looks"><div className="flex flex-wrap gap-1.5">{LOOKS.map(([name, look]) => <Chip key={name} onClick={() => { const { vignette = 0, ...adjust } = look; all({ adjust: { ...NO_ADJUST, ...adjust }, vignette }) }}>{name}</Chip>)}</div></Group></div>
  )
}

export const SHAPES: [string, number, number, string][] = [['Wide 16:9', 1920, 1080, 'YouTube, TV'], ['Tall 9:16', 1080, 1920, 'TikTok, Shorts, Reels'], ['Square 1:1', 1080, 1080, 'Posts'], ['Portrait 4:5', 1080, 1350, 'Instagram'], ['Classic 4:3', 1440, 1080, ''], ['Cinema 21:9', 2560, 1080, ''], ['4K 16:9', 3840, 2160, '']]

function FilmSettings() {
  const film = useFilm((s) => s.film)
  const current = SHAPES.findIndex(([, w, h]) => w === film.width && h === film.height)
  return (
    <div>
      <Group title="Video"><Row label="Shape"><select aria-label="Video shape" value={current} onChange={(e) => { const [, width, height] = SHAPES[Number(e.target.value)]; edit((f) => ({ ...f, width, height })) }} className="h-8 rounded bg-raised px-2">{current < 0 && <option value={-1}>{film.width} × {film.height}</option>}{SHAPES.map(([n], i) => <option key={n} value={i}>{n}</option>)}</select></Row>
        <Row label="Frame rate"><select aria-label="Frame rate" value={film.fps} onChange={(e) => edit((f) => ({ ...f, fps: Number(e.target.value) }))} className="h-8 rounded bg-raised px-2">{[24, 25, 30, 50, 60].map((n) => <option key={n} value={n}>{n} fps</option>)}</select></Row></Group>
      <Group title="Empty space"><Pick label="Fill with" value={film.background.type} options={[['color', 'Color'], ['blur', 'Blurred video']] as const} onChange={(type) => edit((f) => ({ ...f, background: { ...f.background, type } }))} />{film.background.type === 'color' && <Row label="Color"><Color label="Background color" value={film.background.color} onChange={(color) => edit((f) => ({ ...f, background: { ...f.background, color } }))} /></Row>}</Group>
      <div className="p-4 text-xs leading-relaxed text-dim"><p className="mb-2 font-bold text-text">Shortcuts</p>{[['Space', 'Play or pause'], ['S', 'Split'], ['Del, Shift+Del', 'Delete, close gap'], ['← →', 'One frame'], ['Shift+← →', 'One second'], ['Ctrl+C, V, D', 'Copy, paste, duplicate'], ['Ctrl+Shift+V', 'Paste the look only'], ['Alt+drag', 'Copy a clip'], ['M, N', 'Marker, snapping'], ['Ctrl+wheel', 'Zoom']].map(([k, v]) => <div key={k} className="flex justify-between py-0.5"><span>{v}</span><kbd className="font-sans text-text">{k}</kbd></div>)}</div>
    </div>
  )
}
