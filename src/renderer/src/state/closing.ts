import { useEffect } from 'react'
import { api } from '../api'

const tasks = new Set<() => unknown>()

/** Runs `save` before the window closes, and waits for it. */
export function beforeClosing(save: () => unknown): () => void {
  tasks.add(save)
  return () => tasks.delete(save)
}
export const useBeforeClosing = (save: () => unknown) => useEffect(() => beforeClosing(save), [save])

export function startClosing(): void {
  window.marquee.on('closing', () => void Promise.allSettled([...tasks].map(async (task) => task())).then(() => api.readyToClose()))
}
