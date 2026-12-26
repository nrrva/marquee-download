import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { API_NAMES, EVENT_NAMES } from '@shared/channels'
import type { AsyncApi, Bridge } from '@shared/types'

const call = Object.fromEntries(
  API_NAMES.map((name) => [name, (...args: unknown[]) => ipcRenderer.invoke(`api:${name}`, ...args)])
) as unknown as AsyncApi

const bridge: Bridge = {
  call,
  pathFor: (file) => webUtils.getPathForFile(file),
  on(name, listener) {
    if (!EVENT_NAMES.includes(name)) throw new Error(`Unknown event: ${name}`)
    const handler = (_event: unknown, payload: any) => listener(payload)
    ipcRenderer.on(`event:${name}`, handler)
    return () => ipcRenderer.removeListener(`event:${name}`, handler)
  }
}

contextBridge.exposeInMainWorld('marquee', bridge)
