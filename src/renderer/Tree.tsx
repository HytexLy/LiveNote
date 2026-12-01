import { BookOpen, ChevronRight, Ellipsis, FileText, Folder, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import { create } from 'zustand'
import type { NodeKind, TreeNode } from '../shared/types'
import { api } from './api'
import { flushSaves } from './autosave'
import { openSettings } from './Settings'
import {
  attempt, get, openDialog, openNote, parentsOf, recall, refreshTree, remember, toast, UNTITLED, useStore, type MenuItem
} from './store'
import { TrashDialog } from './TrashDialog'
import { IconButton, Modal, openMenu } from './ui'

const ICONS = { notebook: BookOpen, topic: Folder, note: FileText }

const useTree = create<{ open: string[]; renaming: string | null; focused: string | null }>(() => ({
  open: recall<string[]>('open', []), renaming: null, focused: null
}))

function setOpen(ids: string[], isOpen: boolean): void {
  useTree.setState((s) => ({ open: isOpen ? [...new Set([...s.open, ...ids])] : s.open.filter((id) => !ids.includes(id)) }))
  remember('open', useTree.getState().open)
}

const nameOf = (node: TreeNode) => node.title || UNTITLED[node.kind]

/** A node's contents, at every level. */
const inside = (tree: TreeNode[], id: string): string[] =>
  tree.filter((n) => n.parentId === id).flatMap((n) => [n.id, ...inside(tree, n.id)])

export async function addNode(kind: NodeKind, parentId: string | null): Promise<void> {
  await attempt(async () => {
    if (kind === 'note') await flushSaves()
    const id = await api.createNode(kind, parentId, UNTITLED[kind])
    await refreshTree()
    if (parentId) setOpen([parentId], true)
    if (kind === 'note') await openNote(id)
    else useTree.setState({ renaming: id, focused: id })
  })
}

async function rename(node: TreeNode, title: string): Promise<void> {
  useTree.setState({ renaming: null })
  if (!title.trim() || title.trim() === node.title) return
  await attempt(async () => {
    // Any waiting save still has the old title.
    await flushSaves()
    await api.renameNode(node.id, title.trim())
    await refreshTree()
  })
}

async function trash(node: TreeNode): Promise<void> {
  await attempt(async () => {
    const { noteId, recording, tree } = get()
    const affected = [node.id, ...inside(tree, node.id)]
    if (recording && affected.includes(recording.noteId)) {
      throw new Error('Stop recording before moving its note to the trash.')
    }
    await flushSaves()
    await api.trashNode(node.id)
    await refreshTree()
    if (noteId && affected.includes(noteId)) remember('note', null)
    useTree.setState({ focused: null })
    toast(`“${nameOf(node)}” moved to the trash.`, {
      action: {
        label: 'Undo',
        run: () => void attempt(async () => {
          await api.restoreNode(node.id)
          await refreshTree()
          if (noteId && affected.includes(noteId) && !get().noteId) await openNote(noteId)
        })
      }
    })
  })
}

async function move(id: string, parentId: string | null, beforeId: string | null): Promise<void> {
  await attempt(async () => {
    await flushSaves().catch(() => {})
    await api.moveNode(id, parentId, beforeId)
    if (parentId) setOpen([parentId], true)
    await refreshTree()
  })
}

function MoveDialog({ node, close }: { node: TreeNode; close: (parentId?: string) => void }) {
  const tree = useStore((s) => s.tree)
  const places = useMemo(() => {
    const skip = new Set([node.id, ...inside(tree, node.id)])
    const list = (parentId: string | null, depth: number): { id: string; name: string }[] =>
      tree.filter((n) => n.parentId === parentId && n.kind !== 'note' && !skip.has(n.id))
        .flatMap((n) => [{ id: n.id, name: `${' '.repeat(depth)}${nameOf(n)}` }, ...list(n.id, depth + 1)])
    return list(null, 0)
  }, [tree, node.id])
  const [to, setTo] = useState(node.parentId ?? '')
  return (
    <Modal
      title={`Move “${nameOf(node)}”`} size="small" onClose={() => close()}
      footer={
        <>
          <button type="button" onClick={() => close()}>Cancel</button>
          <button type="button" className="primary" disabled={to === node.parentId} onClick={() => close(to)}>Move</button>
        </>
      }
    >
      <label className="field">
        Move to
        <select data-autofocus value={to} onChange={(e) => setTo(e.target.value)}>
          {places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
    </Modal>
  )
}

function SubjectDialog({ node, close }: { node: TreeNode; close: () => void }) {
  const subjects = useStore((s) => s.subjects)
  const [id, setId] = useState(node.subjectId ?? '')
  return (
    <Modal
      title="SACE subject" size="small" onClose={close}
      footer={
        <>
          <button type="button" onClick={close}>Cancel</button>
          <button
            type="button" className="primary"
            onClick={() => void attempt(async () => {
              await api.setNotebookSubject(node.id, id || null)
              await refreshTree()
              close()
            })}
          >
            Save
          </button>
        </>
      }
    >
      <label className="field">
        Subject for “{nameOf(node)}”
        <select data-autofocus value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">No subject</option>
          {subjects.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.stage})</option>)}
        </select>
      </label>
      <p className="hint">The AI uses this subject’s outline to check notes, write practice questions and mark answers.</p>
      <button type="button" className="quiet" onClick={() => { close(); openSettings('subjects') }}>Add or change subjects</button>
    </Modal>
  )
}

function menuFor(node: TreeNode): MenuItem[] {
  return [
    ...(node.kind === 'note' ? [] : [
      { label: 'New note', run: () => void addNode('note', node.id) },
      { label: node.kind === 'topic' ? 'New subtopic' : 'New topic', run: () => void addNode('topic', node.id) },
      'line' as const
    ]),
    { label: 'Rename', run: () => useTree.setState({ renaming: node.id }) },
    node.kind === 'notebook'
      ? { label: 'SACE subject…', run: () => void openDialog((close) => <SubjectDialog node={node} close={close} />) }
      : {
          label: 'Move to…',
          run: () => void openDialog<string>((close) => <MoveDialog node={node} close={close} />)
            .then((to) => { if (to) void move(node.id, to, null) })
        },
    'line',
    { label: 'Move to trash', danger: true, run: () => void trash(node) }
  ]
}

function RenameBox({ node }: { node: TreeNode }) {
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => ref.current?.select(), [])
  const finish = (value: string | null) => {
    if (done.current) return
    done.current = true
    if (value === null) useTree.setState({ renaming: null })
    else void rename(node, value)
  }
  return (
    <input
      ref={ref} autoFocus className="rename" aria-label="Name" defaultValue={node.title}
      onClick={(e) => e.stopPropagation()} onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(e.currentTarget.value)
        if (e.key === 'Escape') finish(null)
      }}
    />
  )
}

interface Row { node: TreeNode; level: number; open: boolean }
type Drop = { id: string; where: 'before' | 'inside' | 'after' }

export function Tree() {
  const { tree, noteId, subjects, recording } = useStore()
  const { open, renaming, focused } = useTree()
  const [dragging, setDragging] = useState<string | null>(null)
  const [drop, setDrop] = useState<Drop | null>(null)
  const list = useRef<HTMLDivElement>(null)

  const rows = useMemo(() => {
    const children = Map.groupBy(tree, (n) => n.parentId)
    const build = (parentId: string | null, level: number): Row[] =>
      (children.get(parentId) ?? []).flatMap((node) => {
        const isOpen = open.includes(node.id)
        return [{ node, level, open: isOpen }, ...(isOpen ? build(node.id, level + 1) : [])]
      })
    return build(null, 1)
  }, [tree, open])

  // Shows where the open note is.
  useEffect(() => {
    if (noteId) setOpen(parentsOf(noteId).map((p) => p.id), true)
  }, [noteId])

  const current = [focused, noteId, rows[0]?.node.id].find((id) => rows.some((r) => r.node.id === id))
  const focusRow = (id: string | null | undefined) => {
    if (!id) return
    useTree.setState({ focused: id })
    list.current?.querySelector<HTMLElement>(`[data-id="${id}"]`)?.focus()
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).getAttribute('role') !== 'treeitem' || e.ctrlKey || e.altKey || e.metaKey) return
    const at = rows.findIndex((r) => r.node.id === current)
    const row = rows[at]
    if (!row) return
    const { node } = row
    const actions: Record<string, () => void> = {
      ArrowDown: () => focusRow(rows[at + 1]?.node.id),
      ArrowUp: () => focusRow(rows[at - 1]?.node.id),
      Home: () => focusRow(rows[0].node.id),
      End: () => focusRow(rows[rows.length - 1].node.id),
      ArrowRight: () => {
        if (node.kind === 'note') return
        if (row.open) {
          if (rows[at + 1]?.level > row.level) focusRow(rows[at + 1].node.id)
        } else setOpen([node.id], true)
      },
      ArrowLeft: () => {
        if (row.open) setOpen([node.id], false)
        else focusRow(node.parentId)
      },
      Enter: () => activate(row),
      ' ': () => activate(row),
      F2: () => useTree.setState({ renaming: node.id }),
      Delete: () => void trash(node)
    }
    if (!actions[e.key]) return
    e.preventDefault()
    actions[e.key]()
  }

  const activate = ({ node, open: isOpen }: Row) => {
    if (node.kind === 'note') void openNote(node.id)
    else setOpen([node.id], !isOpen)
  }

  const dropAt = (e: DragEvent, { node }: Row): Drop | null => {
    const moving = tree.find((n) => n.id === dragging)
    if (!moving || moving.id === node.id || inside(tree, moving.id).includes(node.id)) return null
    const box = e.currentTarget.getBoundingClientRect()
    const y = (e.clientY - box.top) / box.height
    if (moving.kind === 'notebook') return node.kind === 'notebook' ? { id: node.id, where: y < 0.5 ? 'before' : 'after' } : null
    if (node.kind === 'notebook') return { id: node.id, where: 'inside' }
    if (node.kind === 'topic' && y > 0.25 && y < 0.75) return { id: node.id, where: 'inside' }
    return { id: node.id, where: y < 0.5 ? 'before' : 'after' }
  }

  const onDrop = (e: DragEvent, row: Row) => {
    e.preventDefault()
    const target = dropAt(e, row)
    const id = dragging
    setDragging(null)
    setDrop(null)
    if (!id || !target) return
    const { node } = row
    if (target.where === 'inside') void move(id, node.id, null)
    else if (target.where === 'before') void move(id, node.parentId, node.id)
    else {
      const siblings = tree.filter((n) => n.parentId === node.parentId && n.id !== id)
      void move(id, node.parentId, siblings[siblings.findIndex((n) => n.id === node.id) + 1]?.id ?? null)
    }
  }

  return (
    <nav className="sidebar" aria-label="Notebooks">
      <div className="sidebar-head">
        <h2>Notebooks</h2>
        <IconButton label="New notebook" onClick={() => void addNode('notebook', null)}><Plus size={18} /></IconButton>
      </div>
      <div className="tree" role="tree" aria-label="Notes" ref={list} onKeyDown={onKeyDown}>
        {rows.map((row) => {
          const { node, level } = row
          const Icon = ICONS[node.kind]
          const subject = subjects.find((s) => s.id === node.subjectId)
          const isCurrent = node.id === noteId
          return (
            <div
              key={node.id} data-id={node.id} role="treeitem" aria-level={level} aria-selected={isCurrent}
              aria-expanded={node.kind === 'note' ? undefined : row.open} aria-label={nameOf(node)}
              tabIndex={node.id === current ? 0 : -1}
              className={`tree-row ${node.kind} ${isCurrent ? 'current' : ''} ${drop?.id === node.id ? `drop-${drop.where}` : ''}`}
              style={{ paddingLeft: (level - 1) * 16 + 6 }}
              title={subject ? `${nameOf(node)} (${subject.name}, ${subject.stage})` : nameOf(node)}
              draggable={renaming !== node.id}
              onFocus={() => useTree.setState({ focused: node.id })}
              onClick={() => activate(row)}
              onContextMenu={(e) => {
                if (renaming === node.id) return
                e.preventDefault()
                openMenu(e, menuFor(node))
              }}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('application/x-livenote', node.id)
                setDragging(node.id)
              }}
              onDragEnd={() => { setDragging(null); setDrop(null) }}
              onDragOver={(e) => {
                const target = dropAt(e, row)
                if (target) e.preventDefault()
                if (target?.id !== drop?.id || target?.where !== drop?.where) setDrop(target)
              }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null) }}
              onDrop={(e) => onDrop(e, row)}
            >
              <ChevronRight size={14} className={`chevron ${row.open ? 'open' : ''}`} aria-hidden />
              <Icon size={16} aria-hidden />
              {renaming === node.id ? <RenameBox node={node} /> : <span className="tree-name">{nameOf(node)}</span>}
              {recording?.noteId === node.id && <span className="record-dot" title="Recording" />}
              <span className="row-tools" onClick={(e) => e.stopPropagation()}>
                {node.kind !== 'note' && (
                  <IconButton tabIndex={-1} label={`New note in ${nameOf(node)}`} onClick={() => void addNode('note', node.id)}><Plus size={15} /></IconButton>
                )}
                <IconButton tabIndex={-1} label={`Options for ${nameOf(node)}`} onClick={(e) => openMenu(e, menuFor(node))}><Ellipsis size={15} /></IconButton>
              </span>
            </div>
          )
        })}
      </div>
      {!tree.length && (
        <p className="hint sidebar-empty">Notebooks hold your topics and notes. Make one for each subject.</p>
      )}
      <div className="sidebar-foot">
        <button type="button" className="quiet" onClick={() => void openDialog((close) => <TrashDialog close={close} />)}>
          <Trash2 size={16} /> Trash
        </button>
      </div>
    </nav>
  )
}

/** Says which notebook or topic a new note should go in. */
export function newNoteParent(): string | null {
  const { tree, noteId } = get()
  const focused = tree.find((n) => n.id === useTree.getState().focused)
  if (focused && focused.kind !== 'note') return focused.id
  return tree.find((n) => n.id === noteId)?.parentId ?? focused?.parentId ?? tree.find((n) => n.kind === 'notebook')?.id ?? null
}

