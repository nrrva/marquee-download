import { useEffect, useState } from 'react'
import { Download, HardDriveUpload, RotateCcw, Smartphone, Trash2 } from 'lucide-react'
import type { BackupStatus, PhoneStatus, Settings, SpeechPack, StorageItem, StorageReport } from '@shared/types'
import { api } from '../api'
import { Button, FormModal, Progress } from '../components/ui'
import { count } from '../format'
import { fail, notify, updateSettings } from '../state/data'
import { Section } from './Settings'

const size = (n: number) => (n >= 1e12 ? `${(n / 1e12).toFixed(2)} TB` : n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : n > 0 ? `${Math.max(1, Math.round(n / 1e3))} KB` : 'Nothing yet')

export function Storage() {
  const [report, setReport] = useState<StorageReport | null>(null)
  const [clearing, setClearing] = useState<StorageItem | null>(null)
  const load = () => api.getStorage().then(setReport, fail)
  useEffect(() => { void load() }, [])
  if (!report) return <p className="text-dim">Measuring…</p>
  const { free, total, items, averageSong } = report
  const used = items.reduce((n, i) => n + i.bytes, 0)
  const most = Math.max(1, ...items.map((i) => i.bytes))
  const share = (n: number) => `${(n / total) * 100}%`
  return (
    <div className="flex max-w-3xl flex-col gap-7">
      <div className="flex flex-col gap-3">
        <p className="text-base"><b>{size(free)} free</b> of {size(total)}. Marquee is using {size(used)}.</p>
        <div className="flex h-4 gap-0.5 overflow-hidden rounded bg-raised" role="img" aria-label={`Marquee ${size(used)}, other files ${size(total - free - used)}, free ${size(free)}`}>
          <div className="min-w-1 bg-bulb" style={{ width: share(used) }} /><div className="bg-faint" style={{ width: share(Math.max(0, total - free - used)) }} />
        </div>
        <div className="flex gap-5 text-dim"><span className="flex items-center gap-2"><i className="size-2.5 rounded-sm bg-bulb" />Marquee</span><span className="flex items-center gap-2"><i className="size-2.5 rounded-sm bg-faint" />Everything else on this drive</span><span className="flex items-center gap-2"><i className="size-2.5 rounded-sm bg-raised" />Free</span></div>
        <p className="text-dim">Your songs average {(averageSong / 1e6).toFixed(1)} MB each, so there’s room for about {(Math.floor(free / averageSong / 1000) * 1000).toLocaleString()} more.</p>
      </div>
      <ul className="flex flex-col">
        {items.map((i) => (
          <li key={i.id} className="flex min-h-14 items-center gap-4 border-b border-line py-2">
            <div className="min-w-0 flex-1"><div className="font-semibold">{i.label}{i.count ? <span className="font-normal text-dim"> · {count(i.count, 'file')}</span> : null}</div><div className="truncate text-xs text-dim">{i.note}</div></div>
            <div className="h-2 w-36"><div className="h-full rounded-r bg-bulb" style={{ width: `${(i.bytes / most) * 100}%`, minWidth: i.bytes ? 2 : 0 }} /></div>
            <span className="w-24 text-right tabular-nums">{size(i.bytes)}</span>
            <div className="w-24">{i.clear && <Button icon={Trash2} onClick={() => setClearing(i)}>Clear</Button>}</div>
          </li>
        ))}
      </ul>
      {clearing && <FormModal title={`Clear ${clearing.label.toLowerCase()}?`} action="Clear" danger onClose={() => setClearing(null)} onSubmit={() => { api.clearStorage(clearing.id).then(load).then(() => notify(`Freed ${size(clearing.bytes)}`), fail); setClearing(null) }}><p className="leading-relaxed text-dim">{clearing.clear}</p></FormModal>}
    </div>
  )
}

export function Backup({ settings }: { settings: Settings }) {
  const [status, setStatus] = useState<BackupStatus | null>(null)
  const [restoring, setRestoring] = useState<BackupStatus['copies'][number] | null>(null)
  useEffect(() => { api.getBackup().then(setStatus, fail); return window.marquee.on('backup', setStatus) }, [settings.backupFolder])
  const choose = () => api.pickFolder().then(async (backupFolder) => { if (backupFolder) { await updateSettings({ backupFolder }); await api.backupNow() } }).catch(fail)
  const when = (at: number) => new Date(at).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  if (!settings.backupFolder) {
    return (
      <div className="flex max-w-xl flex-col items-start gap-3">
        <p className="leading-relaxed">Choose a USB drive, a second hard drive, or a folder that syncs online. Marquee copies your playlists, documents, notes, projects, budget and passwords there every day.</p>
        <Button tone="bulb" big icon={HardDriveUpload} onClick={choose}>Choose a backup folder</Button>
      </div>
    )
  }
  return (
    <div className="flex max-w-3xl flex-col">
      <Section title="Every day, by itself" note={status?.message ? <span className={status.error ? 'text-bad' : ''}>{status.message}</span> : status?.copies[0] ? `Last backup: ${when(status.copies[0].at)}` : 'Nothing is backed up yet.'}
        action={<Button tone="bulb" disabled={status?.running} onClick={() => api.backupNow().catch(fail)}>{status?.running ? 'Backing up…' : 'Back up now'}</Button>}>
        <div className="flex items-center gap-3 rounded-md bg-card py-1.5 pr-1.5 pl-3"><span className="min-w-0 flex-1 truncate selectable">{settings.backupFolder}</span><Button onClick={choose}>Change</Button><Button onClick={() => updateSettings({ backupFolder: null }).catch(fail)}>Turn off</Button></div>
        <label className="flex items-center gap-2.5"><input type="checkbox" className="size-4 accent-bulb" checked={settings.backupFiles} onChange={(e) => updateSettings({ backupFiles: e.target.checked }).catch(fail)} />Copy music, books, audiobooks and photos too</label>
      </Section>
      {!!status?.copies.length && <Section title="Go back to a backup" note="The newest 14 are kept.">
        <ul className="flex flex-col">{status.copies.map((c) => <li key={c.name} className="flex h-12 items-center gap-4 border-b border-line"><span className="flex-1">{when(c.at)}</span><span className="text-dim tabular-nums">{size(c.bytes)}</span><Button icon={RotateCcw} onClick={() => setRestoring(c)}>Restore</Button></li>)}</ul>
      </Section>}
      <Section title="Moving to a new PC" note="Install Marquee there, choose this same backup folder, and restore the newest backup. Email passwords have to be typed again, because Windows locks them to one PC."><></></Section>
      {restoring && <FormModal title="Restore this backup?" action="Restore and restart" danger onClose={() => setRestoring(null)} onSubmit={() => { setRestoring(null); api.restoreBackup(restoring.name).catch(fail) }}><p className="leading-relaxed text-dim">Playlists, documents, notes, projects and passwords go back to how they were on {when(restoring.at)}. Anything newer is replaced. Missing music, books and photos are copied back if the backup has them.</p></FormModal>}
    </div>
  )
}

export function Phone() {
  const [phone, setPhone] = useState<PhoneStatus | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.getPhone().then(setPhone, fail) }, [])
  if (!phone) return null
  const change = (work: Promise<PhoneStatus>) => { setBusy(true); work.then(setPhone, fail).finally(() => setBusy(false)) }
  if (!phone.on) {
    return (
      <div className="flex max-w-xl flex-col items-start gap-3">
        <p className="leading-relaxed">Play your music, movies and audiobooks on your phone, look through your photos, send files to this PC, and control what’s playing here. It works on your home Wi-Fi while Marquee is open, with nothing to install on the phone.</p>
        {phone.error && <p className="text-bad">{phone.error}</p>}
        <Button tone="bulb" big icon={Smartphone} disabled={busy} onClick={() => change(api.setPhone(true))}>Turn on phone access</Button>
        <p className="text-dim">Windows may ask about the network the first time. Choose Allow.</p>
      </div>
    )
  }
  return (
    <div className="flex max-w-3xl flex-wrap items-start gap-8">
      {phone.qr && <img src={phone.qr} alt="Code to scan with your phone’s camera" className="size-52 rounded-lg bg-white p-1" />}
      <div className="flex min-w-72 flex-1 flex-col gap-4">
        <ol className="flex list-decimal flex-col gap-2 pl-5 leading-relaxed"><li>Connect your phone to the same Wi-Fi as this PC.</li><li>Scan the code with the camera, or type <b className="selectable">{phone.url}</b> into the browser.</li><li>Type this PIN once.</li></ol>
        <p className="display text-4xl tracking-[0.2em] tabular-nums selectable" aria-label={`PIN ${phone.pin}`}>{phone.pin}</p>
        {phone.error && <p className="text-bad">{phone.error}</p>}
        <p className="text-dim">If the page doesn’t open, Windows is probably blocking it. In Windows Security, open Firewall, choose “Allow an app through firewall”, and tick both boxes for Marquee.</p>
        <div className="flex gap-2"><Button disabled={busy} onClick={() => change(api.setPhone(false))}>Turn off</Button>{phone.phones > 0 && <Button disabled={busy} onClick={() => change(api.forgetPhones())}>Sign out {count(phone.phones, 'phone')}</Button>}</div>
      </div>
    </div>
  )
}

export function Smart() {
  const [packs, setPacks] = useState<SpeechPack[]>([])
  useEffect(() => { api.getSpeechPacks().then(setPacks, fail); return window.marquee.on('speech-packs', setPacks) }, [])
  const USES: Record<SpeechPack['name'], string> = {
    voice: 'Reads books, documents and PDFs aloud. Works on any PC.', 'voice-plus': 'Sounds the most human. Needs a fast PC.',
    captions: 'Makes captions and transcripts from English speech.', 'captions-plus': 'Makes captions in English, Spanish, French, German and 21 more European languages.'
  }
  return (
    <div className="flex max-w-3xl flex-col">
      <p className="pb-4 text-dim">Each one downloads once and then works offline. What you say and read never leaves this PC.</p>
      <ul>{packs.map((p) => (
        <li key={p.name} className="flex min-h-18 items-center gap-4 border-b border-line py-3">
          <div className="min-w-0 flex-1"><div className="font-semibold">{p.label}</div><div className="text-dim">{USES[p.name]}</div>{p.progress !== null && <Progress value={p.progress} className="mt-2" />}</div>
          <span className="text-dim tabular-nums">{p.mb} MB</span>
          <div className="w-32">{p.progress !== null ? <span className="text-dim">Downloading…</span> : p.installed ? <Button icon={Trash2} onClick={() => api.removeSpeechPack(p.name).catch(fail)}>Remove</Button> : <Button icon={Download} onClick={() => api.installSpeechPack(p.name).then(() => notify(`${p.label} is ready`), fail)}>Download</Button>}</div>
        </li>
      ))}</ul>
    </div>
  )
}
