import { NodeSelection } from '@tiptap/pm/state'
import { useEditorState } from '@tiptap/react'
import { CircleCheck, CircleHelp, CircleX, Send, Settings2, Square, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { findNodes } from '../shared/noteText'
import type { ClaimCheck, DocNode, Provider, ValidityResult } from '../shared/types'
import { api } from './api'
import { ask, check, LABELS, stop, summariseReply } from './assistant'
import { MarkdownView } from './DocView'
import { findOnce, insertDoc, replaceProblem, replaceRange } from './editor/apply'
import { graphProblem, markdownToDoc } from './markdown'
import { chooseCourse } from './Courses'
import { modelLabel, openSettings } from './Settings'
import { SetUpAi } from './SetUpAi'
import { isLong } from './summary'
import { attempt, changeSettings, get, notebookOf, recall, remember, toast, updateChat, useStore, type ChatEntry } from './store'
import { IconButton, useLoad } from './ui'

/** Lets the user switch AI. Hidden unless it's turned on in Settings. */
function ModelMenus() {
  const { settings, ai } = useStore()
  const provider = settings!.provider
  const model = provider === 'claude' ? settings!.claudeModel : settings!.ollamaModel
  const { data: models, error } = useLoad(() => api.models(provider), [provider, settings!.ollamaUrl, ai?.ready])
  return (
    <>
      <select
        aria-label="AI provider" value={provider}
        onChange={(e) => void attempt(() => changeSettings({ provider: e.target.value as Provider }))}
      >
        <option value="ollama">Ollama</option>
        <option value="claude">Claude</option>
      </select>
      <select
        aria-label="AI model" value={model}
        onChange={(e) => void attempt(() => changeSettings(provider === 'claude' ? { claudeModel: e.target.value } : { ollamaModel: e.target.value }))}
      >
        {!model && <option value="">Choose a model</option>}
        {model && !models?.some((m) => m.id === model) && <option value={model}>{model}</option>}
        {models?.map((m) => <option key={m.id} value={m.id}>{modelLabel(m)}</option>)}
      </select>
      {error && !ai?.message && <p className="notice error" role="alert">{error}</p>}
    </>
  )
}

/** Says whether the AI is ready and where it runs. */
export function AiStatusBar() {
  const { settings, ai, modelDownload } = useStore()
  return (
    <div className="model-picker">
      {settings!.showModels && <ModelMenus />}
      <p className="hint grow">
        {!ai ? 'Checking the AI…' : ai.online
          ? 'Online: what you ask about is sent over the internet.'
          : 'Runs on this PC. Nothing is sent online.'}
        {ai?.ready && !ai.vision && ' It can’t see images.'}
      </p>
      <IconButton label="AI settings" onClick={() => openSettings('ai')}><Settings2 size={16} /></IconButton>
      {ai?.canSetUp || modelDownload ? <SetUpAi /> : ai?.message && <p className="notice error" role="alert">{ai.message}</p>}
    </div>
  )
}

/** A suggestion's buttons. Nothing changes in the note until one is clicked. */
function Apply({ doc, summarise, canSummarise, replace, problem, insertAt }: {
  doc: () => DocNode
  /** Shows a summary to insert instead. Used for long replies. */
  summarise?: () => void
  canSummarise?: boolean
  replace?: () => void
  problem?: string | null
  insertAt?: () => number | undefined
}) {
  const [done, setDone] = useState<string | null>(null)
  const editor = useStore((s) => s.editor)
  if (done) return <p className="hint" role="status">{done}</p>
  const insert = () => {
    if (!editor) return
    try {
      insertDoc(editor, doc(), insertAt?.())
      setDone('Inserted into the note.')
    } catch {
      toast('This couldn’t be inserted into the note.', { error: true })
    }
  }
  return (
    <>
      <div className="apply">
        {replace && (
          <button
            type="button" className="primary" disabled={!editor}
            onClick={() => {
              try {
                replace()
                setDone('Replaced in the note.')
              } catch {
                toast('This couldn’t be replaced. Try Insert instead.', { error: true })
              }
            }}
          >
            Replace
          </button>
        )}
        {summarise
          ? <button type="button" disabled={!editor || !canSummarise} title="You can check the summary before it’s added" onClick={summarise}>Insert summary</button>
          : <button type="button" disabled={!editor} onClick={insert}>Insert</button>}
        <button type="button" className="quiet" onClick={() => setDone('Dismissed.')}>Dismiss</button>
      </div>
      {problem && <p className="hint">{problem}</p>}
    </>
  )
}

const ACCURACY: Record<ClaimCheck['accuracy'], { label: string; icon: ReactNode }> = {
  correct: { label: 'Correct', icon: <CircleCheck size={16} /> },
  incorrect: { label: 'Incorrect', icon: <CircleX size={16} /> },
  uncertain: { label: 'Uncertain', icon: <CircleHelp size={16} /> }
}

function Claim({ claim, result, entry }: { claim: ClaimCheck; result: ValidityResult; entry: ChatEntry }) {
  // Shows the right buttons after the note is edited.
  const editor = useStore((s) => s.editor)
  useEditorState({ editor, selector: ({ editor: e }) => e?.state.doc })
  const target = entry.target
  const usable = !!target && !!editor && target.editor === editor && !editor.isDestroyed
  const findClaim = () => {
    if (!usable) return null
    const found = findOnce(editor.state.doc, claim.excerpt)
    return found && found.from >= target.from && found.to <= target.to ? found : null
  }
  const place = claim.suggestion ? findClaim() : null
  const sace = claim.sace === 'not found'
    ? result.wholeOutline ? 'Not found in the outline' : 'Not found in the sections checked'
    : claim.sace === 'covered' ? 'In the outline' : 'Partly in the outline'
  const doc = () => markdownToDoc(claim.suggestion)
  return (
    <li className="claim">
      <blockquote><MarkdownView text={claim.excerpt} /></blockquote>
      <p className={`verdict ${claim.accuracy}`}>{ACCURACY[claim.accuracy].icon} {ACCURACY[claim.accuracy].label}</p>
      <MarkdownView text={claim.accuracyReason} />
      {result.hasOutline && (
        <>
          <p className="verdict sace">Your course: {sace}</p>
          <MarkdownView text={claim.saceReason} />
          {claim.source && (
            <details>
              <summary>{claim.source.heading || claim.source.docName}</summary>
              <p className="quote">“{claim.source.quote}”</p>
              <small>{claim.source.docName}</small>
            </details>
          )}
          {claim.quoteRejected && <p className="hint">The AI’s quote couldn’t be found in the outline, so this result isn’t confirmed.</p>}
        </>
      )}
      {claim.suggestion && (
        <div className="suggestion">
          <strong>Suggested change</strong>
          <MarkdownView text={claim.suggestion} />
          <Apply
            doc={doc}
            replace={place ? () => {
              const found = findClaim()
              if (!found) throw new Error()
              replaceRange(editor!, found.from, found.to, doc())
            } : undefined}
            problem={place ? null : 'The exact text couldn’t be found once in your selection, so it can’t be replaced.'}
            insertAt={() => (usable ? target.to : undefined)}
          />
        </div>
      )}
    </li>
  )
}

function Validity({ result, entry }: { result: ValidityResult; entry: ChatEntry }) {
  const notebook = useStore((s) => (s.noteId ? notebookOf(s.noteId, s.tree) : undefined))
  if (!result.claims.length) return <p>There were no factual claims to check.</p>
  return (
    <>
      {!result.subjectName ? (
        <p className="notice">
          Only accuracy was checked, as this notebook isn’t linked to a course.{' '}
          {notebook && <button type="button" className="link" onClick={() => chooseCourse(notebook)}>Choose a course</button>}
        </p>
      ) : !result.hasOutline ? (
        <p className="notice">
          Only accuracy was checked, as {result.subjectName} doesn’t have an outline yet.{' '}
          <button type="button" className="link" onClick={() => openSettings('subjects')}>Add one</button>
        </p>
      ) : (
        <p className="hint">
          Checked against {result.subjectName}.
          {!result.wholeOutline && ' Only the most relevant sections were checked.'}
          {result.unreadable > 0 && ` ${result.unreadable} ${result.unreadable === 1 ? 'formula or image' : 'formulas or images'} in the outline couldn’t be read, so content in ${result.unreadable === 1 ? 'it' : 'them'} may show as not found.`}
        </p>
      )}
      <ul className="claims">{result.claims.map((claim, i) => <Claim key={i} {...{ claim, result, entry }} />)}</ul>
      <p className="hint">The AI can make mistakes, so check anything important with your teacher.</p>
    </>
  )
}

/** True if a graph is the only thing in a selection, including inside a list. */
function isOneGraph(node: DocNode): boolean {
  return node.type === 'graph' || (node.content?.length === 1 && isOneGraph(node.content[0]))
}

/** The reply's graph, if it would replace another graph. The AI's explanation is left out. */
function replacementGraph(entry: ChatEntry): DocNode | null {
  if (!entry.target || entry.busy || !isOneGraph(entry.target.doc)) return null
  const graphs = findNodes(markdownToDoc(entry.text), ['graph'])
  return graphs.length === 1 ? { type: 'doc', content: graphs } : null
}

function Reply({ entry, noteId, isLast }: { entry: ChatEntry; noteId: string; isLast: boolean }) {
  const editor = useStore((s) => s.editor)
  useEditorState({ editor, selector: ({ editor: e }) => e?.state.doc })
  const ready = useStore((s) => !!s.ai?.ready && !(s.chats[noteId] ?? []).some((e) => e.busy))
  const { target } = entry
  const problem = target && !entry.busy && !entry.isSummary ? replaceProblem(target, editor) : null
  const doc = () => markdownToDoc(entry.text)
  const done = !entry.busy && !entry.error && !!entry.text
  const badGraph = useMemo(() => (done ? graphProblem(entry.text) : null), [done, entry.text])
  const newGraph = useMemo(() => replacementGraph(entry), [entry])
  const long = useMemo(() => done && !entry.isSummary && isLong(entry.text), [done, entry])
  return (
    <div className="message assistant">
      {entry.text && (entry.busy ? <p className="streaming">{entry.text}</p> : <MarkdownView text={entry.text} />)}
      {entry.validity && <Validity result={entry.validity} entry={entry} />}
      {entry.busy && <p className="working" role="status">{entry.text ? 'Writing…' : 'Working…'}</p>}
      {entry.notice && <p className="notice">{entry.notice}</p>}
      {entry.error && <p className="notice error" role="alert">{entry.error}</p>}
      {badGraph && (
        <>
          <p className="notice error" role="alert">This reply can’t be added to your note, as one of its graphs can’t be drawn. {badGraph}</p>
          {isLast && (
            <div className="apply">
              <button
                type="button" className="primary"
                onClick={() => void ask(noteId, 'chat', {
                  message: `A graph in your last reply can’t be drawn. ${badGraph} Please send the whole reply again with the graph fixed.`,
                  target: target ?? null
                })}
              >
                Ask AI to fix it
              </button>
            </div>
          )}
        </>
      )}
      {done && !badGraph && newGraph && !problem && !entry.isSummary && <p className="hint">Replace only changes the selected graph and leaves out the explanation.</p>}
      {done && !badGraph && (
        <Apply
          doc={doc}
          summarise={long ? () => void summariseReply(noteId, entry) : undefined}
          canSummarise={ready}
          replace={target && !problem && !entry.isSummary ? () => {
            if (replaceProblem(target, get().editor)) throw new Error()
            replaceRange(target.editor, target.from, target.to, newGraph ?? doc())
          } : undefined}
          problem={problem}
          insertAt={() => (target && target.editor === get().editor ? target.to : undefined)}
        />
      )}
    </div>
  )
}

const NO_ENTRIES: ChatEntry[] = []

export function AiPanel({ noteId }: { noteId: string }) {
  const { ai, editor } = useStore()
  const entries = useStore((s) => s.chats[noteId]) ?? NO_ENTRIES
  const selected = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e || e.state.selection.empty) return null
      const { selection } = e.state
      return selection instanceof NodeSelection && selection.node.type.name === 'graph' ? 'graph' : 'text'
    }
  })
  const hasSelection = !!selected
  const [message, setMessage] = useState('')
  const [useNote, setUseNote] = useState(() => recall('use-note', true))
  const log = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const busy = entries.some((e) => e.busy)
  const ready = !!ai?.ready && !!editor

  useEffect(() => {
    if (pinned.current && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [entries])

  const send = () => {
    if (!message.trim() || busy || !ready) return
    pinned.current = true
    void ask(noteId, 'chat', { message: message.trim(), useNote })
    setMessage('')
  }
  const quick = (['explain', 'improve', 'graph', 'equation'] as const).map((action) => (
    <button
      key={action} type="button" disabled={!ready || busy}
      onClick={() => {
        pinned.current = true
        // What's in the message box becomes extra instructions. A description can be enough without the note.
        const canDescribe = action === 'graph' || action === 'equation'
        void ask(noteId, action, { message: message.trim(), useNote: useNote || (!hasSelection && !(canDescribe && message.trim())) })
        setMessage('')
      }}
    >
      {LABELS[action]}
    </button>
  ))

  return (
    <div className="ai-panel">
      <AiStatusBar />
      <div
        className="chat" ref={log} tabIndex={0} role="log" aria-label="AI chat"
        onScroll={(e) => {
          const el = e.currentTarget
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
        }}
      >
        {!entries.length && (
          <div className="chat-empty">
            <p>Ask a question about this note, or select some text and choose an action below.</p>
            <p>You can also describe a graph, such as “an exothermic reaction pathway”. To change a graph in your note, click it and describe the change.</p>
            <p className="hint">Suggestions appear here first. Long replies are summarised before you insert them. Your note only changes when you choose Insert or Replace.</p>
          </div>
        )}
        {entries.map((entry) => entry.role === 'user' ? (
          <div key={entry.id} className="message user">
            {entry.label && <strong>{entry.label}</strong>}
            {entry.text && <p>{entry.text}</p>}
          </div>
        ) : <Reply key={entry.id} {...{ entry, noteId }} isLast={entry === entries.at(-1)} />)}
      </div>
      <div className="composer">
        <div className="scope">
          <span>{hasSelection ? `Using the selected ${selected}` : 'No text selected'}</span>
          <label className="check">
            <input type="checkbox" checked={useNote} onChange={(e) => { setUseNote(e.target.checked); remember('use-note', e.target.checked) }} />
            Use this note
          </label>
        </div>
        {/* Clicking a button keeps the text selected. */}
        <div className="quick-actions" onMouseDown={(e) => e.preventDefault()}>
          <button
            type="button" disabled={!ready || busy || !hasSelection} title={hasSelection ? undefined : 'Select the text to check first'}
            onClick={() => { pinned.current = true; void check(noteId) }}
          >
            Check
          </button>
          {quick}
        </div>
        <div className="message-box">
          <textarea
            rows={2} aria-label="Message" placeholder="Ask a question or describe a graph" value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
              e.preventDefault()
              send()
            }}
          />
          {busy
            ? <IconButton label="Stop" className="primary" onClick={() => stop(noteId)}><Square size={16} /></IconButton>
            : <IconButton label="Send" className="primary" disabled={!message.trim() || !ready} onClick={send}><Send size={16} /></IconButton>}
          <IconButton label="Clear chat" disabled={!entries.length || busy} onClick={() => updateChat(noteId, () => [])}><Trash2 size={16} /></IconButton>
        </div>
      </div>
    </div>
  )
}
