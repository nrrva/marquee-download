import type { ScanStatus } from '@shared/types'
import { emit } from './events'
import { scanBooks } from './books'
import { scanVideos } from './library'
import { scanMusic } from './music'
import { scanPhotos } from './photos'
import { scanReads } from './reads'

type Scope = ScanStatus['scope']
const running = new Map<Scope, boolean>() // value: run again afterwards

export async function scan(scope: Scope): Promise<void> {
  if (running.has(scope)) {
    running.set(scope, true)
    return
  }
  running.set(scope, false)
  const report = (done: number, total: number, message = 'Reading files') => emit('scan', { scope, running: true, done, total, message })
  report(0, 0, 'Looking for files')
  let message: string
  try {
    message = await { music: scanMusic, video: scanVideos, books: scanBooks, reads: scanReads, photos: scanPhotos }[scope](report)
  } catch (error) {
    message = `The scan stopped: ${error instanceof Error ? error.message : error}`
  }
  const again = running.get(scope)
  running.delete(scope)
  if (again) return scan(scope)
  emit('scan', { scope, running: false, done: 0, total: 0, message })
}
