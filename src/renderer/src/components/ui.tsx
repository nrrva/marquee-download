import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes, type ReactNode } from 'react'
import { Music2, Search, X, type LucideIcon } from 'lucide-react'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { icon?: LucideIcon; tone?: 'bulb' | 'plain' | 'ghost' | 'bad'; big?: boolean }

const TONES = {
  bulb: 'bg-bulb text-ink hover:bg-bulb-hi',
  plain: 'bg-raised text-text hover:bg-hover',
  ghost: 'text-dim hover:text-text hover:bg-raised',
  bad: 'bg-raised text-bad hover:bg-bad-bg'
}

export function Button({ icon: Icon, tone = 'plain', big, className = '', children, ...rest }: ButtonProps) {
  return (
    <button type="button" {...rest}
      className={`inline-flex shrink-0 items-center justify-center gap-2 rounded-md font-semibold whitespace-nowrap disabled:pointer-events-none disabled:opacity-45 ${big ? 'h-11 px-6 text-base' : 'h-9 px-3.5'} ${TONES[tone]} ${className}`}>
      {Icon && <Icon size={big ? 20 : 16} aria-hidden />}
      {children}
    </button>
  )
}

export function IconButton({ icon: Icon, label, active, size = 18, className = '', filled, ...rest }:
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & { icon: LucideIcon; label: string; active?: boolean; size?: number; filled?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={active} {...rest}
      className={`inline-flex size-9 shrink-0 items-center justify-center rounded-md disabled:pointer-events-none disabled:opacity-35 ${active ? 'text-bulb' : 'text-dim hover:text-text'} ${className}`}>
      <Icon size={size} aria-hidden fill={filled ? 'currentColor' : 'none'} />
    </button>
  )
}

export function Range({ value, max, step = 'any', onChange, onCommit, label, className = '' }:
  { value: number; max: number; step?: number | 'any'; onChange?: (v: number) => void; onCommit?: (v: number) => void; label: string; className?: string }) {
  const [held, setHeld] = useState<number | null>(null)
  const shown = held ?? value
  const commit = () => {
    if (held !== null) onCommit?.(held)
    setHeld(null)
  }
  return (
    <input type="range" aria-label={label} className={`range ${className}`} min={0} max={max || 1} step={step} value={Math.min(shown, max || 1)} disabled={!max}
      style={{ '--fill': `${max ? Math.min(100, (shown / max) * 100) : 0}%` } as CSSProperties}
      onChange={(e) => {
        const v = Number(e.target.value)
        if (onCommit) setHeld(v)
        onChange?.(v)
      }}
      onPointerUp={commit} onKeyUp={commit} onBlur={commit}
      // The arrow keys belong to the slider while it has focus.
      onKeyDown={(e) => e.key.startsWith('Arrow') && e.stopPropagation()} />
  )
}

export function SearchBox({ value, onChange, placeholder, className = '', ...rest }:
  Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & { value: string; onChange: (v: string) => void }) {
  return (
    <label className={`flex h-9 items-center gap-2 rounded-md bg-card px-3 text-dim focus-within:outline-2 focus-within:outline-bulb ${className}`}>
      <Search size={16} aria-hidden />
      <input {...rest} aria-label={placeholder} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)}
        className="min-w-0 flex-1 bg-transparent text-text outline-none placeholder:text-faint" />
      {value && <button type="button" aria-label="Clear" onClick={() => onChange('')} className="hover:text-text"><X size={14} /></button>}
    </label>
  )
}

export const TextInput = (props: InputHTMLAttributes<HTMLInputElement>) => (
  <input {...props} className={`h-9 rounded-md border border-line bg-bg px-3 outline-none placeholder:text-faint focus:border-bulb ${props.className ?? 'w-full'}`} />
)

export function Art({ src, icon: Icon = Music2, className = '', size = 20 }: { src: string | null; icon?: LucideIcon; className?: string; size?: number }) {
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [src])
  return (
    <div className={`flex shrink-0 items-center justify-center overflow-hidden bg-raised text-faint ${className}`}>
      {src && !broken
        ? <img src={src} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} className="size-full object-cover" />
        : <Icon size={size} aria-hidden />}
    </div>
  )
}

/** Uses the browser's own dialog: focus stays inside and Escape closes it. */
export function Modal({ title, onClose, children, className = 'w-[440px]' }: { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog ref={ref} aria-label={title} onClose={onClose} onMouseDown={(e) => e.target === ref.current && onClose()}
      className={`max-h-[86vh] max-w-[94vw] overflow-hidden rounded-xl bg-card shadow-2xl ${className}`}>
      {children}
    </dialog>
  )
}

export function FormModal({ title, onClose, onSubmit, action, children, danger }:
  { title: string; onClose: () => void; onSubmit: () => void; action: string; children: ReactNode; danger?: boolean }) {
  return (
    <Modal title={title} onClose={onClose}>
      <form className="flex flex-col gap-4 p-6" onSubmit={(e) => { e.preventDefault(); onSubmit() }}>
        <h2 className="display text-lg">{title}</h2>
        {children}
        <div className="flex justify-end gap-2 pt-1">
          <Button tone="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" tone={danger ? 'bad' : 'bulb'}>{action}</Button>
        </div>
      </form>
    </Modal>
  )
}

export interface MenuItem {
  label: string
  icon: LucideIcon
  run: () => void
  bad?: boolean
}

export function Menu({ at, items, onClose }: { at: { x: number; y: number }; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector('button')?.focus()
    const close = (e: Event) => !ref.current?.contains(e.target as Node) && onClose()
    window.addEventListener('mousedown', close)
    window.addEventListener('wheel', close)
    window.addEventListener('blur', onClose)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('wheel', close)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])
  const height = items.length * 36 + 12
  return (
    <div ref={ref} role="menu" style={{ left: Math.min(at.x, innerWidth - 232), top: Math.min(at.y, innerHeight - height - 8) }}
      className="fixed z-50 w-56 rounded-lg border border-line bg-raised p-1.5 shadow-2xl"
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') onClose()
        const buttons = [...ref.current!.querySelectorAll('button')]
        const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
        if (step) buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + step + buttons.length) % buttons.length].focus()
      }}>
      {items.map(({ label, icon: Icon, run, bad }) => (
        <button key={label} type="button" role="menuitem" onClick={() => { onClose(); run() }}
          className={`flex h-9 w-full items-center gap-3 rounded px-2.5 text-left hover:bg-hover focus:bg-hover focus:outline-none ${bad ? 'text-bad' : ''}`}>
          <Icon size={16} aria-hidden />{label}
        </button>
      ))}
    </div>
  )
}

export function Empty({ icon: Icon, title, children, actions }: { icon: LucideIcon; title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-20 text-center">
      <Icon size={32} className="text-faint" aria-hidden />
      <h2 className="display text-xl">{title}</h2>
      <p className="leading-relaxed text-dim">{children}</p>
      {actions && <div className="mt-2 flex gap-2">{actions}</div>}
    </div>
  )
}

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex gap-1">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}
          className={`h-9 rounded-md px-3.5 font-semibold ${o.value === value ? 'bg-raised text-text' : 'text-dim hover:text-text'}`}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export const Progress = ({ value, className = '' }: { value: number; className?: string }) => (
  <div role="progressbar" aria-valuenow={Math.round(value * 100)} className={`h-1 overflow-hidden rounded-full bg-track ${className}`}>
    <div className="h-full rounded-full bg-bulb transition-[width] duration-200" style={{ width: `${Math.min(1, Math.max(0, value)) * 100}%` }} />
  </div>
)

export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col gap-6 px-8 pb-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="display text-3xl">{title}</h1>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  )
}
