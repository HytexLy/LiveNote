import { join } from 'node:path'
import { utilityProcess, type UtilityProcess } from 'electron'
import type { TranscriptStatus } from '../shared/types'
import { Chunker, cleanTranscript, SAMPLE_RATE, type AudioChunk } from './chunker'
import type { WorkerReply, WorkerRequest } from './whisperWorker'

type Job = AudioChunk & { sessionId: string }
type Model = 'small' | 'base'

const DOWNLOAD_ERROR = 'The speech model couldn’t be loaded. The first use needs an internet connection to download it. Your recording is being kept for now, so you can try again.'
const CRASH_ERROR = 'Transcription stopped working. Your recording is being kept for now, so you can try again.'

/** Queues recorded audio for Whisper. Audio is only kept in memory until it's transcribed. */
export class Transcriber {
  private worker: UtilityProcess | null = null
  private loadedModel: Model | null = null
  private ready = false
  private chunker: Chunker | null = null
  private sessionId: string | null = null
  private queue: Job[] = []
  private current: Job | null = null
  private crashes = 0
  private status: TranscriptStatus = { state: 'idle', pendingSeconds: 0 }

  constructor(
    private model: () => Model,
    private cacheDir: string,
    private onText: (sessionId: string, at: number, text: string) => void,
    private onStatus: (status: TranscriptStatus) => void
  ) {}

  get recording(): boolean {
    return this.sessionId !== null
  }
  get pending(): boolean {
    return this.current !== null || this.queue.length > 0
  }
  getStatus(): TranscriptStatus {
    return this.status
  }

  start(sessionId: string): void {
    if (this.recording) throw new Error('A recording is already in progress.')
    this.sessionId = sessionId
    this.chunker = new Chunker()
    this.load()
  }

  audio(samples: Float32Array): void {
    if (!this.chunker || !this.sessionId) return
    for (const chunk of this.chunker.push(samples)) this.queue.push({ ...chunk, sessionId: this.sessionId })
    this.next()
  }

  /** Stops recording. Audio that's already queued is still transcribed. */
  stop(): void {
    const last = this.chunker?.flush()
    if (last && this.sessionId) this.queue.push({ ...last, sessionId: this.sessionId })
    this.chunker = null
    this.sessionId = null
    this.next()
  }

  /** Starts the worker, or restarts it if the model changed or it failed. */
  load(): void {
    const model = this.model()
    if (this.worker && this.loadedModel === model && this.status.state !== 'error') return
    if (this.worker && this.pending && this.status.state !== 'error') return
    this.stopWorker()
    this.loadedModel = model
    this.update({ state: 'loading', progress: undefined, message: undefined })
    const worker = utilityProcess.fork(join(import.meta.dirname, 'whisperWorker.js'), [], { serviceName: 'LiveNote transcription' })
    this.worker = worker
    worker.on('message', (reply: WorkerReply) => {
      if (worker === this.worker) this.receive(reply)
    })
    worker.on('exit', () => {
      if (worker !== this.worker) return
      this.worker = null
      this.ready = false
      this.requeue()
      if (++this.crashes < 3) this.load()
      else this.update({ state: 'error', message: CRASH_ERROR })
    })
    this.send({ type: 'load', model, cacheDir: this.cacheDir })
  }

  retry(): void {
    this.crashes = 0
    this.load()
  }

  /** Resolves to true once everything is transcribed, or false if it fails or takes too long. */
  async drain(timeout: number): Promise<boolean> {
    const end = Date.now() + timeout
    while (this.pending) {
      if (Date.now() > end || this.status.state === 'error') return false
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    return true
  }

  dispose(): void {
    this.stopWorker()
  }

  private stopWorker(): void {
    const worker = this.worker
    this.worker = null
    this.ready = false
    this.requeue()
    worker?.kill()
  }

  private requeue(): void {
    if (this.current) this.queue.unshift(this.current)
    this.current = null
  }

  private send(message: WorkerRequest): void {
    this.worker?.postMessage(message)
  }

  private receive(reply: WorkerReply): void {
    if (reply.type === 'progress') this.update({ state: 'loading', progress: reply.progress })
    else if (reply.type === 'ready') {
      this.ready = true
      this.update({ state: 'ready', progress: undefined, message: undefined })
      this.next()
    } else if (reply.type === 'load-error') {
      console.error('Speech model failed to load:', reply.message)
      this.update({ state: 'error', progress: undefined, message: DOWNLOAD_ERROR })
    } else {
      const job = this.current
      this.current = null
      if (reply.type === 'text') {
        this.crashes = 0
        const text = cleanTranscript(reply.text)
        if (job && text) this.onText(job.sessionId, job.at, text)
      } else {
        console.error('Transcription failed:', reply.message)
        if (job) this.onText(job.sessionId, job.at, '[This part couldn’t be transcribed]')
      }
      this.next()
    }
  }

  private next(): void {
    if (this.ready && !this.current && this.queue.length) {
      this.current = this.queue.shift()!
      this.send({ type: 'audio', samples: this.current.samples })
    }
    this.update({})
  }

  private update(change: Partial<TranscriptStatus>): void {
    const samples = [this.current, ...this.queue].reduce((sum, job) => sum + (job?.samples.length ?? 0), 0)
    const next = { ...this.status, ...change, pendingSeconds: Math.round(samples / SAMPLE_RATE) }
    if (JSON.stringify(next) === JSON.stringify(this.status)) return
    this.status = next
    this.onStatus(next)
  }
}
