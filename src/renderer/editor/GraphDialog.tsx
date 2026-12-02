import { Plus, Trash2 } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import type { GraphPoint, GraphSpec, GraphVectors } from '../../shared/types'
import { readFormula } from '../../shared/expression'
import { LINE_COLOURS, MAX_FUNCTIONS, MAX_LINES, MAX_SERIES, newGraph, PLOT_COLOURS, readGraph } from '../../shared/graph'
import { MAX_VECTORS, toParts, toSizeAndAngle } from '../../shared/vectors'
import { GraphView, type LineMove, type VectorMove } from '../GraphView'
import { messageOf } from '../store'
import { confirmDialog, IconButton, Modal } from '../ui'

const RANGES = [['xMin', 'x from'], ['xMax', 'x to'], ['yMin', 'y from'], ['yMax', 'y to']] as const
type Range = (typeof RANGES)[number][0]
type Item<K extends 'curves' | 'lines' | 'areas' | 'scatter'> = GraphSpec[K][number]
type DraftLine = Pick<Item<'lines'>, 'arrow' | 'label' | 'color' | 'dashed'> & { start: string; end: string }
type DraftArea = Omit<Item<'areas'>, 'from' | 'to'> & { from: string; to: string }

/** first and second are the size and angle, or the x and y parts. */
type DraftVector = Omit<GraphVectors['items'][number], 'x' | 'y' | 'dx' | 'dy'> & { first: string; second: string; start: string }
type DraftVectors = Omit<GraphVectors, 'items' | 'scale'> & { items: DraftVector[]; scale: string }

/** A graph while it's being edited. Numbers stay as text so they can be unfinished. */
interface Draft extends Pick<
  GraphSpec, 'title' | 'xLabel' | 'yLabel' | 'xNumbers' | 'yNumbers' | 'equalScale' | 'example' | 'joinPoints' | 'functions'
> {
  range: Record<Range, string>
  curves: (Omit<Item<'curves'>, 'points'> & { points: string })[]
  scatter: (Omit<Item<'scatter'>, 'points'> & { points: string })[]
  lines: DraftLine[]
  areas: DraftArea[]
  /** Each row has a category, then a value for each set of bars. */
  bars: { rows: string; series: { label: string; color: string }[] } | null
  histogram: { bins: string; label: string; color: string } | null
  vectors: DraftVectors | null
  texts: string | null
  points: string
}
type ListKey = 'functions' | 'curves' | 'scatter' | 'lines' | 'areas'

const inRows = (rows: unknown[][]) => rows.map((row) => row.filter((part) => part !== '').join(', ')).join('\n')

/** Shows a vector as its x and y parts, or as its size and angle. */
function vectorText(byParts: boolean, parts: { dx: number; dy: number }): { first: string; second: string } {
  const { size, angle } = toSizeAndAngle(parts)
  const [first, second] = byParts ? [parts.dx, parts.dy].map((n) => Number(n.toPrecision(10))) : [size, angle]
  return { first: String(first), second: String(second) }
}

function toDraft(value: unknown): Draft {
  let spec: GraphSpec
  try {
    spec = readGraph(value)
  } catch {
    // A graph that can't be read is replaced with a new one.
    spec = newGraph()
  }
  const { xMin, xMax, yMin, yMax, points, curves, scatter, lines, areas, bars, histogram, vectors, texts, ...rest } = spec
  return {
    ...rest,
    range: { xMin: String(xMin), xMax: String(xMax), yMin: String(yMin), yMax: String(yMax) },
    curves: curves.map((c) => ({ ...c, points: inRows(c.points) })),
    scatter: scatter.map((s) => ({ ...s, points: inRows(s.points) })),
    lines: lines.map(({ x1, y1, x2, y2, ...line }) => ({ ...line, start: `${x1}, ${y1}`, end: `${x2}, ${y2}` })),
    areas: areas.map((a) => ({ ...a, from: String(a.from), to: String(a.to) })),
    bars: bars && {
      rows: bars.categories.map((name, i) => [name, ...bars.series.map((s) => s.values[i])].join(', ')).join('\n'),
      series: bars.series.map(({ label, color }) => ({ label, color }))
    },
    histogram: histogram && { ...histogram, bins: inRows(histogram.bins.map((b) => [b.from, b.to, b.value])) },
    vectors: vectors && {
      ...vectors,
      scale: String(vectors.scale),
      items: vectors.items.map(({ x, y, dx, dy, ...vector }) => ({ ...vector, start: `${x}, ${y}`, ...vectorText(vector.byParts, { dx, dy }) }))
    },
    texts: texts.length ? inRows(texts.map((t) => [t.x, t.y, t.text])) : null,
    points: inRows(points.map((p) => [p.x, p.y, p.label]))
  }
}

const number = (text = '') => (text.trim() ? Number(text.trim().replace(/−/g, '-')) : NaN)

/** Reads rows that start with `count` numbers. Anything after them is the row's text. */
function readRows(text: string, count: number, problem: (row: string) => string, hasText = false): { values: number[]; rest: string }[] {
  return text.split('\n').filter((row) => row.trim()).map((row) => {
    const parts = row.split(',')
    const values = parts.slice(0, count).map(number)
    const rest = parts.slice(count).join(',').trim()
    if (values.length < count || !values.every(Number.isFinite) || (rest && !hasText)) throw new Error(problem(row.trim()))
    return { values, rest }
  })
}

function readVector({ byParts, first, second }: DraftVector): { size: number; angle: number } | { dx: number; dy: number } {
  const [one, two] = [number(first), number(byParts ? second : second.replace(/[°º*]\s*$/, ''))]
  if (!Number.isFinite(one) || !Number.isFinite(two)) {
    throw new Error(`Enter numbers for each vector’s ${byParts ? 'x and y parts' : 'size and angle'}.`)
  }
  return byParts ? { dx: one, dy: two } : { size: one, angle: two }
}

function readPairs(text: string): GraphPoint[] {
  return readRows(text, 2, (row) => `Write the point “${row}” as x, y.`).map(({ values }) => [values[0], values[1]])
}

/** Splits a row of a bar chart. The values are last, so category names can have commas. */
function splitBars(row: string, sets: number): { name: string; values: string[] } {
  const parts = row.split(',')
  const at = Math.max(1, parts.length - sets)
  return { name: parts.slice(0, at).join(',').trim(), values: parts.slice(at).map((v) => v.trim()) }
}

/** Updates the numbers in edges such as "curve 2". */
function renumber(areas: DraftArea[], kind: 'function' | 'curve', change: (n: number) => number): DraftArea[] {
  const edge = (text: string) => {
    const [, name, n] = text.trim().match(/^(function|curve)\s*(\d+)$/i) ?? []
    return name?.toLowerCase() === kind ? `${kind} ${change(Number(n))}` : text
  }
  return areas.map((a) => ({ ...a, top: edge(a.top), bottom: edge(a.bottom) }))
}

function toSpec(draft: Draft): GraphSpec {
  const { range, functions, curves, scatter, lines, areas, bars, histogram, vectors, texts, points, ...rest } = draft
  const limits = Object.fromEntries(
    RANGES.filter(([key]) => !bars || key.startsWith('y')).map(([key, label]) => {
      const value = number(range[key])
      if (!Number.isFinite(value)) throw new Error(`Enter a number for “${label}”.`)
      return [key, value]
    })
  )
  const used = functions.filter((f) => f.expr.trim())
  used.forEach((f) => readFormula(f.expr))
  return readGraph({
    ...rest,
    ...limits,
    functions: used,
    curves: curves.map((c) => ({ ...c, points: readPairs(c.points) })),
    scatter: scatter.map((s) => ({ ...s, points: readPairs(s.points) })),
    lines: lines.map(({ start, end, ...line }) => {
      const [from, to] = [readPairs(start), readPairs(end)]
      if (from.length !== 1 || to.length !== 1) throw new Error('Write where each line starts and ends as x, y.')
      return { ...line, x1: from[0][0], y1: from[0][1], x2: to[0][0], y2: to[0][1] }
    }),
    // Empty functions are left out, so later ones have new numbers.
    areas: renumber(areas, 'function', (n) => {
      if (functions[n - 1] && !functions[n - 1].expr.trim()) throw new Error(`Enter function ${n}, as a shaded area uses it.`)
      return used.indexOf(functions[n - 1]) + 1
    }).map((a) => {
      const [from, to] = [number(a.from), number(a.to)]
      if (!Number.isFinite(from) || !Number.isFinite(to)) throw new Error('Enter numbers for where each shaded area starts and ends.')
      return { ...a, from, to }
    }),
    bars: bars && readBars(bars),
    histogram: histogram && {
      ...histogram,
      bins: readRows(histogram.bins, 3, (row) => `Write the bin “${row}” as from, to, height.`)
        .map(({ values: [from, to, value] }) => ({ from, to, value }))
    },
    vectors: vectors && {
      ...vectors,
      scale: readScale(vectors.scale),
      items: vectors.items.map(({ first, second, start, ...vector }, i) => {
        const at = !vectors.joined || i === 0 ? readPairs(start) : [[0, 0]]
        if (at.length !== 1) throw new Error('Write where each vector starts as x, y.')
        return { ...vector, x: at[0][0], y: at[0][1], ...readVector({ ...vector, first, second, start }) }
      })
    },
    texts: readRows(texts ?? '', 2, (row) => `Write the text label “${row}” as x, y, text.`, true)
      .map(({ values: [x, y], rest: text }) => ({ x, y, text })),
    points: readRows(points, 2, (row) => `Write the point “${row}” as x, y, label.`, true)
      .map(({ values: [x, y], rest: label }) => ({ x, y, label }))
  })
}

function readScale(text: string): number {
  const scale = number(text)
  if (!(scale > 0)) throw new Error('Enter a number above 0 for the arrow scale.')
  return scale
}

function readBars({ rows, series }: NonNullable<Draft['bars']>) {
  const read = rows.split('\n').filter((row) => row.trim()).map((row) => {
    const { name, values } = splitBars(row, series.length)
    const numbers = values.map(number)
    if (numbers.length !== series.length || !numbers.every(Number.isFinite)) {
      throw new Error(`Write “${row.trim()}” as a category, then ${series.length === 1 ? 'its value' : `${series.length} values`}.`)
    }
    return { name, numbers }
  })
  if (!read.length) throw new Error('Enter at least one category for the bar chart.')
  return { categories: read.map((r) => r.name), series: series.map((s, i) => ({ ...s, values: read.map((r) => r.numbers[i]) })) }
}

function Colour({ of, value, colours = PLOT_COLOURS, onChange }: {
  of: string; value: string; colours?: string[]; onChange: (color: string) => void
}) {
  return (
    <select aria-label={`Colour of ${of}`} value={value} style={{ color: `var(--p-${value})` }} onChange={(e) => onChange(e.target.value)}>
      {colours.map((colour) => (
        <option key={colour} value={colour} style={{ color: `var(--p-${colour})` }}>{colour === 'ink' ? 'text' : colour}</option>
      ))}
    </select>
  )
}

/** The colour, label and Remove button that most parts have. */
function PartRow({ of, part, colours, change, remove }: {
  of: string; part: { color: string; label: string }; colours?: string[]
  change: (part: { color?: string; label?: string }) => void; remove?: () => void
}) {
  return (
    <div className="part-row">
      <Colour of={of} value={part.color} colours={colours} onChange={(color) => change({ color })} />
      <input aria-label={`Label for ${of}`} placeholder="Label (optional)" value={part.label} onChange={(e) => change({ label: e.target.value })} />
      {remove && <IconButton label={`Remove ${of}`} onClick={remove}><Trash2 size={16} /></IconButton>}
    </div>
  )
}

function Check({ checked, change, label, name }: { checked: boolean; change: (checked: boolean) => void; label: string; name?: string }) {
  return (
    <label className="check">
      <input type="checkbox" aria-label={name && `${label} (${name})`} checked={checked} onChange={(e) => change(e.target.checked)} />
      {label}
    </label>
  )
}

const Rows = ({ label, value, change, placeholder, rows = 4 }: {
  label: string; value: string; change: (value: string) => void; placeholder: string; rows?: number
}) => (
  <textarea
    className="code" aria-label={label} rows={rows} value={value} spellCheck={false} placeholder={placeholder}
    onChange={(e) => change(e.target.value)}
  />
)

const Field = ({ label, name, value, change, placeholder }: {
  label: string; name: string; value: string; change: (value: string) => void; placeholder?: string
}) => (
  <label className="field">
    {label}
    <input aria-label={`${label} (${name})`} value={value} spellCheck={false} placeholder={placeholder} onChange={(e) => change(e.target.value)} />
  </label>
)

const Section = ({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) => (
  <fieldset>
    <legend>{title}</legend>
    {hint && <p className="hint">{hint}</p>}
    {children}
  </fieldset>
)

export function GraphDialog({ spec, isNew, close }: { spec: unknown; isNew: boolean; close: (value?: GraphSpec) => void }) {
  const [draft, setDraft] = useState(() => toDraft(spec))
  const [start] = useState(draft)
  const change = (part: Partial<Draft>) => setDraft((d) => ({ ...d, ...part }))
  const edit = <K extends ListKey>(key: K, at: number, part: Partial<Draft[K][number]>) =>
    change({ [key]: (draft[key] as object[]).map((item, i) => (i === at ? { ...item, ...part } : item)) })

  const result = useMemo(() => {
    try {
      return { spec: toSpec(draft) }
    } catch (error) {
      return { error: messageOf(error) }
    }
  }, [draft])

  const remove = (key: ListKey, at: number) => {
    const items = (draft[key] as object[]).filter((_, i) => i !== at)
    const kind = key === 'functions' ? 'function' : key === 'curves' ? 'curve' : null
    if (!kind) return change({ [key]: items })
    // Also removes the areas that use it.
    const uses = new RegExp(`^\\s*${kind}\\s*${at + 1}\\s*$`, 'i')
    const areas = draft.areas.filter((a) => !uses.test(a.top) && !uses.test(a.bottom))
    change({ [key]: items, areas: renumber(areas, kind, (n) => (n > at + 1 ? n - 1 : n)) })
  }

  const { bars, histogram, vectors } = draft
  const changeVectors = (part: Partial<DraftVectors>) => vectors && change({ vectors: { ...vectors, ...part } })
  const editVector = (at: number, part: Partial<DraftVector>) =>
    vectors && changeVectors({ items: vectors.items.map((v, i) => (i === at ? { ...v, ...part } : v)) })
  const removeVector = (at: number) => {
    if (!vectors) return
    const items = vectors.items.filter((_, i) => i !== at)
    // The first vector says where joined vectors start.
    if (vectors.joined && at === 0 && items[0]) items[0] = { ...items[0], start: vectors.items[0].start }
    change({ vectors: items.length ? { ...vectors, items } : null })
  }
  /** Writes back a line that was dragged in the preview. */
  const moveLine = (at: number, { x1, y1, x2, y2 }: LineMove) => edit('lines', at, { start: `${x1}, ${y1}`, end: `${x2}, ${y2}` })
  /** Writes back a vector that was dragged in the preview. */
  const moveVector = (at: number, { dx, dy, moveX, moveY }: VectorMove) => {
    if (!vectors) return
    const text = vectorText(vectors.items[at].byParts, { dx, dy })
    const tidy = (n: number) => String(Number(n.toPrecision(4)))
    const part = { first: tidy(Number(text.first)), second: tidy(Number(text.second)) }
    // Joined vectors start where the first one does, so moving any of them moves them all.
    const startAt = vectors.joined ? 0 : at
    const [x0, y0] = readPairs(vectors.items[startAt].start)[0] ?? [0, 0]
    const start = `${Number((x0 + moveX).toPrecision(10))}, ${Number((y0 + moveY).toPrecision(10))}`
    changeVectors({
      items: vectors.items.map((v, i) => ({ ...v, ...(i === at ? part : {}), ...(i === startAt && (moveX || moveY) ? { start } : {}) }))
    })
  }
  /** Keeps the same vector when changing how it's entered. */
  const setByParts = (at: number, byParts: boolean) => {
    try {
      const value = readVector(vectors!.items[at])
      editVector(at, { byParts, ...vectorText(byParts, 'size' in value ? toParts(value.size, value.angle) : value) })
    } catch {
      editVector(at, { byParts, first: '', second: '' })
    }
  }
  const nextColour = () => {
    const used = [draft.functions, draft.curves, draft.scatter, bars?.series ?? [], histogram ? [histogram] : []].flat().map((p) => p.color)
    return PLOT_COLOURS.find((colour) => !used.includes(colour)) ?? PLOT_COLOURS[used.length % PLOT_COLOURS.length]
  }
  /** A position in the graph, where 0 is the start of an axis and 1 is the end. New parts are placed this way so they can be seen. */
  const place = (axis: 'x' | 'y', along: number) => {
    const [low, high] = [number(draft.range[`${axis}Min`]), number(draft.range[`${axis}Max`])]
    return Number((low < high ? low + (high - low) * along : along * 10).toPrecision(3))
  }
  const spot = (x: number, y: number) => `${place('x', x)}, ${place('y', y)}`
  const spots = (...points: GraphPoint[]) => points.map(([x, y]) => spot(x, y)).join('\n')

  const add: [name: string, available: boolean, part: () => Partial<Draft>][] = [
    ['function', draft.functions.length < MAX_FUNCTIONS, () => ({
      functions: [...draft.functions, { expr: '', label: '', color: nextColour(), dashed: false }]
    })],
    ['curve', draft.curves.length < MAX_FUNCTIONS, () => ({
      curves: [...draft.curves, { points: spots([0.1, 0.2], [0.5, 0.8], [0.9, 0.4]), smooth: true, label: '', color: nextColour(), dashed: false }]
    })],
    ['line or arrow', draft.lines.length < MAX_LINES, () => ({
      lines: [...draft.lines, { start: spot(0.3, 0.3), end: spot(0.3, 0.7), arrow: 'end', label: '', color: 'ink', dashed: false }]
    })],
    ['shaded area', draft.areas.length < MAX_FUNCTIONS, () => ({
      areas: [...draft.areas, {
        from: String(place('x', 0.3)), to: String(place('x', 0.7)), bottom: '0', label: '', color: PLOT_COLOURS[0],
        top: draft.curves.length ? 'curve 1' : draft.functions[0]?.expr.trim() ? 'function 1' : String(place('y', 0.7))
      }]
    })],
    ['scatter plot', draft.scatter.length < MAX_SERIES, () => ({
      scatter: [...draft.scatter, { points: spots([0.2, 0.3], [0.5, 0.5], [0.8, 0.8]), bestFit: false, label: '', color: nextColour() }]
    })],
    ['bar chart', !bars && !histogram, () => ({ bars: { rows: 'A, 3\nB, 5', series: [{ label: '', color: nextColour() }] } })],
    ['histogram', !bars && !histogram, () => ({
      histogram: {
        bins: [0.2, 0.4, 0.6].map((at, i) => `${place('x', at)}, ${place('x', at + 0.2)}, ${[2, 4, 3][i]}`).join('\n'), label: '', color: nextColour()
      }
    })],
    ['vector', !bars && !histogram && (vectors?.items.length ?? 0) < MAX_VECTORS, () => {
      const items = vectors?.items ?? []
      const room = Math.min(place('x', 1) - place('x', 0), place('y', 1) - place('y', 0))
      const size = Number((room / 4 / (number(vectors?.scale) || 1)).toPrecision(1))
      const color = PLOT_COLOURS.find((c) => !items.some((v) => v.color === c)) ?? PLOT_COLOURS[items.length % PLOT_COLOURS.length]
      const item = {
        byParts: false, first: String(size), second: String((items.length % 4) * 30), start: items[0]?.start ?? '0, 0',
        label: '', color, dashed: false, showValue: true
      }
      return {
        // Vectors need equal scales for their angles to look right.
        ...(vectors ? {} : { equalScale: true }),
        vectors: { joined: false, resultant: null, unit: '', scale: '1', compass: false, ...vectors, items: [...items, item] }
      }
    }],
    ['text label', draft.texts === null, () => ({ texts: `${spot(0.5, 0.5)}, Label` })]
  ]

  const fit = () => {
    if (!result.spec) return
    const { xMin, xMax, yMin, yMax, ...rest } = result.spec
    try {
      // Functions go on forever, so their x range stays the same.
      const fitted = readGraph(rest.functions.length ? { ...rest, xMin, xMax } : rest)
      const text = (n: number) => String(Number(n.toPrecision(6)))
      change({ range: { xMin: text(fitted.xMin), xMax: text(fitted.xMax), yMin: text(fitted.yMin), yMax: text(fitted.yMax) } })
    } catch {
      // The ranges stay the same if the graph can't be fitted.
    }
  }

  const changeSet = (at: number, part: { color?: string; label?: string }) =>
    bars && change({ bars: { ...bars, series: bars.series.map((s, i) => (i === at ? { ...s, ...part } : s)) } })
  const changeRows = (series: NonNullable<Draft['bars']>['series'], values: (old: string[]) => string[]) =>
    bars && change({
      bars: {
        series,
        rows: bars.rows.split('\n').map((row) => {
          if (!row.trim()) return row
          const split = splitBars(row, bars.series.length)
          return [split.name, ...values(split.values)].join(', ')
        }).join('\n')
      }
    })

  const cancel = async () => {
    const changed = JSON.stringify(draft) !== JSON.stringify(start)
    if (!changed || (await confirmDialog({
      title: 'Discard this graph?', message: 'Your changes to this graph will be lost.', confirm: 'Discard', cancel: 'Keep editing', danger: true
    }))) close()
  }

  return (
    <Modal
      title={isNew ? 'Insert graph' : 'Edit graph'} size="large" onClose={cancel}
      footer={
        <>
          <button type="button" onClick={cancel}>Cancel</button>
          <button type="button" className="primary" disabled={!result.spec} onClick={() => close(result.spec)}>{isNew ? 'Insert' : 'Save'}</button>
        </>
      }
    >
      <div className="graph-editor">
        <div className="stack">
          {draft.functions.length > 0 && (
            <Section title="Functions">
              {draft.functions.map((f, i) => (
                <div className="graph-part" key={i}>
                  <div className="part-row function-row">
                    <Colour of={`function ${i + 1}`} value={f.color} onChange={(color) => edit('functions', i, { color })} />
                    <input
                      aria-label={`Function ${i + 1}`} placeholder="x^2 - 4" value={f.expr} spellCheck={false}
                      data-autofocus={i === 0 || undefined} onChange={(e) => edit('functions', i, { expr: e.target.value })}
                    />
                    <input
                      aria-label={`Label for function ${i + 1}`} placeholder="Label (optional)" value={f.label}
                      onChange={(e) => edit('functions', i, { label: e.target.value })}
                    />
                    <IconButton label={`Remove function ${i + 1}`} onClick={() => remove('functions', i)}><Trash2 size={16} /></IconButton>
                  </div>
                  <Check label="Dashed" name={`function ${i + 1}`} checked={f.dashed} change={(dashed) => edit('functions', i, { dashed })} />
                </div>
              ))}
            </Section>
          )}
          {draft.curves.length > 0 && (
            <Section title="Curves" hint="Write one point on each line as x, y.">
              {draft.curves.map((c, i) => {
                const name = `curve ${i + 1}`
                return (
                  <div className="graph-part" key={i}>
                    <PartRow of={name} part={c} change={(part) => edit('curves', i, part)} remove={() => remove('curves', i)} />
                    <Rows label={`Points on ${name}`} value={c.points} placeholder={'0, 0\n2, 4'} change={(points) => edit('curves', i, { points })} />
                    <div className="part-options">
                      <Check label="Smooth" name={name} checked={c.smooth} change={(smooth) => edit('curves', i, { smooth })} />
                      <Check label="Dashed" name={name} checked={c.dashed} change={(dashed) => edit('curves', i, { dashed })} />
                    </div>
                  </div>
                )
              })}
            </Section>
          )}
          {draft.lines.length > 0 && (
            <Section title="Lines and arrows" hint="Write where each one starts and ends as x, y.">
              {draft.lines.map((l, i) => {
                const name = `line ${i + 1}`
                return (
                  <div className="graph-part" key={i}>
                    <PartRow of={name} part={l} colours={LINE_COLOURS} change={(part) => edit('lines', i, part)} remove={() => remove('lines', i)} />
                    <div className="part-fields">
                      <Field label="Start" name={name} value={l.start} placeholder="0, 0" change={(value) => edit('lines', i, { start: value })} />
                      <Field label="End" name={name} value={l.end} placeholder="4, 2" change={(value) => edit('lines', i, { end: value })} />
                      <label className="field">
                        Arrows
                        <select
                          aria-label={`Arrows (${name})`} value={l.arrow}
                          onChange={(e) => edit('lines', i, { arrow: e.target.value as DraftLine['arrow'] })}
                        >
                          <option value="none">None</option>
                          <option value="end">At the end</option>
                          <option value="both">Both ends</option>
                        </select>
                      </label>
                    </div>
                    <Check label="Dashed" name={name} checked={l.dashed} change={(dashed) => edit('lines', i, { dashed })} />
                  </div>
                )
              })}
            </Section>
          )}
          {vectors && (
            <Section
              title="Vectors"
              hint={vectors.compass
                ? 'Angles start at east and go anticlockwise, so 90° is north and −90° is south.'
                : 'Angles start at the right and go anticlockwise, so 90° is up and −90° is down.'}
            >
              {vectors.items.map((v, i) => {
                const name = `vector ${i + 1}`
                return (
                  <div className="graph-part" key={i}>
                    <PartRow of={name} part={v} colours={LINE_COLOURS} change={(part) => editVector(i, part)} remove={() => removeVector(i)} />
                    <div className="part-fields">
                      <label className="field wide">
                        Enter as
                        <select aria-label={`Enter as (${name})`} value={v.byParts ? 'parts' : 'size'} onChange={(e) => setByParts(i, e.target.value === 'parts')}>
                          <option value="size">Size and angle</option>
                          <option value="parts">x and y parts</option>
                        </select>
                      </label>
                      <Field label={v.byParts ? 'x part' : 'Size'} name={name} value={v.first} change={(first) => editVector(i, { first })} />
                      <Field label={v.byParts ? 'y part' : 'Angle (°)'} name={name} value={v.second} change={(second) => editVector(i, { second })} />
                      {(!vectors.joined || i === 0) && (
                        <Field label="Start" name={name} value={v.start} placeholder="0, 0" change={(start) => editVector(i, { start })} />
                      )}
                    </div>
                    <div className="part-options">
                      <Check label="Dashed" name={name} checked={v.dashed} change={(dashed) => editVector(i, { dashed })} />
                      <Check label="Show value" name={name} checked={v.showValue} change={(showValue) => editVector(i, { showValue })} />
                    </div>
                  </div>
                )
              })}
              <div className="graph-part">
                <div className="part-fields">
                  <Field label="Unit" name="vectors" value={vectors.unit} placeholder="m s^-1" change={(unit) => changeVectors({ unit })} />
                  <Field label="Arrow length for each 1 unit" name="vectors" value={vectors.scale} change={(scale) => changeVectors({ scale })} />
                </div>
                <div className="part-options">
                  <Check label="Join tip to tail" checked={vectors.joined} change={(joined) => changeVectors({ joined })} />
                  <Check label="Use compass directions" checked={vectors.compass} change={(compass) => changeVectors({ compass })} />
                  <Check
                    label="Show the resultant" checked={!!vectors.resultant}
                    change={(on) => changeVectors({ resultant: on ? { label: 'Resultant', color: 'ink', showValue: true } : null })}
                  />
                </div>
                {vectors.resultant && (
                  <>
                    <PartRow
                      of="resultant" part={vectors.resultant} colours={LINE_COLOURS}
                      change={(part) => changeVectors({ resultant: { ...vectors.resultant!, ...part } })}
                    />
                    <Check
                      label="Show value" name="resultant" checked={vectors.resultant.showValue}
                      change={(showValue) => changeVectors({ resultant: { ...vectors.resultant!, showValue } })}
                    />
                  </>
                )}
              </div>
            </Section>
          )}
          {draft.areas.length > 0 && (
            <Section title="Shaded areas" hint="Each edge can be a formula, such as 0 or x^2, or a name, such as function 1 or curve 1.">
              {draft.areas.map((a, i) => {
                const name = `area ${i + 1}`
                return (
                  <div className="graph-part" key={i}>
                    <PartRow of={name} part={a} change={(part) => edit('areas', i, part)} remove={() => remove('areas', i)} />
                    <div className="part-fields">
                      <Field label="x from" name={name} value={a.from} change={(from) => edit('areas', i, { from })} />
                      <Field label="x to" name={name} value={a.to} change={(to) => edit('areas', i, { to })} />
                      <Field label="Top" name={name} value={a.top} placeholder="curve 1" change={(top) => edit('areas', i, { top })} />
                      <Field label="Bottom" name={name} value={a.bottom} placeholder="0" change={(bottom) => edit('areas', i, { bottom })} />
                    </div>
                  </div>
                )
              })}
            </Section>
          )}
          {draft.scatter.length > 0 && (
            <Section title="Scatter plots" hint="Write one point on each line as x, y.">
              {draft.scatter.map((s, i) => {
                const name = `scatter plot ${i + 1}`
                return (
                  <div className="graph-part" key={i}>
                    <PartRow of={name} part={s} change={(part) => edit('scatter', i, part)} remove={() => remove('scatter', i)} />
                    <Rows label={`Points in ${name}`} value={s.points} placeholder={'1, 2.1\n2, 3.9'} change={(points) => edit('scatter', i, { points })} />
                    <Check label="Line of best fit" name={name} checked={s.bestFit} change={(bestFit) => edit('scatter', i, { bestFit })} />
                  </div>
                )
              })}
            </Section>
          )}
          {bars && (
            <Section
              title="Bar chart"
              hint={`Write one category on each line, then ${bars.series.length === 1 ? 'its value' : 'a value for each set of bars'}, with commas between them.`}
            >
              <div className="graph-part">
                {bars.series.map((s, i) => (
                  <PartRow
                    key={i} of={`bars ${i + 1}`} part={s} change={(part) => changeSet(i, part)}
                    remove={bars.series.length > 1
                      ? () => changeRows(bars.series.filter((_, at) => at !== i), (values) => values.filter((_, at) => at !== i))
                      : undefined}
                  />
                ))}
                <Rows
                  label="Categories and values" rows={5} value={bars.rows} placeholder={'Category A, 3\nCategory B, 5'}
                  change={(rows) => change({ bars: { ...bars, rows } })}
                />
                <div className="graph-add">
                  {bars.series.length < MAX_SERIES && (
                    <button
                      type="button" className="quiet"
                      onClick={() => changeRows([...bars.series, { label: '', color: nextColour() }], (values) => [...values, '0'])}
                    >
                      <Plus size={16} /> Add set of bars
                    </button>
                  )}
                  <button type="button" className="quiet" onClick={() => change({ bars: null })}><Trash2 size={16} /> Remove bar chart</button>
                </div>
              </div>
            </Section>
          )}
          {histogram && (
            <Section title="Histogram" hint="Write one bin on each line as from, to, height.">
              <div className="graph-part">
                <PartRow
                  of="histogram" part={histogram} change={(part) => change({ histogram: { ...histogram, ...part } })}
                  remove={() => change({ histogram: null })}
                />
                <Rows
                  label="Histogram bins" rows={5} value={histogram.bins} placeholder={'0, 10, 4\n10, 20, 7'}
                  change={(bins) => change({ histogram: { ...histogram, bins } })}
                />
              </div>
            </Section>
          )}
          {draft.texts !== null && (
            <Section title="Text labels" hint="Write one label on each line as x, y, text.">
              <div className="graph-part">
                <Rows label="Text labels" rows={3} value={draft.texts} placeholder="2, 5, Label" change={(texts) => change({ texts })} />
                <div className="graph-add">
                  <button type="button" className="quiet" onClick={() => change({ texts: null })}><Trash2 size={16} /> Remove text labels</button>
                </div>
              </div>
            </Section>
          )}
          <div className="graph-add" role="group" aria-label="Add to the graph">
            {add.filter(([, available]) => available).map(([name, , part]) => (
              <button key={name} type="button" className="quiet" onClick={() => change(part())}><Plus size={16} /> Add {name}</button>
            ))}
          </div>
          <label className="field">
            Points, one per line as x, y, label
            <textarea
              aria-label="Points, one per line as x, y, label"
              className="code" rows={4} value={draft.points} spellCheck={false} placeholder={'0, 0, Start\n2, 4.5'}
              onChange={(e) => change({ points: e.target.value })}
            />
          </label>
          <Check label="Join the points with lines" checked={draft.joinPoints} change={(joinPoints) => change({ joinPoints })} />
          <div>
            <div className="range-row">
              {RANGES.map(([key, label]) => (
                <label className="field" key={key}>
                  {label}
                  <input
                    value={bars && key.startsWith('x') ? 'Automatic' : draft.range[key]} inputMode="decimal" disabled={!!bars && key.startsWith('x')}
                    onChange={(e) => change({ range: { ...draft.range, [key]: e.target.value } })}
                  />
                </label>
              ))}
            </div>
            <button type="button" className="quiet" disabled={!result.spec} onClick={fit}>Fit to everything</button>
          </div>
          <div className="part-options">
            {!bars && <Check label="Show x-axis numbers" checked={draft.xNumbers} change={(xNumbers) => change({ xNumbers })} />}
            <Check label="Show y-axis numbers" checked={draft.yNumbers} change={(yNumbers) => change({ yNumbers })} />
            {!bars && !histogram && (
              <Check label="Use the same scale on both axes" checked={draft.equalScale} change={(equalScale) => change({ equalScale })} />
            )}
          </div>
          <label className="field">
            Title
            <input value={draft.title} onChange={(e) => change({ title: e.target.value })} />
          </label>
          <div className="two-columns">
            <label className="field">x-axis label<input value={draft.xLabel} onChange={(e) => change({ xLabel: e.target.value })} /></label>
            <label className="field">y-axis label<input value={draft.yLabel} onChange={(e) => change({ yLabel: e.target.value })} /></label>
          </div>
          <p className="hint">In labels, write subscripts as {'E_{a}'} and superscripts as {'mol^{-1}'}.</p>
          <Check label="Uses example values, not real data" checked={draft.example} change={(example) => change({ example })} />
        </div>
        <div className="graph-preview" aria-live="polite">
          {result.spec ? <GraphView spec={result.spec} onMoveLine={moveLine} onMoveVector={moveVector} /> : <p className="notice">{result.error}</p>}
        </div>
      </div>
    </Modal>
  )
}
