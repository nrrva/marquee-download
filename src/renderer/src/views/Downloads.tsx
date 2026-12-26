import { Check, Download as DownloadIcon, RotateCcw, X } from 'lucide-react'
import type { Download } from '@shared/types'
import { api } from '../api'
import { Art, Button, Empty, IconButton, Page, Progress } from '../components/ui'
import { clock, speed } from '../format'
import { fail, useData } from '../state/data'
import { go } from '../state/nav'

const isActive = (d: Download) => ['queued', 'downloading', 'processing'].includes(d.status)

function detail(d: Download): string {
  if (d.status === 'queued') return 'Waiting'
  if (d.status === 'processing') return 'Adding cover art and tags'
  if (d.status === 'done') return 'Saved'
  if (d.status === 'canceled') return 'Canceled'
  if (d.status === 'failed') return d.error ?? 'Something went wrong'
  if (!d.progress) return 'Starting'
  return [`${Math.round(d.progress * 100)}%`, d.speed ? speed(d.speed) : '', d.eta ? `${clock(d.eta)} left` : ''].filter(Boolean).join(', ')
}

export function DownloadsView() {
  const downloads = useData((s) => s.downloads)
  const active = downloads.filter(isActive)
  const rest = downloads.filter((d) => !isActive(d))
  const failed = rest.filter((d) => d.status === 'failed').length

  return (
    <Page title="Downloads" actions={<>
      {failed > 1 && <Button icon={RotateCcw} onClick={() => api.retryFailedDownloads().catch(fail)}>Retry {failed} failed</Button>}
      {active.length > 1 && <Button icon={X} onClick={() => api.cancelAllDownloads().catch(fail)}>Cancel all</Button>}
      {rest.length > 0 && <Button onClick={() => api.clearFinishedDownloads().catch(fail)}>Clear finished</Button>}
    </>}>
      {!downloads.length && <Empty icon={DownloadIcon} title="Nothing downloading" actions={<Button tone="bulb" onClick={() => go({ name: 'music', tab: 'find' })}>Find music</Button>}>Songs you download show their progress here.</Empty>}
      {active.length > 0 && <List title={`${active.length} in progress`} items={active} />}
      {rest.length > 0 && <List title="Finished" items={rest} />}
    </Page>
  )
}

// Long playlists stay light: rows off screen are skipped by the browser.
const List = ({ title, items }: { title: string; items: Download[] }) => (
  <section>
    <h2 className="mb-2 font-bold">{title}</h2>
    <ul>
      {items.map((d) => (
        <li key={d.id} className="flex h-[72px] items-center gap-4 rounded-lg px-2 [contain-intrinsic-size:auto_72px] [content-visibility:auto] hover:bg-card">
          <Art src={d.thumbnail} className="size-12 rounded" />
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{d.title}<span className="ml-2 font-normal text-dim">{d.channel}</span></div>
            <div className={`truncate tabular-nums ${d.status === 'failed' ? 'text-bad' : 'text-dim'}`} title={d.error ?? undefined}>
              {detail(d)}{d.playlistName && d.status !== 'failed' && <span className="ml-3 text-faint">for {d.playlistName}</span>}
            </div>
            {(d.status === 'downloading' || d.status === 'processing') && <Progress value={d.status === 'processing' ? 1 : d.progress} className="mt-1.5" />}
          </div>
          {isActive(d) ? <IconButton icon={X} label={`Cancel ${d.title}`} onClick={() => api.cancelDownload(d.id).catch(fail)} />
            : d.status === 'done' ? <Check size={18} className="mr-2.5 text-bulb" aria-hidden />
            : <Button icon={RotateCcw} onClick={() => api.retryDownload(d.id).catch(fail)}>Retry</Button>}
        </li>
      ))}
    </ul>
  </section>
)
