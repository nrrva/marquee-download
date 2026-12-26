// Fills a hole in a picture with texture from the rest of it. Every small patch that touches the
// hole looks for the most similar patch elsewhere, and the hole takes on the average of what they
// show. It starts on a tiny copy, for the big shapes, and works up to full size.

const R = 3
const FAR = 3500
interface Level { w: number; h: number; px: Float32Array; hole: Uint8Array }

function shrink({ w, h, px, hole }: Level): Level {
  const [W, H] = [Math.ceil(w / 2), Math.ceil(h / 2)]
  const out: Level = { w: W, h: H, px: new Float32Array(W * H * 3), hole: new Uint8Array(W * H) }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let n = 0
    const sum = [0, 0, 0]
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const i = Math.min(h - 1, y * 2 + dy) * w + Math.min(w - 1, x * 2 + dx)
      if (hole[i]) continue
      n++
      for (let c = 0; c < 3; c++) sum[c] += px[i * 3 + c]
    }
    const o = y * W + x
    if (n < 2) out.hole[o] = 1
    for (let c = 0; c < 3; c++) out.px[o * 3 + c] = n ? sum[c] / n : 0
  }
  return out
}

/** The first guess, on the tiny copy: works in from the edge, each time copying in the patch that best carries on what is already there. */
function layIn({ w, h, px, hole }: Level, good: number[]): void {
  const left = new Uint8Array(hole)
  for (;;) {
    let [at, most] = [-1, -1]
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!left[y * w + x]) continue
      // The spot with the most around it to go by, preferring where an edge runs into the hole.
      let known = 0
      let [low, high] = [255, 0]
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        const [a, b] = [x + dx, y + dy]
        if (a < 0 || b < 0 || a >= w || b >= h || left[b * w + a]) continue
        known++
        const light = px[(b * w + a) * 3 + 1]
        low = Math.min(low, light)
        high = Math.max(high, light)
      }
      const score = known ? known + Math.min(12, (high - low) / 12) : 0
      if (score > most) { most = score; at = y * w + x }
    }
    if (at < 0) return
    const [x, y] = [at % w, (at / w) | 0]
    let [pick, best] = [good[0], Infinity]
    for (const j of good) {
      const [ax, ay] = [(j % w) - x, ((j / w) | 0) - y]
      let sum = 0
      let n = 0
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        const [a, b] = [x + dx, y + dy]
        if (a < 0 || b < 0 || a >= w || b >= h || left[b * w + a]) continue
        const [p, q] = [(b * w + a) * 3, (j + dy * w + dx) * 3]
        sum += (px[p] - px[q]) ** 2 + (px[p + 1] - px[q + 1]) ** 2 + (px[p + 2] - px[q + 2]) ** 2
        n++
      }
      const cost = sum / Math.max(1, n) + (FAR * (ax * ax + ay * ay)) / Math.max(w, h) ** 2
      if (cost < best) { best = cost; pick = j }
    }
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const [a, b] = [x + dx, y + dy]
      if (a < 0 || b < 0 || a >= w || b >= h || !left[b * w + a]) continue
      for (let c = 0; c < 3; c++) px[(b * w + a) * 3 + c] = px[(pick + dy * w + dx) * 3 + c]
      left[b * w + a] = 0
    }
  }
}

export function inpaint(width: number, height: number, rgba: Uint8Array, mask: Uint8Array): Uint8Array {
  let seed = 7
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }
  const first: Level = { w: width, h: height, px: new Float32Array(width * height * 3), hole: new Uint8Array(width * height) }
  for (let i = 0; i < width * height; i++) { first.hole[i] = mask[i] > 60 || rgba[i * 4 + 3] < 200 ? 1 : 0; for (let c = 0; c < 3; c++) first.px[i * 3 + c] = rgba[i * 4 + c] }
  if (!first.hole.includes(1)) return rgba
  const levels = [first]
  while (levels.length < 9 && Math.min(levels.at(-1)!.w, levels.at(-1)!.h) > 90) {
    const next = shrink(levels.at(-1)!)
    if (next.hole.reduce((a, b) => a + (1 - b), 0) < 200) break
    levels.push(next)
    if (!next.hole.includes(1)) break
  }
  while (levels.length > 1 && !levels.at(-1)!.hole.includes(1)) levels.pop()

  let above: { w: number; h: number; match: Int32Array; px: Float32Array } | null = null
  for (let l = levels.length - 1; l >= 0; l--) {
    const { w, h, px, hole } = levels[l]
    // A patch can be copied from only when none of it is missing.
    const bad = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (x < R || y < R || x >= w - R || y >= h - R) { bad[y * w + x] = 1; continue }
      if (hole[y * w + x]) for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const [a, b] = [x + dx, y + dy]; if (a >= 0 && b >= 0 && a < w && b < h) bad[b * w + a] = 1 }
    }
    const good: number[] = []
    const targets: number[] = []
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!bad[i]) { good.push(i); continue }
      let near = false
      for (let dy = -R; dy <= R && !near; dy++) for (let dx = -R; dx <= R; dx++) { const [a, b] = [x + dx, y + dy]; if (a >= 0 && b >= 0 && a < w && b < h && hole[b * w + a]) { near = true; break } }
      if (near) targets.push(i)
    }
    if (!good.length) return rgba
    const match = new Int32Array(w * h).fill(-1)
    const cost = new Float32Array(w * h).fill(Infinity)
    if (above) {
      for (let i = 0; i < w * h; i++) if (hole[i]) { const [x, y] = [i % w, (i / w) | 0]; const j = Math.min(above.h - 1, y >> 1) * above.w + Math.min(above.w - 1, x >> 1); for (let c = 0; c < 3; c++) px[i * 3 + c] = above.px[j * 3 + c] }
    } else layIn(levels[l], good)
    for (const i of targets) {
      const [x, y] = [i % w, (i / w) | 0]
      let pick = -1
      if (above) {
        const j = above.match[Math.min(above.h - 1, y >> 1) * above.w + Math.min(above.w - 1, x >> 1)]
        if (j >= 0) { const [a, b] = [(j % above.w) * 2 + (x & 1), ((j / above.w) | 0) * 2 + (y & 1)]; if (a < w && b < h && !bad[b * w + a]) pick = b * w + a }
      }
      match[i] = pick >= 0 ? pick : good[(random() * good.length) | 0]
    }

    const reach = Math.max(w, h)
    const distance = (i: number, j: number, limit: number): number => {
      const [x, y] = [i % w, (i / w) | 0]
      let sum = 0
      let n = 0
      for (let dy = -R; dy <= R; dy++) {
        const b = y + dy
        if (b < 0 || b >= h) continue
        for (let dx = -R; dx <= R; dx++) {
          const a = x + dx
          if (a < 0 || a >= w) continue
          const p = (b * w + a) * 3
          const q = (j + dy * w + dx) * 3
          // Real pixels count for more than ones that are still a guess.
          const k = hole[b * w + a] ? 1 : 3
          const [r, g, u] = [px[p] - px[q], px[p + 1] - px[q + 1], px[p + 2] - px[q + 2]]
          sum += (r * r + g * g + u * u) * k
          n += k
        }
        if (sum > limit * 49 * 3) return Infinity
      }
      // All else equal, texture from close by belongs there more than texture from far away.
      const [ax, ay] = [(j % w) - x, ((j / w) | 0) - y]
      return sum / n + (FAR * (ax * ax + ay * ay)) / (reach * reach)
    }
    const rounds = l >= 3 ? 14 : l === 2 ? 4 : l === 1 ? 2 : targets.length > 200_000 ? 1 : 2
    for (let round = 0; round < rounds; round++) {
      for (const i of targets) cost[i] = distance(i, match[i], Infinity)
      for (let pass = 0; pass < (l > 1 ? 4 : 2); pass++) {
        const step = pass % 2 ? -1 : 1
        for (let k = 0; k < targets.length; k++) {
          const i = targets[step > 0 ? k : targets.length - 1 - k]
          const tryOut = (j: number) => { if (j < 0 || j >= w * h || bad[j] || j === match[i]) return; const d = distance(i, j, cost[i]); if (d < cost[i]) { cost[i] = d; match[i] = j } }
          const x = i % w
          if (x - step >= 0 && x - step < w && match[i - step] >= 0) tryOut(match[i - step] + step)
          if (match[i - step * w] >= 0) tryOut(match[i - step * w] + step * w)
          for (let far = above || round ? Math.min(reach, 24) : reach; far >= 1; far >>= 1) {
            const [a, b] = [(match[i] % w) + Math.round((random() * 2 - 1) * far), ((match[i] / w) | 0) + Math.round((random() * 2 - 1) * far)]
            if (a >= R && b >= R && a < w - R && b < h - R) tryOut(b * w + a)
          }
        }
      }
      // Every patch votes for the pixels it covers. At the end only close matches vote, which keeps detail crisp.
      const sharp = round === rounds - 1 ? 0.25 : 0.6
      const next = new Float32Array(px)
      for (let i = 0; i < w * h; i++) {
        if (!hole[i]) continue
        const [x, y] = [i % w, (i / w) | 0]
        let best = Infinity
        for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const [a, b] = [x + dx, y + dy]; if (a >= 0 && b >= 0 && a < w && b < h && cost[b * w + a] < best) best = cost[b * w + a] }
        const soft = 1 / (best * sharp + 8)
        let total = 0
        const sum = [0, 0, 0]
        for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
          const [a, b] = [x + dx, y + dy]
          if (a < 0 || b < 0 || a >= w || b >= h) continue
          const t = b * w + a
          if (match[t] < 0) continue
          const k = Math.exp(-(cost[t] - best) * soft - (dx * dx + dy * dy) * 0.12)
          const q = (match[t] - dy * w - dx) * 3
          total += k
          for (let c = 0; c < 3; c++) sum[c] += px[q + c] * k
        }
        if (total) for (let c = 0; c < 3; c++) next[i * 3 + c] = sum[c] / total
      }
      px.set(next)
    }
    above = { w, h, match, px }
  }
  const out = new Uint8Array(rgba)
  for (let i = 0; i < width * height; i++) if (first.hole[i]) { for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.max(0, Math.min(255, Math.round(first.px[i * 3 + c]))); out[i * 4 + 3] = 255 }
  return out
}
