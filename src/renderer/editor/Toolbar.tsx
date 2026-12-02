import type { Editor } from '@tiptap/core'
import { useEditorState } from '@tiptap/react'
import {
  Baseline, Bold, ChartSpline, ChevronDown, Highlighter, ImagePlus, Italic, Link2, List, ListOrdered, Minus, Pencil,
  Quote, Redo2, Sigma, Strikethrough, Table, Underline, Undo2
} from 'lucide-react'
import { toast } from '../store'
import { Dropdown, IconButton, promptDialog } from '../ui'
import { startInsert, insertEquation, insertGraph, insertImages, insertSketch, pickImages } from './nodes'
import { FONT_SIZES, HIGHLIGHTS, SAFE_LINK, TEXT_COLOURS } from './schema'

const STYLES = ['Text', 'Heading 1', 'Heading 2', 'Heading 3']

async function editLink(editor: Editor): Promise<void> {
  const current = editor.getAttributes('link').href as string | undefined
  if (!current && editor.state.selection.empty) {
    toast('Select the text you want to turn into a link.')
    return
  }
  const text = await promptDialog({ title: 'Link', label: 'Web address (leave empty to remove the link)', value: current, confirm: 'Save' })
  if (text === undefined || editor.isDestroyed) return
  const chain = editor.chain().focus().extendMarkRange('link')
  if (!text) {
    chain.unsetLink().run()
    return
  }
  const href = /^[a-z]+:/i.test(text) ? text : `https://${text}`
  if (SAFE_LINK.test(href)) chain.setLink({ href }).run()
  else toast('Links must start with http://, https:// or mailto:.', { error: true })
}

function Colours({ name, colours, current, kind, onPick }: {
  name: string
  colours: string[]
  current?: string
  kind: 'c' | 'h'
  onPick: (colour: string | null) => void
}) {
  return (
    <div className="colours">
      {colours.map((colour) => (
        <IconButton key={colour} label={`${name}: ${colour}`} active={current === colour} onClick={() => onPick(colour)}>
          <span className="swatch" style={{ background: `var(--${kind}-${colour})` }} />
        </IconButton>
      ))}
      <button type="button" className="quiet" onClick={() => onPick(null)}>Remove</button>
    </div>
  )
}

export function Toolbar({ editor }: { editor: Editor }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      style: [1, 2, 3].find((level) => e.isActive('heading', { level })) ?? 0,
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      bullets: e.isActive('bulletList'),
      numbers: e.isActive('orderedList'),
      quote: e.isActive('blockquote'),
      link: e.isActive('link'),
      table: e.isActive('table'),
      colour: e.getAttributes('textColour').colour as string | undefined,
      highlight: e.getAttributes('highlight').colour as string | undefined,
      size: e.getAttributes('fontSize').size as string | undefined,
      undo: e.can().undo(),
      redo: e.can().redo()
    })
  })
  const run = () => {
    // TipTap focuses the note a moment later, which could miss the next key pressed.
    editor.view.focus()
    return editor.chain().focus()
  }
  return (
    <div
      className="toolbar" role="toolbar" aria-label="Formatting"
      // Clicking a button keeps the text selected.
      onMouseDown={(e) => { if (!(e.target as Element).closest('input')) e.preventDefault() }}
    >
      <div className="tool-group">
        <IconButton label="Undo (Ctrl+Z)" disabled={!s.undo} onClick={() => run().undo().run()}><Undo2 size={17} /></IconButton>
        <IconButton label="Redo (Ctrl+Y)" disabled={!s.redo} onClick={() => run().redo().run()}><Redo2 size={17} /></IconButton>
      </div>
      <div className="tool-group">
        <Dropdown label="Text style" className="style-picker" button={<><span>{STYLES[s.style]}</span><ChevronDown size={14} /></>}>
          {(close) => STYLES.map((name, level) => (
            <button
              key={name} type="button" className={`style-${level}`} aria-pressed={s.style === level}
              onClick={() => {
                close()
                if (level) run().setHeading({ level: level as 1 | 2 | 3 }).run()
                else run().setParagraph().run()
              }}
            >
              {name}
            </button>
          ))}
        </Dropdown>
        <Dropdown label="Font size" className="size-picker" button={<><span>{s.size ?? 'Size'}</span><ChevronDown size={14} /></>}>
          {(close) => [null, ...FONT_SIZES].map((size) => (
            <button
              key={size ?? 'normal'} type="button" aria-pressed={(s.size ?? null) === size}
              onClick={() => { close(); run().setFontSize(size).run() }}
            >
              {size ?? 'Normal'}
            </button>
          ))}
        </Dropdown>
        <IconButton label="Bold (Ctrl+B)" active={s.bold} onClick={() => run().toggleBold().run()}><Bold size={17} /></IconButton>
        <IconButton label="Italic (Ctrl+I)" active={s.italic} onClick={() => run().toggleItalic().run()}><Italic size={17} /></IconButton>
        <IconButton label="Underline (Ctrl+U)" active={s.underline} onClick={() => run().toggleUnderline().run()}><Underline size={17} /></IconButton>
        <IconButton label="Strikethrough" active={s.strike} onClick={() => run().toggleStrike().run()}><Strikethrough size={17} /></IconButton>
        <Dropdown
          label="Text colour"
          button={<span className="colour-tool"><Baseline size={17} /><i style={{ background: `var(--c-${s.colour ?? 'ink'})` }} /></span>}
        >
          {(close) => (
            <Colours
              name="Text" kind="c" colours={TEXT_COLOURS} current={s.colour}
              onPick={(colour) => { close(); run().setTextColour(colour).run() }}
            />
          )}
        </Dropdown>
        <Dropdown
          label="Highlighter (Ctrl+Shift+H for yellow)"
          button={<span className="colour-tool"><Highlighter size={17} /><i style={{ background: `var(--h-${s.highlight ?? 'yellow'})` }} /></span>}
        >
          {(close) => (
            <Colours
              name="Highlight" kind="h" colours={HIGHLIGHTS} current={s.highlight}
              onPick={(colour) => { close(); run().setHighlight(colour).run() }}
            />
          )}
        </Dropdown>
      </div>
      <div className="tool-group">
        <IconButton label="Bullet list" active={s.bullets} onClick={() => run().toggleBulletList().run()}><List size={17} /></IconButton>
        <IconButton label="Numbered list" active={s.numbers} onClick={() => run().toggleOrderedList().run()}><ListOrdered size={17} /></IconButton>
        <IconButton label="Quote" active={s.quote} onClick={() => run().toggleBlockquote().run()}><Quote size={17} /></IconButton>
        <IconButton label="Link" active={s.link} onClick={() => void editLink(editor)}><Link2 size={17} /></IconButton>
        <IconButton label="Dividing line" onClick={() => run().setHorizontalRule().run()}><Minus size={17} /></IconButton>
      </div>
      <div className="tool-group">
        <button type="button" className="tool" title="Insert equation (Ctrl+M), or press Alt+= to type one in the note" onClick={() => void insertEquation(editor)}>
          <Sigma size={17} /> Equation
        </button>
        {s.table ? (
          <Dropdown label="Table options" button={<><Table size={17} /> Table <ChevronDown size={14} /></>}>
            {(close) => {
              const item = (label: string, action: () => boolean, danger = false) => (
                <button key={label} type="button" className={danger ? 'danger-text' : ''} onClick={() => { close(); action() }}>{label}</button>
              )
              return [
                item('Add row above', () => run().addRowBefore().run()),
                item('Add row below', () => run().addRowAfter().run()),
                item('Add column left', () => run().addColumnBefore().run()),
                item('Add column right', () => run().addColumnAfter().run()),
                item('Merge or split cells', () => run().mergeOrSplit().run()),
                item('Turn heading row on or off', () => run().toggleHeaderRow().run()),
                item('Delete row', () => run().deleteRow().run()),
                item('Delete column', () => run().deleteColumn().run()),
                item('Delete table', () => run().deleteTable().run(), true)
              ]
            }}
          </Dropdown>
        ) : (
          <button type="button" className="tool" title="Insert table" onClick={() => startInsert(editor).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>
            <Table size={17} /> Table
          </button>
        )}
        <button type="button" className="tool" title="Insert graph" onClick={() => void insertGraph(editor)}><ChartSpline size={17} /> Graph</button>
        <button type="button" className="tool" title="Insert sketch" onClick={() => void insertSketch(editor)}><Pencil size={17} /> Sketch</button>
        <button
          type="button" className="tool" title="Insert image"
          onClick={() => void pickImages().then((files) => insertImages(editor, files))}
        >
          <ImagePlus size={17} /> Image
        </button>
      </div>
    </div>
  )
}
