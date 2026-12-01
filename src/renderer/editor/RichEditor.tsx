import type { Editor } from '@tiptap/core'
import type { Node as PmNode } from '@tiptap/pm/model'
import { EditorContent, useEditor } from '@tiptap/react'
import { useEffect, useRef, type ReactNode } from 'react'
import type { DocNode } from '../../shared/types'
import { insertImages, noteExtensions } from './nodes'
import { schema } from './schema'
import { Toolbar } from './Toolbar'

/** Says whether the editor can open this content without losing any of it. */
export function canOpen(content: DocNode): boolean {
  try {
    schema.nodeFromJSON(content).check()
    return true
  } catch {
    return false
  }
}

/** An editor for notes and exam answers. Change its key to load different content. */
export function RichEditor({ content, label, placeholder, onChange, onEditor, children }: {
  content: DocNode
  label: string
  placeholder: string
  onChange: (doc: PmNode) => void
  onEditor?: (editor: Editor | null) => void
  /** Shown between the toolbar and the text. */
  children?: ReactNode
}) {
  const latest = useRef({ onChange, onEditor })
  latest.current = { onChange, onEditor }
  const current = useRef<Editor | null>(null)

  const editor = useEditor({
    extensions: noteExtensions(placeholder),
    content,
    editorProps: {
      attributes: { class: 'prose', 'aria-label': label, role: 'textbox', 'aria-multiline': 'true', spellcheck: 'true' },
      handlePaste: (_view, event) => {
        const files = [...(event.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
        // Apps such as Word also put a picture of copied text on the clipboard.
        if (!files.length || event.clipboardData?.getData('text/plain').trim()) return false
        if (current.current) void insertImages(current.current, files)
        return true
      },
      handleDrop: (view, event) => {
        const files = [...(event.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'))
        if (!files.length || !current.current) return false
        event.preventDefault()
        void insertImages(current.current, files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos)
        return true
      }
    },
    onUpdate: ({ editor: e, transaction }) => {
      if (transaction.docChanged) latest.current.onChange(e.state.doc)
    }
  }, [])
  current.current = editor

  useEffect(() => {
    latest.current.onEditor?.(editor)
    return () => latest.current.onEditor?.(null)
  }, [editor])

  if (!editor) return null
  return (
    <div className="rich-editor">
      <Toolbar editor={editor} />
      <div
        className="editor-scroll"
        onMouseDown={(e) => {
          // Clicking the empty space below the text moves the cursor to the end.
          if (e.target !== e.currentTarget) return
          e.preventDefault()
          editor.commands.focus('end')
        }}
      >
        {children}
        <EditorContent editor={editor} />
      </div>
    </div>
  )
}
