import type { Handlers } from '../main/ipc'
import type { Bridge } from '../preload'

declare global {
  interface Window { livenote: Bridge }
}

type Api = { [K in keyof Handlers]: (...args: Parameters<Handlers[K]>) => Promise<Awaited<ReturnType<Handlers[K]>>> }

/** Calls the main process. Throws an error with a message for the user if a call fails. */
export const api = new Proxy({} as Api, {
  get: (_target, name: string) => async (...args: unknown[]) => {
    const { value, error } = await window.livenote.call(name, ...args)
    if (error !== undefined) throw new Error(error)
    return value
  }
})
