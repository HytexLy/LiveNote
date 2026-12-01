import { afterEach, beforeEach, expect, test, vi } from 'vitest'

let autosave: typeof import('../src/renderer/autosave')

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  autosave = await import('../src/renderer/autosave')
})
afterEach(() => {
  vi.useRealTimers()
})

test('saves the latest change about a second after typing stops', async () => {
  const states: string[] = []
  autosave.watchSaves((state) => states.push(state))
  const first = vi.fn(async () => {})
  const latest = vi.fn(async () => {})
  autosave.queueSave('note', first)
  await vi.advanceTimersByTimeAsync(700)
  autosave.queueSave('note', latest)
  await vi.advanceTimersByTimeAsync(700)
  expect(latest).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(400)
  expect(first).not.toHaveBeenCalled()
  expect(latest).toHaveBeenCalledOnce()
  expect(states.at(-1)).toBe('saved')
})

test('reports a failed save and tries it again', async () => {
  const states: string[] = []
  autosave.watchSaves((state) => states.push(state))
  const save = vi.fn(async () => {}).mockRejectedValueOnce(new Error('Disk full'))
  autosave.queueSave('note', save)
  await vi.advanceTimersByTimeAsync(1100)
  expect(states.at(-1)).toBe('error')
  await vi.advanceTimersByTimeAsync(5100)
  expect(save).toHaveBeenCalledTimes(2)
  expect(states.at(-1)).toBe('saved')
})

test('saves everything straight away when asked, and reports failures', async () => {
  const save = vi.fn(async () => {})
  autosave.queueSave('a', save)
  await autosave.flushSaves()
  expect(save).toHaveBeenCalledOnce()
  autosave.queueSave('b', async () => { throw new Error('Disk full') })
  await expect(autosave.flushSaves()).rejects.toThrow('Disk full')
})

test('waits for a save that is already running before starting the next one', async () => {
  const order: string[] = []
  let finish = () => {}
  autosave.queueSave('note', async () => {
    order.push('first started')
    await new Promise<void>((resolve) => { finish = resolve })
    order.push('first finished')
  })
  await vi.advanceTimersByTimeAsync(1100)
  autosave.queueSave('note', async () => { order.push('second') })
  const flushed = autosave.flushSaves()
  await vi.advanceTimersByTimeAsync(10)
  expect(order).toEqual(['first started'])
  finish()
  await flushed
  expect(order).toEqual(['first started', 'first finished', 'second'])
})

test('cancelled and discarded saves never run', async () => {
  const save = vi.fn(async () => {})
  autosave.queueSave('a', save)
  autosave.cancelSave('a')
  autosave.queueSave('b', save)
  autosave.discardSaves()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(save).not.toHaveBeenCalled()
})
