// Lines recordings up by what they hear. Works on the loudness measured for the
// timeline's waveforms, which has 50 values for every second.
export const RATE = 50

/** How sharply the sound rises at each moment. Claps and syllables stand out whatever the microphone. */
function rises(peaks: ArrayLike<number>, group: number): Float32Array {
  const n = Math.floor(peaks.length / group)
  const level = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let high = 0
    for (let j = 0; j < group; j++) high = Math.max(high, peaks[i * group + j])
    level[i] = Math.log(high + 4)
  }
  const out = new Float32Array(n)
  for (let i = 1; i < n; i++) out[i] = Math.max(0, level[i] - level[i - 1])
  const mean = out.reduce((a, b) => a + b, 0) / Math.max(1, n)
  return out.map((v) => v - mean)
}

/** How well `b` matches `a` when b's start sits `lag` steps into a. */
function match(a: Float32Array, b: Float32Array, lag: number, least: number): number {
  const from = Math.max(0, lag)
  const to = Math.min(a.length, b.length + lag)
  if (to - from < least) return -1
  let [ab, aa, bb] = [0, 0, 0]
  for (let i = from; i < to; i++) { const [x, y] = [a[i], b[i - lag]]; ab += x * y; aa += x * x; bb += y * y }
  // A long overlap that agrees says more than a short one.
  return aa && bb ? (ab / Math.sqrt(aa * bb)) * Math.min(1, Math.sqrt((to - from) / (Math.min(a.length, b.length) * 0.5))) : -1
}

/** Seconds into `a` at which `b` begins, and whether the match can be trusted. */
export function alignSound(a: ArrayLike<number>, b: ArrayLike<number>): { offset: number; sure: boolean } {
  const group = Math.max(1, Math.min(10, Math.round(Math.max(a.length, b.length) / 12000)))
  const [wideA, wideB] = [rises(a, group), rises(b, group)]
  const least = Math.min(wideA.length, wideB.length, Math.round((3 * RATE) / group))
  const scores: [number, number][] = []
  for (let lag = -wideB.length + least; lag <= wideA.length - least; lag++) scores.push([match(wideA, wideB, lag, least), lag])
  scores.sort((x, y) => y[0] - x[0])
  if (!scores.length || scores[0][0] <= 0) return { offset: 0, sure: false }
  const [fineA, fineB] = [rises(a, 1), rises(b, 1)]
  let best = [-1, 0]
  for (const [, lag] of scores.slice(0, 5)) for (let l = (lag - 1) * group; l <= (lag + 1) * group; l++) {
    const score = match(fineA, fineB, l, Math.min(fineA.length, fineB.length, 3 * RATE))
    if (score > best[0]) best = [score, l]
  }
  const rival = scores.find(([, lag]) => Math.abs(lag - scores[0][1]) > Math.max(2, RATE / group / 4))
  const [before, after] = [match(fineA, fineB, best[1] - 1, 1), match(fineA, fineB, best[1] + 1, 1)]
  const bend = before - 2 * best[0] + after
  const part = bend < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (before - after)) / bend)) : 0
  return { offset: (best[1] + part) / RATE, sure: best[0] > 0.2 && (!rival || scores[0][0] > rival[0] * 1.15) }
}
