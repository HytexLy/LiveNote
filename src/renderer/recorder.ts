import { api } from './api'
import workletUrl from './recorder-worklet.js?url&no-inline'
import { attempt, get, messageOf, recall, remember, set, showPanel, toast } from './store'
import { confirmDialog } from './ui'

const SAMPLE_RATE = 16_000

interface Recording { stream: MediaStream; context: AudioContext; node: AudioWorkletNode; sends: Promise<unknown> }

let current: Recording | null = null
let starting = false
let stopping: Promise<void> | null = null

async function openMicrophone(): Promise<MediaStream> {
  const { micId } = get().settings!
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true,
        ...(micId && { deviceId: { exact: micId } })
      }
    })
  } catch (error) {
    const name = error instanceof DOMException ? error.name : ''
    if (name === 'NotAllowedError') {
      throw new Error('LiveNote can’t use the microphone. In Windows Settings, open Privacy & security > Microphone and allow desktop apps.')
    }
    if (micId && ['NotFoundError', 'OverconstrainedError'].includes(name)) {
      throw new Error('The chosen microphone isn’t connected. Connect it, or choose another one in Settings.')
    }
    if (name === 'NotFoundError') throw new Error('No microphone was found. Connect one and try again.')
    throw new Error(`The microphone couldn’t be started. ${messageOf(error)}`)
  }
}

export async function startRecording(noteId: string): Promise<void> {
  if (starting || stopping || get().recording) return
  if (!recall('recording-notice', false)) {
    const agreed = await confirmDialog({
      title: 'Before you record',
      message: 'Ask your teacher for permission to record, and follow your school’s rules. Audio is turned into text on this PC and is never saved. Only the transcript is kept, with this note. The first time, LiveNote also downloads the speech model.',
      confirm: 'I have permission'
    })
    if (!agreed) return
    remember('recording-notice', true)
  }
  starting = true
  await attempt(async () => {
    const stream = await openMicrophone()
    let context: AudioContext | undefined
    try {
      context = new AudioContext({ sampleRate: SAMPLE_RATE })
      await context.audioWorklet.addModule(workletUrl)
      const node = new AudioWorkletNode(context, 'recorder', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' })
      const sessionId = await api.startRecording(noteId)
      const recording: Recording = { stream, context, node, sends: Promise.resolve() }
      current = recording
      let failed = false
      node.port.onmessage = ({ data }: MessageEvent<Float32Array | null>) => {
        if (!data) return
        recording.sends = recording.sends.then(() => api.sendAudio(data)).then(() => {}, (error) => {
          if (failed) return
          failed = true
          toast(`Recording stopped. ${messageOf(error)}`, { error: true })
          void stopRecording()
        })
      }
      stream.getAudioTracks()[0].onended = () => {
        toast('The microphone was disconnected, so recording stopped.', { error: true })
        void stopRecording()
      }
      context.createMediaStreamSource(stream).connect(node)
      await context.resume()
      set({ recording: { noteId, sessionId, startedAt: Date.now() } })
      showPanel('transcript')
    } catch (error) {
      for (const track of stream.getTracks()) track.stop()
      await context?.close()
      if (current) await api.stopRecording().catch(() => {})
      current = null
      throw error
    }
  })
  starting = false
}

/** Sends any remaining audio and turns the microphone off. */
export function stopRecording(): Promise<void> {
  stopping ??= stop().finally(() => {
    stopping = null
  })
  return stopping
}

async function stop(): Promise<void> {
  const recording = current
  if (!recording) return
  current = null
  const { stream, context, node } = recording
  const collect = node.port.onmessage!
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 1000)
    node.port.onmessage = (event) => {
      collect.call(node.port, event)
      if (event.data) return
      clearTimeout(timer)
      resolve()
    }
    node.port.postMessage('stop')
  })
  for (const track of stream.getTracks()) {
    track.onended = null
    track.stop()
  }
  await context.close().catch(() => {})
  await recording.sends
  set({ recording: null })
  await attempt(() => api.stopRecording())
}
