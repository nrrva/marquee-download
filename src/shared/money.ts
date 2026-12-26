export interface BankRow { date: string; payee: string; amount: number }

/** Reads the amounts banks write: $1,234.56, (12.00), 12.00-, 1.234,56 */
export function readAmount(text: string): number | null {
  let s = text.trim().replace(/[$€£\s]|USD|CR$/gi, '')
  if (!s) return null
  const minus = /^\(.*\)$|^-|-$|DR$/i.test(s)
  s = s.replace(/[()\-+]|DR$/gi, '')
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.')
  const n = Number(s.replace(/,/g, ''))
  return Number.isFinite(n) && /\d/.test(s) ? (minus ? -n : n) : null
}

/** yyyy-mm-dd from the ways banks write dates. `dayFirst` settles 03/04/2026. */
export function readDate(text: string, dayFirst = false): string | null {
  const s = text.trim()
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s)
  const other = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/.exec(s)
  let y = 0, m = 0, d = 0
  if (iso) [y, m, d] = [+iso[1], +iso[2], +iso[3]]
  else if (other) {
    ;[m, d, y] = [+other[1], +other[2], +other[3]]
    if (dayFirst || m > 12) [m, d] = [d, m]
    if (y < 100) y += 2000
  } else {
    const at = /[a-z]{3}/i.test(s) ? new Date(s) : null
    if (!at || Number.isNaN(+at)) return null
    ;[y, m, d] = [at.getFullYear(), at.getMonth() + 1, at.getDate()]
  }
  if (m < 1 || m > 12 || d < 1 || d > new Date(y, m, 0).getDate()) return null
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** Finds the date, payee and amount columns in any bank's CSV by what they're called and what's in them. */
export function readBankRows(rows: string[][]): BankRow[] {
  // Some banks put account details above the table.
  const top = rows.findIndex((r) => r.some((c) => /\bdate\b/i.test(c)) && r.some((c) => /amount|debit|credit|withdraw|deposit/i.test(c)))
  const head = top >= 0 ? rows[top] : []
  const body = rows.slice(top + 1).filter((r) => r.some((c) => c.trim()))
  const named = (...tests: RegExp[]) => { for (const test of tests) { const i = head.findIndex((c) => test.test(c.trim())); if (i >= 0) return i } return -1 }
  const width = Math.max(0, ...body.map((r) => r.length))
  const share = (i: number, test: (c: string) => boolean) => body.filter((r) => test(r[i] ?? '')).length / (body.length || 1)
  const columns = Array.from({ length: width }, (_, i) => i)
  let date = named(/^(transaction|trans\.?|posted|posting) date$/i, /date/i)
  if (date < 0) date = columns.find((i) => share(i, (c) => readDate(c) !== null) > 0.8) ?? -1
  let amount = named(/^amount/i, /amount/i)
  const debit = named(/debit|withdraw|money out|paid out/i)
  const credit = named(/^credit|deposit|money in|paid in/i)
  if (amount < 0 && debit < 0) amount = columns.find((i) => i !== date && share(i, (c) => readAmount(c) !== null) > 0.8) ?? -1
  let payee = named(/^(description|payee|merchant|name|details|narrative|memo)/i, /description|payee|merchant|details/i)
  if (payee < 0) payee = columns.filter((i) => i !== date && i !== amount).sort((a, b) => share(b, (c) => /[a-z]{3}/i.test(c)) - share(a, (c) => /[a-z]{3}/i.test(c)))[0] ?? -1
  if (date < 0 || payee < 0 || (amount < 0 && debit < 0)) return []
  const dayFirst = body.some((r) => Number(/^(\d{1,2})[-/.]/.exec((r[date] ?? '').trim())?.[1] ?? 0) > 12)
  const kind = named(/^(type|transaction type)$/i)
  const out = body.flatMap((r): BankRow[] => {
    const when = readDate(r[date] ?? '', dayFirst)
    let value = amount >= 0 ? readAmount(r[amount] ?? '') : null
    if (value === null && debit >= 0) {
      const [out, back] = [readAmount(r[debit] ?? ''), credit >= 0 ? readAmount(r[credit] ?? '') : null]
      value = out ? -Math.abs(out) : back !== null ? Math.abs(back) : null
    }
    if (when === null || value === null || !value) return []
    if (kind >= 0 && value > 0 && /^debit$/i.test((r[kind] ?? '').trim())) value = -value
    return [{ date: when, payee: (r[payee] ?? '').replace(/\s+/g, ' ').trim() || 'Unknown', amount: value }]
  })
  // Card statements often list purchases as plain positive numbers.
  const positive = out.filter((r) => r.amount > 0).length
  if (debit < 0 && kind < 0 && out.length > 4 && positive / out.length > 0.85 && !out.some((r) => r.amount > 0 && /payroll|salary|direct dep/i.test(r.payee))) out.forEach((r) => { r.amount = -r.amount })
  return out
}

/** "SQ *BLUE BOTTLE 0423 OAKLAND CA" and next month's version should match each other. */
export const payeeKey = (payee: string): string =>
  payee.toLowerCase().replace(/^(sq|tst|py|pp|paypal|sp|pos|debit|purchase|checkcard|visa|recurring)\b[\s*]*/g, '').replace(/[#*]?\w*\d[\w-]*/g, ' ').replace(/[^\p{L}&' ]+/gu, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 3).join(' ')

export const CATEGORIES: { name: string; income?: boolean; match: RegExp }[] = [
  { name: 'Income', income: true, match: /payroll|salary|direct dep|dir dep|paycheck|employer|interest paid/i },
  { name: 'Groceries', match: /grocer|kroger|safeway|aldi|trader joe|whole foods|publix|h-?e-?b\b|wegmans|costco|sam'?s club|food lion|meijer|hy-?vee|winco|lidl|supermarket/i },
  { name: 'Eating out', match: /restaurant|cafe|coffee|starbucks|dunkin|mcdonald|chipotle|taco|pizza|burger|wendy|chick-fil|subway|doordash|uber ?eats|grubhub|panera|sonic|kitchen|grill|bakery|diner/i },
  { name: 'Transport', match: /uber(?! ?eats)|lyft|shell|chevron|exxon|mobil\b|bp\b|gas\b|fuel|parking|transit|metro|toll|quiktrip|\bqt\b|speedway|autozone|o'?reilly|jiffy/i },
  { name: 'Subscriptions', match: /netflix|spotify|hulu|disney|hbo|max\.com|paramount|peacock|youtube|apple\.com|icloud|google (one|storage)|adobe|microsoft|patreon|audible|prime video|xbox|playstation|crunchyroll|openai|claude/i },
  { name: 'Housing', match: /rent\b|mortgage|apartment|property|hoa\b/i },
  { name: 'Bills', match: /electric|energy|water|utility|internet|comcast|xfinity|spectrum|verizon|at&t|t-mobile|insurance|geico|progressive|state farm|phone/i },
  { name: 'Shopping', match: /amazon|amzn|walmart|target|best buy|ebay|etsy|ikea|home depot|lowe'?s|nike|tj maxx|marshalls|macy|shein|temu/i },
  { name: 'Health', match: /pharmacy|cvs|walgreens|doctor|dental|medical|hospital|clinic|gym|fitness|vision/i },
  { name: 'Fun', match: /steam|nintendo|cinema|amc\b|regal|ticket|theat|bowling|concert|twitch/i },
  { name: 'Transfers', match: /transfer|zelle|venmo|cash app|payment thank you|autopay|credit card payment|online payment/i }
]

/** Payees charged about the same amount about once a month, at least three times. */
export function findRepeating(rows: { date: string; payee: string; amount: number }[]): { payee: string; amount: number; last: string }[] {
  const groups = new Map<string, typeof rows>()
  for (const r of rows) if (r.amount < 0) { const key = payeeKey(r.payee); if (key) groups.set(key, [...(groups.get(key) ?? []), r]) }
  return [...groups.values()].flatMap((list) => {
    if (list.length < 3) return []
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date))
    const gaps = sorted.slice(1).map((r, i) => (Date.parse(r.date) - Date.parse(sorted[i].date)) / 86_400_000)
    const typical = [...sorted.map((r) => -r.amount)].sort((a, b) => a - b)[sorted.length >> 1]
    const steady = sorted.filter((r) => Math.abs(-r.amount - typical) <= Math.max(1, typical * 0.12)).length / sorted.length
    const last = sorted.at(-1)!
    return gaps.every((g) => g >= 25 && g <= 36) && steady >= 0.75 ? [{ payee: last.payee, amount: -last.amount, last: last.date }] : []
  }).sort((a, b) => b.amount - a.amount)
}
