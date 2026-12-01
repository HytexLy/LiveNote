import type { Editor } from '@tiptap/core'
import { ArrowLeft, Check, ImagePlus, Printer, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { docToMarkdown, emptyDoc } from '../shared/noteText'
import { review, type Rating } from '../shared/schedule'
import type { Attempt, CardState, DocNode, ExamQuestion, Flashcard, Mark, PracticeItem, PracticeSet, QuizQuestion } from '../shared/types'
import { api } from './api'
import { collectImages } from './assistant'
import { flushSaves, queueSave } from './autosave'
import { DocView, MarkdownView } from './DocView'
import { plainDoc } from './editor/apply'
import { insertImages, pickImages } from './editor/nodes'
import { RichEditor } from './editor/RichEditor'
import { printOut } from './print'
import { maxMarks, resultOf, untilDue } from './results'
import { attempt as tryTask, messageOf, useStore } from './store'
import { confirmDialog, formatDate, IconButton, openMenu, plural, useLoad } from './ui'

type Question = QuizQuestion | ExamQuestion

const answerText = (value: Attempt['answers'][string] | undefined) =>
  typeof value === 'string' ? value : value && typeof value === 'object' ? docToMarkdown(value) : ''

// Printing

function PrintedSet({ set, solutions }: { set: PracticeSet; solutions: boolean }) {
  return (
    <ol className="printed-set">
      {set.items.map((item, i) => (
        <li key={i}>
          <MarkdownView text={'front' in item ? item.front : item.question} />
          {'type' in item && item.type === 'choice' && (
            <ol type="A">{item.options.map((o, n) => <li key={n}><MarkdownView text={o} /></li>)}</ol>
          )}
          {'type' in item && item.type === 'marks' && <p className="marks">{plural(item.marks, 'mark')}</p>}
          {solutions && (
            <div className="solution">
              <strong>{'front' in item ? 'Answer' : 'Solution'}</strong>
              {'front' in item && <MarkdownView text={item.back} />}
              {'options' in item && (
                <>
                  <MarkdownView text={item.type === 'choice' ? item.options[item.correctIndex] : item.answer} />
                  <MarkdownView text={item.explanation} />
                </>
              )}
              {'solution' in item && (
                <>
                  <MarkdownView text={item.solution} />
                  <strong>Marking guide</strong>
                  <MarkdownView text={item.markingGuide} />
                </>
              )}
            </div>
          )}
        </li>
      ))}
    </ol>
  )
}

function Header({ title, close, set, children }: { title: string; close: () => void; set?: PracticeSet; children?: ReactNode }) {
  const out = (kind: 'pdf' | 'print', solutions: boolean) =>
    void tryTask(() => printOut(kind, set!.title, <PrintedSet set={set!} solutions={solutions} />))
  return (
    <header className="session-head">
      <IconButton label="Back to practice" onClick={close}><ArrowLeft size={18} /></IconButton>
      <h1>{title}</h1>
      {children}
      {set && (
        <IconButton
          label="Print or export"
          onClick={(e) => openMenu(e, [
            { label: 'Export PDF', run: () => out('pdf', false) },
            { label: 'Export PDF with solutions', run: () => out('pdf', true) },
            'line',
            { label: 'Print', run: () => out('print', false) },
            { label: 'Print with solutions', run: () => out('print', true) }
          ])}
        >
          <Printer size={17} />
        </IconButton>
      )}
    </header>
  )
}

// Flashcards

interface QueuedCard { setId: string; card: Flashcard; state: CardState }

const RATINGS: { rating: Rating; label: string }[] = [
  { rating: 'again', label: 'Again' },
  { rating: 'hard', label: 'Hard' },
  { rating: 'good', label: 'Good' },
  { rating: 'easy', label: 'Easy' }
]

async function loadCards(setIds: string[], dueOnly: boolean): Promise<QueuedCard[]> {
  const now = Date.now()
  const sets = await Promise.all(setIds.map((id) => api.getSet(id)))
  return sets
    .flatMap(({ set, cards }) => cards.map((state) => ({ setId: set.id, card: set.items[state.index] as Flashcard, state })))
    .filter((c) => c.card && (!dueOnly || c.state.due <= now))
    .sort((a, b) => a.state.due - b.state.due)
}

function Cards({ initial, scheduled }: { initial: QueuedCard[]; scheduled: boolean }) {
  const [queue, setQueue] = useState(initial)
  const [flipped, setFlipped] = useState(false)
  const [done, setDone] = useState(0)
  const [saving, setSaving] = useState(false)
  const current = queue[0]

  const next = async (rating: Rating) => {
    if (!current || saving) return
    let { state } = current
    if (scheduled) {
      setSaving(true)
      const cards = await tryTask(() => api.rateCard(current.setId, state.index, rating))
      setSaving(false)
      if (!cards) return
      state = cards.find((c) => c.index === state.index) ?? state
    }
    // Cards the user didn't know come back at the end.
    setQueue((all) => [...all.slice(1), ...(rating === 'again' ? [{ ...current, state }] : [])])
    if (rating !== 'again') setDone((n) => n + 1)
    setFlipped(false)
  }
  const choices = scheduled ? RATINGS : [{ rating: 'again' as const, label: 'Not yet' }, { rating: 'good' as const, label: 'Got it' }]

  const handler = useRef<(event: KeyboardEvent) => void>(() => {})
  handler.current = (event) => {
    const { dialogs, menu, view } = useStore.getState()
    if (dialogs.length || menu || view !== 'practice' || event.ctrlKey || event.altKey || event.metaKey || event.repeat) return
    const choice = choices[Number(event.key) - 1]
    if (flipped && choice) void next(choice.rating)
    else if (event.key === ' ' && !(event.target instanceof HTMLButtonElement)) setFlipped(!flipped)
    else return
    event.preventDefault()
  }
  useEffect(() => {
    const listener = (event: KeyboardEvent) => handler.current(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  if (!current) {
    return (
      <div className="empty">
        <h2>{done ? 'All done' : 'No cards to review'}</h2>
        <p>{done ? `You reviewed ${plural(done, 'card')}.` : 'There’s nothing due right now.'}</p>
      </div>
    )
  }
  const now = Date.now()
  return (
    <div className="flashcards">
      <p className="hint">{plural(queue.length, 'card')} left{!scheduled && '. This doesn’t change when cards are due.'}</p>
      <div className="flashcard">
        <MarkdownView text={current.card.front} />
        {flipped && <div className="flashcard-back" role="status"><MarkdownView text={current.card.back} /></div>}
      </div>
      {flipped ? (
        <div className="ratings">
          {choices.map(({ rating, label }, i) => (
            <button key={rating} type="button" disabled={saving} title={`Press ${i + 1}`} onClick={() => void next(rating)}>
              {label}
              {scheduled && <small>{untilDue(review(current.state, rating, now).due - now)}</small>}
            </button>
          ))}
        </div>
      ) : (
        <button type="button" className="primary" autoFocus key={done} onClick={() => setFlipped(true)}>Show answer</button>
      )}
      <p className="hint">Press Space to show the answer, then a number to rate it.</p>
    </div>
  )
}

export function CardSession({ title, setIds, dueOnly, close, set }: {
  title: string; setIds: string[]; dueOnly: boolean; close: () => void; set?: PracticeSet
}) {
  const { data, error } = useLoad(() => loadCards(setIds, dueOnly), [])
  return (
    <div className="session">
      <Header title={title} close={close} set={set} />
      {error && <p className="notice error" role="alert">{error}</p>}
      {data && <Cards initial={data} scheduled={dueOnly} />}
    </div>
  )
}

// Marks

function MarkView({ mark, item }: { mark: Mark; item: Question }) {
  return (
    <div className="mark-result" role="status">
      {mark.grade && <p className="score">Estimated grade: {mark.grade}</p>}
      {!mark.grade && mark.awarded !== null && (
        <p className="score">{item.type === 'choice' ? (mark.awarded ? 'Correct' : 'Incorrect') : `Estimated mark: ${mark.awarded}/${maxMarks(item)}`}</p>
      )}
      {mark.feedback && <MarkdownView text={mark.feedback} />}
      {mark.improvements && <><strong>How to improve</strong><MarkdownView text={mark.improvements} /></>}
      {mark.notice && <p className="notice">{mark.notice}</p>}
    </div>
  )
}

const ESTIMATE = 'Results are AI estimates, not official SACE results.'

function AiNote() {
  const ai = useStore((s) => s.ai)
  if (!ai) return null
  if (!ai.ready) return <p className="notice">{ai.message ?? 'Set up AI in Settings to have written answers marked.'}</p>
  return <p className="hint">{ai.online && 'Marking sends your answers and images online. '}{ESTIMATE}</p>
}

/** Keeps an attempt and saves every change. */
function useAttempt(set: PracticeSet, initial: Attempt) {
  const latest = useRef(initial)
  const [attempt, setAttempt] = useState(initial)
  const update = (change: (attempt: Attempt) => Partial<Attempt>) => {
    latest.current = { ...latest.current, ...change(latest.current) }
    setAttempt(latest.current)
    queueSave(`attempt-${initial.id}`, () =>
      api.saveAttempt(latest.current, latest.current.finished ? resultOf(set.items, latest.current) : null))
  }
  return { attempt, latest, update }
}

/** Marks answers with the AI, and stops if the user leaves. */
function useMarker(notebookId: string) {
  const request = useRef<string | null>(null)
  const stop = () => {
    if (request.current) void api.cancelAi(request.current).catch(() => {})
    request.current = null
  }
  useEffect(() => stop, [])
  /** Returns null if it was stopped. */
  const mark = async (question: Question, answer: Attempt['answers'][string] | undefined): Promise<Mark | null> => {
    const id = crypto.randomUUID()
    request.current = id
    try {
      const { images, notice } = await collectImages(answer && typeof answer === 'object' ? answer : null)
      if (request.current !== id) return null
      const result = await api.mark({ requestId: id, notebookId, question, answer: answerText(answer), images })
      if (request.current !== id) return null
      return notice ? { ...result, notice: [notice, result.notice].filter(Boolean).join(' ') } : result
    } catch (error) {
      if (request.current !== id) return null
      throw error
    } finally {
      if (request.current === id) request.current = null
    }
  }
  return { mark, stop }
}

function QuestionNav({ items, attempt, index, go }: { items: PracticeItem[]; attempt: Attempt; index: number; go: (index: number) => void }) {
  return (
    <nav className="question-nav" aria-label="Questions">
      {items.map((_, i) => {
        const marked = !!attempt.marks[i]
        const answered = attempt.answers[i] !== undefined
        return (
          <button
            key={i} type="button" aria-current={i === index ? 'step' : undefined}
            className={marked ? 'marked' : answered ? 'answered' : ''}
            aria-label={`Question ${i + 1}${marked ? ', marked' : answered ? ', answered' : ''}`}
            onClick={() => go(i)}
          >
            {i + 1}
          </button>
        )
      })}
    </nav>
  )
}

// Quizzes

function Quiz({ set, initial }: { set: PracticeSet; initial: Attempt }) {
  const items = set.items as QuizQuestion[]
  const { attempt, latest, update } = useAttempt(set, initial)
  const { mark, stop } = useMarker(set.notebookId)
  const ready = useStore((s) => s.ai?.ready)
  const [index, setIndex] = useState(() => Math.max(0, items.findIndex((_, i) => !initial.marks[i])))
  const [marking, setMarking] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const item = items[index]
  const answer = attempt.answers[index]
  const result = attempt.marks[index]

  const setMark = (i: number, value: Mark) => update((a) => {
    const marks: Attempt['marks'] = { ...a.marks, [i]: value }
    return { marks, finished: items.every((_, n) => marks[n]) }
  })
  const check = async () => {
    const i = index
    setMarking(i)
    setError(null)
    try {
      const value = await mark(item, latest.current.answers[i])
      if (value) setMark(i, value)
    } catch (e) {
      setError(messageOf(e))
    }
    setMarking(null)
  }

  return (
    <div className="questions">
      {attempt.finished && <p className="score" role="status">{resultOf(items, attempt)}</p>}
      <QuestionNav items={items} attempt={attempt} index={index} go={(i) => { setIndex(i); setError(null) }} />
      <div className="question"><MarkdownView text={item.question} /></div>
      {item.type === 'choice' ? (
        <div className="options">
          {item.options.map((option, n) => (
            <button
              key={`${index}-${n}`} type="button" disabled={!!result}
              className={result ? (n === item.correctIndex ? 'right' : n === answer ? 'wrong' : '') : ''}
              aria-pressed={answer === n}
              onClick={() => {
                const i = index
                update((a) => ({ answers: { ...a.answers, [i]: n } }))
                setMark(i, { awarded: n === item.correctIndex ? 1 : 0, grade: null, feedback: '', improvements: '' })
              }}
            >
              <span className="option-letter">{String.fromCharCode(65 + n)}</span>
              <MarkdownView text={option} />
              {result && n === item.correctIndex && <Check size={18} aria-label="Correct answer" />}
              {result && n === answer && n !== item.correctIndex && <X size={18} aria-label="Your answer" />}
            </button>
          ))}
        </div>
      ) : (
        <>
          <label className="field">
            Your answer
            <textarea
              key={index} rows={3} value={answerText(answer)} disabled={!!result || marking !== null}
              onChange={(e) => {
                const { value } = e.target
                update((a) => ({ answers: { ...a.answers, [index]: value } }))
              }}
            />
          </label>
          {!result && (
            <div className="button-row">
              {marking === index
                ? <button type="button" onClick={stop}>Stop</button>
                : <button type="button" className="primary" disabled={!ready || marking !== null || !answerText(answer).trim()} onClick={() => void check()}>Check answer</button>}
              <button
                type="button" className="quiet" disabled={marking !== null}
                onClick={() => setMark(index, { awarded: null, grade: null, feedback: '', improvements: '', skipped: true, notice: 'You skipped this question, so it isn’t counted.' })}
              >
                Skip and show the answer
              </button>
              {marking === index && <span className="working" role="status">Marking…</span>}
            </div>
          )}
          <AiNote />
        </>
      )}
      {error && <p className="notice error" role="alert">{error}</p>}
      {result && (
        <>
          <MarkView mark={result} item={item} />
          <div className="solution">
            {item.type === 'short' && <><strong>Answer</strong><MarkdownView text={item.answer} /></>}
            <strong>Explanation</strong>
            <MarkdownView text={item.explanation} />
          </div>
        </>
      )}
      <div className="question-foot">
        <button type="button" disabled={index === 0 || marking !== null} onClick={() => setIndex(index - 1)}>Previous</button>
        <button type="button" disabled={index === items.length - 1 || marking !== null} className={result ? 'primary' : ''} onClick={() => setIndex(index + 1)}>Next</button>
      </div>
    </div>
  )
}

// Exam-style questions

function Exam({ set, initial }: { set: PracticeSet; initial: Attempt }) {
  const items = set.items as ExamQuestion[]
  const { attempt, latest, update } = useAttempt(set, initial)
  const { mark, stop } = useMarker(set.notebookId)
  const ready = useStore((s) => s.ai?.ready)
  const [index, setIndex] = useState(0)
  const [marking, setMarking] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const editor = useRef<Editor | null>(null)
  const item = items[index]
  const answer = attempt.answers[index]
  const result = attempt.marks[index]
  const locked = attempt.finished || marking !== null

  const run = async (indexes: number[]) => {
    setError(null)
    for (const i of indexes) {
      setMarking(i)
      try {
        const value = await mark(items[i], latest.current.answers[i])
        if (!value) break
        update((a) => {
          const marks: Attempt['marks'] = { ...a.marks, [i]: value }
          return { marks, finished: items.every((_, n) => marks[n]) }
        })
      } catch (e) {
        setError(`Question ${i + 1} couldn’t be marked. ${messageOf(e)}`)
        break
      }
    }
    setMarking(null)
  }

  const finish = async () => {
    const blank = items.filter((_, i) => latest.current.answers[i] === undefined).length
    if (blank) {
      const ok = await confirmDialog({
        title: 'Mark your answers?', message: `You haven’t answered ${plural(blank, 'question')}. You can’t change your answers once they’ve all been marked.`,
        confirm: 'Mark answers', cancel: 'Keep working'
      })
      if (!ok) return
    }
    await run(items.flatMap((_, i) => (latest.current.marks[i] ? [] : [i])))
  }

  return (
    <div className="questions">
      {attempt.finished && <p className="score" role="status">{resultOf(items, attempt)}</p>}
      <QuestionNav items={items} attempt={attempt} index={index} go={setIndex} />
      <div className="question">
        <MarkdownView text={item.question} />
        <p className="marks">{item.type === 'essay' ? 'Graded using performance standards' : plural(item.marks, 'mark')}</p>
      </div>
      {locked ? (
        <div className="answer">
          <strong>Your answer</strong>
          {answer && typeof answer === 'object' ? <DocView doc={answer} /> : <p className="hint">No answer</p>}
        </div>
      ) : (
        <div className="answer-editor">
          <RichEditor
            key={index} label={`Answer to question ${index + 1}`} placeholder="Write your answer…"
            content={answer && typeof answer === 'object' ? answer : emptyDoc()}
            onEditor={(e) => { editor.current = e }}
            onChange={(doc) => update((a) => {
              const { [index]: _old, ...marks } = a.marks
              return { answers: { ...a.answers, [index]: plainDoc(doc) as DocNode }, marks }
            })}
          />
          <button
            type="button" className="add-photo"
            onClick={() => void pickImages().then((files) => editor.current && insertImages(editor.current, files))}
          >
            <ImagePlus size={16} /> Add a photo of your work
          </button>
        </div>
      )}
      {result && <MarkView mark={result} item={item} />}
      {error && <p className="notice error" role="alert">{error}</p>}
      <details key={`${index}-${!!result}`} open={!!result} className="solution">
        <summary>Solution and marking guide</summary>
        <MarkdownView text={item.solution} />
        <strong>Marking guide</strong>
        <MarkdownView text={item.markingGuide} />
      </details>
      <div className="question-foot">
        <button type="button" disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous</button>
        <button type="button" disabled={index === items.length - 1} onClick={() => setIndex(index + 1)}>Next</button>
        <span className="spacer" />
        {marking !== null ? (
          <>
            <span className="working" role="status">Marking question {marking + 1} of {items.length}…</span>
            <button type="button" onClick={stop}>Stop</button>
          </>
        ) : attempt.finished
          ? <button type="button" disabled={!ready} onClick={() => void run([index])}>Mark this question again</button>
          : <button type="button" className="primary" disabled={!ready} onClick={() => void finish()}>Mark answers</button>}
      </div>
      <AiNote />
    </div>
  )
}

/** A quiz or exam-style set, with its current and earlier attempts. */
function Attempts({ set }: { set: PracticeSet }) {
  const [openId, setOpenId] = useState<string | null>(null)
  const { data, error, loading, reload } = useLoad(async () => {
    await flushSaves()
    const all = await api.attempts(set.id)
    return all.length ? all : [await api.startAttempt(set.id)]
  }, [openId])
  if (error) {
    return (
      <div className="empty">
        <p role="alert">{error}</p>
        <button type="button" onClick={reload}>Try again</button>
      </div>
    )
  }
  if (!data || loading) return null
  const open = data.find((a) => a.id === openId) ?? data[0]
  return (
    <>
      <div className="attempt-bar">
        {data.length > 1 && (
          <label>
            Attempt{' '}
            <select value={open.id} onChange={(e) => setOpenId(e.target.value)}>
              {data.map((a) => <option key={a.id} value={a.id}>{formatDate(a.createdAt)}{a.finished ? `: ${resultOf(set.items, a)}` : ' (not finished)'}</option>)}
            </select>
          </label>
        )}
        <button
          type="button" className="quiet"
          onClick={() => void tryTask(async () => {
            await flushSaves()
            // An attempt that hasn't been used yet can be opened instead.
            const unused = (await api.attempts(set.id)).find((a) => !Object.keys(a.answers).length && !Object.keys(a.marks).length)
            setOpenId((unused ?? (await api.startAttempt(set.id))).id)
          })}
        >
          Start a new attempt
        </button>
      </div>
      {set.kind === 'quiz' ? <Quiz key={open.id} set={set} initial={open} /> : <Exam key={open.id} set={set} initial={open} />}
    </>
  )
}

export function SetSession({ id, close }: { id: string; close: () => void }) {
  const { data, error } = useLoad(() => api.getSet(id), [])
  if (data?.set.kind === 'flashcards') {
    return <CardSession title={data.set.title} set={data.set} setIds={[id]} dueOnly={false} close={close} />
  }
  return (
    <div className="session">
      <Header title={data?.set.title ?? ''} close={close} set={data?.set} />
      {error && <p className="notice error" role="alert">{error}</p>}
      {data && <Attempts set={data.set} />}
    </div>
  )
}
