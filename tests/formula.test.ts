import { expect, it, vi } from 'vitest'
import { calculator, cellKey, colIndex, colName, display, serial, SheetError, shiftFormula } from '../src/renderer/src/sheets/formula'

const cells: Record<string, string> = {
  A1: '10', A2: '20', A3: '30', B1: 'apple', B2: 'pear', B3: 'Apple pie', C1: '$1,200.50', C2: '15%', D1: '2026-12-25', E1: '=E2', E2: '=E1', F1: '=1/0', G1: "'007"
}
const solve = (formula: string) => {
  const v = calculator((k) => (k === 'Z99' ? formula : cells[k]))('Z99')
  return v instanceof SheetError ? v.message : v
}
it.each<[string, unknown]>([
  ['=1+2*3^2', 19], ['=-2^2', 4], ['=(1+2)*3', 9], ['=10%', 0.1], ['=SUM(A1:A3)', 60], ['=sum(a1:a3, 5)', 65], ['=AVERAGE(A1:B3)', 20], ['=MAX(A1:A3)-MIN(A1:A3)', 20],
  ['=C1*C2', 180.075], ['=IF(A1>5,"big","small")', 'big'], ['=IF(FALSE,1/0,2)', 2], ['=IFERROR(F1,"oops")', 'oops'], ['=F1+1', '#DIV/0!'], ['=E1', '#LOOP!'], ['=NOPE(1)', '#NAME?'], ['=1+', '#ERROR!'],
  ['=COUNTIF(B1:B3,"apple*")', 2], ['=SUMIF(A1:A3,">10")', 50], ['=SUMIF(B1:B3,"pear",A1:A3)', 20], ['=COUNTIFS(A1:A3,">5",B1:B3,"pear")', 1], ['=VLOOKUP(20,A1:B3,2,FALSE)', 'pear'], ['=VLOOKUP(25,A1:B3,2)', 'pear'],
  ['=XLOOKUP("PEAR",B1:B3,A1:A3)', 20], ['=INDEX(A1:B3,3,2)', 'Apple pie'], ['=MATCH(30,A1:A3,0)', 3], ['="a"&A1&"b"', 'a10b'], ['=ROUND(1.005,2)', 1.01], ['=ROUND(-2.5,0)', -3], ['=LEFT("hello",2)&RIGHT("hello",1)', 'heo'],
  ['=YEAR(D1)*100+MONTH(D1)', 202612], ['=D1-DATE(2026,12,1)', 24], ['=ROUND(PMT(0.06/12,360,-200000),2)', 1199.1], ['=G1', '007'], ['=B9', 0], ['=AND(A1=10,NOT(A2=10))', true], ['=MEDIAN(A1:A3)', 20], ['=1<>2', true]
])('%s', (formula, expected) => (typeof expected === 'number' ? expect(solve(formula)).toBeCloseTo(expected, 6) : expect(solve(formula)).toBe(expected)))

it('names columns', () => {
  expect([0, 25, 26, 701, 702].map(colName)).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA'])
  expect(colIndex('AAA')).toBe(702)
  expect(cellKey(4, 27)).toBe('AB5')
})
it('shifts references like Excel', () => {
  expect(shiftFormula('=A1+$B$2*C$3+"A1"+LOG10(D4)', 1, 1)).toBe('=B2+$B$2*D$3+"A1"+LOG10(E5)')
  expect(shiftFormula('=A1', -1, 0)).toBe('=#REF!')
})
it('shows values', () => {
  expect(display(1234.5, { number: 'money' })).toBe('$1,234.50')
  expect(display(0.1 + 0.2)).toBe('0.3')
  expect(display(0.155, {}, '15.5%')).toBe('15.5%')
  expect(display(serial(2026, 12, 25), {}, '2026-12-25')).toBe('12/25/2026')
})
it('moves repeating tasks to the next date', async () => {
  vi.doMock('electron', () => ({ Notification: class {}, BrowserWindow: { getAllWindows: () => [] } }))
  const { nextDue } = await import('../src/main/tasks')
  expect(nextDue('2026-12-20', 'week', '2026-12-26')).toBe('2026-12-27')
  expect(nextDue('2027-01-31', 'month', '2027-01-31')).toBe('2027-02-28')
  expect(nextDue('2026-01-31', 'month', '2026-04-30')).toBe('2026-05-31')
  expect(nextDue('2024-02-29', 'year', '2026-12-26')).toBe('2027-02-28')
})

it.each<[string, unknown]>([
  ['=SUMPRODUCT(A1:A3,A1:A3)', 1400], ['=LARGE(A1:A3,2)', 20], ['=RANK(20,A1:A3)', 2], ['=PERCENTILE(A1:A3,0.25)', 15], ['=HLOOKUP("apple",B1:B3,2,FALSE)', 'pear'], ['=MATCH(25,A1:A3)', 2], ['=TEXT(1234.5,"$#,##0.00")', '$1,234.50'],
  ['=TEXT(D1,"mmmm d, yyyy")', 'December 25, 2026'], ['=TEXT(TIME(14,5,0),"h:mm AM/PM")', '2:05 PM'], ['=TEXT(0.256,"0.0%")', '25.6%'], ['=EDATE(DATE(2026,1,31),1)-DATE(2026,2,28)', 0], ['=EOMONTH(D1,0)-D1', 6], ['=NETWORKDAYS(DATE(2026,12,21),D1)', 5],
  ['=WORKDAY(D1,1)-D1', 3], ['=DATEDIF(DATE(2000,6,15),D1,"Y")', 26], ['=ROUND(IRR(A9:A9),2)', '#NUM!'], ['=ROUND(RATE(360,-1199.1,200000)*12,4)', 0.06], ['=ROUND(IPMT(0.005,1,360,200000),2)', -1000], ['=ROUND(PPMT(0.005,1,360,200000),2)', -199.1],
  ['=IFNA(VLOOKUP(5,A1:B3,2,FALSE),"none")', 'none'], ['=ISERROR(1/0)', true], ['=CHOOSE(2,"a","b")', 'b'], ['=SWITCH(A1,5,"x",10,"y","z")', 'y'], ['=CEILING(A1/3,0.5)', 3.5], ['=COUNTUNIQUE(B1:B3)', 3], ['=SUBTOTAL(9,A1:A3)', 60]
])('%s', (formula, expected) => (typeof expected === 'number' ? expect(solve(formula)).toBeCloseTo(expected, 6) : expect(solve(formula)).toBe(expected)))

it('adds up across sheets, and follows added, removed and renamed ones', async () => {
  const { shiftBook, renameSheet, removeSheet, series, painter } = await import('../src/renderer/src/sheets/book')
  const { moveRefs } = await import('../src/renderer/src/sheets/formula')
  type Book = import('../src/renderer/src/sheets/book').Book
  const book: Book = { active: 0, sheets: [{ name: 'Costs', widths: {}, cells: { A1: { v: '5' }, A2: { v: '7' }, A3: { v: '=SUM(A1:A2)' } }, merges: [{ r1: 1, r2: 1, c1: 0, c2: 2 }] }, { name: 'My year', widths: {}, cells: { A1: { v: "=Costs!A3*2+COUNT('Costs'!A1:A2)" }, B1: { v: '=A1' } } }] }
  const at = (b: Book, key: string) => calculator((k) => { const cut = k.lastIndexOf('!'); const s = b.sheets.find((x) => x.name.toUpperCase() === k.slice(0, cut)); if (!s) throw new SheetError('#REF!'); return s.cells[k.slice(cut + 1) ]?.v })(key)
  expect(at(book, 'MY YEAR!B1')).toBe(26)
  const more = shiftBook(book, 'row', 1, 2)
  expect(more.sheets[0].cells).toMatchObject({ A1: { v: '5' }, A4: { v: '7' }, A5: { v: '=SUM(A1:A4)' } })
  expect(more.sheets[1].cells.A1.v).toBe("=Costs!A5*2+COUNT('Costs'!A1:A4)")
  expect(more.sheets[0].merges![0].r1).toBe(3)
  expect(at(shiftBook(book, 'row', 1, -1), 'MY YEAR!B1')).toBe(11)
  const renamed = renameSheet(book, 0, 'Q1 costs')
  expect(renamed.sheets[1].cells.A1.v).toBe("='Q1 costs'!A3*2+COUNT('Q1 costs'!A1:A2)")
  expect(at(renamed, 'MY YEAR!B1')).toBe(26)
  expect((at(removeSheet(renamed, 0), 'MY YEAR!B1') as Error)?.message).toMatch(/^#/)
  expect(moveRefs('=A1:A5+B2', 'S', 'S', 'row', 0, -2)).toBe('=A1:A3+#REF!')
  expect(shiftFormula("='Q1'!A1+Q1!B2", 1, 0)).toBe("='Q1'!A2+Q1!B3")
  const run = (from: string[], n = 3) => { const f = series(from); return f && Array.from({ length: n }, (_, i) => f(from.length + i)) }
  expect([run(['1', '3']), run(['Jan']), run(['Week 9']), run(['2026-12-31']), run(['1/31/2026', '2/28/2026'], 1), run(['5']), run(['hello'])]).toEqual([['5', '7', '9'], ['Feb', 'Mar', 'Apr'], ['Week 10', 'Week 11', 'Week 12'], ['2027-01-01', '2027-01-02', '2027-01-03'], ['3/28/2026'], null, null])
  const paint = painter([{ id: '1', kind: 'greater', a: '6', b: '', color: '#ff0000', r1: 0, r2: 2, c1: 0, c2: 0 }], calculator((k) => book.sheets[0].cells[k]?.v))
  expect([paint(0, 0), paint(1, 0), paint(0, 1)]).toEqual([null, { fill: '#ff0000' }, null])
})
