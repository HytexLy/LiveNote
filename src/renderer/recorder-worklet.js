// Collects microphone audio into batches. Plain JavaScript, as Vite doesn't convert worklet files.
class Recorder extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buffer = new Float32Array(4096)
    this.length = 0
    this.stopped = false
    // Any message means recording is stopping: send what's left, then null.
    this.port.onmessage = () => {
      this.stopped = true
      this.send()
      this.port.postMessage(null)
    }
  }

  send() {
    if (this.length) this.port.postMessage(this.buffer.slice(0, this.length))
    this.length = 0
  }

  process(inputs) {
    if (this.stopped) return false
    const input = inputs[0][0]
    for (let i = 0; input && i < input.length; i++) {
      this.buffer[this.length++] = input[i]
      if (this.length === this.buffer.length) this.send()
    }
    return true
  }
}

registerProcessor('recorder', Recorder)
