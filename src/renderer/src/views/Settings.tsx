import { useEffect, useState, type ReactNode } from 'react'
import { FolderPlus, RefreshCw, X } from 'lucide-react'
import type { HelperStatus, ScanScope, Settings } from '@shared/types'
import { api } from '../api'
import { Button, IconButton, Page, Progress, Tabs, TextInput } from '../components/ui'
import { fail, notify, updateSettings, useData } from '../state/data'
import { go, type SettingsTab } from '../state/nav'
import { Backup, Phone, Smart, Storage } from './SettingsMore'

type FolderList = 'extraMusicFolders' | 'movieFolders' | 'tvFolders' | 'audiobookFolders' | 'readingFolders' | 'photoFolders'

const TABS: { value: SettingsTab; label: string }[] = [{ value: 'general', label: 'General' }, { value: 'storage', label: 'Storage' }, { value: 'backup', label: 'Backup' }, { value: 'phone', label: 'Phone' }, { value: 'smart', label: 'Voices and captions' }]

export function SettingsView({ tab }: { tab: SettingsTab }) {
  const settings = useData((s) => s.settings)
  if (!settings) return null
  return (
    <Page title="Settings" actions={<Tabs value={tab} options={TABS} onChange={(t) => go({ name: 'settings', tab: t })} />}>
      {tab === 'storage' ? <Storage /> : tab === 'backup' ? <Backup settings={settings} /> : tab === 'phone' ? <Phone /> : tab === 'smart' ? <Smart /> : <General />}
    </Page>
  )
}

function General() {
  const { settings, scans } = useData()
  if (!settings) return null
  const rescan = (scope: ScanScope) => (
    <Button icon={RefreshCw} disabled={scans[scope]?.running} onClick={() => api.scan(scope).catch(fail)}>{scans[scope]?.running ? 'Scanning…' : 'Scan now'}</Button>
  )
  return (
      <div className="flex max-w-3xl flex-col">
        <Updates settings={settings} />
        <Section title="Music" note={scans.music && !scans.music.running ? scans.music.message : 'Downloads are saved in the first folder.'} action={rescan('music')}>
          <FolderPath path={settings.musicFolder} onChange={(musicFolder) => updateSettings({ musicFolder })} />
          <Folders settings={settings} name="extraMusicFolders" add="Add another music folder" />
          <label className="flex items-center gap-3 pt-2">Save downloads as
            <select value={settings.audioFormat} onChange={(e) => updateSettings({ audioFormat: e.target.value as Settings['audioFormat'] }).catch(fail)} className="h-9 rounded-md bg-card px-3 outline-none focus-visible:outline-2 focus-visible:outline-bulb">
              <option value="m4a">M4A (best quality)</option><option value="mp3">MP3 (plays on anything)</option>
            </select>
          </label>
        </Section>
        <Section title="Movies" action={rescan('video')} note={scans.video && !scans.video.running ? scans.video.message : 'Name files like “Arrival (2016).mkv” for the best match.'}><Folders settings={settings} name="movieFolders" add="Add movies folder" /></Section>
        <Section title="TV shows" note="Names with S01E02 or a Season folder are sorted into seasons."><Folders settings={settings} name="tvFolders" add="Add TV folder" /></Section>
        <Section title="Audiobooks" action={rescan('books')} note="Each folder of audio files is one book. Every M4B is its own book."><Folders settings={settings} name="audiobookFolders" add="Add audiobooks folder" /></Section>
        <Section title="Reading" action={rescan('reads')} note="EPUB books, PDFs and CBZ comics. Books with copy protection, such as Kindle downloads, won’t open. Free books you find are saved in the first folder."><FolderPath path={settings.bookFolder} onChange={(bookFolder) => updateSettings({ bookFolder })} /><Folders settings={settings} name="readingFolders" add="Add reading folder" /></Section>
        <Section title="Photos" action={rescan('photos')} note="Your photos stay where they are. iPhone HEIC files aren’t supported yet."><Folders settings={settings} name="photoFolders" add="Add photos folder" /></Section>
        <TmdbKey saved={settings.tmdbKey} />
        <Helpers />
      </div>
  )
}

function Updates({ settings }: { settings: Settings }) {
  const update = useData((s) => s.update)
  if (!update) return null
  const { state } = update
  const text =
    state === 'checking' ? 'Checking for a new version…'
    : state === 'downloading' ? `Downloading ${update.next}: ${Math.round(update.progress * 100)}%`
    : state === 'ready' ? `Marquee ${update.next} is ready. It installs when you close the app.`
    : state === 'error' ? update.error
    : state === 'unsupported' ? 'This copy can’t update itself. Install Marquee with its setup file.'
    : update.needsKey ? 'The place updates come from is private. Paste a key once, and new versions arrive by themselves.'
    : state === 'current' ? 'You have the newest version.' : null
  return (
    <Section title={`Marquee ${update.version}`} note={text} action={
      state === 'ready' ? <Button tone="bulb" onClick={() => api.restartToUpdate().catch(fail)}>Restart now</Button>
      : state === 'unsupported' ? null
      : <Button icon={RefreshCw} disabled={state === 'checking' || state === 'downloading'} onClick={() => api.checkForUpdate().catch(fail)}>Check for updates</Button>}>
      {state === 'downloading' && <Progress value={update.progress} />}
      <label className="flex items-center gap-2.5"><input type="checkbox" className="size-4 accent-bulb" checked={settings.autoUpdate} onChange={(e) => updateSettings({ autoUpdate: e.target.checked }).catch(fail)} />Get new versions automatically</label>
      {(update.needsKey || update.hasKey) && <UpdateKey saved={update.hasKey} />}
    </Section>
  )
}

const KEY_PAGE = 'https://github.com/settings/personal-access-tokens/new?name=Marquee+updates&description=Lets+Marquee+download+its+own+updates&expires_in=none&contents=read'

function UpdateKey({ saved }: { saved: boolean }) {
  const [key, setKey] = useState('')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  if (saved && !open) return <button type="button" onClick={() => setOpen(true)} className="self-start text-dim hover:text-text hover:underline">Change the update key</button>
  const save = async () => {
    setBusy(true)
    try {
      await api.setUpdateKey(key)
      setKey('')
      setOpen(false)
      notify('Key saved. Marquee now updates itself.')
    } catch (error) { fail(error) } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-col gap-3 rounded-lg bg-card p-4">
      <ol className="flex list-decimal flex-col gap-1.5 pl-5 leading-relaxed text-dim">
        <li><a href={KEY_PAGE} target="_blank" rel="noreferrer" className="text-bulb hover:underline">Open GitHub’s key page</a>. The name and permission are filled in.</li>
        <li>Under <b className="text-text">Repository access</b>, choose <b className="text-text">Only select repositories</b> and pick <b className="text-text">marquee-download</b>.</li>
        <li>Press <b className="text-text">Generate token</b>, copy it, and paste it here.</li>
      </ol>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <TextInput aria-label="Update key" type="password" placeholder="github_pat_…" value={key} onChange={(e) => setKey(e.target.value)} />
        <Button type="submit" tone="bulb" disabled={busy || !key.trim()}>{busy ? 'Checking…' : 'Save key'}</Button>
      </form>
    </div>
  )
}

export const Section = ({ title, note, action, children }: { title: string; note?: ReactNode; action?: ReactNode; children: ReactNode }) => (
  <section className="flex flex-col gap-3 border-t border-line py-6 first:border-0 first:pt-0">
    <div className="flex items-start justify-between gap-4"><div><h2 className="text-base font-bold">{title}</h2>{note && <p className="mt-0.5 leading-relaxed text-dim">{note}</p>}</div>{action}</div>
    {children}
  </section>
)

const FolderPath = ({ path, onChange }: { path: string; onChange: (path: string) => Promise<void> }) => (
  <div className="flex items-center gap-3 rounded-md bg-card py-1.5 pr-1.5 pl-3">
    <span className="min-w-0 flex-1 truncate selectable" title={path}>{path}</span>
    <Button onClick={() => api.pickFolder().then((f) => (f ? onChange(f) : undefined)).catch(fail)}>Change</Button>
  </div>
)

function Folders({ settings, name, add }: { settings: Settings; name: FolderList; add: string }) {
  const folders = settings[name]
  return (
    <>
      {folders.map((folder) => (
        <div key={folder} className="flex items-center gap-3 rounded-md bg-card py-1.5 pr-1.5 pl-3">
          <span className="min-w-0 flex-1 truncate selectable" title={folder}>{folder}</span>
          <IconButton icon={X} label={`Stop using ${folder}`} onClick={() => updateSettings({ [name]: folders.filter((f) => f !== folder) }).catch(fail)} />
        </div>
      ))}
      <Button icon={FolderPlus} className="self-start" onClick={() => api.pickFolder().then((f) => (f ? updateSettings({ [name]: [...new Set([...folders, f])] }) : undefined)).catch(fail)}>{add}</Button>
    </>
  )
}

function TmdbKey({ saved }: { saved: string }) {
  const [key, setKey] = useState(saved)
  const [busy, setBusy] = useState(false)
  useEffect(() => setKey(saved), [saved])
  const save = async () => {
    setBusy(true)
    try {
      if (key.trim()) {
        const { ok, message } = await api.checkTmdbKey(key)
        if (!ok) return notify(message, true)
      }
      await updateSettings({ tmdbKey: key.trim() })
      notify(key.trim() ? 'Key saved. Fetching posters now.' : 'Key removed')
    } catch (error) { fail(error) } finally { setBusy(false) }
  }
  return (
    <Section title="Posters and descriptions" note={<>Optional. Get a free API key from <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer" className="text-bulb hover:underline">themoviedb.org</a>, then paste it here. This product uses the TMDB API but is not endorsed or certified by TMDB.</>}>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <TextInput aria-label="TMDB API key" type="password" placeholder="TMDB API key" value={key} onChange={(e) => setKey(e.target.value)} />
        <Button type="submit" tone="bulb" disabled={busy || key.trim() === saved}>{busy ? 'Checking…' : 'Save key'}</Button>
      </form>
    </Section>
  )
}

const stateText = (h: HelperStatus) =>
  h.state === 'ready' ? h.version : h.state === 'downloading' ? `Downloading ${Math.round(h.progress * 100)}%` : h.state === 'installing' ? 'Installing' : h.state === 'error' ? h.error : 'Not installed'

function Helpers() {
  const helpers = useData((s) => s.helpers)
  const downloading = useData((s) => s.downloads.some((d) => d.status === 'downloading' || d.status === 'processing'))
  const [updating, setUpdating] = useState(false)
  const busy = updating || helpers.some((h) => h.state === 'downloading' || h.state === 'installing')
  const ready = helpers.find((h) => h.name === 'yt-dlp')?.state === 'ready'
  return (
    <Section title="Helper programs" note="Marquee installs these itself. If music downloads stop working, update yt-dlp first.">
      <ul className="flex flex-col gap-4">
        {helpers.map((h) => (
          <li key={h.name} className="flex flex-col gap-1.5">
            <div className="flex justify-between gap-4"><span className="font-semibold">{h.name}</span><span className={`truncate tabular-nums ${h.state === 'error' ? 'text-bad' : 'text-dim'}`} title={stateText(h) ?? ''}>{stateText(h)}</span></div>
            <span className="text-dim">{h.purpose}</span>
            {h.state === 'downloading' && <Progress value={h.progress} />}
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2 pt-1">
        <Button tone="bulb" disabled={busy || downloading || !ready} onClick={() => { setUpdating(true); api.updateYtDlp().then((m) => notify(m), fail).finally(() => setUpdating(false)) }}>{updating ? 'Updating…' : 'Update yt-dlp'}</Button>
        <Button disabled={busy || downloading} onClick={() => api.installHelpers(true).catch(fail)}>Re-download helpers</Button>
        {downloading && <span className="text-dim">Available when downloads finish</span>}
      </div>
    </Section>
  )
}
