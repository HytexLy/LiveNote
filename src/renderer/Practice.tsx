import { FileQuestion, Layers, ListChecks, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { GenerateRequest, PracticeKind, PracticeSummary, TreeNode } from '../shared/types'
import { AiStatusBar } from './AiPanel'
import { api } from './api'
import { cancelSave, flushSaves } from './autosave'
import { markdownToDoc } from './markdown'
import { CardSession, SetSession } from './PracticeSession'
import { chooseCourse } from './Courses'
import { openSettings } from './Settings'
import { attempt, get, messageOf, notebookOf, openDialog, openNote, refreshTree, set, toast, UNTITLED, useStore } from './store'
import { addNode } from './Tree'
import { confirmDialog, formatDate, IconButton, Modal, plural, useLoad } from './ui'

const KINDS: { kind: GenerateRequest['kind']; label: string; hint: string }[] = [
  { kind: 'summary', label: 'Summary sheet', hint: 'The main points, saved as a note you can edit.' },
  { kind: 'flashcards', label: 'Flashcards', hint: 'Cards that come back when you’re due to review them.' },
  { kind: 'quiz', label: 'Quick quiz', hint: 'Multiple-choice and short-answer questions with instant feedback.' },
  { kind: 'exam', label: 'Exam-style questions', hint: 'Questions with marks, worked solutions and marking guides.' }
]
const ICONS: Record<PracticeKind, typeof Layers> = { flashcards: Layers, quiz: ListChecks, exam: FileQuestion }
const COUNTS: Record<PracticeKind, number> = { flashcards: 15, quiz: 10, exam: 5 }
const countName = (kind: PracticeKind, count: number) => plural(count, kind === 'flashcards' ? 'card' : 'question')

function Sources({ notebook, tree, chosen, onChange }: {
  notebook: TreeNode; tree: TreeNode[]; chosen: Set<string>; onChange: (chosen: Set<string>) => void
}) {
  const row = (node: TreeNode, depth: number, included: boolean) => {
    const children = tree.filter((n) => n.parentId === node.id).sort((a, b) => a.sort - b.sort)
    const checked = included || chosen.has(node.id)
    return (
      <li key={node.id}>
        <label className="check" style={{ paddingLeft: depth * 20 }}>
          <input
            type="checkbox" checked={checked} disabled={included}
            onChange={(e) => {
              const next = new Set(chosen)
              if (e.target.checked) next.add(node.id)
              else next.delete(node.id)
              onChange(next)
            }}
          />
          {depth === 0 ? `Everything in ${node.title || UNTITLED.notebook}` : node.title || UNTITLED[node.kind]}
        </label>
        {children.length > 0 && <ul>{children.map((child) => row(child, depth + 1, checked))}</ul>}
      </li>
    )
  }
  return <ul className="sources">{row(notebook, 0, false)}</ul>
}

function CreateDialog({ notebook, close }: { notebook: TreeNode; close: (setId?: string) => void }) {
  const { tree, subjects, ai } = useStore()
  // A course can be chosen while this is open.
  const subject = subjects.find((s) => s.id === (tree.find((n) => n.id === notebook.id) ?? notebook).subjectId)
  const hasExams = !!subject?.docs.some((d) => d.kind === 'exam')
  const [kind, setKind] = useState<GenerateRequest['kind']>('flashcards')
  const [count, setCount] = useState('15')
  const [instructions, setInstructions] = useState('')
  const [useExams, setUseExams] = useState(false)
  const [chosen, setChosen] = useState(new Set([notebook.id]))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const request = useRef<string | null>(null)
  const amount = Number(count)
  const valid = kind === 'summary' || (Number.isInteger(amount) && amount >= 1 && amount <= 30)

  const stop = () => {
    if (request.current) void api.cancelAi(request.current).catch(() => {})
    request.current = null
    setBusy(false)
  }
  useEffect(() => stop, [])

  const create = async () => {
    const requestId = crypto.randomUUID()
    request.current = requestId
    setBusy(true)
    setError(null)
    try {
      await flushSaves()
      const result = await api.generatePractice({
        requestId, notebookId: notebook.id, nodeIds: [...chosen], kind, instructions: instructions.trim(),
        count: kind === 'summary' ? 1 : amount, useExams: useExams && hasExams && kind !== 'summary'
      })
      if (request.current !== requestId) {
        if (result.setId) await api.deleteSet(result.setId)
        return
      }
      if (result.notice) toast(result.notice)
      if (result.setId) close(result.setId)
      else {
        const id = await api.createNode('note', notebook.id, result.title, markdownToDoc(result.markdown ?? ''))
        await refreshTree()
        close()
        await openNote(id)
      }
    } catch (e) {
      if (request.current === requestId) setError(messageOf(e))
    } finally {
      if (request.current === requestId) {
        request.current = null
        setBusy(false)
      }
    }
  }

  return (
    <Modal
      title="Create practice" size="medium" onClose={() => close()}
      footer={
        <>
          {busy && <span className="working grow" role="status">Creating. This can take a few minutes…</span>}
          <button type="button" onClick={() => (busy ? stop() : close())}>{busy ? 'Stop' : 'Cancel'}</button>
          <button type="button" className="primary" disabled={busy || !valid || !chosen.size || !ai?.ready} onClick={() => void create()}>Create</button>
        </>
      }
    >
      <fieldset className="contents" disabled={busy}>
        <fieldset className="choices">
          <legend>Type</legend>
          {KINDS.map((k) => (
            <label key={k.kind} className="choice">
              <input
                type="radio" name="kind" checked={kind === k.kind}
                onChange={() => {
                  setKind(k.kind)
                  if (k.kind !== 'summary') setCount(String(COUNTS[k.kind]))
                }}
              />
              <span>{k.label}<small>{k.hint}</small></span>
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>Notes to use</legend>
          <Sources notebook={notebook} tree={tree} chosen={chosen} onChange={setChosen} />
        </fieldset>
        {kind !== 'summary' && (
          <label className="field small-field">
            {kind === 'flashcards' ? 'Number of cards' : 'Number of questions'} (1 to 30)
            <input type="number" min={1} max={30} value={count} aria-invalid={!valid} onChange={(e) => setCount(e.target.value)} />
          </label>
        )}
        <label className="field">
          Instructions (optional)
          <textarea rows={2} value={instructions} placeholder="Such as: make them harder and focus on graphs" onChange={(e) => setInstructions(e.target.value)} />
        </label>
        {subject ? (
          <>
            {kind !== 'summary' && (
              <label className="check">
                <input type="checkbox" checked={useExams && hasExams} disabled={!hasExams} onChange={(e) => setUseExams(e.target.checked)} />
                Match the style and difficulty of my past exams
              </label>
            )}
            <p className="hint">
              Linked to {subject.name}.{' '}
              {!hasExams && kind !== 'summary' && <button type="button" className="link" onClick={() => openSettings('subjects')}>Import past exams</button>}
            </p>
          </>
        ) : (
          <p className="notice">
            Only your notes will be used, as this notebook isn’t linked to a course.{' '}
            <button type="button" className="link" onClick={() => chooseCourse(notebook)}>Choose a course</button>
          </p>
        )}
        <div><AiStatusBar /></div>
      </fieldset>
      {error && <p className="notice error" role="alert">{error}</p>}
    </Modal>
  )
}

function SetRow({ item, open, reload }: { item: PracticeSummary; open: () => void; reload: () => void }) {
  const Icon = ICONS[item.kind]
  const details = [
    countName(item.kind, item.count),
    item.kind === 'flashcards' ? `${item.due} due` : item.lastResult ? `Last result: ${item.lastResult}` : 'No results yet',
    formatDate(item.createdAt)
  ]
  return (
    <li className="list-row">
      <button type="button" className="row" onClick={open}>
        <Icon size={18} aria-hidden />
        <span className="grow">{item.title}<small className="details">{details.map((d) => <span key={d}>{d}</span>)}</small></span>
      </button>
      <IconButton
        label={`Delete ${item.title}`}
        onClick={async () => {
          const ok = await confirmDialog({
            title: 'Delete this practice set?', message: `“${item.title}” and its results will be deleted. This can’t be undone.`, confirm: 'Delete', danger: true
          })
          if (!ok) return
          await attempt(async () => {
            for (const a of await api.attempts(item.id)) cancelSave(`attempt-${a.id}`)
            await api.deleteSet(item.id)
          })
          reload()
        }}
      >
        <Trash2 size={16} />
      </IconButton>
    </li>
  )
}

type Open = { type: 'set'; id: string } | { type: 'due' } | null

function NotebookPractice({ notebook, sets, reload, onOpen }: {
  notebook: TreeNode; sets: PracticeSummary[]; reload: () => void; onOpen: (open: Open) => void
}) {
  const due = sets.reduce((sum, s) => sum + s.due, 0)
  const create = async () => {
    const id = await openDialog<string>((close) => <CreateDialog notebook={notebook} close={close} />)
    reload()
    if (id) onOpen({ type: 'set', id })
  }
  return (
    <>
      <div className="button-row">
        {due > 0 && <button type="button" className="primary" onClick={() => onOpen({ type: 'due' })}>Review {plural(due, 'due card')}</button>}
        <button type="button" className={due ? '' : 'primary'} onClick={() => void create()}>Create practice</button>
      </div>
      {sets.length ? (
        <ul className="plain-list practice-sets">
          {sets.map((s) => <SetRow key={s.id} item={s} reload={reload} open={() => onOpen({ type: 'set', id: s.id })} />)}
        </ul>
      ) : (
        <p className="hint">Make summary sheets, flashcards, quizzes or exam-style questions from this notebook’s notes.</p>
      )}
    </>
  )
}

export function Practice() {
  const { tree, practiceNotebook, noteId } = useStore()
  const [open, setOpen] = useState<Open>(null)
  const notebooks = tree.filter((n) => n.kind === 'notebook').sort((a, b) => a.sort - b.sort)
  const notebook = notebooks.find((n) => n.id === practiceNotebook)
    ?? notebooks.find((n) => n.id === (noteId && notebookOf(noteId)?.id)) ?? notebooks[0]
  const { data, error, reload } = useLoad(() => api.practiceSets(), [open, tree.length])
  const close = () => void flushSaves().catch(() => {}).then(() => setOpen(null))

  if (!notebook) {
    return (
      <div className="empty">
        <h1>No notebooks yet</h1>
        <p>Create a notebook and write some notes, then come back to practise them.</p>
        <button type="button" className="primary" onClick={() => { set({ view: 'notes' }); void addNode('notebook', null) }}>Create a notebook</button>
      </div>
    )
  }
  const sets = (data ?? []).filter((s) => s.notebookId === notebook.id)
  if (open?.type === 'set') return <SetSession key={open.id} id={open.id} close={close} />
  if (open?.type === 'due') {
    return <CardSession title={`Due cards in ${notebook.title}`} setIds={sets.filter((s) => s.due).map((s) => s.id)} dueOnly close={close} />
  }
  return (
    <div className="practice">
      <header>
        <h1>Practice</h1>
        <select aria-label="Notebook" value={notebook.id} onChange={(e) => set({ practiceNotebook: e.target.value })}>
          {notebooks.map((n) => {
            const due = (data ?? []).filter((s) => s.notebookId === n.id).reduce((sum, s) => sum + s.due, 0)
            return <option key={n.id} value={n.id}>{n.title || UNTITLED.notebook}{due ? ` (${due} due)` : ''}</option>
          })}
        </select>
      </header>
      {error && <p className="notice error" role="alert">{error}</p>}
      {data && (
        <NotebookPractice
          key={notebook.id} notebook={notebook} sets={sets} reload={reload}
          onOpen={(next) => {
            // Stays on this notebook while it's being practised.
            if (get().practiceNotebook !== notebook.id) set({ practiceNotebook: notebook.id })
            setOpen(next)
          }}
        />
      )}
    </div>
  )
}
