import { BrowserWindow } from 'electron'
import type { EventName, Events } from '@shared/types'

export function emit<K extends EventName>(name: K, payload: Events[K]): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(`event:${name}`, payload)
  }
}

/** Collapses bursts of calls into at most one per `ms`, always running the last. */
export function throttle(work: () => void, ms: number): () => void {
  let timer: NodeJS.Timeout | null = null
  let last = 0
  return () => {
    if (timer) return
    timer = setTimeout(() => {
      timer = null
      last = Date.now()
      work()
    }, Math.max(0, last + ms - Date.now()))
  }
}
