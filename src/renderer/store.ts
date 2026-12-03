import type { Editor } from '@tiptap/core'
import type { ReactNode } from 'react'
import { create } from 'zustand'
import type { AiStatus, ModelDownload, NodeKind, Settings, Subject, TranscriptStatus, TreeNode, ValidityResult, UpdateStatus } from '../shared/types'
import { api } from './api'
import { flushSaves } from './autosave'
import type { Target } from './editor/apply'

export interface Toast { id: number; message: string; error?: boolean; action?: { label: string; run: () => void } }
export type MenuItem = { label: string; run: () => void; danger?: boolean; disabled?: boolean } | 'line'
export interface ChatEntry {
  id: string
  role: 'user' | 'assistant'
  text: string
  /** Short name shown instead of the text sent to the AI. */
  label?: string
  /** The AI is still replying. */
  busy?: boolean
  notice?: string
  error?: string
  validity?: ValidityResult
  /** Already a summary, so it's added to the note as it is. */
  isSummary?: boolean
  /** The text the reply is about, so it can be replaced. */
  target?: Target | null
}

interface State {
  settings: Settings | null
  version: string
  update: UpdateStatus
  tree: TreeNode[]
  subjects: Subject[]
  view: 'notes' | 'practice'
  noteId: string | null
  /** Changes when the open note needs to be loaded again. */
  noteReload: number
  editor: Editor | null
  sidebar: boolean
  panel: 'ai' | 'transcript' | null
  practiceNotebook: string | null
  save: { state: 'saved' | 'saving' | 'error'; message?: string }
  ai: AiStatus | null
  modelDownload: ModelDownload | null
  transcript: TranscriptStatus
  recording: { noteId: string; sessionId: string; startedAt: number } | null
  toasts: Toast[]
  menu: { x: number; y: number; items: MenuItem[] } | null
  dialogs: { id: number; content: ReactNode; close: () => void }[]
  /** The open dialogs' elements, with the top one last. */
  modals: HTMLElement[]
  chats: Record<string, ChatEntry[]>
  print: ReactNode
}

export const useStore = create<State>(() => ({
  settings: null,
  version: '',
  update: { state: 'off' },
  tree: [],
  subjects: [],
  view: 'notes',
  noteId: null,
  noteReload: 0,
  editor: null,
  sidebar: true,
  panel: null,
  practiceNotebook: null,
  save: { state: 'saved' },
  ai: null,
  modelDownload: null,
  transcript: { state: 'idle', pendingSeconds: 0 },
  recording: null,
  toasts: [],
  menu: null,
  dialogs: [],
  modals: [],
  chats: {},
  print: null
}))

export const get = useStore.getState
export const set = useStore.setState

/** Below this width, only one side panel fits next to the page. */
const NARROW = 1060
let counter = 0

// Small things that are only remembered on this PC.

export function remember(key: string, value: unknown): void {
  try {
    localStorage.setItem(`livenote-${key}`, JSON.stringify(value))
  } catch {
    // It isn't important if this can't be saved.
  }
}

export function recall<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(`livenote-${key}`) ?? 'null') as T | null) ?? fallback
  } catch {
    return fallback
  }
}

// Messages, menus and dialogs.

export function toast(message: string, options: Omit<Toast, 'id' | 'message'> = {}): void {
  const id = ++counter
  set((s) => ({ toasts: [...s.toasts.filter((t) => t.message !== message).slice(-2), { id, message, ...options }] }))
  setTimeout(() => dismissToast(id), options.error || options.action ? 10_000 : 5_000)
}

export const dismissToast = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Runs a task and shows any error to the user. Returns undefined if it fails. */
export async function attempt<T>(task: () => Promise<T>): Promise<T | undefined> {
  try {
    return await task()
  } catch (error) {
    toast(messageOf(error), { error: true })
    return undefined
  }
}

/** Opens a dialog and waits for its result. The result is undefined if it's cancelled. */
export function openDialog<T>(render: (close: (value?: T) => void) => ReactNode): Promise<T | undefined> {
  return new Promise((resolve) => {
    const id = ++counter
    const close = (value?: T) => {
      set((s) => ({ dialogs: s.dialogs.filter((d) => d.id !== id) }))
      resolve(value)
    }
    set((s) => ({ menu: null, dialogs: [...s.dialogs, { id, content: render(close), close: () => close() }] }))
  })
}

// Layout.

export function showPanel(panel: State['panel']): void {
  set(panel && window.innerWidth < NARROW ? { panel, sidebar: false } : { panel })
}

export function showSidebar(sidebar: boolean): void {
  set(sidebar && window.innerWidth < NARROW ? { sidebar, panel: null } : { sidebar })
}

export function fitLayout(): void {
  const { sidebar, panel } = get()
  if (window.innerWidth < NARROW && sidebar && panel) set({ sidebar: false })
}

// Notes.

export const nodeById = (id: string | null | undefined) => get().tree.find((n) => n.id === id)

/** A node's parents, starting from its notebook. */
export function parentsOf(id: string, tree = get().tree): TreeNode[] {
  const parents: TreeNode[] = []
  let parentId = tree.find((n) => n.id === id)?.parentId
  while (parentId) {
    const parent = tree.find((n) => n.id === parentId)
    if (!parent || parents.includes(parent)) break
    parents.unshift(parent)
    parentId = parent.parentId
  }
  return parents
}

export const notebookOf = (id: string, tree = get().tree) =>
  parentsOf(id, tree)[0] ?? tree.find((n) => n.id === id && n.kind === 'notebook')

export async function refreshTree(): Promise<void> {
  // A title that hasn't been saved yet would go back to the old one.
  await flushSaves().catch(() => {})
  const tree = await api.tree()
  const { noteId, practiceNotebook } = get()
  set({
    tree,
    ...(noteId && !tree.some((n) => n.id === noteId) && { noteId: null }),
    ...(practiceNotebook && !tree.some((n) => n.id === practiceNotebook) && { practiceNotebook: null })
  })
}

export const refreshSubjects = async () => set({ subjects: await api.subjects() })
export const refreshAi = async () => set({ ai: await api.aiStatus() })

export async function openNote(id: string | null): Promise<void> {
  await attempt(async () => {
    if (id !== get().noteId) {
      await flushSaves()
      set({ noteId: id })
      remember('note', id)
    }
    set({ view: 'notes' })
  })
}

/** Loads the open note again, such as after an earlier version is restored. */
export const reloadNote = () => set((s) => ({ noteReload: s.noteReload + 1 }))

export function setTitle(id: string, title: string): void {
  set((s) => ({ tree: s.tree.map((n) => (n.id === id ? { ...n, title } : n)) }))
}

export const UNTITLED: Record<NodeKind, string> = { notebook: 'New notebook', topic: 'New topic', note: 'Untitled note' }

/** Downloads LiveNote’s own model, then uses it. */
export async function downloadModel(): Promise<void> {
  set({ modelDownload: { percent: null } })
  const settings = await attempt(() => api.downloadModel())
  if (!settings) return
  set({ settings })
  toast('LiveNote’s model is ready to use.')
  await attempt(refreshAi)
}

export async function changeSettings(change: Partial<Settings>): Promise<void> {
  set({ settings: await api.setSettings(change) })
  if (['provider', 'ollamaUrl', 'ollamaModel', 'claudeModel', 'ollamaContext'].some((key) => key in change)) await refreshAi()
}

// AI chats are kept until the app closes.

export function updateChat(noteId: string, change: (entries: ChatEntry[]) => ChatEntry[]): void {
  set((s) => ({ chats: { ...s.chats, [noteId]: change(s.chats[noteId] ?? []) } }))
}

export function updateEntry(noteId: string, id: string, change: (entry: ChatEntry) => Partial<ChatEntry>): void {
  updateChat(noteId, (entries) => entries.map((e) => (e.id === id ? { ...e, ...change(e) } : e)))
}
