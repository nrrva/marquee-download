import { expect, it } from 'vitest'
import { emptySheet, shiftBook, type Book } from '../src/renderer/src/sheets/book'
import { fromRows } from '../src/renderer/src/sheets/files'
import { refreshPivots } from '../src/renderer/src/sheets/pivot'

const data = { ...fromRows([['Who', 'Date', 'Amount'], ['Bo', '1/5/2026', '$10'], ['Ann', '1/20/2026', '$5.50'], ['bo', '2/1/2026', '$4'], ['Ann', '2/2/2026', '=C3*2']]), name: 'Data' }
const make = (pivot: object): Book => ({ active: 0, sheets: [data, { ...emptySheet('P'), pivot: { from: 'Data', r1: 0, r2: 4, c1: 0, c2: 2, rows: [{ col: 0 }], across: null, values: [{ col: 2, how: 'sum' }], ...pivot } }] })
const v = (b: Book, k: string) => b.sheets[1].cells[k]?.v

it('totals by name, ignoring capitals, with formulas worked out', () => {
  const b = refreshPivots(make({}))
  expect([v(b, 'A2'), v(b, 'B2'), v(b, 'A3'), v(b, 'B3'), v(b, 'B4')]).toEqual(['Ann', '16.5', 'bo', '14', '30.5'])
})
it('groups dates by month across the top', () => {
  const b = refreshPivots(make({ across: { col: 1, dates: 'month' }, values: [{ col: 2, how: 'sum' }, { col: 0, how: 'count' }] }))
  expect([v(b, 'B1'), v(b, 'D1'), v(b, 'F1'), v(b, 'B3'), v(b, 'D3'), v(b, 'G5')]).toEqual(['Jan 2026', 'Feb 2026', 'All', '5.5', '11', '4'])
})
it('follows new rows, moved columns and changed numbers', () => {
  let b = refreshPivots(make({}))
  b = refreshPivots({ ...b, sheets: [{ ...b.sheets[0], cells: { ...b.sheets[0].cells, A6: { v: 'Cy' }, C6: { v: '100' } } }, b.sheets[1]] })
  expect([v(b, 'A4'), v(b, 'B5')]).toEqual(['Cy', '130.5'])
  b = refreshPivots(shiftBook(b, 'col', 0, 1))
  expect(v(b, 'B5')).toBe('130.5')
})
