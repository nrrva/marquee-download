import type { CSSProperties, ReactNode } from 'react'
import { Diamond } from 'lucide-react'

export const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="flex min-h-8 items-center justify-between gap-3 text-dim"><span>{label}</span><div className="flex items-center gap-1.5 text-text">{children}</div></div>
export const Group = ({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) => (
  <section className="flex flex-col gap-1.5 border-b border-line px-4 py-3.5"><div className="flex h-6 items-center justify-between"><h3 className="font-bold">{title}</h3>{action}</div>{children}</section>
)

/** Slider with a number that can be typed over. `onChange(v, false)` while dragging, `true` when done. */
export function Slide({ label, value, min, max, step = 1, unit = '', reset, keyed, onKey, onChange }: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string; reset?: number; keyed?: boolean | 'here'; onKey?: () => void; onChange: (v: number, done: boolean) => void
}) {
  const digits = step < 1 ? (step < 0.1 ? 2 : 1) : 0
  return (
    <div className="grid grid-cols-[82px_1fr_58px_20px] items-center gap-2 text-dim">
      <span title={reset !== undefined ? 'Double-click to reset' : undefined} onDoubleClick={() => reset !== undefined && onChange(reset, true)}>{label}</span>
      <input type="range" aria-label={label} className="range w-full" min={min} max={max} step={step} value={value} style={{ '--fill': `${((Math.min(max, Math.max(min, value)) - min) / (max - min)) * 100}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value), false)} onPointerUp={(e) => onChange(Number(e.currentTarget.value), true)} onKeyUp={(e) => e.key.startsWith('Arrow') && onChange(Number(e.currentTarget.value), true)} />
      <NumberBox label={label} value={+value.toFixed(digits)} unit={unit} onDone={(v) => onChange(v, true)} />
      {onKey ? <button type="button" aria-label={`${keyed === 'here' ? 'Remove' : 'Add'} keyframe for ${label}`} title={keyed === 'here' ? 'Remove keyframe' : 'Add keyframe'} aria-pressed={!!keyed} onClick={onKey} className={keyed ? 'text-bulb' : 'text-faint hover:text-text'}><Diamond size={13} fill={keyed === 'here' ? 'currentColor' : 'none'} /></button> : <span />}
    </div>
  )
}

export function NumberBox({ label, value, unit = '', onDone, className = 'w-full' }: { label: string; value: number; unit?: string; onDone: (v: number) => void; className?: string }) {
  const done = (e: { currentTarget: HTMLInputElement }) => { const v = parseFloat(e.currentTarget.value); if (Number.isFinite(v) && v !== value) onDone(v); else e.currentTarget.value = `${value}${unit}` }
  return <input key={`${value}${unit}`} aria-label={`${label} value`} defaultValue={`${value}${unit}`} onFocus={(e) => e.currentTarget.select()} onBlur={done} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur() }} className={`h-7 rounded bg-raised px-1.5 text-right text-xs text-text tabular-nums outline-none focus:outline-1 focus:outline-bulb ${className}`} />
}

export const Pick = <T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) => (
  <Row label={label}><select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)} className="h-8 max-w-40 rounded bg-raised px-2 outline-none focus-visible:outline-2 focus-visible:outline-bulb">{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Row>
)
export const Color = ({ label, value, onChange }: { label: string; value: string; onChange: (c: string) => void }) => <input type="color" aria-label={label} title={label} value={value} onChange={(e) => onChange(e.target.value)} className="h-7 w-9 shrink-0 bg-transparent" />
export const Toggle = ({ label, on, onClick, children }: { label: string; on: boolean; onClick: () => void; children: ReactNode }) => <button type="button" aria-label={label} title={label} aria-pressed={on} onClick={onClick} className={`flex h-8 min-w-8 items-center justify-center rounded px-2 ${on ? 'bg-bulb text-black' : 'bg-raised text-dim hover:text-text'}`}>{children}</button>
export const Chip = ({ on, onClick, children }: { on?: boolean; onClick: () => void; children: ReactNode }) => <button type="button" aria-pressed={on} onClick={onClick} className={`h-7 rounded-full px-3 text-xs ${on ? 'bg-bulb font-semibold text-black' : 'bg-raised text-dim hover:text-text'}`}>{children}</button>
