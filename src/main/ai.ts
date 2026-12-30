import http from 'node:http'
import https from 'node:https'
import Anthropic from '@anthropic-ai/sdk'
import type { AiStatus, ChatTurn, ModelDownload, ModelInfo, Provider, Settings } from '../shared/types'
import { LIVENOTE_MODEL } from '../shared/types'
import { setUpLocalAi, type Pc } from './localAi'

export type Schema = Record<string, any>

export interface AiRequest {
  requestId: string
  system: string
  /** The last turn must be from the user. */
  messages: ChatTurn[]
  /** Data URLs, sent with the last turn. */
  images?: string[]
  schema?: Schema
  effort: 'medium' | 'high'
  onDelta?: (text: string) => void
}
export interface AiReply { text: string; notice?: string }

/** A low estimate, so that text with lots of maths still fits. */
const CHARS_PER_TOKEN = 3
const CLAUDE_OUTPUT = 64_000
const IMAGE_TOKENS = 2_000

const FALLBACK_MODELS = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5'])

const isLocalHost = (url: string) => {
  try {
    return /^(localhost|127(\.\d+){3}|\[::1\])$/.test(new URL(url).hostname)
  } catch {
    return false
  }
}
const isCloudModel = (model: { name: string; remote_host?: string }) => !!model.remote_host || /[:-]cloud$/.test(model.name)

/**
 * What Ollama's `format` should be. Ollama makes models write the schema's keys in its own order, which
 * stops LiveNote's model drawing graphs (it learned the keys in another order), so it only gets plain JSON.
 * Replies are still checked against the schema afterwards.
 */
export function ollamaFormat(model: string, schema: Schema): Schema | 'json' {
  return /(^|\/)(livenote|note-1\.0)(:|$)/.test(model) ? 'json' : schema
}

/** Basic check of a reply against the part of JSON Schema used in tasks.ts. */
export function matchesSchema(schema: Schema, value: unknown): boolean {
  if (schema.anyOf) return schema.anyOf.some((option: Schema) => matchesSchema(option, value))
  if (schema.type === 'null') return value === null
  if (schema.enum) return schema.enum.includes(value)
  switch (schema.type) {
    case 'object':
      return (
        typeof value === 'object' && value !== null && !Array.isArray(value) &&
        Object.entries(schema.properties as Record<string, Schema>).every(([k, s]) => {
          const item = (value as any)[k]
          return (item === undefined && schema.required?.includes(k) === false) || matchesSchema(s, item)
        })
      )
    case 'array':
      return Array.isArray(value) && value.every((v) => matchesSchema(schema.items, v))
    case 'integer':
      return Number.isInteger(value)
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    default:
      return typeof value === schema.type
  }
}

export class Ai {
  private running = new Map<string, AbortController>()
  private claudeModels = new Map<string, Anthropic.ModelInfo>()
  private settingUp: AbortController | null = null

  constructor(private settings: () => Settings, private apiKey: () => Promise<string | null>) {}

  provider(): Provider {
    return this.settings().provider
  }

  cancel(requestId: string): void {
    this.running.get(requestId)?.abort()
  }

  /** Forget model details, such as after the API key changes. */
  reset(): void {
    this.claudeModels.clear()
  }

  // Models

  async models(provider: Provider): Promise<ModelInfo[]> {
    if (provider === 'claude') {
      await this.loadClaudeModels()
      return [...this.claudeModels.values()].map((m) => ({ id: m.id, label: m.display_name, online: true }))
    }
    const { models = [] } = await this.ollamaJson('GET', '/api/tags')
    const local = isLocalHost(this.settings().ollamaUrl)
    return models.map((m: any) => ({ id: m.name, label: m.name, online: !local || isCloudModel(m) }))
  }

  private async client(): Promise<Anthropic> {
    const apiKey = await this.apiKey()
    if (!apiKey) throw new Error('Add your Claude API key in Settings first.')
    // Only use the key and address the user set up, never ones from environment variables.
    return new Anthropic({ apiKey, authToken: null, baseURL: 'https://api.anthropic.com' })
  }

  private async loadClaudeModels(): Promise<void> {
    const client = await this.client()
    try {
      const found = new Map<string, Anthropic.ModelInfo>()
      for await (const model of client.models.list()) found.set(model.id, model)
      this.claudeModels = found
    } catch (error) {
      throw claudeError(error, '')
    }
  }

  private async claudeModel(id: string): Promise<Anthropic.ModelInfo> {
    if (!this.claudeModels.has(id)) await this.loadClaudeModels()
    const model = this.claudeModels.get(id)
    if (!model) throw new Error(`Your Claude account can’t use “${id}”. Choose another model in Settings.`)
    return model
  }

  async status(): Promise<AiStatus> {
    const s = this.settings()
    const model = s.provider === 'claude' ? s.claudeModel : s.ollamaModel
    const base = { provider: s.provider, model, online: s.provider === 'claude' || !isLocalHost(s.ollamaUrl), vision: false, ready: false }
    try {
      if (s.provider === 'claude') {
        const info = await this.claudeModel(model)
        return { ...base, vision: info.capabilities?.image_input.supported ?? false, ready: true }
      }
      if (!model) return { ...base, message: 'Choose an Ollama model in Settings.' }
      const info = await this.ollamaJson('POST', '/api/show', { model })
      return {
        ...base,
        online: base.online || isCloudModel({ name: model, remote_host: info.remote_host }),
        vision: (info.capabilities ?? []).includes('vision'),
        ready: true
      }
    } catch (error) {
      const online = base.online || (s.provider === 'ollama' && isCloudModel({ name: model }))
      const missing = s.provider === 'ollama' && /doesn’t have this model/.test((error as Error).message)
      const message = (error as Error).message
      // LiveNote's own AI can be set up with one button, so students don't need to know about Ollama.
      const canSetUp = s.provider === 'ollama' && model === LIVENOTE_MODEL && isLocalHost(s.ollamaUrl) &&
        (missing || /^Couldn’t connect/.test(message))
      if (canSetUp) return { ...base, online, missing, canSetUp, message: 'The AI isn’t ready on this PC yet.' }
      return { ...base, online, missing, message }
    }
  }

  /** How many characters of input the current model can take. */
  async inputLimit(imageCount = 0): Promise<number> {
    const s = this.settings()
    let tokens: number
    if (s.provider === 'claude') {
      const info = await this.claudeModel(s.claudeModel)
      tokens = (info.max_input_tokens ?? 200_000) - Math.min(CLAUDE_OUTPUT, info.max_tokens ?? CLAUDE_OUTPUT)
    } else {
      tokens = s.ollamaContext - this.ollamaOutput()
    }
    return Math.max(0, tokens - imageCount * IMAGE_TOKENS) * CHARS_PER_TOKEN
  }

  private ollamaOutput(): number {
    return Math.min(8192, Math.floor(this.settings().ollamaContext * 0.4))
  }

  // Requests

  async generate(request: AiRequest): Promise<AiReply> {
    const size = request.system.length + request.messages.reduce((sum, m) => sum + m.content.length, 0) +
      (request.schema ? JSON.stringify(request.schema).length : 0)
    if (size > (await this.inputLimit(request.images?.length))) {
      throw new Error(
        this.settings().provider === 'ollama'
          ? 'That’s too much text for this model. Select less, choose fewer notes, or raise the Ollama context size in Settings.'
          : 'That’s too much text for this model. Select less, choose fewer notes, or start a new chat.'
      )
    }
    const abort = new AbortController()
    this.running.set(request.requestId, abort)
    try {
      return await (this.settings().provider === 'claude' ? this.askClaude(request, abort.signal) : this.askOllama(request, abort.signal))
    } catch (error) {
      if (abort.signal.aborted) throw new Error('Cancelled')
      throw error
    } finally {
      this.running.delete(request.requestId)
    }
  }

  /** Like `generate`, but returns data that matches the schema. */
  async generateJson<T>(request: AiRequest & { schema: Schema }): Promise<{ data: T; notice?: string }> {
    const { text, notice } = await this.generate(request)
    let data: unknown
    try {
      data = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''))
    } catch {
      data = undefined
    }
    if (!matchesSchema(request.schema, data)) {
      throw new Error('The AI’s reply wasn’t in the right format. Try again, or use a more capable model.')
    }
    return { data: data as T, notice }
  }

  private async askClaude(request: AiRequest, signal: AbortSignal): Promise<AiReply> {
    const { claudeModel: model, claudeFallback } = this.settings()
    const client = await this.client()
    const info = await this.claudeModel(model)
    const messages: Anthropic.Beta.BetaMessageParam[] = request.messages.map((m) => ({ role: m.role, content: m.content }))
    if (request.images?.length) {
      const last = messages[messages.length - 1]
      last.content = [
        ...request.images.map((url): Anthropic.Beta.BetaImageBlockParam => {
          const { mime, data } = splitDataUrl(url)
          return { type: 'image', source: { type: 'base64', media_type: mime as 'image/png', data } }
        }),
        { type: 'text', text: last.content as string }
      ]
    }
    const config: Anthropic.Beta.BetaOutputConfig = {}
    if (info.capabilities?.effort.supported) config.effort = request.effort
    if (request.schema) config.format = { type: 'json_schema', schema: request.schema }
    const useFallback = claudeFallback && FALLBACK_MODELS.has(model)
    try {
      const stream = client.beta.messages.stream(
        {
          model,
          max_tokens: Math.min(CLAUDE_OUTPUT, info.max_tokens ?? CLAUDE_OUTPUT),
          system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
          messages,
          ...(Object.keys(config).length ? { output_config: config } : {}),
          ...(useFallback ? { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const } : {})
        },
        { signal }
      )
      stream.on('text', (text) => request.onDelta?.(text))
      const reply = await stream.finalMessage()
      if (reply.stop_reason === 'refusal') throw new Error('Claude declined this request. Try rewording it.')
      if (reply.stop_reason === 'max_tokens') throw new Error('The reply was too long and got cut off. Ask for less at a time.')
      const text = reply.content.map((block) => (block.type === 'text' ? block.text : '')).join('')
      if (!text.trim()) throw new Error('Claude sent an empty reply. Try again.')
      return reply.model !== model && !reply.model.startsWith(`${model}-`)
        ? { text, notice: `${model} declined this request, so ${reply.model} answered it.` }
        : { text }
    } catch (error) {
      throw claudeError(error, model)
    }
  }

  private async isRunning(): Promise<boolean> {
    try {
      await this.ollamaJson('GET', '/api/tags')
      return true
    } catch {
      return false
    }
  }

  /** Installs and starts Ollama if it's needed, then downloads a model. */
  async setUp(model: string, pc: Pc, onProgress: (download: ModelDownload) => void): Promise<void> {
    if (this.settingUp) throw new Error('The AI is already being set up.')
    const { signal } = (this.settingUp = new AbortController())
    try {
      await setUpLocalAi({
        pc, onProgress, signal,
        isRunning: () => this.isRunning(),
        downloadModel: (report) => this.downloadModel(model, report, signal)
      })
    } catch (error) {
      if (signal.aborted) throw new Error('Setup was cancelled.')
      throw error
    } finally {
      this.settingUp = null
    }
  }

  /** Downloads an Ollama model, reporting how far it has got. */
  private async downloadModel(model: string, onProgress: (download: ModelDownload) => void, signal: AbortSignal): Promise<void> {
    const response = await this.ollama('POST', '/api/pull', { model, stream: true }, signal)
    // Each file reports its own size, so add them up.
    const files = new Map<string, { total: number; completed: number }>()
    let finished = false
    let waiting = ''
    const read = (line: string) => {
      if (!line.trim()) return
      const part = JSON.parse(line)
      if (part.error) throw new Error(`Ollama couldn’t download the model: ${part.error}`)
      if (part.status === 'success') finished = true
      if (part.digest && part.total) files.set(part.digest, { total: part.total, completed: part.completed ?? 0 })
      const sizes = [...files.values()]
      const total = sizes.reduce((sum, f) => sum + f.total, 0)
      onProgress({ percent: total ? Math.floor((100 * sizes.reduce((sum, f) => sum + f.completed, 0)) / total) : null })
    }
    response.setEncoding('utf8')
    for await (const piece of response) {
      const lines = (waiting + piece).split('\n')
      waiting = lines.pop()!
      lines.forEach(read)
    }
    read(waiting)
    if (!finished) throw new Error('The download stopped before it finished. Try again.')
  }

  cancelSetUp(): void {
    this.settingUp?.abort()
  }

  private async askOllama(request: AiRequest, signal: AbortSignal): Promise<AiReply> {
    const { ollamaModel: model, ollamaContext } = this.settings()
    if (!model) throw new Error('Choose an Ollama model in Settings first.')
    const info = await this.ollamaJson('POST', '/api/show', { model })
    const canThink = (info.capabilities ?? []).includes('thinking')
    const messages = [{ role: 'system', content: request.system }, ...request.messages].map((m, i, all) =>
      request.images?.length && i === all.length - 1 ? { ...m, images: request.images.map((url) => splitDataUrl(url).data) } : m
    )
    const response = await this.ollama('POST', '/api/chat', {
      model,
      messages,
      stream: true,
      // Give an error instead of silently dropping part of the prompt.
      truncate: false,
      shift: false,
      ...(request.schema ? { format: ollamaFormat(model, request.schema) } : {}),
      // Thinking would use up the limited context.
      ...(canThink ? { think: false } : {}),
      options: {
        num_ctx: ollamaContext,
        num_predict: this.ollamaOutput(),
        ...(request.schema ? { temperature: 0.2 } : {})
      }
    }, signal)

    let text = ''
    let end: any
    let waiting = ''
    const read = (line: string) => {
      if (!line.trim()) return
      const part = JSON.parse(line)
      if (part.error) throw new Error(ollamaMessage(part.error))
      const delta = part.message?.content ?? ''
      if (delta) {
        text += delta
        request.onDelta?.(delta)
      }
      if (part.done) end = part
    }
    response.setEncoding('utf8')
    for await (const piece of response) {
      const lines = (waiting + piece).split('\n')
      waiting = lines.pop()!
      lines.forEach(read)
    }
    read(waiting)
    if (!end) throw new Error('Ollama stopped before finishing its reply. Try again.')
    if (end.done_reason === 'length') {
      throw new Error('The reply was cut off. Ask for less at a time, or raise the Ollama context size in Settings.')
    }
    if (!text.trim()) throw new Error('Ollama sent an empty reply. Try again, or use another model.')
    return { text }
  }

  /** Uses http rather than fetch, which times out while large models load. */
  private ollama(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<http.IncomingMessage> {
    const base = this.settings().ollamaUrl.replace(/\/+$/, '')
    return new Promise((resolve, reject) => {
      const url = new URL(base + path)
      const send = url.protocol === 'https:' ? https.request : http.request
      const payload = body === undefined ? undefined : JSON.stringify(body)
      const request = send(
        url,
        {
          method,
          signal,
          headers: payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}
        },
        async (response) => {
          if (response.statusCode === 200) return resolve(response)
          try {
            let text = ''
            for await (const part of response) text += part
            let message = text
            try {
              message = JSON.parse(text).error ?? text
            } catch {
              // Not JSON, so use the text as it is.
            }
            reject(new Error(ollamaMessage(message || `error ${response.statusCode}`)))
          } catch (error) {
            reject(error)
          }
        }
      )
      request.on('error', (error) =>
        reject(signal?.aborted ? error : new Error(`Couldn’t connect to Ollama at ${base}. Make sure it’s running.`))
      )
      request.end(payload)
    })
  }

  private async ollamaJson(method: string, path: string, body?: unknown): Promise<any> {
    const response = await this.ollama(method, path, body, AbortSignal.timeout(15_000))
    let text = ''
    for await (const part of response) text += part
    try {
      return JSON.parse(text)
    } catch {
      throw new Error('That address didn’t respond like Ollama. Check it in Settings.')
    }
  }
}

function splitDataUrl(url: string): { mime: string; data: string } {
  const match = url.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/)
  if (!match) throw new Error('One of the images couldn’t be read.')
  return { mime: match[1], data: match[2] }
}

function ollamaMessage(message: string): string {
  if (/not found/i.test(message)) return `Ollama doesn’t have this model. Choose another in Settings. (${message})`
  if (/context|too long|exceed/i.test(message)) {
    return `That’s too much text for this model. Use less text, or raise the Ollama context size in Settings. (${message})`
  }
  return `Ollama error: ${message}`
}

function claudeError(error: unknown, model: string): Error {
  if (error instanceof Anthropic.AuthenticationError) return new Error('Claude didn’t accept your API key. Check it in Settings.')
  if (error instanceof Anthropic.PermissionDeniedError) return new Error('Your Claude API key doesn’t have permission to do this.')
  if (error instanceof Anthropic.NotFoundError) return new Error(`“${model}” isn’t available. Choose another Claude model in Settings.`)
  if (error instanceof Anthropic.RateLimitError) return new Error('You’ve reached your Claude usage limit. Wait a moment, then try again.')
  if (error instanceof Anthropic.APIConnectionError) return new Error('Couldn’t connect to Claude. Check your internet connection.')
  if (error instanceof Anthropic.APIError) return new Error(`Claude error: ${error.message}`)
  return error as Error
}
