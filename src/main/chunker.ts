export const SAMPLE_RATE = 16_000
const FRAME = 480 // 30 ms
const ms = (n: number) => Math.round(n / 30)

const PRE_ROLL = ms(300)
const PAUSE = ms(600)
const LONG_PAUSE = ms(1500)
const MIN_LENGTH = ms(2000)
const MAX_LENGTH = ms(12_000)
const CUT_WINDOW = ms(3000)
const MIN_SPEECH = ms(240)

export interface AudioChunk { samples: Float32Array; /** Milliseconds since recording started. */ at: number }
interface Frame { samples: Float32Array; level: number; voiced: boolean }

/** Splits live audio at pauses, so that words aren't cut in half, and skips silence. */
export class Chunker {
  private leftover = new Float32Array(0)
  private frames: Frame[] = []
  private frameCount = 0
  private speaking = false
  private quiet = 0
  private noise = 0.002

  push(samples: Float32Array): AudioChunk[] {
    const input = new Float32Array(this.leftover.length + samples.length)
    input.set(this.leftover)
    input.set(samples, this.leftover.length)
    const chunks: AudioChunk[] = []
    let start = 0
    for (; start + FRAME <= input.length; start += FRAME) {
      const chunk = this.addFrame(input.slice(start, start + FRAME))
      if (chunk) chunks.push(chunk)
    }
    this.leftover = input.slice(start)
    return chunks
  }

  /** Returns any speech still waiting when recording stops. */
  flush(): AudioChunk | null {
    const chunk = this.speaking ? this.take(this.frames.length) : null
    this.frames = []
    this.speaking = false
    this.leftover = new Float32Array(0)
    return chunk
  }

  private addFrame(samples: Float32Array): AudioChunk | null {
    let sum = 0
    for (const s of samples) sum += s * s
    const level = Math.sqrt(sum / samples.length)
    // Follow background noise: drop quickly, rise slowly.
    this.noise = level < this.noise ? this.noise * 0.9 + level * 0.1 : Math.min(0.02, this.noise * 1.001 + 1e-7)
    const voiced = level > Math.max(0.003, this.noise * 2.5)
    this.frames.push({ samples, level, voiced })
    this.frameCount++

    if (!this.speaking) {
      if (voiced) {
        this.speaking = true
        this.quiet = 0
      } else if (this.frames.length > PRE_ROLL) this.frames.shift()
      return null
    }
    this.quiet = voiced ? 0 : this.quiet + 1
    const length = this.frames.length
    if ((this.quiet >= PAUSE && length >= MIN_LENGTH) || this.quiet >= LONG_PAUSE) {
      const chunk = this.take(length)
      this.speaking = false
      return chunk
    }
    if (length < MAX_LENGTH) return null
    // There was no pause, so cut at the quietest recent moment.
    let cut = length
    let lowest = Infinity
    for (let i = length - CUT_WINDOW; i < length; i++) {
      const average = (this.frames[i - 1].level + this.frames[i].level + (this.frames[i + 1]?.level ?? this.frames[i].level)) / 3
      if (average < lowest) {
        lowest = average
        cut = i + 1
      }
    }
    return this.take(cut)
  }

  private take(count: number): AudioChunk | null {
    const start = this.frameCount - this.frames.length
    const taken = this.frames.splice(0, count)
    if (taken.filter((f) => f.voiced).length < MIN_SPEECH) return null
    const samples = new Float32Array(taken.length * FRAME)
    taken.forEach((f, i) => samples.set(f.samples, i * FRAME))
    return { samples, at: start * 30 }
  }
}

/** Removes markers such as [BLANK_AUDIO] and (music), which Whisper adds when nobody is talking. */
export function cleanTranscript(text: string): string {
  const cleaned = text.replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪/g, ' ').replace(/\s+/g, ' ').trim()
  return /[\p{L}\p{N}]/u.test(cleaned) ? cleaned : ''
}
