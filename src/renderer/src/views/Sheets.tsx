import { useEffect, useRef, useState } from 'react'
import { FolderOpen, Plus, Table2, Trash2 } from 'lucide-react'
import type { SheetInfo } from '@shared/types'
import { api } from '../api'
import { Button, Empty, FormModal, IconButton, Page } from '../components/ui'
import { date } from '../format'
import { fail } from '../state/data'
import { SheetEditor } from '../sheets/Editor'
import { emptySheet, type Book, type Sheet } from '../sheets/book'
import { fromRows, fromXlsx, parseCsv } from '../sheets/files'

const budget = (): Sheet => {
  const rows = [
    ['Monthly budget'], [], ['Money in', 'Planned', 'Actual', 'Difference'], ['Paycheck', '0', '0', '=C4-B4'], ['Other', '0', '0', '=C5-B5'], ['Total in', '=SUM(B4:B5)', '=SUM(C4:C5)', '=C6-B6'], [],
    ['Money out', 'Planned', 'Actual', 'Difference'], ...['Rent', 'Food', 'Gas', 'Phone', 'Insurance', 'Fun', 'Savings'].map((n, i) => [n, '0', '0', `=B${9 + i}-C${9 + i}`]),
    ['Total out', '=SUM(B9:B15)', '=SUM(C9:C15)', '=B16-C16'], [], ['Left over', '=B6-B16', '=C6-C16']
  ]
  const sheet = fromRows(rows)
  for (const [key, cell] of Object.entries(sheet.cells)) {
    const row = Number(key.slice(1))
    if ([1, 3, 6, 8, 16, 18].includes(row)) cell.f = { bold: true }
    if ([3, 8].includes(row)) cell.f = { bold: true, fill: '#2a2a32' }
    if (key[0] !== 'A' && ![1, 3, 8].includes(row)) cell.f = { ...cell.f, number: 'money' }
  }
  sheet.widths = { 0: 170, 1: 120, 2: 120, 3: 120 }
  return sheet
}

export default function SheetsView() {
  const [sheets, setSheets] = useState<SheetInfo[] | null>(null)
  const [openId, setOpenId] = useState<number | null>(null)
  const [deleting, setDeleting] = useState<SheetInfo | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const refresh = () => api.getSheets().then(setSheets, fail)
  useEffect(() => { void refresh() }, [])
  const create = (title: string, sheet: Sheet | Book) => api.createSheet(title, JSON.stringify('sheets' in sheet ? sheet : { sheets: [sheet], active: 0 })).then(setOpenId, fail)

  const importFile = async (file: File) => {
    const title = file.name.replace(/\.\w+$/, '')
    if (/\.csv$/i.test(file.name)) return create(title, fromRows(parseCsv(await file.text())))
    return create(title, await fromXlsx(await file.arrayBuffer()))
  }
  if (openId !== null) return <SheetEditor key={openId} id={openId} onClose={() => { setOpenId(null); void refresh() }} />
  if (!sheets) return null
  return (
    <Page title="Spreadsheets" actions={<>
      <Button icon={FolderOpen} onClick={() => picker.current?.click()}>Open an Excel file</Button>
      <Button onClick={() => create('Monthly budget', budget())}>New budget</Button>
      <Button tone="bulb" icon={Plus} onClick={() => create('', emptySheet())}>New spreadsheet</Button>
    </>}>
      <input ref={picker} type="file" hidden accept=".xlsx,.csv" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importFile(f).catch(() => fail(new Error('That file couldn’t be opened. It needs to be .xlsx or .csv.'))) }} />
      {!sheets.length ? <Empty icon={Table2} title="Add things up">Formulas work the way they do in Excel. Start with a blank sheet or the budget, or open an Excel file.</Empty> : (
        <ul className="max-w-3xl">
          {sheets.map((s) => (
            <li key={s.id} className="flex items-center rounded-md hover:bg-card">
              <button type="button" onClick={() => setOpenId(s.id)} className="flex min-w-0 flex-1 items-center gap-4 p-3 text-left"><Table2 size={18} className="text-bulb" /><span className="flex-1 truncate font-semibold">{s.title || 'Untitled spreadsheet'}</span><span className="text-dim">{date(s.updatedAt)}</span></button>
              <IconButton icon={Trash2} label={`Delete ${s.title || 'spreadsheet'}`} onClick={() => setDeleting(s)} />
            </li>
          ))}
        </ul>
      )}
      {deleting && <FormModal title="Delete this spreadsheet?" action="Delete spreadsheet" danger onClose={() => setDeleting(null)} onSubmit={() => { api.deleteSheet(deleting.id).then(refresh, fail); setDeleting(null) }}><p className="text-dim">“{deleting.title || 'Untitled spreadsheet'}” can’t be recovered.</p></FormModal>}
    </Page>
  )
}
