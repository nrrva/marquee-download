import { spawn, type ChildProcess } from 'node:child_process'

const running = new Set<ChildProcess>()

export interface RunOptions {
  onLine?: (line: string) => void
  signal?: AbortSignal
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
  cwd?: string
  /** Exit codes besides 0 that mean it worked. */
  okCodes?: number[]
  /** Give raw bytes back instead of text. */
  onData?: (chunk: Buffer) => void
}

/**
 * Kills a process and everything it started. yt-dlp.exe unpacks itself and runs
 * a child process, so killing only the parent would leave the download running.
 */
export function killTree(child: ChildProcess): void {
  if (child.exitCode !== null || child.pid === undefined) return
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => child.kill())
  } else {
    child.kill('SIGKILL')
  }
}

export function track(child: ChildProcess): ChildProcess {
  running.add(child)
  child.once('close', () => running.delete(child))
  child.once('error', () => running.delete(child))
  return child
}

export function killAll(): void {
  for (const child of running) killTree(child)
}

/** Runs a program without a shell and resolves with its stdout. */
export function exec(command: string, args: string[], options: RunOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) return reject(new Error('Canceled'))
    const child = track(
      spawn(command, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        cwd: options.cwd,
        env: { ...process.env, ...options.env }
      })
    )
    let stdout = ''
    let stderr = ''
    let pending = ''
    const abort = () => killTree(child)
    options.signal?.addEventListener('abort', abort, { once: true })
    const timer = options.timeoutMs ? setTimeout(abort, options.timeoutMs) : undefined

    if (options.onData) child.stdout!.on('data', options.onData)
    else child.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
      if (!options.onLine) {
        stdout += chunk
        return
      }
      const lines = (pending + chunk).split(/\r?\n/)
      pending = lines.pop()!
      lines.forEach(options.onLine)
    })
    child.stderr!.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-8000)
    })

    const finish = () => {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', abort)
    }
    child.once('error', (error) => {
      finish()
      reject(error)
    })
    child.once('close', (code) => {
      finish()
      if (pending) options.onLine?.(pending)
      if (options.signal?.aborted) reject(new Error('Canceled'))
      else if (code === 0 || options.okCodes?.includes(code!)) resolve(stdout)
      else reject(new Error(stderr.trim() || `${command} stopped with code ${code}`))
    })
  })
}
