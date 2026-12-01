import { env, pipeline } from '@huggingface/transformers'

/** Runs speech recognition in its own process so that the app stays responsive. */
export type WorkerRequest =
  | { type: 'load'; model: 'small' | 'base'; cacheDir: string }
  | { type: 'audio'; samples: Float32Array }
export type WorkerReply =
  | { type: 'progress'; progress: number }
  | { type: 'ready' }
  | { type: 'load-error'; message: string }
  | { type: 'text'; text: string }
  | { type: 'audio-error'; message: string }

const port = process.parentPort
const send = (reply: WorkerReply) => port.postMessage(reply)
let transcribe: ((audio: Float32Array) => Promise<{ text: string }>) | null = null

async function load(model: 'small' | 'base', cacheDir: string): Promise<void> {
  env.cacheDir = cacheDir
  env.allowLocalModels = false
  const files = new Map<string, { loaded: number; total: number }>()
  let shown = -1
  transcribe = (await pipeline('automatic-speech-recognition', `onnx-community/whisper-${model}.en`, {
    dtype: 'q8',
    device: 'cpu',
    progress_callback: (info: any) => {
      if (info.status !== 'progress' || !info.total) return
      files.set(info.file, { loaded: info.loaded, total: info.total })
      const all = [...files.values()]
      const total = all.reduce((sum, f) => sum + f.total, 0)
      // Wait for the large model files, so progress doesn't reach 100% on the small ones.
      const progress = total < 20e6 ? 0 : Math.floor((all.reduce((sum, f) => sum + f.loaded, 0) / total) * 100)
      if (progress > shown) send({ type: 'progress', progress: (shown = progress) })
    }
  })) as any
}

port.on('message', async ({ data }: { data: WorkerRequest }) => {
  if (data.type === 'load') {
    try {
      await load(data.model, data.cacheDir)
      send({ type: 'ready' })
    } catch (error) {
      send({ type: 'load-error', message: (error as Error).message })
    }
    return
  }
  try {
    const result = await transcribe!(data.samples)
    send({ type: 'text', text: result.text })
  } catch (error) {
    send({ type: 'audio-error', message: (error as Error).message })
  }
})
