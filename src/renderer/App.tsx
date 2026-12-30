import { CircleAlert, Mic, PanelLeft, RotateCw, Search, Settings as SettingsIcon, Sparkles, Square, X } from 'lucide-react'
import { Component, useEffect, type ReactNode } from 'react'
import { AiPanel } from './AiPanel'
import { api } from './api'
import { onDelta } from './assistant'
import { flushSaves, watchSaves } from './autosave'
import { NoteView } from './NoteView'
import { Practice } from './Practice'
import { PrintRoot } from './print'
import { stopRecording } from './recorder'
import { SearchDialog } from './SearchDialog'
import { openSettings } from './Settings'
import {
  attempt, fitLayout, get, messageOf, openDialog, openNote, recall, refreshAi, set, showPanel, showSidebar, toast, useStore
} from './store'
import { Elapsed, TranscriptPanel } from './TranscriptPanel'
import { addNode, newNoteParent, Tree } from './Tree'
import { IconButton, Overlays } from './ui'
import { Welcome } from './Welcome'

const openSearch = () => void openDialog((close) => <SearchDialog close={close} />)

const newNote = () => {
  const parent = newNoteParent()
  void (parent ? addNode('note', parent) : addNode('notebook', null))
}

/** Saves everything before the app closes. */
async function finishUp(): Promise<void> {
  let problem: string | null = null
  try {
    await stopRecording()
    await flushSaves()
  } catch (error) {
    problem = messageOf(error)
  }
  await api.saved(problem)
}

let started = false

export async function start(): Promise<void> {
  if (!started) {
    started = true
    watchSaves((state, message) => {
      const { save } = get()
      if (save.state !== state || save.message !== message) set({ save: { state, message } })
    })
    window.livenote.onEvent((event) => {
      if (event.type === 'ai-delta') onDelta(event.requestId, event.text)
      else if (event.type === 'transcript-status') set({ transcript: event.status })
      else if (event.type === 'update-status') set({ update: event.status })
      else if (event.type === 'model-download') set({ modelDownload: event.download })
      else if (event.type === 'backup-error') toast(event.message, { error: true })
      else if (event.type === 'closing') void finishUp()
    })
    window.addEventListener('resize', fitLayout)
    window.addEventListener('keydown', (event) => {
      if (!event.ctrlKey || event.shiftKey || event.altKey || get().dialogs.length || !get().settings?.region) return
      if (event.key.toLowerCase() === 'k') openSearch()
      else if (event.key.toLowerCase() === 'n') newNote()
      else return
      event.preventDefault()
    })
  }
  const [boot, tree, subjects] = await Promise.all([api.boot(), api.tree(), api.subjects()])
  const last = recall<string | null>('note', null)
  set({
    settings: boot.settings, version: boot.version, update: boot.update, transcript: boot.transcript, tree, subjects,
    noteId: tree.some((n) => n.id === last && n.kind === 'note') ? last : null
  })
  fitLayout()
  if (boot.backupError) toast(boot.backupError, { error: true })
  void attempt(refreshAi)
}

const SAVE_TEXT = { saved: 'Saved', saving: 'Saving…', error: 'Not saved' }

function TopBar() {
  const { view, sidebar, panel, save, recording, noteId, update } = useStore()
  const togglePanel = (name: 'ai' | 'transcript') => {
    showPanel(panel === name ? null : name)
    if (name === 'ai') void attempt(refreshAi)
  }
  return (
    <header className="top-bar">
      <IconButton label={sidebar ? 'Hide notebooks' : 'Show notebooks'} active={sidebar} onClick={() => showSidebar(!sidebar)}><PanelLeft size={18} /></IconButton>
      <div className="segmented" role="group" aria-label="View">
        <button type="button" aria-pressed={view === 'notes'} onClick={() => set({ view: 'notes' })}>Notes</button>
        <button type="button" aria-pressed={view === 'practice'} onClick={() => set({ view: 'practice' })}>Practice</button>
      </div>
      <button type="button" className="search-button" onClick={openSearch}><Search size={16} /> <span>Search</span> <kbd>Ctrl K</kbd></button>
      <span className="spacer" />
      {recording && (
        <div className="recording" role="status" aria-label="Recording">
          <span className="record-dot" aria-hidden />
          <span className="recording-label">Recording</span>
          <Elapsed since={recording.startedAt} />
          {(recording.noteId !== noteId || view !== 'notes' || panel !== 'transcript') && (
            <button type="button" className="link" onClick={() => void openNote(recording.noteId).then(() => showPanel('transcript'))}>Go to</button>
          )}
          <IconButton label="Stop recording" onClick={() => void stopRecording()}><Square size={14} /></IconButton>
        </div>
      )}
      {update.state === 'ready' && (
        <button
          type="button" className="panel-button" title={`Quillium ${update.version} is ready. It also installs when you close Quillium.`}
          onClick={() => void attempt(() => api.restartToUpdate())}
        >
          <RotateCw size={15} aria-hidden /> Restart to update
        </button>
      )}
      <span className={`save-state ${save.state}`} role="status" title={save.message}>
        {save.state === 'error' && <CircleAlert size={15} aria-hidden />}
        {SAVE_TEXT[save.state]}
        {save.state === 'error' && (
          <button type="button" className="link" onClick={() => void attempt(flushSaves)}>Try again</button>
        )}
      </span>
      {view === 'notes' && noteId && (
        <>
          <button type="button" className="panel-button" aria-pressed={panel === 'ai'} onClick={() => togglePanel('ai')}><Sparkles size={16} /> AI</button>
          <button type="button" className="panel-button" aria-pressed={panel === 'transcript'} onClick={() => togglePanel('transcript')}><Mic size={16} /> Transcript</button>
        </>
      )}
      <IconButton label="Settings" onClick={() => openSettings()}><SettingsIcon size={18} /></IconButton>
    </header>
  )
}

function NoNote() {
  const hasNotebook = useStore((s) => s.tree.some((n) => n.kind === 'notebook'))
  return hasNotebook ? (
    <div className="empty">
      <h1>No note open</h1>
      <p>Choose a note from the tree, or start a new one.</p>
      <button type="button" className="primary" onClick={newNote}>New note</button>
    </div>
  ) : (
    <div className="empty">
      <h1>Create your first notebook</h1>
      <p>Use one for each subject and name it after the subject, such as Physics. Quillium can then find the course outline for you. Everything is saved on this PC as you type.</p>
      <button type="button" className="primary" onClick={() => void addNode('notebook', null)}>Create a notebook</button>
    </div>
  )
}

function SidePanel({ noteId, panel }: { noteId: string; panel: 'ai' | 'transcript' }) {
  return (
    <aside className="side-panel" aria-label={panel === 'ai' ? 'AI' : 'Transcript'}>
      <header>
        <div className="segmented" role="group" aria-label="Panel">
          <button type="button" aria-pressed={panel === 'ai'} onClick={() => showPanel('ai')}>AI</button>
          <button type="button" aria-pressed={panel === 'transcript'} onClick={() => showPanel('transcript')}>Transcript</button>
        </div>
        <IconButton label="Close panel" onClick={() => showPanel(null)}><X size={17} /></IconButton>
      </header>
      {panel === 'ai' ? <AiPanel key={noteId} noteId={noteId} /> : <TranscriptPanel key={noteId} noteId={noteId} />}
    </aside>
  )
}

/** Shows a message instead of a blank window if something breaks. */
class Guard extends Component<{ children: ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: null }
  static getDerivedStateFromError = (error: unknown) => ({ error })
  render() {
    if (this.state.error === null) return this.props.children
    return (
      <div className="empty" role="alert">
        <h1>Something went wrong</h1>
        <p>{messageOf(this.state.error)}</p>
        <button
          type="button" className="primary"
          onClick={() => void stopRecording().then(flushSaves).then(() => location.reload(), (error) => toast(messageOf(error), { error: true }))}
        >
          Save and reload
        </button>
      </div>
    )
  }
}

function Main() {
  const { settings, view, noteId, noteReload, sidebar, panel } = useStore()
  if (!settings) return null
  if (!settings.region) return <Welcome />
  const notes = view === 'notes'
  return (
    <div className="app">
      <TopBar />
      <div className="columns">
        {sidebar && <Tree />}
        {/* The note stays open behind Practice, so nothing is lost when switching. */}
        <main className="page" hidden={!notes}>
          {noteId ? <NoteView key={`${noteId}-${noteReload}`} id={noteId} /> : <NoNote />}
        </main>
        {!notes && <main className="page"><Practice /></main>}
        {notes && noteId && panel && <SidePanel noteId={noteId} panel={panel} />}
      </div>
    </div>
  )
}

export function App({ error }: { error: string | null }) {
  useEffect(() => {
    document.title = 'Quillium'
  }, [])
  return (
    <>
      <Guard>
        {error
          ? <div className="empty" role="alert"><h1>Quillium couldn’t open your notes</h1><p>{error}</p></div>
          : <Main />}
      </Guard>
      <Overlays />
      <PrintRoot />
    </>
  )
}
