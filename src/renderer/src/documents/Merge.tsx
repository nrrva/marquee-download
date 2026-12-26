import { useEffect, useState } from 'react'
import type { Editor, JSONContent } from '@tiptap/react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import type { MailAccount, SheetInfo } from '@shared/types'
import { api } from '../api'
import { Button, FormModal, IconButton, Modal, Progress, TextInput } from '../components/ui'
import { count } from '../format'
import { fail, notify } from '../state/data'
import { toBook } from '../sheets/book'
import { fromXlsx, parseCsv, readRows } from '../sheets/files'
import { download, printable, type Setup } from './page'
import { toDocx } from './toDocx'

type Row = Record<string, string>
interface List { name: string; fields: string[]; rows: Row[] }
const select = 'h-9 rounded bg-raised px-2 outline-none focus-visible:outline-2 focus-visible:outline-bulb'
const escape = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')
const HOLE = /«([^«»]+)»/g

export const fillText = (text: string, row: Row) => text.replace(HOLE, (hole, name: string) => row[name.trim()] ?? hole)
const fillHtml = (html: string, row: Row) => html.replace(HOLE, (hole, name: string) => { const box = document.createElement('i'); box.innerHTML = name; const value = row[box.textContent!.trim()]; return value === undefined ? hole : escape(value) })
const fillJson = (node: JSONContent, row: Row): JSONContent => ({ ...node, ...(node.text ? { text: fillText(node.text, row) || '\u200b' } : {}), ...(node.content ? { content: node.content.map((n) => fillJson(n, row)) } : {}) })

/** The first row names the fields. */
export function toList(name: string, rows: string[][]): List {
  const top = rows.findIndex((r) => r.some((c) => c.trim()))
  const heads = (rows[top] ?? []).map((c) => c.trim())
  const fields = [...new Set(heads.filter(Boolean))]
  return { name, fields, rows: rows.slice(top + 1).filter((r) => r.some((c) => c.trim())).map((r) => Object.fromEntries(fields.map((f) => [f, (r[heads.indexOf(f)] ?? '').trim()]))) }
}

export function MergePanel({ editor, name, setup, onClose }: { editor: Editor; name: string; setup: Setup; onClose: () => void }) {
  const [list, setList] = useState<List | null>(null)
  const [sheets, setSheets] = useState<SheetInfo[]>([])
  const [accounts, setAccounts] = useState<MailAccount[]>([])
  const [preview, setPreview] = useState<number | null>(null)
  const [mailing, setMailing] = useState<{ account: number; field: string; subject: string } | null>(null)
  const [busy, setBusy] = useState<{ done: number; all: number; what: string } | null>(null)
  useEffect(() => { api.getSheets().then(setSheets, fail); api.getMailAccounts().then(setAccounts, fail) }, [])

  const openFile = async () => {
    const [file] = await api.pickFiles('Open your list', ['xlsx', 'csv'], false)
    if (!file) return
    const rows = /\.csv$/i.test(file.name) ? parseCsv(new TextDecoder().decode(file.data)) : readRows(await fromXlsx(file.data.slice().buffer as ArrayBuffer))
    take(toList(file.name, rows))
  }
  const openSheet = async (id: number) => {
    const saved = await api.getSheet(id)
    if (saved) take(toList(saved.title || 'Untitled spreadsheet', readRows(toBook(JSON.parse(saved.content || '{}')))))
  }
  const take = (next: List) => (next.fields.length && next.rows.length ? setList(next) : fail(new Error('That list needs a first row of headings, like Name and City, and at least one row under it.')))

  const used = () => [...new Set([...editor.getText().matchAll(HOLE)].map((m) => m[1].trim()))]
  const ready = () => {
    const missing = used().filter((f) => !list!.fields.includes(f))
    if (!used().length) fail(new Error('Click a heading above to put it in your letter first.'))
    else if (missing.length) fail(new Error(`Your list has no column called ${missing.join(' or ')}.`))
    return used().length > 0 && !missing.length
  }
  const page = (row: Row) => printable(name, fillHtml(editor.getHTML(), row), setup)
  const together = () => printable(name, list!.rows.map((r) => fillHtml(editor.getHTML(), r)).join('<div data-page-break></div>'), setup)
  const label = (row: Row, n: number) => `${name} ${String(n + 1).padStart(String(list!.rows.length).length, '0')} ${row[list!.fields[0]] ?? ''}`.trim().replace(/[<>:"/\\|?*]/g, '')
  const each = async (what: string, act: (row: Row, n: number) => Promise<void>) => {
    try { for (const [n, row] of list!.rows.entries()) { setBusy({ done: n, all: list!.rows.length, what }); await act(row, n) } } finally { setBusy(null) }
  }
  const word = async () => {
    const content = list!.rows.flatMap((row, i) => [...(i ? [{ type: 'pageBreak' }] : []), ...(fillJson(editor.getJSON(), row).content ?? [])])
    download(await toDocx(name, { type: 'doc', content }, setup), `${name}.docx`)
  }
  const separate = async () => {
    const files: { name: string; data: Uint8Array }[] = []
    await each('Making PDFs', async (row, n) => { files.push({ name: `${label(row, n)}.pdf`, data: await api.makePdf(page(row)) }) })
    const folder = await api.saveFilesAs(files)
    if (folder) notify(`Saved ${count(files.length, 'PDF')}`)
  }
  const send = async ({ account, field, subject }: NonNullable<typeof mailing>) => {
    let sent = 0
    const skipped: string[] = []
    await each('Sending', async (row) => {
      if (!/^\S+@\S+\.\S+$/.test(row[field] ?? '')) { skipped.push(row[list!.fields[0]] || 'a row'); return }
      const html = fillHtml(editor.getHTML(), row)
      try { await api.sendMail(account, { to: row[field], cc: '', bcc: '', subject: fillText(subject, row), html, text: fillText(editor.getText(), row), inReplyTo: null, references: [], attachments: [] }); sent++ }
      catch (error) { throw new Error(`${count(sent, 'email')} went out, then sending to ${row[field]} failed. ${(error as Error).message}`) }
    })
    notify(`Sent ${count(sent, 'email')}.${skipped.length ? ` No email address for ${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? ' and others' : ''}.` : ''}`)
  }

  return (
    <aside className="flex w-72 shrink-0 flex-col gap-3 overflow-y-auto border-l border-line p-4">
      <div className="flex items-center"><h3 className="flex-1 font-bold">Mail merge</h3><IconButton icon={X} label="Close mail merge" size={16} onClick={onClose} /></div>
      {!list ? <>
        <p className="text-dim">Write one letter and fill it in for everyone on a list. The list is a spreadsheet with headings in the first row, like Name and City.</p>
        <Button onClick={() => void openFile().catch(fail)}>Open an Excel or CSV file</Button>
        {sheets.length > 0 && <select aria-label="Use one of my spreadsheets" className={select} value="" onChange={(e) => void openSheet(Number(e.target.value)).catch(fail)}><option value="" disabled>Use one of my spreadsheets</option>{sheets.map((s) => <option key={s.id} value={s.id}>{s.title || 'Untitled spreadsheet'}</option>)}</select>}
      </> : <>
        <div><div className="truncate font-semibold">{list.name}</div><button type="button" className="text-dim underline hover:text-text" onClick={() => setList(null)}>Use a different list</button></div>
        <p className="text-dim">Click where a detail goes in the letter, then click its heading here.</p>
        <div className="flex flex-wrap gap-1.5">{list.fields.map((f) => <button key={f} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => editor.chain().focus().insertContent({ type: 'text', text: `«${f}»` }).run()} className="max-w-full truncate rounded bg-raised px-2 py-1 hover:bg-hover">{f}</button>)}</div>
        <Button onClick={() => ready() && setPreview(0)}>Preview</Button>
        <h3 className="pt-3 font-bold">{count(list.rows.length, 'letter')}</h3>
        <Button onClick={() => { if (ready()) api.printDocument(together()).catch(fail) }}>Print them all</Button>
        <Button onClick={() => { if (ready()) api.savePdf(name, together()).then((f) => f && notify(`Saved ${f}`), fail) }}>Save as one PDF</Button>
        <Button onClick={() => ready() && void separate().catch(fail)}>Save a PDF for each</Button>
        <Button onClick={() => ready() && void word().catch(fail)}>Save as Word</Button>
        {accounts.length ? <Button onClick={() => ready() && setMailing({ account: accounts[0].id, field: list.fields.find((f) => /e-?mail/i.test(f)) ?? list.fields[0], subject: name })}>Email each person</Button> : <p className="text-dim">Add your email account on the Email page and you can email these too.</p>}
        {busy && <div className="flex flex-col gap-1.5"><span className="text-dim">{busy.what}, {busy.done + 1} of {busy.all}</span><Progress value={busy.done / busy.all} /></div>}
      </>}
      {preview !== null && list && (
        <Modal title="Preview" onClose={() => setPreview(null)} className="w-[760px]">
          <div className="flex items-center gap-2 px-5 py-3"><span className="flex-1 truncate font-semibold">{list.rows[preview][list.fields[0]]}</span><span className="text-dim tabular-nums">{preview + 1} of {list.rows.length}</span><IconButton icon={ChevronLeft} label="Previous letter" disabled={!preview} onClick={() => setPreview(preview - 1)} /><IconButton icon={ChevronRight} label="Next letter" disabled={preview === list.rows.length - 1} onClick={() => setPreview(preview + 1)} /></div>
          <iframe title="Letter" sandbox="" srcDoc={page(list.rows[preview]).replace('</style>', `body{padding:${setup.margin * 0.7}in;zoom:.85}</style>`)} className="h-[62vh] w-full bg-white" />
        </Modal>
      )}
      {mailing && list && (
        <FormModal title="Email each person" action={`Send ${count(list.rows.length, 'email')}`} onClose={() => setMailing(null)} onSubmit={() => { const how = mailing; setMailing(null); void send(how).catch(fail) }}>
          <label className="flex flex-col gap-1.5">From<select className={select} value={mailing.account} onChange={(e) => setMailing({ ...mailing, account: Number(e.target.value) })}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.email}</option>)}</select></label>
          <label className="flex flex-col gap-1.5">Column with their email address<select className={select} value={mailing.field} onChange={(e) => setMailing({ ...mailing, field: e.target.value })}>{list.fields.map((f) => <option key={f}>{f}</option>)}</select></label>
          <label className="flex flex-col gap-1.5">Subject<TextInput value={mailing.subject} onChange={(e) => setMailing({ ...mailing, subject: e.target.value })} /></label>
          <p className="text-dim">Each person gets their own email. You can use headings like «{list.fields[0]}» in the subject.</p>
        </FormModal>
      )}
    </aside>
  )
}
