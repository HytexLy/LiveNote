const DELAY = 1_000
const RETRY = 5_000

type Save = () => Promise<unknown>
type SaveState = 'saved' | 'saving' | 'error'

const jobs = new Map<string, { save: Save; timer: ReturnType<typeof setTimeout> }>()
const running = new Map<string, Promise<void>>()
let blocked = false
let onState: (state: SaveState, message?: string) => void = () => {}

export const watchSaves = (listener: typeof onState) => {
  onState = listener
}

function schedule(key: string, save: Save, delay: number): void {
  clearTimeout(jobs.get(key)?.timer)
  jobs.set(key, { save, timer: setTimeout(() => void run(key).catch(() => {}), delay) })
}

function run(key: string): Promise<void> {
  const job = jobs.get(key)
  if (!job) return Promise.resolve()
  clearTimeout(job.timer)
  jobs.delete(key)
  // Saves with the same key run one at a time, so an older one can't finish last.
  const promise: Promise<void> = (running.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(job.save)
    .then(
      () => {
        if (running.get(key) === promise) running.delete(key)
        if (!jobs.size && !running.size) onState('saved')
      },
      (error: Error) => {
        // Try again later, unless there's a newer change to save.
        const newest = running.get(key) === promise
        if (newest) running.delete(key)
        if (newest && !blocked && !jobs.has(key)) schedule(key, job.save, RETRY)
        onState('error', error.message)
        throw error
      }
    )
  running.set(key, promise)
  return promise
}

/** Saves after a short pause. A newer save with the same key replaces an older one. */
export function queueSave(key: string, save: Save): void {
  if (blocked) return
  schedule(key, save, DELAY)
  onState('saving')
}

/** Saves everything now. Throws an error if anything can't be saved. */
export async function flushSaves(): Promise<void> {
  for (const key of [...jobs.keys()]) run(key).catch(() => {})
  await Promise.all(running.values())
}

/** Stops saving until the page reloads, so old changes can't be saved over a restored backup. */
export function discardSaves(): void {
  blocked = true
  for (const job of jobs.values()) clearTimeout(job.timer)
  jobs.clear()
}

/** Drops any waiting save that isn't needed any more, such as one for a deleted practice set. */
export function cancelSave(key: string): void {
  clearTimeout(jobs.get(key)?.timer)
  jobs.delete(key)
}
