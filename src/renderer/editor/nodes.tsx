import { Extension, type Editor, type Extensions } from '@tiptap/core'
import { Placeholder } from '@tiptap/extensions'
import { NodeSelection, Selection } from '@tiptap/pm/state'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { Pencil, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { GraphSpec } from '../../shared/types'
import { api } from '../api'
import { newGraph } from '../../shared/graph'
import { GraphView } from '../GraphView'
import { MathView } from '../MathView'
import { newSketch, type SketchData } from '../sketch'
import { SketchView } from '../SketchView'
import { attempt, openDialog } from '../store'
import { IconButton, promptDialog } from '../ui'
import { EquationDialog } from './EquationDialog'
import { EquationField, type After } from './EquationField'
import { GraphDialog } from './GraphDialog'
import { baseExtensions, Graph, ImageBlock, IMAGE_WIDTHS, MathBlock, MathInline, Sketch } from './schema'
import { SketchDialog } from './SketchDialog'

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

const equationDialog = (latex: string, block: boolean, isNew: boolean) =>
  openDialog<{ latex: string; block: boolean }>((close) => <EquationDialog {...{ latex, block, isNew, close }} />)
const graphDialog = (spec: unknown, isNew: boolean) =>
  openDialog<GraphSpec>((close) => <GraphDialog {...{ spec, isNew, close }} />)
const sketchDialog = (data: unknown, isNew: boolean) =>
  openDialog<SketchData>((close) => <SketchDialog {...{ data, isNew, close }} />)

const EDIT_EQUATION = 'edit-equation'
/** An equation that was just added with Alt+=, which starts being edited straight away. */
let editWhenShown: number | null = null

/**
 * Edits an equation in the note, or opens the right dialog for a graph, sketch or image.
 * Returns false if the node can't be edited.
 */
export function editNode(editor: Editor, position: number | undefined, fullEditor = false): boolean {
  const node = position === undefined ? null : editor.state.doc.nodeAt(position)
  if (position === undefined || !node || !editor.isEditable) return false
  const { attrs, type } = node
  const ask: Record<string, () => Promise<Record<string, unknown> | undefined>> = {
    mathInline: async () => {
      const result = await equationDialog(attrs.latex, false, false)
      return result && { latex: result.latex }
    },
    mathBlock: async () => {
      const result = await equationDialog(attrs.latex, true, false)
      return result && { latex: result.latex }
    },
    graph: async () => {
      const spec = await graphDialog(attrs.spec, false)
      return spec && { spec }
    },
    sketch: async () => {
      const data = await sketchDialog(attrs.data, false)
      return data && { data }
    },
    image: async () => {
      const alt = await promptDialog({
        title: 'Image description', label: 'Describe the image for screen readers', value: attrs.alt, confirm: 'Save'
      })
      return alt === undefined ? undefined : { alt }
    }
  }
  if (!ask[type.name]) return false
  if (!fullEditor && 'latex' in attrs) {
    const dom = editor.view.nodeDOM(position)
    const view = dom instanceof Element ? dom.querySelector('[data-equation]') : null
    if (view) {
      view.dispatchEvent(new Event(EDIT_EQUATION))
      return true
    }
  }
  void ask[type.name]().then((change) => {
    if (editor.isDestroyed) return
    if (change && editor.state.doc.nodeAt(position)?.type === type) {
      editor.view.dispatch(editor.state.tr.setNodeMarkup(position, undefined, { ...attrs, ...change }))
    }
    editor.commands.focus()
  })
  return true
}

/** Starts adding something. If a graph, image or similar is selected, the new part goes after it instead of replacing it. */
export function startInsert(editor: Editor) {
  const chain = editor.chain().focus()
  const { selection } = editor.state
  if (!(selection instanceof NodeSelection)) return chain
  const { node, to } = selection
  return node.isInline ? chain.setTextSelection(to) : chain.insertContentAt(to, { type: 'paragraph' }).setTextSelection(to + 1)
}

const insert = (editor: Editor, type: string, attrs: Record<string, unknown>) => {
  if (!editor.isDestroyed) startInsert(editor).insertContent({ type, attrs }).run()
}

export async function insertEquation(editor: Editor): Promise<void> {
  const result = await equationDialog('', false, true)
  if (result) insert(editor, result.block ? 'mathBlock' : 'mathInline', { latex: result.latex })
}

/** Adds an empty equation where the cursor is and starts editing it there, as Word does. */
export function insertEquationHere(editor: Editor): boolean {
  if (!editor.isEditable) return false
  if (!startInsert(editor).insertContent({ type: 'mathInline', attrs: { latex: '' } }).run()) return false
  // The cursor is just after the new equation.
  editWhenShown = editor.state.selection.from - 1
  const dom = editor.view.nodeDOM(editWhenShown)
  const view = dom instanceof Element ? dom.querySelector('[data-equation]') : null
  // It may already be on the page.
  if (view) {
    editWhenShown = null
    view.dispatchEvent(new Event(EDIT_EQUATION))
  }
  return true
}

export async function insertGraph(editor: Editor): Promise<void> {
  const spec = await graphDialog(newGraph(), true)
  if (spec) insert(editor, 'graph', { spec })
}

export async function insertSketch(editor: Editor): Promise<void> {
  const data = await sketchDialog(newSketch(), true)
  if (data) insert(editor, 'sketch', { data })
}

/** Stores images on this PC, then adds them to the note. */
export async function insertImages(editor: Editor, files: File[], position?: number): Promise<void> {
  await attempt(async () => {
    let at = position
    for (const file of files) {
      if (!IMAGE_TYPES.includes(file.type)) throw new Error(`“${file.name}” isn’t a PNG, JPEG, WebP or GIF image.`)
      const src = await api.addImage(file.type, new Uint8Array(await file.arrayBuffer()))
      if (editor.isDestroyed) return
      const content = { type: 'image', attrs: { src } }
      if (at === undefined) startInsert(editor).insertContent(content).run()
      else editor.chain().insertContentAt(at, content).focus().run()
      at = undefined
    }
  })
}

/** Lets the user choose image files. */
export function pickImages(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = IMAGE_TYPES.join(',')
    input.multiple = true
    input.onchange = () => resolve([...(input.files ?? [])])
    input.oncancel = () => resolve([])
    input.click()
  })
}

/** Shows an equation, which can be edited where it is. */
function Equation({ editor, node, getPos, updateAttributes, block = false }: ReactNodeViewProps & { block?: boolean }) {
  const view = useRef<HTMLSpanElement>(null)
  const [editing, setEditing] = useState(false)
  const { latex } = node.attrs as { latex: string }

  useEffect(() => {
    const el = view.current!
    const start = () => setEditing(true)
    el.addEventListener(EDIT_EQUATION, start)
    if (editWhenShown !== null && editWhenShown === getPos()) {
      editWhenShown = null
      start()
    }
    return () => el.removeEventListener(EDIT_EQUATION, start)
  }, [])

  const done = (value: string, after: After) => {
    setEditing(false)
    const at = getPos()
    if (editor.isDestroyed || at === undefined) return
    const { tr } = editor.state
    const end = at + node.nodeSize
    if (!value) tr.delete(at, end)
    else {
      if (value !== tr.doc.nodeAt(at)?.attrs.latex) tr.setNodeMarkup(at, undefined, { ...node.attrs, latex: value })
      // There needs to be somewhere to type after it.
      if (block && after === 'after' && !tr.doc.nodeAt(end)) tr.insert(end, editor.schema.nodes.paragraph.create())
    }
    if (after) {
      const target = value && after === 'after' ? end : at
      tr.setSelection(Selection.near(tr.doc.resolve(Math.min(target, tr.doc.content.size)), after === 'after' ? 1 : -1)).scrollIntoView()
    }
    if (tr.docChanged || tr.selectionSet) editor.view.dispatch(tr)
    if (after) editor.view.focus()
  }

  return (
    <span data-equation="" ref={view}>
      {editing && editor.isEditable ? (
        <EquationField
          latex={latex} current={() => editor.state.doc.nodeAt(getPos() ?? 0)?.attrs.latex}
          onChange={(value) => updateAttributes({ latex: value })} onDone={done}
          onFullEditor={(value) => {
            setEditing(false)
            if (value !== latex) updateAttributes({ latex: value })
            editNode(editor, getPos(), true)
          }}
        />
      ) : <MathView latex={latex} block={block} />}
    </span>
  )
}

function Block({ editor, getPos, deleteNode, selected, name, editLabel = 'Edit', tools, children }: ReactNodeViewProps & {
  name: string
  editLabel?: string
  tools?: ReactNode
  children: ReactNode
}) {
  return (
    <NodeViewWrapper className={`block ${selected ? 'selected' : ''}`} data-drag-handle="">
      <div className="block-content" onDoubleClick={() => editNode(editor, getPos())}>{children}</div>
      {editor.isEditable && (
        <div className="block-tools" contentEditable={false}>
          {tools}
          <IconButton label={`${editLabel} ${name}`} onClick={() => editNode(editor, getPos())}><Pencil size={15} /></IconButton>
          <IconButton label={`Delete ${name}`} onClick={() => { deleteNode(); editor.commands.focus() }}><Trash2 size={15} /></IconButton>
        </div>
      )}
    </NodeViewWrapper>
  )
}

const InlineView = (p: ReactNodeViewProps) => (
  <NodeViewWrapper
    as="span" className={`inline-math ${p.selected ? 'selected' : ''}`}
    title={p.editor.isEditable ? 'Edit equation' : undefined} onClick={() => editNode(p.editor, p.getPos())}
  >
    <Equation {...p} />
  </NodeViewWrapper>
)

const ImageTools = ({ node, updateAttributes }: ReactNodeViewProps) =>
  IMAGE_WIDTHS.map((width) => (
    <button
      key={width} type="button" className="tool" aria-pressed={node.attrs.width === width}
      title={`${width[0].toUpperCase()}${width.slice(1)} image`} onClick={() => updateAttributes({ width })}
    >
      {width[0].toUpperCase()}
    </button>
  ))

const Keys = Extension.create({
  name: 'noteKeys',
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      'Mod-m': () => {
        if (!this.editor.isEditable) return false
        void insertEquation(this.editor)
        return true
      },
      'Alt-=': () => insertEquationHere(this.editor),
      Enter: () => {
        const { selection } = this.editor.state
        return selection instanceof NodeSelection && editNode(this.editor, selection.from)
      }
    }
  }
})

export const noteExtensions = (placeholder: string): Extensions => [
  ...baseExtensions,
  Keys,
  Placeholder.configure({ placeholder }),
  MathInline.extend({ addNodeView: () => ReactNodeViewRenderer(InlineView) }),
  MathBlock.extend({
    addNodeView: () => ReactNodeViewRenderer((p: ReactNodeViewProps) => (
      <Block {...p} name="equation"><Equation {...p} block /></Block>
    ))
  }),
  Graph.extend({
    addNodeView: () => ReactNodeViewRenderer((p: ReactNodeViewProps) => (
      <Block {...p} name="graph"><GraphView spec={p.node.attrs.spec} /></Block>
    ))
  }),
  Sketch.extend({
    addNodeView: () => ReactNodeViewRenderer((p: ReactNodeViewProps) => (
      <Block {...p} name="sketch"><SketchView data={p.node.attrs.data} /></Block>
    ))
  }),
  ImageBlock.extend({
    addNodeView: () => ReactNodeViewRenderer((p: ReactNodeViewProps) => (
      <Block {...p} name="image" editLabel="Describe" tools={<ImageTools {...p} />}>
        <img src={p.node.attrs.src} alt={p.node.attrs.alt} data-width={p.node.attrs.width} draggable={false} />
      </Block>
    ))
  })
]
