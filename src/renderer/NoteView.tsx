import type { Node as PmNode } from '@tiptap/pm/model'
import { Ellipsis } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { Note } from '../shared/types'
import { api } from './api'
import { flushSaves, queueSave } from './autosave'
import { DocView } from './DocView'
import { plainDoc } from './editor/apply'
import { canOpen, RichEditor } from './editor/RichEditor'
import { HistoryDialog } from './HistoryDialog'
import { printOut } from './print'
import { attempt, get, openDialog, parentsOf, set, setTitle, UNTITLED, useStore } from './store'
import { IconButton, openMenu, useLoad } from './ui'

const titleOf = (id: string) => get().tree.find((n) => n.id === id)?.title ?? ''

async function output(id: string, kind: 'pdf' | 'print'): Promise<void> {
  await attempt(async () => {
    await flushSaves()
    const note = await api.getNote(id)
    if (note) await printOut(kind, note.title || UNTITLED.note, <DocView doc={note.content} />)
  })
}

function OpenNote({ note }: { note: Note }) {
  const { id } = note
  const tree = useStore((s) => s.tree)
  const title = useStore((s) => s.tree.find((n) => n.id === id)?.title ?? note.title)
  const doc = useRef<PmNode | null>(null)
  const titleBox = useRef<HTMLTextAreaElement>(null)
  const readable = canOpen(note.content)

  const save = () => {
    const current = doc.current
    const newTitle = titleOf(id)
    queueSave(`note-${id}`, () => api.saveNote(id, newTitle, current ? plainDoc(current) : note.content))
  }

  useEffect(() => {
    if (note.title !== UNTITLED.note) return
    titleBox.current?.focus()
    titleBox.current?.select()
  }, [])

  useEffect(() => {
    const el = titleBox.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [title])

  const heading = (
    <header className="note-header">
      <div className="note-path">
        <nav aria-label="Location">
          {parentsOf(id, tree).map((p, i) => (
            <span key={p.id}>{p.title}</span>
          ))}
        </nav>
        <IconButton
          label="Note options"
          onClick={(e) => openMenu(e, [
            { label: 'Page history', run: () => void openDialog((close) => <HistoryDialog noteId={id} close={close} />) },
            'line',
            { label: 'Export PDF', run: () => void output(id, 'pdf') },
            { label: 'Print', run: () => void output(id, 'print') }
          ])}
        >
          <Ellipsis size={18} />
        </IconButton>
      </div>
      <textarea
        ref={titleBox} className="note-title" rows={1} aria-label="Note title" placeholder={UNTITLED.note} value={title} readOnly={!readable}
        onChange={(e) => {
          setTitle(id, e.target.value.replace(/\s*\n\s*/g, ' '))
          save()
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
          e.preventDefault()
          get().editor?.commands.focus('start')
        }}
      />
    </header>
  )

  if (!readable) {
    return (
      <div className="editor-scroll">
        {heading}
        <p className="notice error" role="alert">
          Part of this note can’t be read, so editing is turned off to protect it. You can restore an earlier version from Page history.
        </p>
        <DocView doc={note.content} />
      </div>
    )
  }
  return (
    <RichEditor
      content={note.content} label="Note" placeholder="Start writing…"
      onChange={(next) => {
        doc.current = next
        save()
      }}
      onEditor={(editor) => set({ editor })}
    >
      {heading}
    </RichEditor>
  )
}

export function NoteView({ id }: { id: string }) {
  const { data: note, error, loading, reload } = useLoad(() => api.getNote(id), [])
  if (error) {
    return (
      <div className="empty">
        <p role="alert">This note couldn’t be opened. {error}</p>
        <button type="button" onClick={reload}>Try again</button>
      </div>
    )
  }
  if (note) return <OpenNote note={note} />
  return loading ? <div className="empty" aria-busy="true" /> : <div className="empty"><p>This note has been moved to the trash.</p></div>
}
