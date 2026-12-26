// The spreadsheet's calculator: reads "=SUM(A1:A9)*1.05" and works out its value.

export type Value = number | string | boolean | null
export class SheetError extends Error {}

export const colName = (n: number): string => (n >= 26 ? colName(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + (n % 26))
export const colIndex = (name: string): number => [...name.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
export const cellKey = (row: number, col: number) => `${colName(col)}${row + 1}`
export function parseKey(key: string): { row: number; col: number } {
  const [, letters, digits] = /^\$?([A-Z]+)\$?(\d+)$/i.exec(key)!
  return { row: Number(digits) - 1, col: colIndex(letters) }
}

type Token = { kind: 'number' | 'string' | 'ref' | 'name' | 'op'; text: string }
const TOKEN = /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+)|"((?:[^"]|"")*)"|((?:'(?:[^']|'')+'!|[A-Z_][\w.]*!)?\$?[A-Z]{1,3}\$?\d+)(?![\w(])|([A-Z_][\w.]*)|(<>|<=|>=|[-+*/^&=<>%(),:;]))/iy

/** 'My sheet'!$A$1 becomes MY SHEET!A1, which is how cells on other sheets are looked up. */
function refKey(text: string): string {
  const cut = text.lastIndexOf('!')
  const cell = text.slice(cut + 1).replace(/\$/g, '').toUpperCase()
  return cut < 0 ? cell : `${text.slice(0, cut).replace(/^'|'$/g, '').replace(/''/g, "'").toUpperCase()}!${cell}`
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = []
  TOKEN.lastIndex = 0
  const text = source.trimEnd()
  while (TOKEN.lastIndex < text.length) {
    const m = TOKEN.exec(text)
    if (!m) throw new SheetError('#ERROR!')
    if (m[1] !== undefined) tokens.push({ kind: 'number', text: m[1] })
    else if (m[2] !== undefined) tokens.push({ kind: 'string', text: m[2].replace(/""/g, '"') })
    else if (m[3] !== undefined) tokens.push({ kind: 'ref', text: refKey(m[3]) })
    else if (m[4] !== undefined) tokens.push({ kind: 'name', text: m[4].toUpperCase() })
    else tokens.push({ kind: 'op', text: m[5] })
  }
  return tokens
}

/** A block of cells, by rows. */
class Range {
  constructor(readonly rows: Value[][]) {}
  get flat(): Value[] { return this.rows.flat() }
}
type Arg = Value | Range

const num = (v: Arg): number => {
  if (v instanceof Range) return num(v.rows[0]?.[0] ?? null)
  if (v === null || v === '') return 0
  if (typeof v === 'boolean') return v ? 1 : 0
  const n = typeof v === 'number' ? v : toNumber(v)
  if (n === null) throw new SheetError('#VALUE!')
  return n
}
const str = (v: Arg): string => (v instanceof Range ? str(v.rows[0]?.[0] ?? null) : v === null ? '' : typeof v === 'boolean' ? String(v).toUpperCase() : String(v))
const truth = (v: Arg): boolean => (typeof v === 'string' ? v.toUpperCase() === 'TRUE' : num(v) !== 0)
const one = (v: Arg): Value => (v instanceof Range ? (v.rows[0]?.[0] ?? null) : v)
const numbers = (args: Arg[]): number[] =>
  args.flatMap((a) => (a instanceof Range ? a.flat.filter((v): v is number => typeof v === 'number') : a === null ? [] : [num(a)]))

const DAY = 86_400_000
const EPOCH = Date.UTC(1899, 11, 30)
/** Dates are day counts, the same as Excel's. */
export const serial = (y: number, m: number, d: number) => Math.round((Date.UTC(y, m - 1, d) - EPOCH) / DAY)
export const fromSerial = (n: number) => new Date(EPOCH + Math.round(n * DAY))

export function toNumber(text: string): number | null {
  const t = text.trim()
  const money = /^(-)?\$?(-)?([\d,]*\.?\d+(?:e[+-]?\d+)?|\d[\d,]*\.)(%)?$/i.exec(t)
  if (!money) return null
  const n = Number(money[3].replace(/,/g, ''))
  return Number.isFinite(n) ? ((money[1] || money[2] ? -1 : 1) * n) / (money[4] ? 100 : 1) : null
}

export function toDate(text: string): number | null {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text.trim())
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text.trim())
  const [y, m, d] = iso ? iso.slice(1).map(Number) : us ? [Number(us[3]), Number(us[1]), Number(us[2])] : [0, 0, 0]
  return m >= 1 && m <= 12 && d >= 1 && d <= new Date(y, m, 0).getDate() ? serial(y, m, d) : null
}

function compare(a: Value, b: Value): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if ((a === null || a === '') && (b === null || b === '')) return 0
  if (typeof a === 'number' || typeof b === 'number') {
    if (a === null) return -(b as number)
    if (b === null) return a as number
    return typeof a === 'number' ? -1 : 1
  }
  return str(a).toLowerCase().localeCompare(str(b).toLowerCase())
}

/** SUMIF-style tests: 5, "apple", ">10", "a*". */
function criterion(test: Value): (v: Value) => boolean {
  const [, op, rest] = /^(<>|<=|>=|=|<|>)?([\s\S]*)$/.exec(str(test))!
  const target = toNumber(rest) ?? rest
  if (!op || op === '=' || op === '<>') {
    const pattern = typeof target === 'string' && /[*?]/.test(target)
      ? new RegExp(`^${target.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i') : null
    const same = (v: Value) => (pattern ? pattern.test(str(v)) : compare(v, target) === 0)
    return op === '<>' ? (v) => !same(v) : same
  }
  return (v) => {
    if (typeof v !== typeof target) return false
    const c = compare(v, target)
    return op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0
  }
}

const range = (a: Arg): Range => (a instanceof Range ? a : new Range([[a]]))
const matching = (args: Arg[]): Value[] => {
  const test = criterion(one(args[1]))
  const from = range(args[0]).flat
  const take = range(args[2] ?? args[0]).flat
  return take.filter((_, i) => test(from[i] ?? null))
}
const matchingAll = (pairs: Arg[], take: Value[]): Value[] => {
  const tests = Array.from({ length: pairs.length / 2 }, (_, i) => ({ cells: range(pairs[i * 2]).flat, test: criterion(one(pairs[i * 2 + 1])) }))
  return take.filter((_, i) => tests.every(({ cells, test }) => test(cells[i] ?? null)))
}
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)
const average = (list: number[]) => { if (!list.length) throw new SheetError('#DIV/0!'); return sum(list) / list.length }
const onlyNumbers = (list: Value[]) => list.filter((v): v is number => typeof v === 'number')
const rounded = (how: (n: number) => number) => (a: Arg[]) => {
  const n = num(a[0])
  const p = 10 ** num(a[1] ?? 0)
  // Nudged so 1.005 rounds the way people expect.
  return (Math.sign(n) * how(Number((Math.abs(n) * p).toPrecision(15)))) / p
}
const variance = (a: Arg[]) => { const n = numbers(a); if (n.length < 2) throw new SheetError('#DIV/0!'); const mean = average(n); return sum(n.map((x) => (x - mean) ** 2)) / (n.length - 1) }
const today = () => { const d = new Date(); return serial(d.getFullYear(), d.getMonth() + 1, d.getDate()) }
const find = (value: Value, list: Value[]) => { const i = list.findIndex((v) => compare(v, value) === 0); if (i < 0) throw new SheetError('#N/A'); return i }
const at = (r: Range, row: number, col: number): Value => { if (!r.rows[row] || col < 0 || col >= r.rows[row].length) throw new SheetError('#REF!'); return r.rows[row][col] }

const sorted = (a: Arg) => numbers([a]).sort((x, y) => x - y)
const percentile = (list: number[], p: number) => { if (!list.length || p < 0 || p > 1) throw new SheetError('#NUM!'); const at = (list.length - 1) * p; const low = Math.floor(at); return list[low] + (at - low) * ((list[low + 1] ?? list[low]) - list[low]) }
const addMonths = (n: number, months: number, end = false) => { const d = fromSerial(n); const [y, m] = [d.getUTCFullYear(), d.getUTCMonth() + months]; const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return Math.round((Date.UTC(y, m, end ? last : Math.min(last, d.getUTCDate())) - EPOCH) / DAY) }
const isWorkday = (n: number, off: number[]) => ![0, 6].includes(fromSerial(n).getUTCDay()) && !off.includes(n)
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a))
const pmt = (r: number, n: number, pv: number, fv = 0) => (r ? (-r * (pv * (1 + r) ** n + fv)) / ((1 + r) ** n - 1) : -(pv + fv) / n)
const balance = (r: number, n: number, p: number, pv: number) => (r ? pv * (1 + r) ** n + (p * ((1 + r) ** n - 1)) / r : pv + p * n)
const factorial = (n: number) => { let out = 1; for (let i = 2; i <= n; i++) out *= i; return out }
/** Finds where a function crosses zero, for RATE and IRR. */
function solve(f: (r: number) => number): number {
  let low = -0.99
  for (let high = -0.9; high < 100; low = high, high += Math.max(0.05, Math.abs(high) * 0.2)) {
    if (f(low) * f(high) > 0) continue
    let [a, b] = [low, high]
    for (let i = 0; i < 100; i++) { const mid = (a + b) / 2; if (f(a) * f(mid) <= 0) b = mid; else a = mid }
    return (a + b) / 2
  }
  throw new SheetError('#NUM!')
}
const dateText = (n: number, pattern: string) => {
  const d = fromSerial(n)
  const pad = (v: number, on: boolean) => String(v).padStart(on ? 2 : 1, '0')
  const name = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-US', { ...o, timeZone: 'UTC' })
  const half = /am\/pm/i.test(pattern)
  return pattern.replace(/am\/pm|yyyy|yy|m+(?=:)|(?<=:)m+|m{1,4}|d{1,4}|h{1,2}|s{1,2}/gi, (t, at: number) => {
    const k = t.toLowerCase()
    if (k === 'am/pm') return d.getUTCHours() < 12 ? 'AM' : 'PM'
    if (k[0] === 'y') return String(d.getUTCFullYear()).slice(-t.length)
    if (k[0] === 'm') return /:$/.test(pattern.slice(0, at)) ? pad(d.getUTCMinutes(), k.length > 1) : k.length > 2 ? name({ month: k.length === 3 ? 'short' : 'long' }) : pad(d.getUTCMonth() + 1, k.length > 1)
    if (k[0] === 'd') return k.length > 2 ? name({ weekday: k.length === 3 ? 'short' : 'long' }) : pad(d.getUTCDate(), k.length > 1)
    if (k[0] === 'h') return pad(half ? d.getUTCHours() % 12 || 12 : d.getUTCHours(), k.length > 1)
    return pad(d.getUTCSeconds(), k.length > 1)
  })
}
const asText = (v: Value, pattern: string): string => {
  if (typeof v !== 'number') return str(v)
  if (/[dyhs]|m/i.test(pattern)) return dateText(v, pattern)
  const m = /[#0][#0,]*(?:\.([#0]+))?/.exec(pattern)
  if (!m) return pattern
  const [n, places] = [pattern.includes('%') ? v * 100 : v, m[1] ?? '']
  const shown = Math.abs(n).toLocaleString('en-US', { useGrouping: m[0].includes(','), minimumFractionDigits: places.replace(/#/g, '').length, maximumFractionDigits: places.length, minimumIntegerDigits: Math.max(1, m[0].split('.')[0].replace(/[^0]/g, '').length) })
  return `${n < 0 ? '-' : ''}${pattern.slice(0, m.index)}${shown}${pattern.slice(m.index + m[0].length)}`
}

const FUNCTIONS: Record<string, (args: Arg[]) => Value> = {
  SUM: (a) => sum(numbers(a)), AVERAGE: (a) => average(numbers(a)), PRODUCT: (a) => numbers(a).reduce((x, y) => x * y, 1),
  MIN: (a) => numbers(a).reduce((x, y) => Math.min(x, y), Infinity) as number, MAX: (a) => numbers(a).reduce((x, y) => Math.max(x, y), -Infinity),
  COUNT: (a) => numbers(a.map((x) => (x instanceof Range ? x : typeof x === 'number' ? x : null))).length,
  COUNTA: (a) => a.flatMap((x) => range(x).flat).filter((v) => v !== null && v !== '').length, COUNTBLANK: (a) => range(a[0]).flat.filter((v) => v === null || v === '').length,
  MEDIAN: (a) => { const n = numbers(a).sort((x, y) => x - y); const m = n.length >> 1; if (!n.length) throw new SheetError('#NUM!'); return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2 },
  STDEV: (a) => Math.sqrt(variance(a)), VAR: variance,
  SUMIF: (a) => sum(onlyNumbers(matching(a))), COUNTIF: (a) => matching(a.slice(0, 2)).length, AVERAGEIF: (a) => average(onlyNumbers(matching(a))),
  SUMIFS: (a) => sum(onlyNumbers(matchingAll(a.slice(1), range(a[0]).flat))), COUNTIFS: (a) => matchingAll(a, range(a[0]).flat).length,
  AND: (a) => a.flatMap((x) => range(x).flat).every(truth), OR: (a) => a.flatMap((x) => range(x).flat).some(truth), NOT: (a) => !truth(a[0]),
  ROUND: rounded(Math.round), ROUNDUP: rounded(Math.ceil), ROUNDDOWN: rounded(Math.floor), INT: (a) => Math.floor(num(a[0])), ABS: (a) => Math.abs(num(a[0])),
  SQRT: (a) => { if (num(a[0]) < 0) throw new SheetError('#NUM!'); return Math.sqrt(num(a[0])) }, POWER: (a) => num(a[0]) ** num(a[1]),
  MOD: (a) => { const d = num(a[1]); if (!d) throw new SheetError('#DIV/0!'); return num(a[0]) - d * Math.floor(num(a[0]) / d) },
  EXP: (a) => Math.exp(num(a[0])), LN: (a) => Math.log(num(a[0])), LOG: (a) => Math.log(num(a[0])) / Math.log(num(a[1] ?? 10)), LOG10: (a) => Math.log10(num(a[0])), PI: () => Math.PI,
  RAND: () => Math.random(), RANDBETWEEN: (a) => Math.floor(Math.random() * (num(a[1]) - num(a[0]) + 1)) + num(a[0]),
  CONCAT: (a) => a.flatMap((x) => range(x).flat).map(str).join(''), CONCATENATE: (a) => a.map(str).join(''),
  TEXTJOIN: (a) => a.slice(2).flatMap((x) => range(x).flat).filter((v) => !truth(a[1]) || (v !== null && v !== '')).map(str).join(str(a[0])),
  LEN: (a) => str(a[0]).length, UPPER: (a) => str(a[0]).toUpperCase(), LOWER: (a) => str(a[0]).toLowerCase(), PROPER: (a) => str(a[0]).toLowerCase().replace(/(^|[^\p{L}])\p{L}/gu, (c) => c.toUpperCase()),
  TRIM: (a) => str(a[0]).trim().replace(/ +/g, ' '), LEFT: (a) => str(a[0]).slice(0, num(a[1] ?? 1)), RIGHT: (a) => { const n = num(a[1] ?? 1); return n ? str(a[0]).slice(-n) : '' },
  MID: (a) => str(a[0]).slice(num(a[1]) - 1, num(a[1]) - 1 + num(a[2])), SUBSTITUTE: (a) => str(a[0]).replaceAll(str(a[1]), str(a[2])),
  FIND: (a) => { const i = str(a[1]).indexOf(str(a[0]), num(a[2] ?? 1) - 1); if (i < 0) throw new SheetError('#VALUE!'); return i + 1 }, VALUE: (a) => num(a[0]),
  TODAY: today, NOW: () => { const d = new Date(); return today() + (d.getHours() * 60 + d.getMinutes()) / 1440 }, DATE: (a) => serial(num(a[0]), num(a[1]), num(a[2])),
  YEAR: (a) => fromSerial(num(a[0])).getUTCFullYear(), MONTH: (a) => fromSerial(num(a[0])).getUTCMonth() + 1, DAY: (a) => fromSerial(num(a[0])).getUTCDate(),
  WEEKDAY: (a) => fromSerial(num(a[0])).getUTCDay() + 1, DAYS: (a) => num(a[0]) - num(a[1]),
  PMT: (a) => { const [r, n, pv, fv, due] = [num(a[0]), num(a[1]), num(a[2]), num(a[3] ?? 0), num(a[4] ?? 0)]; if (!r) return -(pv + fv) / n; const g = (1 + r) ** n; return (-r * (pv * g + fv)) / ((1 + r * due) * (g - 1)) },
  FV: (a) => { const [r, n, p, pv] = [num(a[0]), num(a[1]), num(a[2]), num(a[3] ?? 0)]; if (!r) return -(pv + p * n); const g = (1 + r) ** n; return -(pv * g + (p * (g - 1)) / r) },
  VLOOKUP: (a) => {
    const table = range(a[1])
    const keys = table.rows.map((r) => r[0])
    const wanted = one(a[0])
    if (a[3] !== undefined && !truth(a[3])) return at(table, find(wanted, keys), num(a[2]) - 1)
    let best = -1
    keys.forEach((k, i) => { if (k !== null && compare(k, wanted) <= 0) best = i })
    if (best < 0) throw new SheetError('#N/A')
    return at(table, best, num(a[2]) - 1)
  },
  XLOOKUP: (a) => { const i = range(a[1]).flat.findIndex((v) => compare(v, one(a[0])) === 0); if (i < 0) { if (a[3] !== undefined) return one(a[3]); throw new SheetError('#N/A') } return range(a[2]).flat[i] ?? null },
  MATCH: (a) => { const list = range(a[1]).flat; const how = a[2] === undefined ? 1 : num(a[2]); if (!how) return find(one(a[0]), list) + 1; let best = -1; list.forEach((k, i) => { if (k !== null && compare(k, one(a[0])) * how <= 0) best = i }); if (best < 0) throw new SheetError('#N/A'); return best + 1 },
  HLOOKUP: (a) => { const t = range(a[1]); const flip = new Range((t.rows[0] ?? []).map((_, c) => t.rows.map((row) => row[c]))); return FUNCTIONS.VLOOKUP([a[0], flip, a[2], ...(a[3] === undefined ? [] : [a[3]])]) },
  SUMPRODUCT: (a) => { const all = a.map((x) => range(x).flat); if (all.some((l) => l.length !== all[0].length)) throw new SheetError('#VALUE!'); return sum(all[0].map((_, i) => all.reduce((n, l) => n * (typeof l[i] === 'number' ? (l[i] as number) : 0), 1))) },
  LARGE: (a) => { const n = sorted(a[0]).reverse()[num(a[1]) - 1]; if (n === undefined) throw new SheetError('#NUM!'); return n }, SMALL: (a) => { const n = sorted(a[0])[num(a[1]) - 1]; if (n === undefined) throw new SheetError('#NUM!'); return n },
  RANK: (a) => { const n = num(a[0]); const list = numbers([a[1]]); if (!list.includes(n)) throw new SheetError('#N/A'); return 1 + list.filter((x) => (num(a[2] ?? 0) ? x < n : x > n)).length },
  PERCENTILE: (a) => percentile(sorted(a[0]), num(a[1])), QUARTILE: (a) => percentile(sorted(a[0]), num(a[1]) / 4),
  MODE: (a) => { const counts = new Map<number, number>(); numbers(a).forEach((n) => counts.set(n, (counts.get(n) ?? 0) + 1)); const best = [...counts].sort((x, y) => y[1] - x[1])[0]; if (!best || best[1] < 2) throw new SheetError('#N/A'); return best[0] },
  AVERAGEIFS: (a) => average(onlyNumbers(matchingAll(a.slice(1), range(a[0]).flat))), MAXIFS: (a) => onlyNumbers(matchingAll(a.slice(1), range(a[0]).flat)).reduce((x, y) => Math.max(x, y), -Infinity), MINIFS: (a) => onlyNumbers(matchingAll(a.slice(1), range(a[0]).flat)).reduce((x, y) => Math.min(x, y), Infinity),
  COUNTUNIQUE: (a) => new Set(a.flatMap((x) => range(x).flat).filter((v) => v !== null && v !== '').map((v) => str(v).toLowerCase())).size, SUBTOTAL: (a) => { const how = { 1: 'AVERAGE', 2: 'COUNT', 3: 'COUNTA', 4: 'MAX', 5: 'MIN', 6: 'PRODUCT', 7: 'STDEV', 9: 'SUM' }[num(a[0]) % 100]; if (!how) throw new SheetError('#VALUE!'); return FUNCTIONS[how](a.slice(1)) },
  ROWS: (a) => range(a[0]).rows.length, COLUMNS: (a) => range(a[0]).rows[0]?.length ?? 0, XOR: (a) => a.flatMap((x) => range(x).flat).filter(truth).length % 2 === 1,
  CEILING: (a) => { const s = num(a[1] ?? 1); return s ? Math.ceil(Number((num(a[0]) / s).toPrecision(14))) * s : 0 }, FLOOR: (a) => { const s = num(a[1] ?? 1); if (!s) throw new SheetError('#DIV/0!'); return Math.floor(Number((num(a[0]) / s).toPrecision(14))) * s }, TRUNC: rounded(Math.floor), SIGN: (a) => Math.sign(num(a[0])),
  SIN: (a) => Math.sin(num(a[0])), COS: (a) => Math.cos(num(a[0])), TAN: (a) => Math.tan(num(a[0])), ASIN: (a) => Math.asin(num(a[0])), ACOS: (a) => Math.acos(num(a[0])), ATAN: (a) => Math.atan(num(a[0])), RADIANS: (a) => (num(a[0]) * Math.PI) / 180, DEGREES: (a) => (num(a[0]) * 180) / Math.PI,
  FACT: (a) => factorial(num(a[0])), COMBIN: (a) => Math.round(factorial(num(a[0])) / factorial(num(a[1])) / factorial(num(a[0]) - num(a[1]))), GCD: (a) => numbers(a).reduce(gcd, 0), LCM: (a) => numbers(a).reduce((x, y) => (x * y) / (gcd(x, y) || 1), 1), ISEVEN: (a) => Math.floor(num(a[0])) % 2 === 0, ISODD: (a) => Math.floor(num(a[0])) % 2 !== 0,
  EDATE: (a) => addMonths(num(a[0]), num(a[1])), EOMONTH: (a) => addMonths(num(a[0]), num(a[1]), true), HOUR: (a) => fromSerial(num(a[0])).getUTCHours(), MINUTE: (a) => fromSerial(num(a[0])).getUTCMinutes(), SECOND: (a) => fromSerial(num(a[0])).getUTCSeconds(), TIME: (a) => (num(a[0]) * 3600 + num(a[1]) * 60 + num(a[2])) / 86400,
  DATEVALUE: (a) => { const n = toDate(str(a[0])); if (n === null) throw new SheetError('#VALUE!'); return n }, WEEKNUM: (a) => { const d = fromSerial(num(a[0])); const first = serial(d.getUTCFullYear(), 1, 1); return Math.floor((Math.floor(num(a[0])) - first + fromSerial(first).getUTCDay()) / 7) + 1 },
  DATEDIF: (a) => { const [x, y] = [num(a[0]), num(a[1])]; if (x > y) throw new SheetError('#NUM!'); const [p, q] = [fromSerial(x), fromSerial(y)]; const months = (q.getUTCFullYear() - p.getUTCFullYear()) * 12 + q.getUTCMonth() - p.getUTCMonth() - (q.getUTCDate() < p.getUTCDate() ? 1 : 0); const unit = str(a[2]).toUpperCase(); return unit === 'Y' ? Math.floor(months / 12) : unit === 'M' ? months : unit === 'YM' ? months % 12 : y - x },
  NETWORKDAYS: (a) => { const [x, y] = [num(a[0]), num(a[1])]; const off = a[2] === undefined ? [] : numbers([a[2]]); let n = 0; for (let d = Math.min(x, y); d <= Math.max(x, y); d++) if (isWorkday(d, off)) n++; return x > y ? -n : n }, WORKDAY: (a) => { let d = num(a[0]); let left = num(a[1]); const off = a[2] === undefined ? [] : numbers([a[2]]); const step = Math.sign(left); while (left) { d += step; if (isWorkday(d, off)) left -= step } return d },
  TEXT: (a) => asText(one(a[0]), str(a[1])), SEARCH: (a) => { const i = str(a[1]).toLowerCase().indexOf(str(a[0]).toLowerCase(), num(a[2] ?? 1) - 1); if (i < 0) throw new SheetError('#VALUE!'); return i + 1 }, REPLACE: (a) => str(a[0]).slice(0, num(a[1]) - 1) + str(a[3]) + str(a[0]).slice(num(a[1]) - 1 + num(a[2])), REPT: (a) => str(a[0]).repeat(Math.max(0, Math.min(5000, num(a[1])))),
  EXACT: (a) => str(a[0]) === str(a[1]), CHAR: (a) => String.fromCharCode(num(a[0])), CODE: (a) => str(a[0]).charCodeAt(0), ISBLANK: (a) => one(a[0]) === null, ISNUMBER: (a) => typeof one(a[0]) === 'number', ISTEXT: (a) => typeof one(a[0]) === 'string', ISLOGICAL: (a) => typeof one(a[0]) === 'boolean',
  PV: (a) => { const [r, n, p, fv] = [num(a[0]), num(a[1]), num(a[2]), num(a[3] ?? 0)]; return r ? -(fv + (p * ((1 + r) ** n - 1)) / r) / (1 + r) ** n : -(fv + p * n) }, NPER: (a) => { const [r, p, pv, fv] = [num(a[0]), num(a[1]), num(a[2]), num(a[3] ?? 0)]; return r ? Math.log((p - fv * r) / (p + pv * r)) / Math.log(1 + r) : -(pv + fv) / p },
  RATE: (a) => solve((r) => balance(Math.abs(r) < 1e-12 ? 0 : r, num(a[0]), num(a[1]), num(a[2])) + num(a[3] ?? 0)), NPV: (a) => sum(numbers(a.slice(1)).map((v, i) => v / (1 + num(a[0])) ** (i + 1))), IRR: (a) => { const flow = numbers([a[0]]); if (!flow.some((v) => v > 0) || !flow.some((v) => v < 0)) throw new SheetError('#NUM!'); return solve((r) => sum(flow.map((v, i) => v / (1 + r) ** i))) },
  IPMT: (a) => { const [r, k, n, pv] = a.map(num); return -balance(r, k - 1, pmt(r, n, pv), pv) * r }, PPMT: (a) => { const [r, k, n, pv] = a.map(num); return pmt(r, n, pv) + balance(r, k - 1, pmt(r, n, pv), pv) * r }, SLN: (a) => (num(a[0]) - num(a[1])) / num(a[2]),
  INDEX: (a) => { const r = range(a[0]); const single = r.rows.length === 1 && a[2] === undefined; return single ? at(r, 0, num(a[1]) - 1) : at(r, num(a[1]) - 1, num(a[2] ?? 1) - 1) }
}
export const FUNCTION_NAMES = [...Object.keys(FUNCTIONS), 'IF', 'IFERROR', 'IFS', 'IFNA', 'ISERROR', 'ISNA', 'CHOOSE', 'SWITCH'].sort()

type Lookup = (key: string) => Value
type Node = (get: Lookup) => Arg

function parse(source: string): Node {
  const tokens = tokenize(source)
  let i = 0
  const peek = (...ops: string[]) => tokens[i]?.kind === 'op' && ops.includes(tokens[i].text)
  const expect = (op: string) => { if (!peek(op)) throw new SheetError('#ERROR!'); i++ }
  const binary = (next: () => Node, ops: Record<string, (a: Arg, b: Arg) => Value>) => (): Node => {
    let left = next()
    while (peek(...Object.keys(ops))) {
      const apply = ops[tokens[i++].text]
      const [l, r] = [left, next()]
      left = (get) => apply(l(get), r(get))
    }
    return left
  }
  const primary = (): Node => {
    const token = tokens[i++]
    if (!token) throw new SheetError('#ERROR!')
    if (token.kind === 'number') { const n = Number(token.text); return () => n }
    if (token.kind === 'string') return () => token.text
    if (token.kind === 'ref') {
      if (!peek(':')) return (get) => get(token.text)
      i++
      const end = tokens[i++]
      if (end?.kind !== 'ref') throw new SheetError('#ERROR!')
      const cut = token.text.lastIndexOf('!') + 1
      const page = token.text.slice(0, cut)
      const [a, b] = [parseKey(token.text.slice(cut)), parseKey(end.text)]
      const [r1, r2, c1, c2] = [Math.min(a.row, b.row), Math.max(a.row, b.row), Math.min(a.col, b.col), Math.max(a.col, b.col)]
      if ((r2 - r1 + 1) * (c2 - c1 + 1) > 200_000) throw new SheetError('#REF!')
      return (get) => new Range(Array.from({ length: r2 - r1 + 1 }, (_, r) => Array.from({ length: c2 - c1 + 1 }, (_, c) => get(page + cellKey(r1 + r, c1 + c)))))
    }
    if (token.kind === 'name') {
      if (token.text === 'TRUE') return () => true
      if (token.text === 'FALSE') return () => false
      expect('(')
      const args: Node[] = []
      while (!peek(')')) {
        args.push(peek(',', ';') ? () => null : comparison())
        if (peek(',', ';')) i++
        else break
      }
      expect(')')
      if (token.text === 'IFNA') return (get) => { try { return args[0](get) } catch (e) { if (e instanceof SheetError && e.message === '#N/A') return args[1]?.(get) ?? ''; throw e } }
      if (token.text === 'ISERROR' || token.text === 'ISNA') return (get) => { try { args[0](get); return false } catch (e) { if (e instanceof SheetError) return token.text === 'ISERROR' || e.message === '#N/A'; throw e } }
      if (token.text === 'CHOOSE') return (get) => { const n = args[Math.floor(num(args[0](get)))]; if (!n || n === args[0]) throw new SheetError('#VALUE!'); return n(get) }
      if (token.text === 'SWITCH') return (get) => { const v = one(args[0](get)); let k = 1; for (; k + 1 < args.length; k += 2) if (compare(v, one(args[k](get))) === 0) return args[k + 1](get); if (k < args.length) return args[k](get); throw new SheetError('#N/A') }
      // These must not work out the branch they don't take.
      if (token.text === 'IF') return (get) => (truth(args[0](get)) ? (args[1]?.(get) ?? null) : args[2] ? args[2](get) : false)
      if (token.text === 'IFERROR') return (get) => { try { return args[0](get) } catch (e) { if (e instanceof SheetError) return args[1]?.(get) ?? ''; throw e } }
      if (token.text === 'IFS') return (get) => { for (let k = 0; k + 1 < args.length; k += 2) if (truth(args[k](get))) return args[k + 1](get); throw new SheetError('#N/A') }
      const fn = Object.hasOwn(FUNCTIONS, token.text) ? FUNCTIONS[token.text] : undefined
      if (!fn) throw new SheetError('#NAME?')
      return (get) => {
        const v = fn(args.map((a) => a(get)))
        if (typeof v === 'number' && !Number.isFinite(v)) { if (token.text === 'MIN' || token.text === 'MAX') return 0; throw new SheetError('#NUM!') }
        return v
      }
    }
    if (token.text === '(') { const inner = comparison(); expect(')'); return inner }
    throw new SheetError('#ERROR!')
  }
  const percent = (): Node => { let n = primary(); while (peek('%')) { i++; const inner = n; n = (get) => num(inner(get)) / 100 } return n }
  const unary = (): Node => {
    if (peek('-')) { i++; const n = unary(); return (get) => -num(n(get)) }
    if (peek('+')) { i++; return unary() }
    return percent()
  }
  const power = binary(unary, { '^': (a, b) => num(a) ** num(b) })
  const times = binary(power, { '*': (a, b) => num(a) * num(b), '/': (a, b) => { if (!num(b)) throw new SheetError('#DIV/0!'); return num(a) / num(b) } })
  const plus = binary(times, { '+': (a, b) => num(a) + num(b), '-': (a, b) => num(a) - num(b) })
  const join = binary(plus, { '&': (a, b) => str(a) + str(b) })
  const comparison: () => Node = binary(join, {
    '=': (a, b) => compare(one(a), one(b)) === 0, '<>': (a, b) => compare(one(a), one(b)) !== 0, '<': (a, b) => compare(one(a), one(b)) < 0,
    '>': (a, b) => compare(one(a), one(b)) > 0, '<=': (a, b) => compare(one(a), one(b)) <= 0, '>=': (a, b) => compare(one(a), one(b)) >= 0
  })
  const tree = comparison()
  if (i < tokens.length) throw new SheetError('#ERROR!')
  return tree
}

/** Works out cells on demand and remembers the answers until the sheet changes. */
export function calculator(raw: (key: string) => string | undefined): (key: string) => Value | SheetError {
  const done = new Map<string, Value | SheetError>()
  const busy = new Set<string>()
  const value = (key: string): Value | SheetError => {
    const known = done.get(key)
    if (known !== undefined) return known
    const text = raw(key)
    const page = key.slice(0, key.lastIndexOf('!') + 1)
    if (text === undefined || text === '') return null
    let result: Value | SheetError
    if (text.startsWith('=')) {
      if (busy.has(key)) throw new SheetError('#LOOP!')
      busy.add(key)
      try {
        result = one(parse(text.slice(1))((ref) => { const v = value(ref.includes('!') ? ref : page + ref); if (v instanceof SheetError) throw v; return v }))
        result ??= 0
      } catch (error) {
        result = error instanceof SheetError ? error : new SheetError(error instanceof RangeError ? '#LOOP!' : '#ERROR!')
      } finally {
        busy.delete(key)
      }
    } else if (text.startsWith("'")) result = text.slice(1)
    else if (/^(true|false)$/i.test(text)) result = text.toLowerCase() === 'true'
    else result = toNumber(text) ?? toDate(text) ?? text
    done.set(key, result)
    return result
  }
  return value
}

/** Moves a formula's references the way copying it to another cell does. $ pins a row or column. */
export function shiftFormula(source: string, rows: number, cols: number): string {
  if (!source.startsWith('=')) return source
  return source.replace(/"(?:[^"]|"")*"|'(?:[^']|'')+'!|(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w(!])/gi, (whole, pinCol, letters, pinRow, digits, offset: number) => {
    if (letters === undefined || /[\w.]/.test(source[offset - 1] ?? '')) return whole
    const col = pinCol ? colIndex(letters) : colIndex(letters) + cols
    const row = pinRow ? Number(digits) : Number(digits) + rows
    return col < 0 || row < 1 ? '#REF!' : `${pinCol}${colName(col)}${pinRow}${row}`
  })
}

export const quoteName = (name: string) => (/^[A-Z_][\w.]*$/i.test(name) && !/^[A-Z]{1,3}\d+$/i.test(name) ? name : `'${name.replace(/'/g, "''")}'`)
const REFS = /"(?:[^"]|"")*"|('(?:[^']|'')+'!|[A-Z_][\w.]*!)?(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w(!])(?::(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w(]))?/gi

/** Keeps formulas pointing at the same cells when rows or columns are added (count > 0) or removed (count < 0) at `at`. */
export function moveRefs(source: string, home: string, target: string, axis: 'row' | 'col', at: number, count: number): string {
  if (!source.startsWith('=')) return source
  return source.replace(REFS, (whole, page: string | undefined, p1, c1, q1, r1, p2, c2, q2, r2, offset: number) => {
    if (c1 === undefined || /[\w.]/.test(source[offset - 1] ?? '')) return whole
    const on = page ? page.slice(0, -1).replace(/^'|'$/g, '').replace(/''/g, "'") : home
    if (on.toUpperCase() !== target.toUpperCase()) return whole
    const [a, b] = axis === 'row' ? [Number(r1) - 1, r2 === undefined ? null : Number(r2) - 1] : [colIndex(c1), c2 === undefined ? null : colIndex(c2)]
    const gone = (n: number) => count < 0 && n >= at && n < at - count
    const to = (n: number) => (n >= at ? Math.max(at, n + count) : n)
    if (gone(a) && (b === null || gone(b))) return '#REF!'
    const write = (p: string, c: string, q: string, r: string, n: number) => (axis === 'row' ? `${p}${c}${q}${n + 1}` : `${p}${colName(n)}${q}${r}`)
    const first = write(p1, c1, q1, r1, gone(a) ? at : to(a))
    return `${page ?? ''}${first}${b === null ? '' : `:${write(p2, c2, q2, r2, gone(b) ? at - 1 : to(b))}`}`
  })
}

export function renameRefs(source: string, from: string, to: string): string {
  if (!source.startsWith('=')) return source
  return source.replace(/"(?:[^"]|"")*"|('(?:[^']|'')+'|[A-Z_][\w.]*)!/gi, (whole, name: string | undefined) => (name && name.replace(/^'|'$/g, '').replace(/''/g, "'").toUpperCase() === from.toUpperCase() ? `${quoteName(to)}!` : whole))
}

export interface Format {
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  wrap?: boolean
  size?: number
  /** Which sides have a line: any of t, b, l, r. */
  border?: string
  align?: 'left' | 'center' | 'right'
  color?: string
  fill?: string
  number?: 'plain' | 'money' | 'percent' | 'date' | 'comma' | 'accounting' | 'time' | 'longdate' | 'science' | 'text'
  decimals?: number
}

export function display(value: Value | SheetError, format: Format = {}, raw = ''): string {
  if (value instanceof SheetError) return value.message
  if (value === null) return ''
  if (typeof value === 'boolean') return String(value).toUpperCase()
  if (typeof value === 'string') return value
  const places = (fallback: number) => ({ minimumFractionDigits: format.decimals ?? fallback, maximumFractionDigits: format.decimals ?? fallback })
  const kind = format.number ?? (toDate(raw) !== null || /^=\s*(TODAY|DATE|EDATE|EOMONTH|WORKDAY|DATEVALUE)\(/i.test(raw) ? 'date' : raw.startsWith('$') ? 'money' : /^-?[\d.]+%$/.test(raw) ? 'percent' : undefined)
  if (kind === 'date') return fromSerial(value).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'numeric', day: 'numeric', year: 'numeric' })
  if (kind === 'money') return value.toLocaleString(undefined, { style: 'currency', currency: 'USD', ...places(2) })
  if (kind === 'accounting') return value < 0 ? `($${Math.abs(value).toLocaleString(undefined, places(2))})` : value ? `$${value.toLocaleString(undefined, places(2))}` : '$ -'
  if (kind === 'longdate') return dateText(value, 'mmmm d, yyyy')
  if (kind === 'time') return dateText(value, 'h:mm AM/PM')
  if (kind === 'science') return value.toExponential(format.decimals ?? 2)
  if (kind === 'text') return raw.startsWith('=') ? String(value) : raw
  if (kind === 'comma') return value.toLocaleString(undefined, format.decimals === undefined ? { maximumFractionDigits: 2 } : places(0))
  if (kind === 'percent') return `${(value * 100).toLocaleString(undefined, format.decimals === undefined ? { maximumFractionDigits: 2 } : places(0))}%`
  if (format.decimals !== undefined) return value.toLocaleString(undefined, places(0))
  return Math.abs(value) >= 1e15 || (value && Math.abs(value) < 1e-7) ? value.toExponential(5) : String(Number(value.toPrecision(12)))
}
