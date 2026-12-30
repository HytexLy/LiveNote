import { execFile, spawn } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import type { ModelDownload } from '../shared/types'

const INSTALLER = 'https://github.com/ollama/ollama/releases/latest/download/OllamaSetup.exe'
const START_TIMEOUT = 90_000

/** What setting up needs from this PC. Tests replace these. */
export interface Pc {
  isWindows: boolean
  isInstalled: () => boolean
  download: (onProgress: (percent: number | null) => void, signal: AbortSignal) => Promise<string>
  install: (path: string, signal: AbortSignal) => Promise<void>
  start: () => void
}

const run = promisify(execFile)
const program = () => join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Ollama', 'ollama app.exe')

export const thisPc: Pc = {
  isWindows: process.platform === 'win32',
  isInstalled: () => existsSync(program()),
  download: async (onProgress, signal) => {
    const path = join(tmpdir(), 'livenote-ai-setup.exe')
    let response: Response
    try {
      response = await fetch(INSTALLER, { signal })
    } catch (error) {
      if (signal.aborted) throw error
      throw new Error('Couldn’t download the AI. Check your internet connection, then try again.')
    }
    if (!response.ok || !response.body || !response.url.startsWith('https://')) {
      throw new Error(`Couldn’t download the AI (error ${response.status}). Try again later.`)
    }
    const total = Number(response.headers.get('content-length')) || 0
    let size = 0
    let shown = -1
    const body = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0])
    body.on('data', (part: Buffer) => {
      size += part.length
      const percent = total ? Math.floor((100 * size) / total) : null
      if (percent !== null && percent !== shown) onProgress((shown = percent))
    })
    try {
      await pipeline(body, createWriteStream(path), { signal })
    } catch (error) {
      await rm(path, { force: true })
      if (signal.aborted) throw error
      throw new Error((error as NodeJS.ErrnoException).code === 'ENOSPC'
        ? 'There isn’t enough space on this PC. The AI needs about 10 GB free while it’s being set up.'
        : 'The download stopped before it finished. Try again.')
    }
    return path
  },
  install: async (path, signal) => {
    try {
      // Only run the file if Windows confirms that Ollama signed it.
      const { stdout } = await run('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        '$s = Get-AuthenticodeSignature -LiteralPath $env:LIVENOTE_FILE; "$($s.Status)|$($s.SignerCertificate.Subject)"'
      ], { env: { ...process.env, LIVENOTE_FILE: path }, windowsHide: true, signal })
      if (!/^Valid\|.*\bOllama\b/i.test(stdout.trim())) throw new Error('unsigned')
    } catch (error) {
      await rm(path, { force: true })
      if (signal.aborted) throw error
      throw new Error('Windows couldn’t confirm that the download is safe, so it wasn’t installed. Try again later.')
    }
    try {
      // Installs for this user only, so it doesn't need an administrator. Windows shows its progress.
      await run(path, ['/SILENT', '/NORESTART'], { signal })
    } catch (error) {
      if (signal.aborted) throw error
      throw new Error('The AI couldn’t be installed. Restart your PC, then try again.')
    } finally {
      await rm(path, { force: true }).catch(() => {})
    }
  },
  start: () => {
    const child = spawn(program(), [], { detached: true, stdio: 'ignore' })
    child.on('error', (error) => console.error('Ollama didn’t start:', error.message))
    child.unref()
  }
}

interface Options {
  pc: Pc
  isRunning: () => Promise<boolean>
  downloadModel: (onProgress: (download: ModelDownload) => void, signal: AbortSignal) => Promise<void>
  onProgress: (download: ModelDownload) => void
  signal: AbortSignal
  wait?: number
}

/** Gets everything the local AI needs: the program that runs it, then Quillium's model. Skips what's already there. */
export async function setUpLocalAi({ pc, isRunning, downloadModel, onProgress, signal, wait = 1000 }: Options): Promise<void> {
  if (!(await isRunning())) {
    if (!pc.isWindows) throw new Error('Quillium can only set up its AI on Windows. Install and open Ollama yourself, then try again.')
    if (!pc.isInstalled()) {
      onProgress({ step: 'program', percent: null })
      const installer = await pc.download((percent) => onProgress({ step: 'program', percent }), signal)
      onProgress({ step: 'installing', percent: null })
      await pc.install(installer, signal)
    }
    onProgress({ step: 'starting', percent: null })
    // Installing it may have started it already.
    if (!(await isRunning())) pc.start()
    for (const end = Date.now() + START_TIMEOUT; !(await isRunning());) {
      signal.throwIfAborted()
      if (Date.now() > end) throw new Error('The AI was installed but didn’t start. Restart your PC, then try again.')
      await new Promise((done) => setTimeout(done, wait))
    }
  }
  signal.throwIfAborted()
  onProgress({ step: 'model', percent: null })
  await downloadModel(({ percent }) => onProgress({ step: 'model', percent }), signal)
}
