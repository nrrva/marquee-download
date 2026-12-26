import { Check, Play } from 'lucide-react'
import type { ContinueItem, Title } from '@shared/types'
import { length } from '../format'
import { openTitle, watch } from '../state/nav'
import { Progress } from './ui'

export const episodeCode = (season: number | null, episode: number | null) =>
  episode === null ? '' : `S${season ?? 1} E${episode}`

/** A title with no artwork, spelled out like a cinema sign. */
export const Letterboard = ({ name, wide }: { name: string; wide?: boolean }) => (
  <div aria-hidden className="letterboard size-full overflow-hidden">
    <span className={`block ${wide ? '[--row:12cqw]!' : ''}`}>{name}</span>
  </div>
)

export function Poster({ title }: { title: Title }) {
  const seen = title.watchedCount === title.videoCount
  return (
    <button type="button" onClick={() => openTitle(title.id)} className="group flex flex-col gap-2 text-left">
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-lg bg-card ring-bulb group-hover:ring-2">
        {title.poster ? <img src={title.poster} alt="" loading="lazy" draggable={false} className="size-full object-cover" /> : <Letterboard name={title.name} />}
        {title.overview && (
          <div className="absolute inset-0 flex items-end bg-black/80 p-3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
            <p className="line-clamp-[9] text-xs leading-relaxed">{title.overview}</p>
          </div>
        )}
        {seen && <span title="Watched" className="absolute top-2 right-2 flex size-6 items-center justify-center rounded-full bg-black/75 text-bulb"><Check size={14} /></span>}
      </div>
      <div>
        <div className="line-clamp-2 font-semibold">{title.name}</div>
        <div className="text-xs text-dim">
          {title.year}{title.kind === 'show' && <span className={title.year ? 'ml-2' : ''}>{title.videoCount} {title.videoCount === 1 ? 'episode' : 'episodes'}</span>}
        </div>
      </div>
    </button>
  )
}

export function ContinueCard({ item: { video, title } }: { item: ContinueItem }) {
  const image = video.still ?? title.backdrop
  const left = video.duration - video.position
  return (
    <button type="button" onClick={() => watch(title.id, video.id)} className="group flex w-72 shrink-0 flex-col gap-2 text-left">
      <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-card">
        {image ? <img src={image} alt="" draggable={false} className="size-full object-cover" /> : <Letterboard name={title.name} wide />}
        <span className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
          <Play size={36} fill="currentColor" />
        </span>
        {video.position > 0 && <Progress value={video.position / video.duration} className="absolute inset-x-3 bottom-3" />}
      </div>
      <div className="min-w-0">
        <div className="truncate font-semibold">{title.name}</div>
        <div className="truncate text-xs text-dim">
          {[episodeCode(video.season, video.episode), video.position > 0 ? `${length(left)} left` : 'Up next'].filter(Boolean).join(', ')}
        </div>
      </div>
    </button>
  )
}
