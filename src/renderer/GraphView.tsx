import { memo, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import type { GraphPoint, GraphSpec } from '../shared/types'
import { readFormula } from '../shared/expression'
import { areaShapes, curvePath, formulaPaths, fitLine, readGraph, ticks } from '../shared/graph'
import { vectorLines } from '../shared/vectors'
import {
  aroundArrow, aroundPoint, atPoint, besideLine, clipLine, LINE_HEIGHT, pastEnds, placeLabels, placeVectorLabels, plainLabel, richParts, textWidth, wrapLabel,
  type LabelRequest
} from './graphLabels'

/** Graphs are laid out again at smaller widths, so their text stays readable. */
const MAX_W = 640
const MIN_W = 280
/** The shortest a graph with equal scales can be. */
const MIN_EQUAL_H = 200
const TOP = 16
const RIGHT = 20
/** Bar charts with more bars than this don't show each value. */
const MAX_VALUES = 8
/** Graphs with more curves than this only name them in the legend. */
const MAX_NAMED = 4
/** How far apart arrows along the same line are. */
const LANE_GAP = 12
const BAR_WIDTH = 24
const BAR_GAP = 2
const CATEGORY_LENGTH = 24

/** Marker shapes, centred on 0, 0. Each set of scatter points has its own. */
const MARKERS = [
  'M-4.5 0a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0 -9 0Z',
  'M-4 -4H4V4H-4Z',
  'M0 -5.5L5.2 4H-5.2Z',
  'M0 -6L6 0L0 6L-6 0Z',
  'M0 5.5L5.2 -4H-5.2Z'
]

const paint = (color: string) => `var(--p-${color})`
const minus = (text: string) => text.replace(/-/g, '−')

function tickLabel(n: number): string {
  return minus(n !== 0 && (Math.abs(n) >= 1e6 || Math.abs(n) < 1e-4) ? n.toExponential(1) : String(n))
}

const rounded = (n: number) => Number(n.toPrecision(4))

function bestFitLabel({ slope, intercept, r2 }: NonNullable<ReturnType<typeof fitLine>>): string {
  const [m, c] = [rounded(slope), rounded(intercept)]
  const gradient = `${m === 1 ? '' : m === -1 ? '-' : m}x`
  const equation = m === 0 ? String(c) : `${gradient}${c === 0 ? '' : c > 0 ? ` + ${c}` : ` - ${-c}`}`
  return `Best fit: y = ${minus(equation)} (R² = ${rounded(r2)})`
}

const describe = (spec: GraphSpec): string =>
  [
    'Graph', spec.title, spec.example && 'example values', spec.xLabel && `x-axis: ${spec.xLabel}`, spec.yLabel && `y-axis: ${spec.yLabel}`,
    ...spec.functions.map((f) => f.label || f.expr),
    ...[...spec.curves, ...spec.lines, ...spec.areas, ...spec.scatter].map((part) => part.label),
    ...(spec.bars?.series ?? []).map((s) => [s.label, spec.bars!.categories.map((c, i) => `${c} ${s.values[i]}`).join(', ')].filter(Boolean).join(': ')),
    ...vectorLines(spec.vectors).lines.map((vector) => vector.label), vectorLines(spec.vectors).zero?.text,
    spec.histogram && [spec.histogram.label, `${spec.histogram.bins.length} bins`].filter(Boolean).join(', '),
    ...spec.texts.map((t) => t.text),
    ...spec.points.map((p) => p.label),
    spec.points.length && `${spec.points.length} ${spec.points.length === 1 ? 'point' : 'points'}`
  ].filter(Boolean).map((part) => plainLabel(String(part))).join(', ')

/** A bar that's rounded at one end and square at the other. */
function barPath(left: number, right: number, base: number, end: number): string {
  const r = Math.min(4, (right - left) / 2, Math.abs(end - base))
  const back = end < base ? r : -r
  return `M${left} ${base}V${end + back}Q${left} ${end} ${left + r} ${end}H${right - r}Q${right} ${end} ${right} ${end + back}V${base}Z`
}

/** Arrowheads, and the line between them. */
function arrow([x1, y1]: GraphPoint, [x2, y2]: GraphPoint, type: GraphSpec['lines'][number]['arrow']) {
  const length = Math.hypot(x2 - x1, y2 - y1) || 1
  const [ux, uy] = [(x2 - x1) / length, (y2 - y1) / length]
  const size = type === 'none' ? 0 : Math.min(10, length / (type === 'both' ? 2 : 1))
  const head = (x: number, y: number, way: 1 | -1) => {
    const [backX, backY] = [x - ux * size * way, y - uy * size * way]
    const half = size * 0.45
    return `M${x} ${y}L${backX - uy * half} ${backY + ux * half}L${backX + uy * half} ${backY - ux * half}Z`
  }
  // The line stops inside each arrowhead, so the tip stays sharp.
  const inset = size * 0.7
  const start = type === 'both' ? inset : 0
  const end = type === 'none' ? 0 : inset
  return {
    line: `M${x1 + ux * start} ${y1 + uy * start}L${x2 - ux * end} ${y2 - uy * end}`,
    heads: type === 'none' ? '' : head(x2, y2, 1) + (type === 'both' ? head(x1, y1, -1) : '')
  }
}

/** The y-axis's labels, and how much room they need. */
function yAxis(spec: GraphSpec, plotH: number) {
  const yTicks = spec.yNumbers ? ticks(spec.yMin, spec.yMax, Math.round(plotH / 45)) : []
  const yLabel = wrapLabel(spec.yLabel, Math.floor(plotH / 7.5))
  const numbers = yTicks.reduce((widest, y) => Math.max(widest, textWidth(tickLabel(y)) * 1.1), 0)
  return { yTicks, yLabel, left: Math.max(spec.yNumbers ? 56 : 20, yLabel.length * LINE_HEIGHT + numbers + 12) }
}

/** Makes an axis longer. Axes that start at 0 keep starting there. */
function widen(min: number, max: number, range: number): [number, number] {
  if (min === 0) return [0, range]
  const extra = (range - (max - min)) / 2
  return [min - extra, max + extra]
}

/** Makes one axis longer, or a wide graph shorter, so both axes have the same scale. */
function withEqualScale(spec: GraphSpec, W: number, tallest: number): { spec: GraphSpec; plotH: number; left: number } {
  const [across, up] = [spec.xMax - spec.xMin, spec.yMax - spec.yMin]
  let fitted = { spec, plotH: tallest, left: 0 }
  // The room for the y-axis depends on its numbers, so this is repeated until everything fits.
  for (let i = 0; i < 4; i++) {
    const left = Math.max(fitted.left, yAxis(fitted.spec, fitted.plotH).left)
    const plotW = W - left - RIGHT
    const plotH = Math.round(Math.min(tallest, Math.max(MIN_EQUAL_H, (up / across) * plotW)))
    const perPixel = Math.max(across / plotW, up / plotH)
    const [xMin, xMax] = widen(spec.xMin, spec.xMax, perPixel * plotW)
    const [yMin, yMax] = widen(spec.yMin, spec.yMax, perPixel * plotH)
    fitted = { spec: { ...spec, xMin, xMax, yMin, yMax }, plotH, left }
  }
  return fitted
}

/** Works out where each part of a graph goes. */
function layOut(original: GraphSpec, W: number) {
  const tallest = Math.max(240, Math.round(W * 0.5625))
  const { spec, plotH, left } = original.equalScale
    ? withEqualScale(original, W, tallest)
    : { spec: original, plotH: tallest, left: yAxis(original, tallest).left }
  const { xMin, xMax, yMin, yMax } = spec
  const { yTicks, yLabel } = yAxis(spec, plotH)
  const xTicks = spec.xNumbers && !spec.bars ? ticks(xMin, xMax, Math.round(W / 64)) : []
  const xLabel = wrapLabel(spec.xLabel, Math.floor(W / 8.5))
  const plot = { x: left, y: TOP, w: W - left - RIGHT, h: plotH }
  const bottom = plot.y + plot.h
  const px = (x: number) => plot.x + ((x - xMin) / (xMax - xMin)) * plot.w
  const py = (y: number) => plot.y + ((yMax - y) / (yMax - yMin)) * plot.h
  const toPlot = ([x, y]: GraphPoint): GraphPoint => [px(x), py(y)]
  const isShown = (x: number, y: number) => x >= xMin && x <= xMax && y >= yMin && y <= yMax

  // Category names go on several lines, or are rotated if they're too wide.
  const slot = spec.bars ? plot.w / spec.bars.categories.length : 0
  let categories = (spec.bars?.categories ?? []).map((name) => wrapLabel(name, Math.max(1, Math.floor((slot - 6) / 7))))
  const rotated = categories.some((lines) => lines.length > 3 || lines.some((line) => textWidth(line) > slot - 4))
  if (rotated) {
    categories = spec.bars!.categories.map((name) => {
      const plain = [...plainLabel(name)]
      return [plain.length > CATEGORY_LENGTH ? `${plain.slice(0, CATEGORY_LENGTH - 1).join('')}…` : name]
    })
  }
  const names = !categories.length ? 0 : rotated
    ? Math.max(...categories.map(([name]) => textWidth(name ?? ''))) * 0.72 + 14
    : Math.max(...categories.map((lines) => lines.length)) * LINE_HEIGHT + 4
  const xSpace = spec.bars ? names : spec.xNumbers ? 20 : 4
  const xLabelTop = bottom + xSpace + 14
  const height = xLabelTop + Math.max(1, xLabel.length) * LINE_HEIGHT - 6

  const functions = spec.functions.map((f) => ({ ...f, paths: formulaPaths(f.expr, spec).map((line) => line.map(toPlot)) }))
  const curves = spec.curves.map((c) => ({ ...c, paths: [curvePath(c).map(toPlot)] }))
  const areas = spec.areas.map((a) => ({ ...a, shapes: areaShapes(a, spec) }))
  const vectors = vectorLines(spec.vectors)
  const lines = [...spec.lines.map((l) => ({ ...l, lane: 0 })), ...vectors.lines].map((l) => {
    const [start, end] = [toPlot([l.x1, l.y1]), toPlot([l.x2, l.y2])]
    const [across, down] = [end[0] - start[0], end[1] - start[1]]
    // Arrows in opposite directions still need to move the same way.
    const way = across < 0 || (across === 0 && down < 0) ? -1 : 1
    const by = (way * l.lane * LANE_GAP) / (Math.hypot(across, down) || 1)
    const move = ([x, y]: GraphPoint): GraphPoint => [x - down * by, y + across * by]
    return { ...l, start: move(start), end: move(end) }
  })
  const scatter = spec.scatter.map((s) => {
    const fit = s.bestFit ? fitLine(s.points) : null
    const xs = s.points.map(([x]) => x)
    const ends = [xs.reduce((a, b) => Math.min(a, b)), xs.reduce((a, b) => Math.max(a, b))]
    return { ...s, fit, fitPath: fit ? ends.map((x) => toPlot([x, fit.intercept + fit.slope * x])) : [] }
  })
  const points = spec.points.filter((p) => isShown(p.x, p.y))
  const joined = spec.joinPoints ? spec.points.map((p) => toPlot([p.x, p.y])) : []

  const sets = spec.bars?.series ?? []
  const width = Math.max(1, Math.min(BAR_WIDTH, (slot * 0.8 - BAR_GAP * (sets.length - 1)) / (sets.length || 1)))
  const group = width * sets.length + BAR_GAP * (sets.length - 1)
  const bars = sets.flatMap((set, at) =>
    set.values.map((value, i) => {
      const from = px(i + 1) - group / 2 + at * (width + BAR_GAP)
      return {
        left: from, right: from + width, end: py(value), color: set.color, value,
        title: [spec.bars!.categories[i], set.label].filter(Boolean).map(plainLabel).join(', ') + `: ${tickLabel(value)}`
      }
    })
  )
  const bins = (spec.histogram?.bins ?? []).map((bin) => {
    const [from, to] = [px(bin.from), px(bin.to)]
    const gap = Math.min(BAR_GAP / 2, (to - from) / 4)
    return {
      left: from + gap, right: to - gap, end: py(bin.value), color: spec.histogram!.color,
      title: `${tickLabel(bin.from)} to ${tickLabel(bin.to)}: ${tickLabel(bin.value)}`
    }
  })

  const requests: LabelRequest[] = []
  const roomForValues = sets.length === 1 || bars.every((b) => textWidth(tickLabel(b.value)) <= width + BAR_GAP)
  if (spec.yNumbers && bars.length <= MAX_VALUES && roomForValues) {
    for (const bar of bars) {
      if (bar.value < yMin || bar.value > yMax) continue
      requests.push({
        text: tickLabel(bar.value),
        spots: (_, h) => [[(bar.left + bar.right) / 2, bar.end + (bar.value < 0 ? h / 2 + 2 : -h / 2 - 2)]]
      })
    }
  }
  for (const t of spec.texts) if (isShown(t.x, t.y)) requests.push({ text: t.text, spots: atPoint(toPlot([t.x, t.y])) })
  if (vectors.zero) requests.push({ text: vectors.zero.text, spots: aroundPoint(toPlot([vectors.zero.x, vectors.zero.y])) })
  for (const p of points) requests.push({ text: p.label, spots: aroundPoint(toPlot([p.x, p.y])) })
  for (const line of lines) {
    const shown = clipLine(line.start, line.end, plot)
    if (shown && spec.vectors) requests.push({ text: line.label, spots: aroundArrow(...shown), arrow: shown })
    else if (shown) requests.push({ text: line.label, spots: (w, h) => [besideLine, pastEnds].flatMap((spots) => spots(...shown)(w, h)) })
  }
  for (const area of areas) {
    const from = Math.max(area.from, xMin)
    const to = Math.min(area.to, xMax)
    const middles = [0.5, 0.35, 0.65, 0.2, 0.8].flatMap((t): { x: number; y: number; space: number }[] => {
      const x = from + (to - from) * t
      const shape = area.shapes.find((s) => s[0][0] <= x && s[s.length / 2 - 1][0] >= x)
      if (!shape) return []
      const i = shape.slice(0, shape.length / 2).findIndex(([at]) => at >= x)
      const limit = (y: number) => Math.max(yMin, Math.min(yMax, y))
      const [high, low] = [py(limit(shape[i][1])), py(limit(shape[shape.length - 1 - i][1]))]
      return Math.abs(high - low) < 1 ? [] : [{ x: px(x), y: (high + low) / 2, space: Math.abs(high - low) }]
    })
    // Uses the tallest part that fits the label.
    middles.sort((a, b) => Math.min(b.space, 60) - Math.min(a.space, 60))
    if (middles.length) requests.push({ text: area.label, spots: () => middles.map(({ x, y }) => [x, y]) })
  }
  const series = [...functions, ...curves]
  if (series.length > 1 && series.length <= MAX_NAMED) {
    for (const item of series) {
      const parts = item.paths.flatMap((path) => path.slice(1).flatMap((end, i) => clipLine(path[i], end, plot) ? [[path[i], end] as const] : []))
      // Straight lines are split up so the label can go near either end.
      const along = parts.length < 20 ? [0.8, 0.5, 0.2] : [0.5]
      const spots = [0.85, 0.7, 0.95, 0.55, 0.4, 0.25, 0.1].flatMap((t) => {
        const part = parts[Math.floor(parts.length * t)]
        return part ? [besideLine(part[0], part[1], along)] : []
      })
      requests.push({
        text: item.label || ('expr' in item ? readFormula(item.expr).text : ''), optional: true,
        spots: (w, h) => spots.flatMap((spot) => spot(w, h))
      })
    }
  }

  const outline = (b: { left: number; right: number; end: number }): GraphPoint[] =>
    [[b.left, py(0)], [b.left, b.end], [b.right, b.end], [b.right, py(0)]]
  const marks = [
    ...series.flatMap((s) => s.paths), ...lines.map((l) => [l.start, l.end]), ...scatter.flatMap((s) => [s.fitPath, ...s.points.map((p) => [toPlot(p)])]),
    ...points.map((p) => [toPlot([p.x, p.y])]), joined, ...[...bars, ...bins].map(outline)
  ]
  const axes: GraphPoint[][] = [[[px(0), plot.y], [px(0), bottom]], [[plot.x, py(0)], [plot.x + plot.w, py(0)]]]
  return {
    xMin, xMax, yMin, yMax, plot, bottom, height, xLabelTop, xLabel, yLabel, xTicks, yTicks, px, py, toPlot, isShown, categories, rotated,
    functions, curves, areas, lines, scatter, points, joined, bars, bins,
    labels: spec.vectors ? placeVectorLabels(requests, marks, axes, plot) : placeLabels(requests, marks, plot)
  }
}

/** Shows subscripts and superscripts in SVG text. */
function Rich({ text }: { text: string }) {
  let offset = 0
  return richParts(text).map((part, i) => {
    const target = part.kind === 'sub' ? 4 : part.kind === 'sup' ? -5 : 0
    const dy = target - offset
    offset = target
    return <tspan key={i} dy={dy} className={part.kind ? 'graph-script' : undefined}>{part.text}</tspan>
  })
}

/** Shows subscripts and superscripts in normal text. */
const RichHtml = ({ text }: { text: string }) =>
  richParts(text).map((part, i) => {
    if (part.kind === 'sub') return <sub key={i}>{part.text}</sub>
    return part.kind === 'sup' ? <sup key={i}>{part.text}</sup> : <span key={i}>{part.text}</span>
  })

const pathOf = (points: GraphPoint[]) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join('')

function LegendItem({ text, children }: { text: string; children: ReactNode }) {
  return (
    <li>
      <svg viewBox="0 0 22 14" aria-hidden="true">{children}</svg>
      <span><RichHtml text={text} /></span>
    </li>
  )
}

function Legend({ spec, scatter }: { spec: GraphSpec; scatter: ReturnType<typeof layOut>['scatter'] }) {
  const line = (color: string, dashed = false) =>
    <path className={`graph-key${dashed ? ' dashed' : ''}`} d="M1 7H21" style={{ stroke: paint(color) }} />
  const block = (color: string) => <rect x="4" y="1" width="12" height="12" rx="2" style={{ fill: paint(color) }} />
  const sets = spec.bars?.series ?? []
  const items = [
    ...spec.functions.map((f) => ({ text: f.label || readFormula(f.expr).text, key: line(f.color, f.dashed) })),
    ...spec.curves.map((c) => ({ text: c.label, key: line(c.color, c.dashed) })),
    ...scatter.flatMap((s, i) => [
      { text: s.label, key: <path d={MARKERS[i]} transform="translate(11 7)" style={{ fill: paint(s.color) }} /> },
      {
        text: s.fit ? `${scatter.length > 1 && s.label ? `${s.label}: best` : 'Best'}${bestFitLabel(s.fit).slice(4)}` : '',
        key: line(s.color)
      }
    ]),
    ...sets.map((s) => ({ text: s.label, key: block(s.color) })),
    { text: spec.histogram?.label ?? '', key: block(spec.histogram?.color ?? '') }
  ].filter((item) => item.text)
  if (!items.length) return null
  return <ul className="graph-legend">{items.map((item, i) => <LegendItem key={i} text={item.text}>{item.key}</LegendItem>)}</ul>
}

/** Where a line now goes, after it's dragged. */
export type LineMove = { x1: number; y1: number; x2: number; y2: number }
/** A dragged vector's new x and y parts, and how far its start moved since the last change. */
export type VectorMove = { dx: number; dy: number; moveX: number; moveY: number }

/** Dragged lines and vectors snap to this step. */
const SNAP = 0.5
const snap = (n: number) => Math.round(n / SNAP) * SNAP + 0

type Drag = {
  kind: 'line' | 'vector'
  at: number
  part: 'start' | 'end' | 'body'
  /** Where the pointer was, in the graph's own units. */
  from: GraphPoint
  /** Turns a pointer position into the graph's units. Kept from when the drag started, so the graph doesn't move under the pointer. */
  toGraph: (e: PointerEvent) => GraphPoint
  line: LineMove
  scale: number
  last: string
  /** Where the start was at the last change. */
  sent: GraphPoint
}

export const GraphView = memo(function GraphView({ spec: value, onMoveLine, onMoveVector }: {
  spec: unknown
  /** If given, lines can be dragged into place. */
  onMoveLine?: (at: number, line: LineMove) => void
  /** If given, vectors can be dragged into place. */
  onMoveVector?: (at: number, vector: VectorMove) => void
}) {
  const clip = useId()
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<Drag | null>(null)
  const moves = useRef({ onMoveLine, onMoveVector })
  moves.current = { onMoveLine, onMoveVector }
  const figure = useRef<HTMLElement>(null)
  const [width, setWidth] = useState(MAX_W)
  const result = useMemo(() => {
    try {
      const spec = readGraph(value)
      return { spec, layout: layOut(spec, width) }
    } catch (error) {
      return { error: (error as Error).message }
    }
  }, [value, width])
  const isDrawn = !!result.spec
  useLayoutEffect(() => {
    const element = figure.current
    if (!element) return
    const measure = () => {
      // The width is 0 while a graph is hidden.
      const space = Math.floor(element.clientWidth / 20) * 20
      if (space) setWidth(Math.max(MIN_W, Math.min(MAX_W, space)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [isDrawn])

  if (!result.spec) return <div className="graph-error">This graph can’t be drawn. {result.error}</div>

  const { spec, layout } = result
  const { xMin, xMax, yMin, yMax, plot, bottom, px, py, toPlot } = layout
  const right = plot.x + plot.w
  const middle = plot.x + plot.w / 2

  /** The lines and vectors that can be dragged. The resultant can't, as it comes from the others. */
  const draggable = layout.lines.flatMap((line, i): { line: typeof line; kind: Drag['kind']; at: number }[] => {
    if (i < spec.lines.length) return onMoveLine ? [{ line, kind: 'line', at: i }] : []
    const at = i - spec.lines.length
    return onMoveVector && spec.vectors && at < spec.vectors.items.length ? [{ line, kind: 'vector', at }] : []
  })

  const startDrag = (e: PointerEvent<SVGElement>, kind: Drag['kind'], at: number, part: Drag['part']) => {
    const box = svg.current?.getScreenCTM()
    if (e.button !== 0 || !box) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    const inverse = box.inverse()
    const toGraph = (event: PointerEvent): GraphPoint => {
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse)
      return [xMin + ((point.x - plot.x) / plot.w) * (xMax - xMin), yMax - ((point.y - plot.y) / plot.h) * (yMax - yMin)]
    }
    const line = layout.lines[kind === 'line' ? at : spec.lines.length + at]
    drag.current = {
      kind, at, part, toGraph, from: toGraph(e), last: '',
      line: { x1: line.x1, y1: line.y1, x2: line.x2, y2: line.y2 }, scale: spec.vectors?.scale || 1, sent: [line.x1, line.y1]
    }
  }

  const moveDrag = (e: PointerEvent<SVGElement>) => {
    const d = drag.current
    if (!d) return
    const [x, y] = d.toGraph(e)
    let { x1, y1, x2, y2 } = d.line
    if (d.part === 'start') [x1, y1] = [snap(x), snap(y)]
    else if (d.part === 'end') [x2, y2] = [snap(x), snap(y)]
    else {
      // The whole thing moves, with its start on the grid.
      const [dx, dy] = [snap(x1 + x - d.from[0]) - x1, snap(y1 + y - d.from[1]) - y1]
      ;[x1, y1, x2, y2] = [x1 + dx, y1 + dy, x2 + dx, y2 + dy]
    }
    const key = [x1, y1, x2, y2].join()
    if (key === d.last) return
    d.last = key
    if (d.kind === 'line') moves.current.onMoveLine?.(d.at, { x1, y1, x2, y2 })
    else moves.current.onMoveVector?.(d.at, { dx: (x2 - x1) / d.scale, dy: (y2 - y1) / d.scale, moveX: x1 - d.sent[0], moveY: y1 - d.sent[1] })
    d.sent = [x1, y1]
  }

  const endDrag = () => {
    drag.current = null
  }
  const dragging = { onPointerMove: moveDrag, onPointerUp: endDrag, onPointerCancel: endDrag }

  return (
    <figure className="graph" ref={figure}>
      {spec.title && <figcaption><RichHtml text={spec.title} /></figcaption>}
      <svg ref={svg} viewBox={`0 0 ${width} ${layout.height}`} role="img" aria-label={describe(spec)}>
        <clipPath id={clip}>
          <rect x={plot.x} y={plot.y} width={plot.w} height={plot.h} />
        </clipPath>
        {layout.xTicks.map((x) => (
          <g key={x}>
            <line className="graph-grid" x1={px(x)} x2={px(x)} y1={plot.y} y2={bottom} />
            <text x={px(x)} y={bottom + 15} textAnchor="middle">{tickLabel(x)}</text>
          </g>
        ))}
        {layout.categories.map((lines, i) => lines.map((line, at) => {
          const y = bottom + 16 + at * LINE_HEIGHT
          return (
            <text
              key={`${i}-${at}`} {...(layout.rotated
                ? { transform: `translate(${px(i + 1) + 4} ${bottom + 12}) rotate(-45)`, textAnchor: 'end' }
                : { x: px(i + 1), y, textAnchor: 'middle' })}
            >
              <Rich text={line} />
            </text>
          )
        }))}
        {layout.yTicks.map((y) => (
          <g key={y}>
            <line className="graph-grid" x1={plot.x} x2={right} y1={py(y)} y2={py(y)} />
            <text x={plot.x - 7} y={py(y) + 4} textAnchor="end">{tickLabel(y)}</text>
          </g>
        ))}
        <g clipPath={`url(#${clip})`}>
          {layout.areas.map((area, i) => (
            <path
              key={i} className="graph-area" style={{ fill: paint(area.color) }}
              d={area.shapes.map((shape) => `${pathOf(shape.map(toPlot))}Z`).join('')}
            />
          ))}
          {[...layout.bars, ...layout.bins].map((bar, i) => (
            <path key={i} className="graph-bar" d={barPath(bar.left, bar.right, py(0), bar.end)} style={{ fill: paint(bar.color) }}>
              <title>{bar.title}</title>
            </path>
          ))}
        </g>
        {yMin <= 0 && yMax >= 0 && <line className="graph-axis" x1={plot.x} x2={right} y1={py(0)} y2={py(0)} />}
        {xMin <= 0 && xMax >= 0 && <line className="graph-axis" x1={px(0)} x2={px(0)} y1={plot.y} y2={bottom} />}
        <rect className="graph-frame" x={plot.x} y={plot.y} width={plot.w} height={plot.h} />
        {layout.xLabel.map((line, i) => (
          <text key={i} x={middle} y={layout.xLabelTop + i * LINE_HEIGHT} textAnchor="middle"><Rich text={line} /></text>
        ))}
        {layout.yLabel.map((line, i) => (
          <text key={i} transform={`translate(${13 + i * LINE_HEIGHT} ${plot.y + plot.h / 2}) rotate(-90)`} textAnchor="middle">
            <Rich text={line} />
          </text>
        ))}
        <g clipPath={`url(#${clip})`}>
          {[...layout.functions, ...layout.curves].map((item, i) => (
            <path
              key={i} className={`graph-curve${item.dashed ? ' dashed' : ''}`} d={item.paths.map(pathOf).join('')}
              style={{ stroke: paint(item.color) }}
            />
          ))}
          {layout.joined.length > 0 && <path className="graph-curve" d={pathOf(layout.joined)} />}
          {layout.scatter.map((s, i) => s.fit && <path key={i} className="graph-fit" d={pathOf(s.fitPath)} style={{ stroke: paint(s.color) }} />)}
          {layout.lines.map((line, i) => {
            const { line: d, heads } = arrow(line.start, line.end, line.arrow)
            return (
              <g key={i} className="graph-line" style={{ color: paint(line.color) }}>
                <path className={line.dashed ? 'dashed' : undefined} d={d} />
                {heads && <path className="graph-head" d={heads} />}
              </g>
            )
          })}
        </g>
        {layout.scatter.map((s, i) => s.points.filter(([x, y]) => layout.isShown(x, y)).map(([x, y], at) => (
          <path
            key={`${i}-${at}`} className="graph-marker" d={MARKERS[i]} transform={`translate(${px(x)} ${py(y)})`} style={{ fill: paint(s.color) }}
          >
            <title>{`${s.label ? `${plainLabel(s.label)}: ` : ''}${tickLabel(x)}, ${tickLabel(y)}`}</title>
          </path>
        )))}
        {layout.points.map((p, i) => (
          <circle key={i} className="graph-point" cx={px(p.x)} cy={py(p.y)} r="4.5">
            <title>{`${p.label ? `${plainLabel(p.label)}: ` : ''}${tickLabel(p.x)}, ${tickLabel(p.y)}`}</title>
          </circle>
        ))}
        {draggable.map(({ line, kind, at }) => (
          <g key={`${kind}-${at}`} className="graph-drag">
            <title>{kind === 'line' ? 'Drag to move this line, or drag an end to change it' : 'Drag to move this vector, or drag its tip to change it'}</title>
            <path className="graph-drag-body" d={`M${line.start[0]} ${line.start[1]}L${line.end[0]} ${line.end[1]}`} onPointerDown={(e) => startDrag(e, kind, at, 'body')} {...dragging} />
            {kind === 'line' && (
              <circle className="graph-drag-end" cx={line.start[0]} cy={line.start[1]} r="6" onPointerDown={(e) => startDrag(e, kind, at, 'start')} {...dragging} />
            )}
            <circle className="graph-drag-end" cx={line.end[0]} cy={line.end[1]} r="6" onPointerDown={(e) => startDrag(e, kind, at, 'end')} {...dragging} />
          </g>
        ))}
        {layout.labels.map((label, i) => label.lines.map((line, at) => (
          <text
            key={`${i}-${at}`} className="graph-text" textAnchor="middle"
            x={label.x} y={label.y + 4.5 + (at - (label.lines.length - 1) / 2) * LINE_HEIGHT}
          >
            <Rich text={line} />
          </text>
        )))}
      </svg>
      <Legend spec={spec} scatter={layout.scatter} />
      {spec.example && <div className="graph-example">Example values, not real data</div>}
    </figure>
  )
})
