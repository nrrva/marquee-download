import type { AsyncApi, Bridge } from '@shared/types'

declare global {
  interface Window {
    marquee: Bridge
  }
}

/** Calls the main process. Errors arrive as plain messages that can be shown as they are. */
export const api = new Proxy({} as AsyncApi, {
  get: (_target, name: keyof AsyncApi) => async (...args: unknown[]) => {
    try {
      return await (window.marquee.call[name] as (...a: unknown[]) => Promise<unknown>)(...args)
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      throw new Error(text.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, ''))
    }
  }
})
