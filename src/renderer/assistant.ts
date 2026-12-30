import { docToMarkdown, findNodes } from '../shared/noteText'
import type { ChatTurn, DocNode, NoteAction } from '../shared/types'
import { api } from './api'
import { flushSaves } from './autosave'
import { plainDoc, selectedMarkdown, trackSelection } from './editor/apply'
import { drawImage, sketchToPng } from './SketchView'
import { restoreReply, splitReply } from './summary'
import { get, messageOf, nodeById, showPanel, updateChat, updateEntry, type ChatEntry } from './store'

const MAX_IMAGES = 6
const MAX_SIZE = 1568
const HISTORY = 12

export const LABELS: Record<Exclude<NoteAction, 'chat'>, string> = {
  explain: 'Explain',
  improve: 'Improve',
  graph: 'Make a graph',
  equation: 'Make an equation',
  missed: 'Find what I missed',
  summarise: 'Summarise the transcript'
}

/** Which note each running request belongs to. */
const requests = new Map<string, string>()

/** Turns sketches and images into pictures the AI can see. */
export async function collectImages(doc: DocNode | null): Promise<{ images: string[]; notice?: string }> {
  const nodes = findNodes(doc, ['sketch', 'image'])
  const images: string[] = []
  let failed = 0
  for (const node of nodes.slice(0, MAX_IMAGES)) {
    try {
      if (node.type === 'sketch') images.push(await sketchToPng(node.attrs?.data))
      else {
        const url = await api.imageDataUrl(String(node.attrs?.src))
        if (url) images.push(await drawImage(url, 'image/jpeg', MAX_SIZE))
        else failed++
      }
    } catch {
      failed++
    }
  }
  const notices = [
    nodes.length > MAX_IMAGES && `Only the first ${MAX_IMAGES} sketches and images were used.`,
    failed > 0 && `${failed === 1 ? 'One image' : `${failed} images`} couldn’t be read.`
  ].filter(Boolean)
  return { images, notice: notices.join(' ') || undefined }
}

const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' ') || undefined

/** Earlier messages, leaving out any that failed. */
function historyOf(noteId: string): ChatTurn[] {
  const turns: ChatTurn[] = []
  const entries = get().chats[noteId] ?? []
  for (let i = 0; i + 1 < entries.length; i++) {
    const [user, reply] = [entries[i], entries[i + 1]]
    if (user.role !== 'user' || reply.role !== 'assistant' || reply.error || reply.busy || !reply.text) continue
    turns.push({ role: 'user', content: user.text || user.label || '' }, { role: 'assistant', content: reply.text })
  }
  return turns.slice(-HISTORY)
}

async function request(
  noteId: string, user: { text: string; label?: string }, target: ReturnType<typeof trackSelection>,
  run: (id: string) => Promise<{ text?: string; notice?: string; validity?: Awaited<ReturnType<typeof api.checkValidity>> }>,
  isSummary = false
): Promise<void> {
  const id = crypto.randomUUID()
  updateChat(noteId, (entries) => [
    ...entries,
    { id: crypto.randomUUID(), role: 'user', ...user },
    { id, role: 'assistant', text: '', busy: true, target, isSummary }
  ])
  requests.set(id, noteId)
  showPanel('ai')
  try {
    const result = await run(id)
    updateEntry(noteId, id, () => ({ ...result, busy: false }))
  } catch (error) {
    const message = messageOf(error)
    updateEntry(noteId, id, () => ({ busy: false, error: message === 'Cancelled' ? 'Stopped.' : message }))
  } finally {
    requests.delete(id)
  }
}

export const isBusy = (noteId: string) => (get().chats[noteId] ?? []).some((e) => e.busy)

interface AskOptions {
  message?: string
  useNote?: boolean
  transcript?: string
  /** What an earlier reply would replace. Used instead of the current selection, so a fixed reply replaces the same thing. */
  target?: ReturnType<typeof trackSelection>
}

/** Asks the AI about a note. Nothing is sent until the user asks. */
export async function ask(noteId: string, action: NoteAction, options: AskOptions = {}): Promise<void> {
  const { editor } = get()
  if (isBusy(noteId)) return
  const { message = '', useNote = false, transcript = '' } = options
  const usesSelection = action !== 'missed' && action !== 'summarise'
  const fixing = options.target !== undefined
  const target = options.target ?? (usesSelection && !fixing && editor ? trackSelection(editor) : null)
  // The earlier messages already include what's being fixed.
  const selection = target && editor && !fixing ? selectedMarkdown(editor) : ''
  // "Find what I missed" compares the transcript with the whole note.
  const doc = editor && (useNote || action === 'missed') ? plainDoc(editor.state.doc) : null
  const history = historyOf(noteId)
  const title = nodeById(noteId)?.title ?? ''
  await request(noteId, { text: message, label: action === 'chat' ? undefined : LABELS[action] }, target, async (id) => {
    const { images, notice } = await collectImages(target?.doc ?? doc)
    // The user may have pressed Stop while the images were being prepared.
    if (!requests.has(id)) throw new Error('Cancelled')
    const result = await api.chat({
      requestId: id, action, noteId, noteTitle: title, noteText: doc ? docToMarkdown(doc) : '',
      selection, transcript, images, history, message
    })
    return { text: result.text, notice: join(notice, result.notice) }
  }, action === 'summarise')
}

/** Summarises a long reply, so the user can check it before it's added to the note. */
export async function summariseReply(noteId: string, reply: ChatEntry): Promise<void> {
  if (isBusy(noteId)) return
  await request(noteId, { text: '', label: 'Summarise this for my note' }, reply.target ?? null, async (id) => {
    const result = await api.summariseReply(id, splitReply(reply.text).text)
    return { text: restoreReply(result.text, reply.text), notice: result.notice }
  }, true)
}

/** Checks the selected text for accuracy and against the course’s outline. */
export async function check(noteId: string): Promise<void> {
  const { editor } = get()
  if (!editor || isBusy(noteId)) return
  const target = trackSelection(editor)
  if (!target) return
  const selection = selectedMarkdown(editor)
  const images = findNodes(target.doc, ['sketch', 'image']).length
  await request(noteId, { text: '', label: 'Check the selected text' }, target, async (id) => {
    // Saving first makes sure the check uses this note's latest details.
    await flushSaves().catch(() => {})
    if (!requests.has(id)) throw new Error('Cancelled')
    return {
      validity: await api.checkValidity(id, noteId, selection),
      notice: images ? 'Sketches and images aren’t checked, only text, tables, equations and graphs.' : undefined
    }
  })
}

export function onDelta(requestId: string, text: string): void {
  const noteId = requests.get(requestId)
  if (noteId) updateEntry(noteId, requestId, (e) => (e.busy ? { text: e.text + text } : {}))
}

export function stop(noteId: string): void {
  for (const [id, note] of requests) {
    if (note !== noteId) continue
    requests.delete(id)
    void api.cancelAi(id).catch(() => {})
  }
}
