import { join } from 'node:path'
import { utilityProcess, type UtilityProcess } from 'electron'

interface Answer { id: number; error?: string; progress?: number }
export type Draft<J> = J extends { id: number } ? Omit<J, 'id'> : never

/** Heavy work in a process of its own. It starts when first needed and closes when idle, which frees its memory. */
export function makeWorker<Job extends { id: number }, Reply extends Answer>(file: string, serviceName: string) {
  let worker: UtilityProcess | null = null
  let resting: NodeJS.Timeout | undefined
  let nextId = 1
  const waiting = new Map<number, { resolve: (reply: Reply) => void; reject: (error: Error) => void; progress?: (value: number) => void }>()
  const rest = () => {
    clearTimeout(resting)
    if (!waiting.size) resting = setTimeout(() => worker?.kill(), 120_000)
  }
  const ask = (job: Draft<Job>, progress?: (value: number) => void): Promise<Reply> => {
    if (!worker) {
      const mine = (worker = utilityProcess.fork(join(__dirname, `${file}.js`), [], { serviceName }))
      mine.on('message', (reply: Reply) => {
        const job = waiting.get(reply.id)
        if (!job) return
        if (reply.progress !== undefined) return job.progress?.(reply.progress)
        waiting.delete(reply.id)
        reply.error ? job.reject(new Error(reply.error)) : job.resolve(reply)
        rest()
      })
      mine.on('exit', () => {
        if (worker !== mine) return
        worker = null
        for (const job of waiting.values()) job.reject(new Error('Canceled'))
        waiting.clear()
      })
    }
    clearTimeout(resting)
    const id = nextId++
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject, progress })
      worker!.postMessage({ ...job, id })
    })
  }
  return { ask, stop: () => { worker?.kill() } }
}
