import type { Editor } from '@tiptap/core'
import { Fragment, Slice, type Node as PmNode } from '@tiptap/pm/model'
import { NodeSelection, type Transaction } from '@tiptap/pm/state'
import { docToMarkdown } from '../../shared/noteText'
import type { DocNode } from '../../shared/types'

/** Plain JSON that can be saved or sent to the main process. */
export const plainDoc = (node: PmNode): DocNode => JSON.parse(JSON.stringify(node.toJSON()))

/** Part of a note that keeps its place as the note is edited. */
export interface Target { editor: Editor; from: number; to: number; original: string; doc: DocNode }

const contentOf = (editor: Editor, from: number, to: number) => JSON.stringify(editor.state.doc.slice(from, to).toJSON())

/** Keeps track of the selected text. Returns null if nothing is selected. */
export function trackSelection(editor: Editor): Target | null {
  const { from, to, empty } = editor.state.selection
  if (empty) return null
  const target: Target = { editor, from, to, original: contentOf(editor, from, to), doc: plainDoc(editor.state.doc.cut(from, to)) }
  editor.on('transaction', ({ transaction }: { transaction: Transaction }) => {
    if (!transaction.docChanged) return
    target.from = transaction.mapping.map(target.from, 1)
    target.to = Math.max(target.from, transaction.mapping.map(target.to, -1))
  })
  return target
}

/** Says why the target can't be replaced. Returns null if it can. */
export function replaceProblem(target: Target, editor: Editor | null): string | null {
  if (!editor || target.editor !== editor || editor.isDestroyed) return 'This note was reopened, so the selected text can’t be replaced.'
  if (target.to > editor.state.doc.content.size || contentOf(editor, target.from, target.to) !== target.original) {
    return 'The selected text has changed, so it can’t be replaced.'
  }
  return null
}

export function selectedMarkdown(editor: Editor): string {
  const { from, to, empty } = editor.state.selection
  return empty ? '' : docToMarkdown(plainDoc(editor.state.doc.cut(from, to)))
}

const contentNodes = (editor: Editor, doc: DocNode): PmNode[] =>
  (doc.content ?? []).map((node) => editor.schema.nodeFromJSON(node))

/** Changes the note, then focuses it so undo works straight away. */
function apply(editor: Editor, tr: Transaction): void {
  editor.view.dispatch(tr.scrollIntoView())
  editor.view.focus()
}

/** Adds content after the block that contains the cursor. */
export function insertDoc(editor: Editor, doc: DocNode, after?: number): void {
  const { state } = editor
  const nodes = contentNodes(editor, doc)
  const only = state.doc.childCount === 1 ? state.doc.firstChild : null
  if (only?.type.name === 'paragraph' && !only.content.size) {
    apply(editor, state.tr.replaceWith(0, state.doc.content.size, nodes))
    return
  }
  const { selection } = state
  const $end = after === undefined ? selection.$to : state.doc.resolve(after)
  const position = $end.depth
    ? $end.after(1)
    : after ?? (selection instanceof NodeSelection ? selection.to : state.doc.content.size)
  apply(editor, state.tr.insert(position, nodes))
}

export function replaceRange(editor: Editor, from: number, to: number, doc: DocNode): void {
  const { state } = editor
  const nodes = contentNodes(editor, doc)
  const $from = state.doc.resolve(from)
  const inOneBlock = $from.parent.isTextblock && $from.sameParent(state.doc.resolve(to))
  const tr = state.tr
  if (inOneBlock && nodes.length === 1 && nodes[0].type.name === 'paragraph') {
    tr.replaceWith(from, to, nodes[0].content)
  } else {
    tr.replaceRange(from, to, new Slice(Fragment.from(nodes), 0, 0))
  }
  apply(editor, tr)
}

/** Finds text in a note. Returns null unless it appears exactly once. */
export function findOnce(doc: PmNode, text: string): { from: number; to: number } | null {
  const wanted = text.trim()
  if (!wanted) return null
  const found: number[] = []
  doc.descendants((node, position) => {
    if (!node.isTextblock) return true
    // Each equation or line break counts as one character, so places in the text match the note.
    const content = node.textBetween(0, node.content.size, undefined, '￼')
    for (let at = content.indexOf(wanted); at >= 0; at = content.indexOf(wanted, at + 1)) found.push(position + 1 + at)
    return false
  })
  return found.length === 1 ? { from: found[0], to: found[0] + wanted.length } : null
}
