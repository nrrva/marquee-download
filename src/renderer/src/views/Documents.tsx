import { useEffect, useRef, useState } from 'react'
import { FileText, FolderOpen, Plus, Trash2 } from 'lucide-react'
import type { DocumentInfo } from '@shared/types'
import { api } from '../api'
import { Button, Empty, FormModal, IconButton, Modal, Page, SearchBox } from '../components/ui'
import { date } from '../format'
import { fail, notify } from '../state/data'
import { TEMPLATES } from '../documents/templates'
import { DocumentEditor } from '../documents/Editor'

export default function DocumentsView() {
  const [docs, setDocs] = useState<DocumentInfo[] | null>(null)
  const [openId, setOpenId] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [deleting, setDeleting] = useState<DocumentInfo | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const refresh = () => api.getDocuments().then(setDocs, fail)
  useEffect(() => { void refresh() }, [])

  const [choosing, setChoosing] = useState(false)
  const create = (html = '') => api.createDocument('', html).then(setOpenId, fail)
  const importFile = async (file: File) => {
    const title = file.name.replace(/\.\w+$/, '')
    let html: string
    if (/\.docx$/i.test(file.name)) {
      const { default: mammoth } = await import('mammoth')
      const result = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }, { styleMap: ['u => u', 'strike => s', "p[style-name='Title'] => h1:fresh", "p[style-name='Subtitle'] => h3:fresh"] })
      html = result.value
      notify('Opened. Some advanced Word formatting may look different.')
    } else {
      const escape = document.createElement('div')
      html = (await file.text()).split(/\r?\n/).map((line) => { escape.textContent = line; return `<p>${escape.innerHTML}</p>` }).join('')
    }
    setOpenId(await api.createDocument(title, html))
  }

  if (openId !== null) return <DocumentEditor key={openId} id={openId} onClose={() => { setOpenId(null); void refresh() }} />
  if (!docs) return null
  const shown = docs.filter((d) => `${d.title} ${d.preview}`.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <Page title="Documents" actions={<>
      {docs.length > 0 && <SearchBox value={query} onChange={setQuery} placeholder="Search documents" className="w-60" />}
      <Button icon={FolderOpen} onClick={() => picker.current?.click()}>Open a Word file</Button>
      <Button tone="bulb" icon={Plus} onClick={() => setChoosing(true)}>New document</Button>
    </>}>
      <input ref={picker} type="file" hidden accept=".docx,.txt,.md" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) importFile(file).catch(() => fail(new Error('That file couldn’t be opened. It needs to be a .docx, not an older .doc.'))) }} />
      {!docs.length ? <Empty icon={FileText} title="Start writing">Letters, resumes, essays. Open a Word file or start fresh, then save as Word or PDF.</Empty> : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-5">
          {shown.map((d) => (
            <div key={d.id} className="group relative">
              <button type="button" onClick={() => setOpenId(d.id)} className="w-full text-left">
                <div className="mb-2 h-56 overflow-hidden rounded bg-[#f7f7f5] p-5 text-[8px] leading-relaxed text-[#333] ring-bulb group-hover:ring-2">
                  <div className="mb-1.5 text-[11px] font-bold">{d.title}</div>{d.preview}
                </div>
                <div className="truncate font-semibold">{d.title || 'Untitled document'}</div>
                <div className="text-xs text-dim">{date(d.updatedAt)}</div>
              </button>
              <IconButton icon={Trash2} label={`Delete ${d.title || 'document'}`} onClick={() => setDeleting(d)} className="absolute! right-0 bottom-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" />
            </div>
          ))}
        </div>
      )}
      {choosing && <Modal title="New document" onClose={() => setChoosing(false)} className="w-[720px]"><div className="flex flex-col gap-4 p-6"><h2 className="display text-lg">New document</h2><div className="grid grid-cols-3 gap-2">{TEMPLATES.map((t) => <button key={t.name} type="button" onClick={() => { setChoosing(false); void create(t.html) }} className="rounded-md bg-raised p-4 text-left hover:bg-[#2a2a32]"><div className="font-semibold">{t.name}</div><div className="text-dim">{t.about}</div></button>)}</div></div></Modal>}
      {deleting && <FormModal title="Delete this document?" action="Delete document" danger onClose={() => setDeleting(null)} onSubmit={() => { api.deleteDocument(deleting.id).then(refresh, fail); setDeleting(null) }}>
        <p className="text-dim">“{deleting.title || 'Untitled document'}” can’t be recovered. Copies you saved as Word or PDF aren’t affected.</p></FormModal>}
    </Page>
  )
}
