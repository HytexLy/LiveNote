import { contextBridge, ipcRenderer } from 'electron'
import type { MainEvent } from '../shared/types'

const bridge = {
  call: (name: string, ...args: unknown[]): Promise<{ value?: unknown; error?: string }> =>
    ipcRenderer.invoke('livenote:call', name, ...args),
  onEvent: (listener: (event: MainEvent) => void): (() => void) => {
    const handle = (_event: unknown, data: MainEvent) => listener(data)
    ipcRenderer.on('livenote:event', handle)
    return () => void ipcRenderer.off('livenote:event', handle)
  }
}

contextBridge.exposeInMainWorld('livenote', bridge)

export type Bridge = typeof bridge
