import { Mic, Square, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Segment, TranscriptSession } from '../shared/types'
import { api } from './api'
import { ask, LABELS } from './assistant'
import { startRecording, stopRecording } from './recorder'
import { attempt, openNote, UNTITLED, useStore } from './store'
import { confirmDialog, formatDate, IconButton, useLoad } from './ui'

export function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
  const pad = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

/** How long the current recording has been running. */
export function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return <span className="elapsed">{clock(now - since)}</span>
}

function Status() {
  const status = useStore((s) => s.transcript)
  if (status.state === 'loading') {
    return (
      <div className="status" role="status">
        {status.message ?? 'Getting the speech model ready…'}
        {status.progress !== undefined && <progress max={100} value={status.progress} aria-label="Download progress" />}
      </div>
    )
  }
  if (status.state === 'error') {
    return (
      <div className="notice error" role="alert">
        <p>{status.message}</p>
        {status.pendingSeconds > 0 && <p>Audio waiting to be transcribed will be lost if you close LiveNote.</p>}
        <button type="button" onClick={() => void attempt(() => api.retryTranscription())}>Try again</button>
      </div>
    )
  }
  return status.pendingSeconds >= 5
    ? <p className="status" role="status">Transcribing, about {Math.round(status.pendingSeconds)} seconds behind</p>
    : null
}

const textOf = (segments: Segment[]) => segments.map((s) => s.text).join(' ')

export function TranscriptPanel({ noteId }: { noteId: string }) {
  const { recording, editor, ai, tree } = useStore()
  const busy = useStore((s) => (s.chats[noteId] ?? []).some((e) => e.busy))
  const { data, error, reload } = useLoad(() => api.transcripts(noteId), [recording?.sessionId])
  const [added, setAdded] = useState<Segment[]>([])
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const lastPicked = useRef<number | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)

  useEffect(() => window.livenote.onEvent((event) => {
    if (event.type === 'segment' && event.noteId === noteId) setAdded((all) => [...all, event.segment])
  }), [noteId])

  const sessions: TranscriptSession[] = (data ?? []).map((session) => {
    const known = new Set(session.segments.map((s) => s.id))
    return { ...session, segments: [...session.segments, ...added.filter((s) => s.sessionId === session.id && !known.has(s.id))] }
  }).sort((a, b) => a.startedAt - b.startedAt)
  const all = sessions.flatMap((s) => s.segments)
  const chosen = all.filter((s) => picked.has(s.id))
  const source = chosen.length ? chosen : all

  useEffect(() => {
    if (pinned.current && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [all.length])

  const pick = (id: number, range: boolean) => {
    const next = new Set(picked)
    const from = all.findIndex((s) => s.id === lastPicked.current)
    const to = all.findIndex((s) => s.id === id)
    if (range && from >= 0) for (const s of all.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(s.id)
    else if (!next.delete(id)) next.add(id)
    lastPicked.current = id
    setPicked(next)
  }

  const remove = async (session: TranscriptSession) => {
    const ok = await confirmDialog({
      title: 'Delete this transcript?', message: `The transcript from ${formatDate(session.startedAt)} will be deleted. This can’t be undone.`,
      confirm: 'Delete', danger: true
    })
    if (ok && (await attempt(async () => { await api.deleteSession(session.id); return true }))) reload()
  }

  const here = recording?.noteId === noteId
  const askAbout = (action: 'missed' | 'summarise') => void ask(noteId, action, { transcript: textOf(source) })
  return (
    <div className="transcript-panel">
      <div className="record-bar">
        {!recording && (
          <button type="button" className="record" onClick={() => void startRecording(noteId)}><Mic size={16} /> Start recording</button>
        )}
        {recording && (
          <>
            <button type="button" className="record active" onClick={() => void stopRecording()}><Square size={14} /> Stop</button>
            <span className="record-dot" aria-hidden />
            <Elapsed since={recording.startedAt} />
          </>
        )}
        {recording && !here && (
          <p className="hint">
            Recording for{' '}
            <button type="button" className="link" onClick={() => void openNote(recording.noteId)}>
              {tree.find((n) => n.id === recording.noteId)?.title || UNTITLED.note}
            </button>
          </p>
        )}
      </div>
      <Status />
      {error && <p className="notice error" role="alert">{error}</p>}
      <div
        className="transcript" ref={list} tabIndex={0} aria-label="Transcript"
        onScroll={(e) => {
          const el = e.currentTarget
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
        }}
      >
        {data && !sessions.length && (
          <div className="chat-empty">
            <p>Record a lesson to see what’s being said here, in case you miss something.</p>
            <p className="hint">Speech is turned into text on this PC. The audio isn’t saved.</p>
          </div>
        )}
        {sessions.map((session) => (
          <section key={session.id}>
            <header>
              <h3>{formatDate(session.startedAt)}</h3>
              <IconButton
                label={`Delete transcript from ${formatDate(session.startedAt)}`} disabled={recording?.sessionId === session.id}
                onClick={() => void remove(session)}
              >
                <Trash2 size={15} />
              </IconButton>
            </header>
            {!session.segments.length && (
              <p className="hint">{recording?.sessionId === session.id ? 'Listening… Text appears after a short pause.' : 'No speech was found.'}</p>
            )}
            {session.segments.map((s) => (
              <button
                key={s.id} type="button" className="segment" aria-pressed={picked.has(s.id)}
                title="Click to select. Shift+click to select everything in between."
                onClick={(e) => pick(s.id, e.shiftKey)}
              >
                <time>{clock(s.at)}</time>
                <span>{s.text}</span>
              </button>
            ))}
          </section>
        ))}
      </div>
      {all.length > 0 && (
        <div className="composer">
          <div className="scope">
            <span>{chosen.length ? `Using ${chosen.length} selected` : 'Using the whole transcript'}</span>
            {chosen.length > 0 && <button type="button" className="link" onClick={() => setPicked(new Set())}>Clear</button>}
          </div>
          <div className="quick-actions" onMouseDown={(e) => e.preventDefault()}>
            <button
              type="button" disabled={!editor || !ai?.ready || busy} title="You can check the summary before it’s added"
              onClick={() => askAbout('summarise')}
            >
              Insert summary
            </button>
            <button type="button" disabled={!ai?.ready || busy} onClick={() => askAbout('missed')}>{LABELS.missed}</button>
          </div>
          {ai && !ai.ready && <p className="hint">Set up AI in the AI tab to insert a summary or find what you missed.</p>}
          {ai?.ready && ai.online && <p className="hint">Insert summary and Find what I missed send this transcript online. Find what I missed also sends your note.</p>}
        </div>
      )}
    </div>
  )
}
