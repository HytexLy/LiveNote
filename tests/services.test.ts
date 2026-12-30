import { mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { Ai, matchesSchema } from '../src/main/ai'
import { Chunker, cleanTranscript, SAMPLE_RATE, type AudioChunk } from '../src/main/chunker'
import { Store } from '../src/main/db'
import { isUsable, quoteAppears, Tasks } from '../src/main/tasks'
import { docToMarkdown, docToPlain, findNodes } from '../src/shared/noteText'
import { DAY, newCard, review } from '../src/shared/schedule'
import type { DocNode, ExamQuestion, GenerateRequest, QuizQuestion, Settings } from '../src/shared/types'

test('turns notes into Markdown and plain text', () => {
  const text = (value: string, ...marks: string[]): DocNode => ({ type: 'text', text: value, marks: marks.map((type) => ({ type })) })
  const p = (...content: DocNode[]): DocNode => ({ type: 'paragraph', content })
  const doc: DocNode = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [text('Motion')] },
      p(text('Energy is '), { type: 'mathInline', attrs: { latex: 'E=mc^2' } }, text(' always', 'bold')),
      { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('one'))] }, { type: 'listItem', content: [p(text('two'))] }] },
      {
        type: 'table',
        content: [
          { type: 'tableRow', content: [{ type: 'tableHeader', content: [p(text('a|b'))] }, { type: 'tableHeader', content: [p()] }] },
          { type: 'tableRow', content: [{ type: 'tableCell', content: [p(text('1'))] }] }
        ]
      },
      { type: 'sketch', attrs: { data: { items: [{ type: 'text', text: 'slope' }] } } }
    ]
  }
  expect(docToMarkdown(doc)).toBe(
    '## Motion\n\nEnergy is $E=mc^2$ **always**\n\n- one\n- two\n\n| a\\|b |  |\n| --- | --- |\n| 1 |  |\n\n[Sketch labelled: slope]'
  )
  expect(docToPlain(doc)).toContain('slope')
  expect(findNodes(doc, ['tableCell'])).toHaveLength(1)
})

test('schedules flashcards further apart when they are remembered', () => {
  let card = newCard(0, 0)
  const gaps: number[] = []
  for (let i = 0; i < 4; i++) {
    card = review(card, 'good', 0)
    gaps.push(card.due / DAY)
  }
  expect(gaps).toEqual([1, 3, 8, 20])
  expect(review(card, 'again', 0)).toMatchObject({ reps: 0, due: 600_000 })
})

describe('audio', () => {
  const tone = (seconds: number, volume = 0.2) =>
    Float32Array.from({ length: seconds * SAMPLE_RATE }, (_, i) => Math.sin(i / 10) * volume)
  const run = (...parts: Float32Array[]) => {
    const chunker = new Chunker()
    const chunks: AudioChunk[] = []
    for (const part of parts) {
      for (let i = 0; i < part.length; i += 1600) chunks.push(...chunker.push(part.slice(i, i + 1600)))
    }
    const last = chunker.flush()
    return last ? [...chunks, last] : chunks
  }

  test('splits at pauses and skips silence', () => {
    const chunks = run(tone(3, 0.0005), tone(3), tone(2, 0.0005), tone(4), tone(5, 0.0005))
    expect(chunks).toHaveLength(2)
    expect(chunks[0].at / 1000).toBeCloseTo(2.7, 1)
    expect(chunks[1].at / 1000).toBeCloseTo(7.7, 1)
  })
  test('never waits more than 12 seconds and keeps all the audio', () => {
    const chunks = run(tone(30))
    expect(Math.max(...chunks.map((c) => c.samples.length))).toBeLessThanOrEqual(12 * SAMPLE_RATE)
    expect(chunks.reduce((sum, c) => sum + c.samples.length, 0)).toBeGreaterThan(29.9 * SAMPLE_RATE)
  })
  test('ignores silence and clicks', () => {
    expect(run(tone(10, 0.0005))).toEqual([])
    expect(run(tone(1, 0.0005), tone(0.05), tone(3, 0.0005))).toEqual([])
  })
  test('removes markers for non-speech', () => {
    expect(cleanTranscript(' [BLANK_AUDIO] ')).toBe('')
    expect(cleanTranscript('(music) Newton’s second law ')).toBe('Newton’s second law')
  })
})

test('checks quotes word for word', () => {
  const source = 'Students  use the equation — and explain that “velocity” is constant.'
  expect(quoteAppears('explain that "velocity" is constant', source)).toBe(true)
  expect(quoteAppears('explain that velocity changes', source)).toBe(false)
  expect(quoteAppears('is', source)).toBe(false)
})

test('rejects unusable questions and replies', () => {
  const quiz: QuizQuestion = { type: 'choice', question: 'q', options: ['a', 'b'], correctIndex: 1, answer: 'b', explanation: '' }
  expect(isUsable('quiz', quiz)).toBe(true)
  expect(isUsable('quiz', { ...quiz, correctIndex: 2 })).toBe(false)
  expect(isUsable('quiz', { ...quiz, options: ['a', 'a '] })).toBe(false)
  const exam: ExamQuestion = { type: 'marks', question: 'q', marks: 0, solution: 's', markingGuide: '' }
  expect(isUsable('exam', exam)).toBe(false)
  expect(isUsable('exam', { ...exam, type: 'essay' })).toBe(true)
  const schema = { type: 'object', properties: { a: { type: 'array', items: { type: 'string', enum: ['x'] } } } }
  expect(matchesSchema(schema, { a: ['x'] })).toBe(true)
  expect(matchesSchema(schema, { a: ['y'] })).toBe(false)
  expect(matchesSchema(schema, {})).toBe(false)
})

describe('AI tools with Ollama', () => {
  let dir: string
  let store: Store
  let server: http.Server
  let settings: Settings
  let ai: Ai
  let tasks: Tasks
  let reply: string
  let last: any
  let capabilities: string[]
  let doneReason: string
  let streamed: string

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'livenote-'))
    store = new Store(join(dir, 'test.db'))
    capabilities = ['completion']
    doneReason = 'stop'
    streamed = ''
    last = undefined
    server = http.createServer(async (request, response) => {
      let body = ''
      for await (const part of request) body += part
      if (request.url === '/api/tags') {
        return response.end(JSON.stringify({ models: [{ name: 'test:latest' }, { name: 'big:cloud', remote_host: 'https://ollama.com' }] }))
      }
      if (request.url === '/api/show') return response.end(JSON.stringify({ capabilities }))
      last = JSON.parse(body)
      if (reply === 'HANG') return response.flushHeaders()
      const data = Buffer.from(
        [...reply].map((c) => JSON.stringify({ message: { content: c } })).join('\n') + '\n' +
        JSON.stringify({ done: true, done_reason: doneReason, message: { content: '' } })
      )
      // Send odd-sized pieces, so that lines and characters get split.
      for (let i = 0; i < data.length; i += 7) response.write(data.subarray(i, i + 7))
      response.end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    settings = {
      theme: 'system', provider: 'ollama', ollamaUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      ollamaModel: 'test:latest', ollamaContext: 16384, claudeModel: 'claude-opus-5-5', claudeFallback: true,
      whisperModel: 'small', backupDir: '', micId: '', region: 'SA', level: 'year12', showModels: false
    }
    ai = new Ai(() => settings, async () => null)
    tasks = new Tasks(() => store, ai, (_id, text) => (streamed += text), () => settings)
  })
  afterEach(() => {
    server.closeAllConnections()
    server.close()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const chat = { requestId: 'r', action: 'explain' as const, noteId: null, noteTitle: 'T', noteText: 'Some notes', selection: 'x', transcript: '', images: [] as string[], history: [], message: '' }
  const notebook = () => {
    const book = store.createNode('notebook', null, 'Physics')
    store.createNode('note', book, 'Motion', { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Horizontal velocity is constant' }] }] })
    const subject = store.addSubject('Physics', 'Stage 2')
    store.setNotebookSubject(book, subject)
    store.addDoc(subject, 'outline', 'Outline', null, {
      chunks: [{ heading: 'Motion', text: 'The horizontal component of velocity is constant.' }], unreadable: 1
    })
    return book
  }

  test('labels online models', async () => {
    expect((await ai.models('ollama')).map((m) => m.online)).toEqual([false, true])
    expect(await ai.status()).toMatchObject({ ready: true, online: false, vision: false })
    settings.ollamaModel = 'big:cloud'
    expect((await ai.status()).online).toBe(true)
  })

  test('streams replies and sends the context size', async () => {
    reply = 'Velocity → v² 🎉'
    expect((await tasks.chat(chat)).text).toBe(reply)
    expect(streamed).toBe(reply)
    expect(last.options.num_ctx).toBe(16384)
    expect(last.truncate).toBe(false)
  })

  test('only sends images to vision models', async () => {
    reply = 'ok'
    const images = ['data:image/png;base64,AAAA']
    expect((await tasks.chat({ ...chat, images })).notice).toContain('can’t see images')
    expect(last.messages.at(-1).images).toBeUndefined()
    capabilities.push('vision')
    expect((await tasks.chat({ ...chat, images })).notice).toBeUndefined()
    expect(last.messages.at(-1).images).toEqual(['AAAA'])
  })

  test('explains problems instead of cutting text', async () => {
    await expect(tasks.chat({ ...chat, noteText: 'x'.repeat(200_000) })).rejects.toThrow('too much text')
    expect(last).toBeUndefined()
    reply = 'part'
    doneReason = 'length'
    await expect(tasks.chat(chat)).rejects.toThrow('cut off')
    settings.ollamaUrl = 'http://127.0.0.1:9'
    await expect(tasks.chat(chat)).rejects.toThrow('Couldn’t connect')
    settings.provider = 'claude'
    await expect(tasks.chat(chat)).rejects.toThrow('API key')
  })

  test('can be cancelled', async () => {
    reply = 'HANG'
    const result = expect(tasks.chat(chat)).rejects.toThrow('Cancelled')
    while (!last) await new Promise((resolve) => setTimeout(resolve, 10))
    ai.cancel('r')
    await result
  })

  test('validity keeps accuracy and SACE separate, and checks quotes', async () => {
    const book = notebook()
    const id = store.findChunks(store.subjects()[0].id, 'outline', '', 1e6).chunks[0].id
    const claim = { excerpt: 'x', accuracyReason: '', saceReason: '', suggestion: '' }
    reply = JSON.stringify({
      claims: [
        { ...claim, accuracy: 'correct', sace: 'covered', sectionId: id, quote: 'horizontal component of velocity is constant' },
        { ...claim, accuracy: 'incorrect', sace: 'covered', sectionId: id, quote: 'a quote the AI made up' },
        { ...claim, accuracy: 'correct', sace: 'not found', sectionId: 0, quote: '' }
      ]
    })
    const result = await tasks.checkValidity('r', book, 'Velocity is constant')
    expect(result).toMatchObject({ subjectName: 'Stage 2 Physics', hasOutline: true, wholeOutline: true, unreadable: 1 })
    expect(result.claims[0].source?.heading).toBe('Motion')
    expect(result.claims[1]).toMatchObject({ source: null, quoteRejected: true })
    expect(result.claims[2]).toMatchObject({ accuracy: 'correct', sace: 'not found', quoteRejected: false })
    reply = 'not JSON'
    await expect(tasks.checkValidity('r', book, 'x')).rejects.toThrow('right format')
  })

  test('makes practice sets and reports unusable questions', async () => {
    const book = notebook()
    const request: GenerateRequest = { requestId: 'r', notebookId: book, nodeIds: [book], kind: 'flashcards', count: 2, instructions: '', useExams: false }
    reply = JSON.stringify({ items: [{ front: 'a', back: 'b' }, { front: '', back: 'b' }] })
    const result = await tasks.generatePractice(request)
    expect(result.notice).toContain('made 1')
    expect(store.getSet(result.setId!).set.items).toEqual([{ front: 'a', back: 'b' }])
    await expect(tasks.generatePractice({ ...request, nodeIds: [] })).rejects.toThrow('empty')
  })

  test('marks within limits and skips images it can’t see', async () => {
    const book = notebook()
    const question: ExamQuestion = { type: 'marks', question: 'q', marks: 3, solution: 's', markingGuide: 'g' }
    const request = { requestId: 'r', notebookId: book, question, answer: 'answer', images: [] as string[] }
    reply = JSON.stringify({ awarded: 9, feedback: 'f', improvements: 'i' })
    expect((await tasks.mark(request)).awarded).toBe(3)
    expect(await tasks.mark({ ...request, answer: '[Image]', images: ['data:image/png;base64,AAAA'] })).toMatchObject({ skipped: true, awarded: null })
    last = undefined
    expect((await tasks.mark({ ...request, answer: '' })).awarded).toBe(0)
    expect(last).toBeUndefined()
    reply = JSON.stringify({ grade: 'B+', feedback: 'f', improvements: 'i' })
    const essay = await tasks.mark({ ...request, question: { ...question, type: 'essay', marks: 0 } })
    expect(essay).toMatchObject({ grade: 'B+', awarded: null })
    expect(essay.notice).toContain('No performance standards')
  })
})
