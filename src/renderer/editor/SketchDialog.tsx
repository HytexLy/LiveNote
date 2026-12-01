import {
  ArrowUpRight, Circle, Eraser, Grid3x3, Minus, MousePointer2, Pencil, Redo2, Square, Trash2, Type, Undo2, type LucideIcon
} from 'lucide-react'
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import {
  bounds, hits, INKS, moveItem, readSketch, simplify, SKETCH_H, SKETCH_W, snap, textSize, WIDTHS,
  type Ink, type SketchData, type SketchItem, type XY
} from '../sketch'
import { SketchGrid, SketchShape } from '../SketchView'
import { confirmDialog, IconButton, Modal } from '../ui'

type Tool = 'select' | 'pen' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text' | 'eraser'

const TOOLS: [Tool, string, LucideIcon][] = [
  ['select', 'Select and move', MousePointer2], ['pen', 'Pen', Pencil], ['line', 'Line (hold Shift to snap)', Minus],
  ['arrow', 'Arrow (hold Shift to snap)', ArrowUpRight], ['rect', 'Rectangle', Square], ['ellipse', 'Ellipse', Circle],
  ['text', 'Text', Type], ['eraser', 'Eraser', Eraser]
]
const WIDTH_NAMES = ['Thin', 'Medium', 'Thick']

export function SketchDialog({ data, isNew, close }: { data: unknown; isNew: boolean; close: (value?: SketchData) => void }) {
  const [start] = useState(() => readSketch(data))
  const [items, setItems] = useState(start.items)
  const [grid, setGrid] = useState(start.grid)
  const [past, setPast] = useState<SketchItem[][]>([])
  const [future, setFuture] = useState<SketchItem[][]>([])
  const [tool, setTool] = useState<Tool>('pen')
  const [color, setColor] = useState<Ink>('ink')
  const [width, setWidth] = useState(WIDTHS[0])
  const [selected, setSelected] = useState(-1)
  const [draft, setDraft] = useState<SketchItem | null>(null)
  const [typing, setTyping] = useState<{ at: XY; text: string; index: number } | null>(null)
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<{ start: XY; before: SketchItem[]; items: SketchItem[]; changed: boolean } | null>(null)

  const commit = (next: SketchItem[], before = items) => {
    setPast((p) => [...p.slice(-99), before])
    setFuture([])
    setItems(next)
  }
  const undo = () => {
    if (!past.length || drag.current) return
    setFuture((f) => [items, ...f])
    setItems(past[past.length - 1])
    setPast(past.slice(0, -1))
    setSelected(-1)
  }
  const redo = () => {
    if (!future.length || drag.current) return
    setPast((p) => [...p, items])
    setItems(future[0])
    setFuture(future.slice(1))
    setSelected(-1)
  }
  const remove = () => {
    if (!items[selected]) return
    commit(items.filter((_, i) => i !== selected))
    setSelected(-1)
  }
  const pick = (next: Tool) => {
    setTool(next)
    setSelected(-1)
  }
  /** Changes the selected item too. */
  const restyle = (style: { color: Ink } | { width: number }) => {
    if ('color' in style) setColor(style.color)
    else setWidth(style.width)
    if (items[selected]) commit(items.map((item, i) => (i === selected ? { ...item, ...style } : item)))
  }

  const addAxes = (quadrants: 1 | 4) => {
    commit([...items, { type: 'axes', quadrants, color: 'ink', width: 2, x1: 120, y1: 40, x2: 680, y2: 410 }])
    setTool('select')
    setSelected(items.length)
  }

  /** What the sketch would contain with the text being typed. */
  const withText = (): SketchItem[] => {
    if (!typing) return items
    const text = typing.text.trim().slice(0, 200)
    const old = items[typing.index]
    if (!old) return text ? [...items, { type: 'text', x: typing.at[0], y: typing.at[1], text, color, width }] : items
    if (!text) return items.filter((_, i) => i !== typing.index)
    return old.type === 'text' && old.text === text ? items : items.map((item, i) => (i === typing.index ? { ...item, text } as SketchItem : item))
  }
  const finishText = (): SketchItem[] => {
    const next = withText()
    if (next !== items) commit(next)
    setTyping(null)
    return next
  }

  const point = (e: { clientX: number; clientY: number }): XY => {
    const box = svg.current!.getBoundingClientRect()
    return [((e.clientX - box.left) / box.width) * SKETCH_W, ((e.clientY - box.top) / box.height) * SKETCH_H]
  }
  const itemAt = (p: XY, list = items) => list.findLastIndex((item) => hits(item, p))

  const down = (e: PointerEvent) => {
    if (e.button !== 0 || drag.current) return
    e.preventDefault()
    if (typing) {
      finishText()
      return
    }
    const p = point(e)
    if (tool === 'text') {
      const index = itemAt(p)
      const item = items[index]
      setTyping(item?.type === 'text' ? { at: [item.x, item.y], text: item.text, index } : { at: p, text: '', index: -1 })
      return
    }
    svg.current!.setPointerCapture(e.pointerId)
    drag.current = { start: p, before: items, items, changed: false }
    if (tool === 'select') setSelected(itemAt(p))
    else if (tool === 'eraser') erase(p)
    else if (tool === 'pen') setDraft({ type: 'pen', points: [p], color, width })
    else setDraft({ type: tool, x1: p[0], y1: p[1], x2: p[0], y2: p[1], color, width })
  }
  const erase = (p: XY) => {
    const d = drag.current!
    const index = itemAt(p, d.items)
    if (index < 0) return
    d.items = d.items.filter((_, i) => i !== index)
    d.changed = true
    setItems(d.items)
  }
  const move = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    const p = point(e)
    if (tool === 'eraser') erase(p)
    else if (tool === 'select') {
      if (!items[selected]) return
      const [dx, dy] = [p[0] - d.start[0], p[1] - d.start[1]]
      if (!d.changed && Math.hypot(dx, dy) < 3) return
      d.changed = true
      d.items = d.before.map((item, i) => (i === selected ? moveItem(item, dx, dy) : item))
      setItems(d.items)
    } else if (tool === 'pen') {
      const extra = e.nativeEvent.getCoalescedEvents().map(point)
      setDraft((item) => (item?.type === 'pen' ? { ...item, points: [...item.points, ...(extra.length ? extra : [p])] } : item))
    } else {
      setDraft((item) => {
        if (!item || item.type === 'pen' || item.type === 'text') return item
        const [x2, y2] = e.shiftKey && (item.type === 'line' || item.type === 'arrow') ? snap(d.start, p) : p
        return { ...item, x2, y2 }
      })
    }
  }
  const up = () => {
    const d = drag.current
    if (!d) return
    drag.current = null
    if (draft) {
      const item = draft.type === 'pen' ? { ...draft, points: simplify(draft.points) } : draft
      const size = bounds(item)
      if (item.type === 'pen' || Math.hypot(size.w, size.h) > 4) commit([...items, item])
      setDraft(null)
    } else if (d.changed) commit(d.items, d.before)
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.target as Element).closest('input, select')) return
    const key = e.key.toLowerCase()
    if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) {
      e.preventDefault()
      if (key === 'y' || e.shiftKey) redo()
      else undo()
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && items[selected]) {
      e.preventDefault()
      remove()
    } else if (e.key.startsWith('Arrow') && items[selected]) {
      e.preventDefault()
      const step = e.shiftKey ? 20 : 4
      const [dx, dy] = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key] ?? [0, 0]
      commit(items.map((item, i) => (i === selected ? moveItem(item, dx, dy) : item)))
    }
  }

  const cancel = async () => {
    const changed = JSON.stringify(withText()) !== JSON.stringify(start.items) || grid !== start.grid
    if (!changed || (await confirmDialog({
      title: 'Discard this sketch?', message: 'Your changes to this sketch will be lost.', confirm: 'Discard', cancel: 'Keep drawing', danger: true
    }))) close()
  }

  const box = items[selected] && bounds(items[selected])
  return (
    <Modal
      title={isNew ? 'New sketch' : 'Edit sketch'} size="large" onClose={cancel} onKeyDown={onKeyDown}
      footer={
        <>
          <button type="button" onClick={cancel}>Cancel</button>
          <button type="button" className="primary" onClick={() => close(readSketch({ grid, items: finishText() }))}>
            {isNew ? 'Insert' : 'Save'}
          </button>
        </>
      }
    >
      <div className="sketch-tools">
        <div role="group" aria-label="Drawing tools">
          {TOOLS.map(([id, label, Icon]) => (
            <IconButton key={id} label={label} active={tool === id} onClick={() => pick(id)}><Icon size={18} /></IconButton>
          ))}
        </div>
        <div role="group" aria-label="Colour">
          {INKS.map((ink) => (
            <IconButton key={ink} label={ink === 'ink' ? 'Black or white' : ink} active={color === ink} onClick={() => restyle({ color: ink })}>
              <span className="swatch" style={{ background: `var(--c-${ink})` }} />
            </IconButton>
          ))}
        </div>
        <div role="group" aria-label="Line thickness">
          {WIDTHS.map((w, i) => (
            <IconButton key={w} label={WIDTH_NAMES[i]} active={width === w} onClick={() => restyle({ width: w })}>
              <span className="line-sample" style={{ height: w }} />
            </IconButton>
          ))}
        </div>
        <div role="group" aria-label="Axes and grid">
          <button type="button" className="tool" onClick={() => addAxes(4)}>Axes</button>
          <button type="button" className="tool" onClick={() => addAxes(1)}>Positive axes</button>
          <IconButton label="Grid" active={grid} onClick={() => setGrid(!grid)}><Grid3x3 size={18} /></IconButton>
        </div>
        <div role="group" aria-label="Changes">
          <IconButton label="Undo (Ctrl+Z)" disabled={!past.length} onClick={undo}><Undo2 size={18} /></IconButton>
          <IconButton label="Redo (Ctrl+Y)" disabled={!future.length} onClick={redo}><Redo2 size={18} /></IconButton>
          <IconButton label="Delete selected item" disabled={!items[selected]} onClick={remove}><Trash2 size={18} /></IconButton>
        </div>
      </div>
      <div className="sketch-pad">
        <svg
          ref={svg} className={`sketch tool-${tool}`} viewBox={`0 0 ${SKETCH_W} ${SKETCH_H}`} role="application" aria-label="Drawing area" tabIndex={0}
          onPointerDown={(e) => { svg.current?.focus(); down(e) }} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
          onDoubleClick={(e) => {
            const index = itemAt(point(e))
            const item = items[index]
            if (tool === 'select' && item?.type === 'text') setTyping({ at: [item.x, item.y], text: item.text, index })
          }}
        >
          {grid && <SketchGrid />}
          {items.map((item, i) => (i === typing?.index ? null : <SketchShape key={i} item={item} />))}
          {draft && <SketchShape item={draft} />}
          {box && <rect className="sketch-selection" x={box.x - 8} y={box.y - 8} width={box.w + 16} height={box.h + 16} />}
        </svg>
        {typing && (
          <input
            autoFocus aria-label="Text" maxLength={200} value={typing.text}
            style={{
              left: `${(Math.min(typing.at[0], SKETCH_W - 160) / SKETCH_W) * 100}%`,
              top: `${(Math.max(0, typing.at[1] - textSize(width)) / SKETCH_H) * 100}%`
            }}
            onChange={(e) => setTyping({ ...typing, text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') finishText()
              if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                setTyping(null)
              }
            }}
          />
        )}
      </div>
    </Modal>
  )
}
