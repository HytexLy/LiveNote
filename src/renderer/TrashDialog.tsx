import { useState } from 'react'
import { api } from './api'
import { cancelSave, flushSaves } from './autosave'
import { attempt, refreshTree, toast, UNTITLED } from './store'
import { confirmDialog, formatDate, Modal, useLoad } from './ui'

export function TrashDialog({ close }: { close: () => void }) {
  const { data: items, error, reload } = useLoad(() => api.trash(), [])
  const [busy, setBusy] = useState(false)

  const run = async (task: () => Promise<void>) => {
    setBusy(true)
    await attempt(task)
    setBusy(false)
    reload()
  }

  const purge = async (id?: string) => {
    const item = items?.find((i) => i.id === id)
    const ok = await confirmDialog({
      title: item ? 'Delete forever?' : 'Empty the trash?',
      message: `${item ? `“${item.title || UNTITLED[item.kind]}” and everything in it` : 'Everything in the trash'}, including page history and transcripts, will be deleted. This can’t be undone.`,
      confirm: item ? 'Delete forever' : 'Empty trash',
      danger: true
    })
    if (!ok) return
    await run(async () => {
      await flushSaves().catch(() => {})
      await api.purge(id)
      for (const { id: deleted } of id ? [{ id }] : items ?? []) cancelSave(`note-${deleted}`)
    })
  }

  return (
    <Modal
      title="Trash" onClose={close}
      footer={
        <>
          <button type="button" className="danger" disabled={!items?.length || busy} onClick={() => void purge()}>Empty trash</button>
          <span className="spacer" />
          <button type="button" onClick={close}>Close</button>
        </>
      }
    >
      {error && <p className="notice error" role="alert">{error}</p>}
      {items?.length === 0 && <p>The trash is empty.</p>}
      <ul className="plain-list">
        {items?.map((item) => {
          const name = item.title || UNTITLED[item.kind]
          return (
            <li key={item.id} className="list-row">
              <span className="grow">
                {name}
                <small>{item.kind[0].toUpperCase() + item.kind.slice(1)}, deleted {formatDate(item.deletedAt)}</small>
              </span>
              <button
                type="button" disabled={busy} aria-label={`Restore ${name}`}
                onClick={() => void run(async () => {
                  await api.restoreNode(item.id)
                  await refreshTree()
                  toast(`“${name}” restored.`)
                })}
              >
                Restore
              </button>
              <button
                type="button" className="danger-text quiet" disabled={busy} aria-label={`Delete ${name} forever`}
                onClick={() => void purge(item.id)}
              >
                Delete forever
              </button>
            </li>
          )
        })}
      </ul>
    </Modal>
  )
}
