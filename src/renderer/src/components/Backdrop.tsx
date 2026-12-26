import { useEffect, useRef } from 'react'
import { accentOf, themeOf, useLook } from '../theme'
import { current, usePlayer } from '../state/player'
import { levels } from '../state/sound'

type Scene = (c: CanvasRenderingContext2D, w: number, h: number, colors: { bg: string; accent: string; text: string; light: boolean }) => (t: number, dt: number) => void
const many = <T,>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i))
const R = Math.random

/** Every scene draws on a transparent canvas over the theme's own color. */
const SCENES: Record<string, Scene> = {
  aurora: (c, w, h, { accent }) => {
    // Each color is one soft ray, repeated side by side along a slow curve.
    const rays = [accent, '#4de0c0', '#7b6cff', '#ff6fb5'].map((color) => {
      const ray = Object.assign(document.createElement('canvas'), { width: 1, height: 256 })
      const r = ray.getContext('2d')!
      const g = r.createLinearGradient(0, 0, 0, 256)
      g.addColorStop(0, `${color}00`); g.addColorStop(0.62, `${color}66`); g.addColorStop(0.86, `${color}cc`); g.addColorStop(1, `${color}00`)
      r.fillStyle = g
      r.fillRect(0, 0, 1, 256)
      return ray
    })
    const step = Math.max(2, w / 320)
    return (t) => {
      c.globalCompositeOperation = 'lighter'
      rays.forEach((ray, i) => {
        for (let x = 0; x < w; x += step) {
          const at = x / w
          const foot = h * (0.5 + i * 0.1 + Math.sin(at * 4.2 + t * (0.13 + i * 0.03) + i * 1.9) * 0.13 + Math.sin(at * 9 - t * 0.17 + i) * 0.035)
          const tall = h * (0.42 + Math.sin(at * 13 + t * 0.4 + i * 2) * 0.1)
          c.globalAlpha = 0.3 + 0.25 * Math.sin(at * 31 + Math.sin(at * 7 + t * 0.3) * 3 + i) * Math.sin(at * 5 - t * 0.22 + i * 1.3)
          c.drawImage(ray, x, foot - tall, step + 0.5, tall)
        }
      })
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
    }
  },
  stars: (c, w, h, { text }) => {
    const stars = many(420, () => ({ x: R() - 0.5, y: R() - 0.5, z: R() }))
    return (_t, dt) => {
      c.fillStyle = text
      for (const s of stars) {
        s.z -= dt * 0.045
        if (s.z <= 0.02) Object.assign(s, { x: R() - 0.5, y: R() - 0.5, z: 1 })
        const [x, y] = [w / 2 + (s.x / s.z) * w * 0.6, h / 2 + (s.y / s.z) * h * 0.6]
        if (x < 0 || y < 0 || x > w || y > h) { s.z = 0; continue }
        c.globalAlpha = Math.min(1, (1 - s.z) * 1.3)
        const r = (1 - s.z) * 1.9 + 0.2
        c.fillRect(x, y, r, r)
      }
      c.globalAlpha = 1
    }
  },
  synthwave: (c, w, h, { accent }) => (t) => {
    const horizon = h * 0.56
    const sky = c.createLinearGradient(0, 0, 0, horizon)
    sky.addColorStop(0, '#12062e'); sky.addColorStop(0.7, '#4a1467'); sky.addColorStop(1, '#c2356f')
    c.fillStyle = sky
    c.fillRect(0, 0, w, horizon)
    const r = Math.min(w, h) * 0.24
    const sun = c.createLinearGradient(0, horizon - r * 1.5, 0, horizon + r * 0.4)
    sun.addColorStop(0, '#ffd76a'); sun.addColorStop(1, '#ff3d8b')
    c.save()
    c.beginPath(); c.rect(0, 0, w, horizon); c.clip()
    c.fillStyle = sun
    c.beginPath(); c.arc(w / 2, horizon - r * 0.45, r, 0, 7); c.fill()
    // Bands cut across the lower half of the sun.
    c.fillStyle = '#7d2169'
    for (let i = 0; i < 6; i++) c.fillRect(w / 2 - r, horizon - r * 0.42 + i * r * 0.15, r * 2, 1.5 + i * 1.3)
    c.restore()
    c.fillStyle = '#0d0420'
    c.fillRect(0, horizon, w, h - horizon)
    c.strokeStyle = accent
    c.lineWidth = 1.2
    for (let i = 0; i < 18; i++) {
      const p = ((i + (t * 0.55) % 1) / 18) ** 2.6
      c.globalAlpha = Math.min(1, p * 4 + 0.08)
      c.beginPath(); c.moveTo(0, horizon + p * (h - horizon)); c.lineTo(w, horizon + p * (h - horizon)); c.stroke()
    }
    c.globalAlpha = 0.55
    for (let i = -16; i <= 16; i++) { c.beginPath(); c.moveTo(w / 2 + i * w * 0.035, horizon); c.lineTo(w / 2 + i * w * 0.22, h); c.stroke() }
    c.globalAlpha = 1
  },
  rain: (c, w, h, { accent, text }) => {
    const drops = many(260, () => ({ x: R() * 1.2, y: R(), v: 0.7 + R() * 0.9 }))
    return (_t, dt) => {
      const g = c.createLinearGradient(0, 0, 0, h)
      g.addColorStop(0, `${accent}22`); g.addColorStop(1, `${accent}00`)
      c.fillStyle = g
      c.fillRect(0, 0, w, h)
      c.strokeStyle = text
      for (const d of drops) {
        d.y += d.v * dt * 1.1; d.x -= dt * 0.06 * d.v
        if (d.y > 1.05) Object.assign(d, { y: -0.08, x: R() * 1.2 })
        c.globalAlpha = 0.08 + d.v * 0.12
        c.lineWidth = d.v
        c.beginPath(); c.moveTo(d.x * w, d.y * h); c.lineTo(d.x * w + d.v * 2, d.y * h - d.v * h * 0.035); c.stroke()
      }
      c.globalAlpha = 1
    }
  },
  snow: (c, w, h, { text }) => {
    const flakes = many(170, () => ({ x: R(), y: R(), r: 0.8 + R() * 3, p: R() * 7 }))
    return (t, dt) => {
      c.fillStyle = text
      for (const f of flakes) {
        f.y += dt * (0.02 + f.r * 0.018)
        if (f.y > 1.02) Object.assign(f, { y: -0.02, x: R() })
        c.globalAlpha = 0.25 + f.r * 0.15
        c.beginPath(); c.arc((f.x + Math.sin(t * 0.4 + f.p) * 0.02) * w, f.y * h, f.r, 0, 7); c.fill()
      }
      c.globalAlpha = 1
    }
  },
  fireflies: (c, w, h, { accent }) => {
    const bugs = many(55, () => ({ x: R(), y: R(), a: R() * 7, b: R() * 7, s: 0.3 + R() }))
    return (t) => {
      for (const f of bugs) {
        const [x, y] = [(f.x + Math.sin(t * 0.13 * f.s + f.a) * 0.09) * w, (f.y + Math.cos(t * 0.17 * f.s + f.b) * 0.09) * h]
        const on = Math.max(0, Math.sin(t * f.s + f.a * 3))
        const r = 5 + f.s * 13
        const g = c.createRadialGradient(x, y, 0, x, y, r)
        g.addColorStop(0, accent); g.addColorStop(0.2, `${accent}88`); g.addColorStop(1, `${accent}00`)
        c.globalAlpha = on
        c.fillStyle = g
        c.fillRect(x - r, y - r, r * 2, r * 2)
      }
      c.globalAlpha = 1
    }
  },
  bubbles: (c, w, h, { accent }) => {
    const colors = [accent, '#ff6fb5', '#6ea8ff', '#8ee06a', accent]
    const blobs = colors.map((color, i) => ({ color, a: i * 1.7, b: i * 2.3 }))
    return (t) => {
      for (const b of blobs) {
        const [x, y, r] = [w * (0.5 + Math.sin(t * 0.09 + b.a) * 0.42), h * (0.5 + Math.cos(t * 0.12 + b.b) * 0.42), Math.max(w, h) * 0.3]
        const g = c.createRadialGradient(x, y, 0, x, y, r)
        g.addColorStop(0, `${b.color}77`); g.addColorStop(1, `${b.color}00`)
        c.fillStyle = g
        c.fillRect(0, 0, w, h)
      }
    }
  },
  waves: (c, w, h, { accent }) => (t) => {
    for (let i = 0; i < 6; i++) {
      c.beginPath()
      c.moveTo(0, h)
      for (let x = 0; x <= w + 1; x += w / 60) c.lineTo(x, h * (0.45 + i * 0.09) + Math.sin(x / w * (4 + i * 0.6) + t * (0.35 - i * 0.03) + i * 1.3) * h * 0.045)
      c.lineTo(w, h)
      c.globalAlpha = 0.13
      c.fillStyle = accent
      c.fill()
    }
    c.globalAlpha = 1
  },
  matrix: (c, w, h, { accent }) => {
    const size = 15
    const signs = 'アイウエオカキクケコサシスセソタチツテトナニヌネノ0123456789'
    const cols = many(Math.ceil(w / size), () => ({ y: R() * -40, v: 6 + R() * 12, text: many(26, () => signs[Math.floor(R() * signs.length)]) }))
    return (_t, dt) => {
      c.font = `${size}px monospace`
      c.fillStyle = accent
      cols.forEach((col, i) => {
        col.y += col.v * dt
        if (col.y - 26 > h / size) col.y = R() * -20
        if (R() < 0.05) col.text[Math.floor(R() * 26)] = signs[Math.floor(R() * signs.length)]
        for (let n = 0; n < 26; n++) {
          const y = Math.floor(col.y) - n
          if (y < 0 || y * size > h + size) continue
          c.globalAlpha = n === 0 ? 1 : (1 - n / 26) * 0.6
          c.fillText(col.text[(y + i) % 26], i * size, y * size)
        }
      })
      c.globalAlpha = 1
    }
  },
  pulse: (c, w, h, { accent }) => {
    const bars = 64
    const held = new Float32Array(bars)
    return (t, dt) => {
      const now = levels(bars)
      const wide = w / bars
      c.fillStyle = accent
      for (let i = 0; i < bars; i++) {
        const want = now ? now[i] : 0.04 + Math.abs(Math.sin(t * 0.6 + i * 0.22)) * 0.07
        held[i] = want > held[i] ? held[i] + (want - held[i]) * Math.min(1, dt * 22) : Math.max(want, held[i] - dt * 0.75)
        const tall = held[i] * h * 0.62
        c.globalAlpha = 0.22 + held[i] * 0.55
        c.fillRect(i * wide + 2, h - tall, wide - 4, tall)
      }
      c.globalAlpha = 1
    }
  }
}

export const BACKDROPS: [string, string][] = [['none', 'None'], ['aurora', 'Aurora'], ['synthwave', 'Synthwave drive'], ['stars', 'Hyperspace'], ['pulse', 'Music pulse'], ['bubbles', 'Lava lamp'], ['rain', 'Rain'], ['snow', 'Snowfall'], ['fireflies', 'Fireflies'], ['waves', 'Waves'], ['matrix', 'Code rain'], ['cover', 'Album cover'], ['file', 'Your own']]

/** One scene on a canvas. Previews on the Themes page use it too. */
export function SceneCanvas({ name, colors, moving, className = '' }: { name: string; colors: Parameters<Scene>[3]; moving: boolean; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const { bg, accent, text, light } = colors
  useEffect(() => {
    const canvas = ref.current!
    const c = canvas.getContext('2d')!
    let draw: ReturnType<Scene>
    let frame = 0
    let last = 0
    let time = 12
    const size = () => {
      const box = canvas.getBoundingClientRect()
      // Softer than the screen's own resolution, which keeps it cheap to run all day.
      const scale = Math.min(1, 1280 / Math.max(1, box.width))
      canvas.width = Math.max(1, Math.round(box.width * scale))
      canvas.height = Math.max(1, Math.round(box.height * scale))
      draw = SCENES[name](c, canvas.width, canvas.height, { bg, accent, text, light })
      paint(0.5)
    }
    const paint = (dt: number) => { time += dt; c.clearRect(0, 0, canvas.width, canvas.height); draw(time, dt) }
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop)
      // 30 pictures a second, and none while the window is hidden.
      if (now - last < 32 || document.hidden) return
      paint(Math.min(0.1, (now - last) / 1000))
      last = now
    }
    const watch = new ResizeObserver(size)
    watch.observe(canvas)
    size()
    if (moving) frame = requestAnimationFrame(loop)
    return () => { watch.disconnect(); cancelAnimationFrame(frame) }
  }, [name, bg, accent, text, light, moving])
  return <canvas ref={ref} aria-hidden className={`size-full ${className}`} />
}

export function Backdrop() {
  const { look, fileUrl } = useLook()
  const art = usePlayer((s) => current(s)?.art ?? null)
  if (look.backdrop === 'none') return null
  const { colors, light } = themeOf(look)
  const video = !!fileUrl && /\.(mp4|webm|mov|m4v)(\?|$)/i.test(fileUrl)
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches || !look.motion
  const picture = look.backdrop === 'cover' ? art : look.backdrop === 'file' && !video ? fileUrl : null
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-page">
      <div className="absolute" style={{ inset: look.blur ? -look.blur * 2 : 0, filter: look.blur || look.backdrop === 'cover' ? `blur(${look.backdrop === 'cover' ? 50 + look.blur : look.blur}px)` : undefined }}>
        {SCENES[look.backdrop] ? <SceneCanvas name={look.backdrop} moving={!still} colors={{ bg: colors.bg, accent: accentOf(look), text: colors.text, light: !!light }} />
          : picture ? <img src={picture} alt="" className="size-full object-cover" />
          : look.backdrop === 'file' && fileUrl ? <video src={fileUrl} autoPlay={!still} loop muted playsInline className="size-full object-cover" /> : null}
      </div>
      <div className="absolute inset-0 bg-page" style={{ opacity: look.dim / 100 }} />
    </div>
  )
}
