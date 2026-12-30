import type { Level, Region } from './regions'

export type NodeKind = 'notebook' | 'topic' | 'note'

export interface TreeNode {
  id: string
  parentId: string | null
  kind: NodeKind
  title: string
  sort: number
  subjectId: string | null
  updatedAt: number
}

/** A TipTap (ProseMirror) document node. */
export interface DocNode {
  type?: string
  text?: string
  attrs?: Record<string, any>
  marks?: { type: string; attrs?: Record<string, any> }[]
  content?: DocNode[]
}

export interface Note {
  id: string
  title: string
  content: DocNode
  updatedAt: number
}

export interface TrashItem { id: string; kind: NodeKind; title: string; deletedAt: number }
export interface Version { id: number; title: string; createdAt: number }
export interface SearchHit { noteId: string; title: string; source: 'note' | 'transcript'; snippet: string }

export interface Segment { id: number; sessionId: string; at: number; text: string }
export interface TranscriptSession { id: string; noteId: string; startedAt: number; segments: Segment[] }

export interface TranscriptStatus {
  state: 'idle' | 'loading' | 'ready' | 'error'
  /** 0-100 while the speech model downloads. */
  progress?: number
  /** Seconds of audio waiting to be transcribed. */
  pendingSeconds: number
  message?: string
}

export interface SubjectDoc {
  id: string
  kind: 'outline' | 'exam'
  name: string
  sourceUrl: string | null
  addedAt: number
  chars: number
  /** Formulas and images that can't be read as text. */
  unreadable: number
}
export interface Subject { id: string; name: string; stage: string; docs: SubjectDoc[] }
export interface CourseLink { id: string; name: string }
/** The stage is empty if one document covers both years. */
export interface OutlineLink { title: string; url: string; stage: string }
export interface CourseOutlines { page: string; outlines: OutlineLink[] }

export interface Chunk { id: number; docName: string; heading: string; text: string }

export type Provider = 'ollama' | 'claude'

export interface Settings {
  theme: 'system' | 'light' | 'dark'
  provider: Provider
  ollamaUrl: string
  ollamaModel: string
  ollamaContext: number
  claudeModel: string
  claudeFallback: boolean
  whisperModel: 'small' | 'base'
  backupDir: string
  micId: string
  /** Empty until the student answers the first-launch questions. */
  region: Region | ''
  level: Level | ''
  /** Shows the provider and model menus next to the AI tools. */
  showModels: boolean
}

/** Someone who has signed in to LiveNote. */
export interface Account { email: string; createdAt: number }

export interface ModelInfo { id: string; label: string; online: boolean }
export interface AiStatus {
  provider: Provider
  model: string
  /** True when notes leave this PC. */
  online: boolean
  vision: boolean
  ready: boolean
  /** The chosen Ollama model isn’t downloaded. */
  missing?: boolean
  /** LiveNote can get this AI ready by itself. */
  canSetUp?: boolean
  message?: string
}

/** LiveNote’s own Ollama model, fine-tuned for SACE notes, graphs and equations. */
export const LIVENOTE_MODEL = 'hytexly/note-1.0:latest'

/** How far setting up the AI has got. Percent is null when it isn't known. */
export interface ModelDownload { percent: number | null; step?: 'program' | 'installing' | 'starting' | 'model' }

export interface ChatTurn { role: 'user' | 'assistant'; content: string }

export type NoteAction = 'chat' | 'explain' | 'improve' | 'graph' | 'equation' | 'missed' | 'summarise'

export interface ChatRequest {
  requestId: string
  action: NoteAction
  noteId: string | null
  noteTitle: string
  noteText: string
  selection: string
  transcript: string
  /** PNG or JPEG data URLs. */
  images: string[]
  history: ChatTurn[]
  message: string
}
export interface ChatResult { text: string; notice?: string }

export interface ClaimCheck {
  excerpt: string
  accuracy: 'correct' | 'incorrect' | 'uncertain'
  accuracyReason: string
  sace: 'covered' | 'partly covered' | 'not found'
  saceReason: string
  suggestion: string
  /** Set only when the quote was found word for word in the outline. */
  source: { docName: string; heading: string; quote: string } | null
  /** The AI gave a quote that couldn't be found in the outline. */
  quoteRejected: boolean
}
export interface ValidityResult {
  claims: ClaimCheck[]
  subjectName: string | null
  hasOutline: boolean
  wholeOutline: boolean
  unreadable: number
}

export interface Flashcard { front: string; back: string }
export interface CardState { index: number; due: number; interval: number; ease: number; reps: number }
export interface QuizQuestion {
  type: 'choice' | 'short'
  question: string
  options: string[]
  correctIndex: number
  answer: string
  explanation: string
}
export interface ExamQuestion {
  type: 'marks' | 'essay'
  question: string
  marks: number
  solution: string
  markingGuide: string
}
export type PracticeKind = 'flashcards' | 'quiz' | 'exam'
export type PracticeItem = Flashcard | QuizQuestion | ExamQuestion
export interface PracticeSet {
  id: string
  notebookId: string
  kind: PracticeKind
  title: string
  items: PracticeItem[]
  createdAt: number
}
export interface PracticeSummary {
  id: string
  notebookId: string
  kind: PracticeKind
  title: string
  count: number
  due: number
  lastResult: string | null
  createdAt: number
}

export interface Mark {
  awarded: number | null
  grade: string | null
  feedback: string
  improvements: string
  /** Says what couldn't be marked, such as images. */
  notice?: string
  /** Not marked, so left out of the total. */
  skipped?: boolean
}
export interface Attempt {
  id: string
  setId: string
  createdAt: number
  finished: boolean
  /** Option index, short answer text, or an editor document. */
  answers: Record<string, number | string | DocNode>
  marks: Record<string, Mark>
}

export interface GenerateRequest {
  requestId: string
  notebookId: string
  nodeIds: string[]
  kind: PracticeKind | 'summary'
  count: number
  instructions: string
  useExams: boolean
}
export interface GenerateResult { title: string; setId?: string; markdown?: string; notice?: string }

export interface MarkRequest {
  requestId: string
  notebookId: string
  question: ExamQuestion | QuizQuestion
  answer: string
  images: string[]
}

export interface GraphVectors {
  /** x and y are where each arrow starts, unless they're joined. dx and dy are the vector's parts. */
  items: {
    x: number; y: number; dx: number; dy: number
    /** Whether it's edited using its x and y parts, not its size and angle. */
    byParts: boolean
    label: string; color: string; dashed: boolean; showValue: boolean
  }[]
  /** Each vector starts where the last one ends. */
  joined: boolean
  resultant: { label: string; color: string; showValue: boolean } | null
  unit: string
  /** How far an arrow goes along the axes for each 1 of its unit. */
  scale: number
  /** Directions are shown as north, east, south and west. */
  compass: boolean
}

export interface GraphSpec {
  title: string
  xMin: number
  xMax: number
  yMin: number
  yMax: number
  xLabel: string
  yLabel: string
  /** Whether each axis shows its numbers and grid lines. */
  xNumbers: boolean
  yNumbers: boolean
  /** Whether both axes use the same scale, so angles look right. */
  equalScale: boolean
  /** True if the values are typical examples, not real data. */
  example: boolean
  functions: { expr: string; label: string; color: string; dashed: boolean }[]
  /** Curves or straight lines that join a list of points. */
  curves: { points: GraphPoint[]; smooth: boolean; label: string; color: string; dashed: boolean }[]
  lines: {
    x1: number; y1: number; x2: number; y2: number
    arrow: 'none' | 'end' | 'both'; label: string; color: string; dashed: boolean
  }[]
  /** Shading between two edges. Each edge is a formula, or a name such as "function 1" or "curve 1". */
  areas: { from: number; to: number; top: string; bottom: string; label: string; color: string }[]
  scatter: { points: GraphPoint[]; bestFit: boolean; label: string; color: string }[]
  /** Categories are at x = 1, 2, 3 and so on. */
  bars: { categories: string[]; series: { values: number[]; label: string; color: string }[] } | null
  histogram: { bins: { from: number; to: number; value: number }[]; label: string; color: string } | null
  vectors: GraphVectors | null
  texts: { x: number; y: number; text: string }[]
  points: { x: number; y: number; label: string }[]
  joinPoints: boolean
}

export type GraphPoint = [x: number, y: number]

export interface BackupFile { path: string; name: string; createdAt: number; size: number }

export type UpdateStatus =
  // Updates are off in tests and during development.
  | { state: 'off' | 'idle' | 'checking' | 'latest' }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string }

export type MainEvent =
  | { type: 'ai-delta'; requestId: string; text: string }
  | { type: 'ai-progress'; requestId: string; text: string }
  | { type: 'segment'; segment: Segment; noteId: string }
  | { type: 'transcript-status'; status: TranscriptStatus }
  | { type: 'backup-error'; message: string }
  | { type: 'update-status'; status: UpdateStatus }
  | { type: 'model-download'; download: ModelDownload | null }
  | { type: 'closing' }
