import { useEffect, useState, type KeyboardEvent } from 'react'
import { api } from './api'
import { flushSaves } from './autosave'
import { openNote, parentsOf, showPanel, UNTITLED } from './store'
import { Modal, useLoad } from './ui'

/** The database marks each match between two control characters. */
function Snippet({ text }: { text: string }) {
  return text.split(/(\u0001[^\u0002]*\u0002)/).map((part, i) =>
    part.startsWith('\u0001') ? <mark key={i} data-highlight="yellow">{part.slice(1, -1)}</mark> : part
  )
}

export function SearchDialog({ close }: { close: () => void }) {
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 150)
    return () => clearTimeout(timer)
  }, [text])
  const { data: hits, error, loading } = useLoad(async () => {
    if (!query) return []
    await flushSaves().catch(() => {})
    return api.search(query)
  }, [query])
  useEffect(() => setActive(0), [hits])
  useEffect(() => document.getElementById(`hit-${active}`)?.scrollIntoView({ block: 'nearest' }), [active])

  const open = async (index: number) => {
    const hit = hits?.[index]
    if (!hit) return
    close()
    await openNote(hit.noteId)
    if (hit.source === 'transcript') showPanel('transcript')
  }

  const onKeyDown = (e: KeyboardEvent) => {
    const count = hits?.length ?? 0
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && count) {
      e.preventDefault()
      setActive((active + (e.key === 'ArrowDown' ? 1 : count - 1)) % count)
    } else if (e.key === 'Enter' && text.trim() === query && !loading) {
      e.preventDefault()
      void open(active)
    }
  }

  return (
    <Modal title="Search" onClose={close}>
      <input
        type="search" data-autofocus aria-label="Search notes and transcripts" placeholder="Search notes and transcripts"
        role="combobox" aria-expanded={Boolean(hits?.length)} aria-controls="hits"
        aria-activedescendant={hits?.length ? `hit-${active}` : undefined}
        value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown}
      />
      {error && <p className="notice error" role="alert">{error}</p>}
      <div aria-live="polite">
        {query && !loading && hits?.length === 0 && <p className="hint">Nothing matches “{query}”. Try fewer or different words.</p>}
      </div>
      <ul className="plain-list hits" id="hits" role="listbox" aria-label="Results">
        {hits?.map((hit, i) => (
          <li
            key={`${hit.noteId}-${hit.source}-${i}`} id={`hit-${i}`} role="option" aria-selected={i === active}
            className="row" onClick={() => void open(i)}
          >
            <strong>{hit.title || UNTITLED.note}</strong>
            <small>
              {parentsOf(hit.noteId).map((p) => p.title).join(' › ')}
              {hit.source === 'transcript' && ' (transcript)'}
            </small>
            <span className="snippet"><Snippet text={hit.snippet} /></span>
          </li>
        ))}
      </ul>
    </Modal>
  )
}
