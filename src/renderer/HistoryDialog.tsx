import { useState } from 'react'
import { api } from './api'
import { flushSaves } from './autosave'
import { DocView } from './DocView'
import { attempt, refreshTree, reloadNote, toast } from './store'
import { formatDate, Modal, useLoad } from './ui'

export function HistoryDialog({ noteId, close }: { noteId: string; close: () => void }) {
  const versions = useLoad(async () => {
    // Earlier versions can still be restored if the latest changes can't be saved.
    await flushSaves().catch(() => {})
    return api.versions(noteId)
  }, [])
  const [picked, setPicked] = useState<number | null>(null)
  const id = picked ?? versions.data?.[0]?.id ?? null
  const preview = useLoad(async () => (id === null ? null : api.getVersion(id)), [id])
  const [busy, setBusy] = useState(false)

  const restore = async () => {
    if (id === null) return
    setBusy(true)
    await attempt(async () => {
      await flushSaves()
      await api.restoreVersion(id)
      await refreshTree()
      reloadNote()
      toast('Version restored. The page from before is still in its history.')
      close()
    })
    setBusy(false)
  }

  const empty = versions.data?.length === 0
  return (
    <Modal
      title="Page history" size="large" onClose={close}
      footer={
        <>
          <button type="button" onClick={close}>Close</button>
          <button type="button" className="primary" disabled={id === null || busy || !preview.data} onClick={() => void restore()}>
            Restore this version
          </button>
        </>
      }
    >
      {versions.error && <p className="notice error" role="alert">{versions.error}</p>}
      {empty && <p>There are no earlier versions yet. LiveNote saves them as you edit.</p>}
      {!empty && (
        <div className="history">
          <ul className="plain-list">
            {versions.data?.map((v) => (
              <li key={v.id}>
                <button type="button" className="row" aria-pressed={v.id === id} onClick={() => setPicked(v.id)}>
                  {formatDate(v.createdAt)}
                  <small>{v.title || 'Untitled note'}</small>
                </button>
              </li>
            ))}
          </ul>
          <div className="preview">
            {preview.error && <p className="notice error" role="alert">{preview.error}</p>}
            {preview.data && <><h1>{preview.data.title}</h1><DocView doc={preview.data.content} /></>}
          </div>
        </div>
      )}
    </Modal>
  )
}
