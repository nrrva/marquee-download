import { expect, it } from 'vitest'
import { findRepeating, payeeKey, readAmount, readBankRows, readDate } from '../src/shared/money'
import { isRight, readCards, schedule } from '../src/shared/study'

const fresh = { interval: 0, ease: 2.5, reps: 0, lapses: 0 }
it('brings cards back later each time', () => {
  const now = Date.parse('2026-12-26T10:00:00')
  const one = schedule(fresh, 'good', now)
  expect(one.interval).toBe(1)
  const two = schedule(one, 'good', now)
  const three = schedule(two, 'good', now)
  expect(two.interval).toBeGreaterThan(1)
  expect(three.interval).toBeGreaterThan(two.interval)
  expect(schedule(three, 'again', now)).toMatchObject({ interval: 0, reps: 0, lapses: 1, dueAt: now + 60_000 })
  expect(schedule(fresh, 'hard', now)).toMatchObject({ reps: 0, dueAt: now + 600_000 })
})
it('reads pasted cards and marks answers', () => {
  expect(readCards('hola\thello\ngracias\tthank you, thanks')).toEqual([{ front: 'hola', back: 'hello' }, { front: 'gracias', back: 'thank you, thanks' }])
  expect(readCards('ATP - energy molecule\nDNA - carries genes')[1]).toEqual({ front: 'DNA', back: 'carries genes' })
  expect(isRight('the mitochondira', 'Mitochondria')).toBe(true)
  expect(isRight('cafe', 'Café')).toBe(true)
  expect(isRight('cat', 'car')).toBe(false)
  expect(isRight('thanks', 'thank you; thanks')).toBe(true)
  expect(isRight('', 'x')).toBe(false)
})
it('reads bank files', () => {
  expect(['$1,234.56', '(12.00)', '12.00-', '1.234,56', '-5', 'x', ''].map(readAmount)).toEqual([1234.56, -12, -12, 1234.56, -5, null, null])
  expect([readDate('12/03/2026'), readDate('25/12/2026'), readDate('2026-02-30'), readDate('Dec 5, 2026')]).toEqual(['2026-12-03', '2026-12-25', null, '2026-12-05'])
  expect(readBankRows([['Account', '123'], [], ['Posting Date', 'Description', 'Amount', 'Balance'], ['12/01/2026', 'KROGER #123', '-45.10', '900'], ['12/02/2026', 'PAYROLL', '1500.00', '2400']]))
    .toEqual([{ date: '2026-12-01', payee: 'KROGER #123', amount: -45.1 }, { date: '2026-12-02', payee: 'PAYROLL', amount: 1500 }])
  expect(readBankRows([['Date', 'Details', 'Debit', 'Credit'], ['2026-12-01', 'Shop', '10.00', ''], ['2026-12-02', 'Refund', '', '4.00']]).map((r) => r.amount)).toEqual([-10, 4])
  expect(readBankRows([['Trans. Date', 'Description', 'Amount'], ...Array.from({ length: 6 }, (_, i) => [`12/0${i + 1}/2026`, 'Store', '5.00'])])[0].amount).toBe(-5)
  expect(payeeKey('SQ *BLUE BOTTLE 0423 OAKLAND CA')).toBe(payeeKey('SQ *BLUE BOTTLE 9911 OAKLAND CA'))
  const rows = ['2026-09-05', '2026-10-05', '2026-11-05'].flatMap((date) => [{ date, payee: 'NETFLIX.COM', amount: -15.49 }, { date, payee: `KROGER ${date}`, amount: -Number(date.slice(5, 7)) * 9 + (date.includes('-10-') ? 60 : 0) }])
  expect(findRepeating(rows)).toEqual([{ payee: 'NETFLIX.COM', amount: 15.49, last: '2026-11-05' }])
})
