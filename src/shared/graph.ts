import type { GraphPoint, GraphSpec, GraphVectors } from './types'
import { compile, readFormula } from './expression'
import { MAX_VECTORS, toParts, vectorLines } from './vectors'

export const PLOT_COLOURS = ['blue', 'red', 'green', 'purple', 'orange']
export const LINE_COLOURS = ['ink', ...PLOT_COLOURS]
/** The most functions, curves or shaded areas a graph can have. */
export const MAX_FUNCTIONS = 8
/** The most sets of bars or scatter points a graph can have. */
export const MAX_SERIES = PLOT_COLOURS.length
export const MAX_LINES = 30
const MAX_POINTS = 500
const MAX_CATEGORIES = 30
const SAMPLES = 500
const REFINE_STEPS = 24
/** How many short lines make up the curve between two points. */
const SMOOTH_STEPS = 24

type Box = Pick<GraphSpec, 'xMin' | 'xMax' | 'yMin' | 'yMax'>
type Raw = Record<string, any>

export const newGraph = (): GraphSpec =>
  readGraph({ xMin: -5, xMax: 5, yMin: -5, yMax: 5, xLabel: 'x', yLabel: 'y', functions: [{ expr: 'x^2 - 2' }] })

const LATEX: Record<string, string> = {
  Delta: 'Δ', delta: 'δ', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', sigma: 'σ', Sigma: 'Σ', alpha: 'α', beta: 'β', gamma: 'γ',
  rho: 'ρ', omega: 'ω', Omega: 'Ω', phi: 'φ', circ: '°', times: '×', cdot: '·', to: '→', rightarrow: '→', infty: '∞', pm: '±'
}

/** Labels can't show LaTeX, so this turns simple LaTeX into plain text. */
const withoutLatex = (value: string): string =>
  value
    .replace(/\$([^$]*[\\_^][^$]*)\$/g, (_, maths: string) => maths.replace(/([_^])([\p{L}\d])/gu, '$1{$2}'))
    .replace(/\\(?:ce|text|mathrm|mathit|mathbf)\{((?:[^{}]|\{[^{}]*\})*)\}/g, '$1')
    .replace(/\^\{?\\circ\}?/g, '°')
    .replace(/\\(?:utilde\{|underset\{\\sim\}\{)(\\?[\p{L}]+)\}/gu, '$1~')
    .replace(/\\([A-Za-z]+) ?/g, (all, name: string) => LATEX[name] ?? all)

const text = (value: unknown, max = 120): string => (typeof value === 'string' ? value.slice(0, max) : '')
const label = (value: unknown): string => withoutLatex(text(value))
const missing = (value: unknown) => value === undefined || value === null
/** True for a number the graph can show. */
const usable = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e12
const smallest = (values: number[]) => values.reduce((a, b) => Math.min(a, b))
const largest = (values: number[]) => values.reduce((a, b) => Math.max(a, b))

function number(value: unknown, problem: string): number {
  if (!usable(value)) throw new Error(problem)
  return value
}

function items(value: unknown, name: string, max: number): any[] {
  if (missing(value)) return []
  if (!Array.isArray(value)) throw new Error(`The ${name} couldn’t be read.`)
  if (value.length > max) throw new Error(`There can only be up to ${max} ${name}.`)
  return value
}

const pairs = (value: unknown, name: string): GraphPoint[] =>
  items(value, `points in a ${name}`, MAX_POINTS).map((p) => {
    const [x, y] = Array.isArray(p) ? p : [p?.x, p?.y]
    const problem = `Each point in a ${name} needs an x and a y number.`
    return [number(x, problem), number(y, problem)]
  })

type Edges = Pick<GraphSpec, 'functions' | 'curves'>

/** Reads an area's edge. Functions and curves are stored by number, so renaming them doesn't matter. */
function readEdge(value: unknown, spec: Edges): string {
  const edge = typeof value === 'number' ? String(value) : label(value).trim()
  if (!edge) throw new Error('Enter a top and bottom edge for each shaded area.')
  const [, kind, position] = edge.match(/^(function|curve)\s*(\d+)$/i) ?? []
  if (kind) {
    const list = kind.toLowerCase() === 'curve' ? spec.curves : spec.functions
    if (!list[Number(position) - 1]) throw new Error(`A shaded area uses “${edge}”, but the graph doesn’t have it.`)
    return `${kind.toLowerCase()} ${Number(position)}`
  }
  try {
    compile(edge)
    return edge
  } catch {
    const named = (list: { label: string }[]) => list.findIndex((item) => item.label.toLowerCase() === edge.toLowerCase()) + 1
    if (named(spec.curves)) return `curve ${named(spec.curves)}`
    if (named(spec.functions)) return `function ${named(spec.functions)}`
    throw new Error(`A shaded area can’t use “${edge}”. Use a formula, or a name such as “curve 1”.`)
  }
}

/** The height of an area's edge at any x. */
function edgeHeight(edge: string, spec: Edges): (x: number) => number {
  const [, kind, position] = edge.match(/^(function|curve) (\d+)$/) ?? []
  if (kind === 'function') {
    const formula = readFormula(spec.functions[Number(position) - 1].expr)
    if (formula.vertical) throw new Error('Shaded areas can only use y = formulas.')
    return formula.fn
  }
  if (kind !== 'curve') return compile(edge)
  const path = curvePath(spec.curves[Number(position) - 1])
  if (path.some(([x], i) => i > 0 && x <= path[i - 1][0])) throw new Error('Shaded areas can only use curves that go from left to right.')
  return (x) => {
    const i = path.findIndex((p) => p[0] >= x)
    if (i < 0 || x < path[0][0]) return NaN
    if (i === 0) return path[0][1]
    const [[x0, y0], [x1, y1]] = [path[i - 1], path[i]]
    return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)
  }
}

/** Sorts values into equal bins. Each bin includes the number it starts at, but not the one it ends at. */
function makeBins(raw: Raw): NonNullable<GraphSpec['histogram']>['bins'] {
  const data = items(raw.data, 'values in a histogram', 5000).map((n) => number(n, 'Each value in a histogram must be a number.'))
  if (!data.length) return []
  const [low, high] = [smallest(data), largest(data)]
  const [first, second] = ticks(low, high > low ? high : low + 1, 8)
  const width = missing(raw.width) ? second - first : number(raw.width, 'The bin width must be a number.')
  if (width <= 0) throw new Error('The bin width must be more than 0.')
  const start = missing(raw.start) ? Math.floor(low / width + 1e-9) * width : number(raw.start, 'The first bin must start at a number.')
  if (start > low) throw new Error('The first bin must start at or below the smallest value.')
  const place = (n: number) => Math.floor((n - start) / width + 1e-9)
  if (place(high) >= MAX_POINTS) throw new Error('The histogram’s bins are too narrow.')
  const edge = (i: number) => Number((start + i * width).toPrecision(12))
  const bins = Array.from({ length: place(high) + 1 }, (_, i) => ({ from: edge(i), to: edge(i + 1), value: 0 }))
  for (const n of data) bins[place(n)].value++
  return bins
}

function readHistogram(raw: Raw, color: string): GraphSpec['histogram'] {
  const bins = items(raw.bins ?? makeBins(raw), 'bins in a histogram', MAX_POINTS)
    .map((bin) => {
      const problem = 'Each histogram bin needs a start, an end and a height.'
      return { from: number(bin?.from, problem), to: number(bin?.to, problem), value: number(bin?.value, problem) }
    })
    .sort((a, b) => a.from - b.from)
  bins.forEach((bin, i) => {
    if (bin.from >= bin.to) throw new Error('Each histogram bin must end at a larger number than it starts.')
    if (i && bin.from < bins[i - 1].to - 1e-9 * Math.abs(bin.to)) throw new Error('Histogram bins can’t overlap.')
    if (bin.value < 0) throw new Error('Histogram bins can’t have negative heights.')
  })
  return bins.length ? { bins, label: label(raw.label), color } : null
}

function readBars(raw: Raw, colour: (chosen: unknown) => string): GraphSpec['bars'] {
  const categories = items(raw.categories, 'categories in a bar chart', MAX_CATEGORIES)
    .map((c) => (typeof c === 'number' ? String(c) : label(c)))
  const series = items(raw.series, 'sets of bars', MAX_SERIES).map((s) => {
    const values = items(s?.values, 'bars in a set', MAX_CATEGORIES).map((v) => number(v, 'Each bar’s height must be a number.'))
    if (values.length !== categories.length) throw new Error('Each set of bars needs one height for every category.')
    return { values, label: label(s.label), color: colour(s.color) }
  })
  return categories.length && series.length ? { categories, series } : null
}

function readVectors(raw: Raw): GraphVectors | null {
  let next = 0
  const colour = (chosen: unknown) => {
    const automatic = PLOT_COLOURS[next++ % PLOT_COLOURS.length]
    return LINE_COLOURS.includes(chosen as string) ? (chosen as string) : automatic
  }
  const list = items(raw.items, 'vectors', MAX_VECTORS).map((v): GraphVectors['items'][number] => {
    const bySize = !missing(v?.size)
    const value = (n: unknown) => number(n, 'Each vector needs a size and an angle, or x and y parts.')
    if (bySize && value(v.size) <= 0) throw new Error('Each vector’s size must be more than 0.')
    const parts = bySize ? toParts(v.size, value(v.angle)) : { dx: value(v?.dx), dy: value(v?.dy) }
    if (!parts.dx && !parts.dy) throw new Error('Each vector needs at least one part that isn’t 0.')
    const at = (n: unknown) => (missing(n) ? 0 : number(n, 'Each vector needs numbers for where it starts.'))
    return {
      x: at(v.x), y: at(v.y), ...parts, byParts: !bySize && v.byParts !== false, label: label(v.label), color: colour(v.color),
      dashed: v.dashed === true, showValue: v.showValue !== false
    }
  })
  if (!list.length) return null
  const scale = missing(raw.scale) ? 1 : number(raw.scale, 'The arrow scale must be a number.')
  if (scale <= 0) throw new Error('The arrow scale must be more than 0.')
  const { resultant } = raw
  return {
    items: list, joined: raw.joined === true,
    resultant: resultant ? {
      label: missing(resultant.label) ? 'Resultant' : label(resultant.label),
      color: LINE_COLOURS.includes(resultant.color) ? resultant.color : 'ink', showValue: resultant.showValue !== false
    } : null,
    unit: label(raw.unit).slice(0, 30), scale, compass: raw.compass === true
  }
}

/** Uses the graph's ranges. If any are missing, chooses ones that show everything except extreme values near asymptotes. */
function readRanges(raw: Raw, spec: Omit<GraphSpec, keyof Box>): Box {
  const xs: number[] = []
  const ys: number[] = []
  const include = (points: GraphPoint[]) => {
    for (const [x, y] of points) {
      xs.push(x)
      ys.push(y)
    }
  }
  for (const c of spec.curves) include(curvePath(c))
  for (const s of spec.scatter) include(s.points)
  for (const l of spec.lines) include([[l.x1, l.y1], [l.x2, l.y2]])
  for (const l of vectorLines(spec.vectors).lines) include([[l.x1, l.y1], [l.x2, l.y2]])
  for (const p of [...spec.points, ...spec.texts]) include([[p.x, p.y]])
  for (const bin of spec.histogram?.bins ?? []) include([[bin.from, 0], [bin.to, bin.value]])
  for (const s of spec.bars?.series ?? []) ys.push(...s.values)

  let { xMin, xMax, yMin, yMax } = raw
  if (spec.bars) {
    // Every category is always shown.
    xMin = 0.5
    xMax = spec.bars.categories.length + 0.5
  } else if (xs.length && !spec.functions.length) {
    const [low, high] = [smallest(xs), largest(xs)]
    // Vectors need more room for their labels.
    const gap = spec.histogram ? 0 : spec.vectors ? largest([high - low, largest(ys) - smallest(ys)]) * 0.15 : (high - low) * 0.05 || 1
    // Starts at 0 if the first value is close to it.
    if (missing(xMin)) xMin = !spec.vectors && low >= 0 && low <= (high - low) * 0.2 ? 0 : low - gap
    if (missing(xMax)) xMax = high + gap
  }
  xMin ??= -10
  xMax ??= 10

  if (missing(yMin) || missing(yMax)) {
    const heights: number[] = []
    if (usable(xMin) && usable(xMax)) {
      for (const f of spec.functions) {
        const formula = readFormula(f.expr)
        if (formula.vertical) continue
        const run = formula.fn
        for (let i = 0; i <= 100; i++) heights.push(run(xMin + ((xMax - xMin) * i) / 100))
      }
    }
    const sorted = heights.filter(Number.isFinite).sort((a, b) => a - b)
    const cut = Math.floor(sorted.length * 0.02)
    ys.push(...sorted.slice(cut, sorted.length - cut))
    if (ys.length) {
      let [low, high] = [smallest(ys), largest(ys)]
      const range = high - low
      // The x-axis stays in view, except in scatter plots where it would squash the points together.
      const onlyPoints = spec.scatter.length > 0 && !spec.histogram && !spec.bars
      if (!onlyPoints || low < range) low = Math.min(low, 0)
      if (!onlyPoints || -high < range) high = Math.max(high, 0)
      const gap = spec.vectors && xs.length ? largest([high - low, largest(xs) - smallest(xs)]) * 0.1 : (high - low) * 0.1 || 1
      yMin ??= low === 0 && !spec.functions.length && !spec.vectors ? 0 : low - gap
      yMax ??= high === 0 && (spec.bars || spec.histogram) && low < 0 ? 0 : high + gap
    }
    yMin ??= -10
    yMax ??= 10
  }
  // Bars are misleading unless they start at 0.
  if ((spec.bars || spec.histogram) && usable(yMin) && usable(yMax)) {
    yMin = Math.min(yMin, 0)
    yMax = Math.max(yMax, 0)
  }
  if (![xMin, xMax, yMin, yMax].every(usable)) throw new Error('Enter a number for each end of both axes.')
  for (const [min, max] of [[xMin, xMax], [yMin, yMax]]) {
    if (min >= max) throw new Error('Each axis must end at a larger number than it starts.')
    if (max - min < 1e-9 * Math.max(1, Math.abs(min), Math.abs(max))) throw new Error('Each axis needs a wider range.')
  }
  return { xMin, xMax, yMin, yMax }
}

/** Checks a graph and fills in anything missing. Throws an error with a message for the user. */
export function readGraph(value: unknown): GraphSpec {
  if (!value || typeof value !== 'object') throw new Error('Its details couldn’t be read.')
  const raw = value as Raw
  let next = 0
  // Every colour is used once before any are repeated.
  const colour = (chosen: unknown) => {
    const automatic = PLOT_COLOURS[next++ % PLOT_COLOURS.length]
    return PLOT_COLOURS.includes(chosen as string) ? (chosen as string) : automatic
  }

  const functions = (Array.isArray(raw.functions) ? raw.functions : []).slice(0, MAX_FUNCTIONS).map((f: any) => {
    const expr = text(f?.expr, 300)
    readFormula(expr)
    return { expr, label: label(f.label), color: colour(f.color), dashed: f.dashed === true }
  })
  const curves = items(raw.curves, 'curves', MAX_FUNCTIONS).map((c) => {
    const points = pairs(c?.points, 'curve')
    if (points.length < 2) throw new Error('Each curve needs at least two points.')
    return { points, smooth: c.smooth !== false, label: label(c.label), color: colour(c.color), dashed: c.dashed === true }
  })
  const scatter = items(raw.scatter, 'sets of scatter points', MAX_SERIES).map((s) => {
    const points = pairs(s?.points, 'scatter plot')
    if (!points.length) throw new Error('Each scatter plot needs at least one point.')
    if (s.bestFit === true && !fitLine(points)) throw new Error('A line of best fit needs at least two different x values.')
    return { points, bestFit: s.bestFit === true, label: label(s.label), color: colour(s.color) }
  })
  const bars = raw.bars ? readBars(raw.bars, colour) : null
  const histogram = raw.histogram ? readHistogram(raw.histogram, colour(raw.histogram.color)) : null
  if (bars && histogram) throw new Error('A graph can have a bar chart or a histogram, but not both.')

  const lines = items(raw.lines, 'lines and arrows', MAX_LINES).map((l): GraphSpec['lines'][number] => {
    const at = (end: unknown) => number(end, 'Each line or arrow needs numbers for where it starts and ends.')
    const line = { x1: at(l?.x1), y1: at(l?.y1), x2: at(l?.x2), y2: at(l?.y2) }
    if (line.x1 === line.x2 && line.y1 === line.y2) throw new Error('Each line or arrow must start and end at different points.')
    return {
      ...line, arrow: l.arrow === 'end' || l.arrow === 'both' ? l.arrow : 'none', label: label(l.label),
      color: LINE_COLOURS.includes(l.color) ? l.color : 'ink', dashed: l.dashed === true
    }
  })
  const texts = items(raw.texts, 'text labels', MAX_LINES).map((t) => {
    const problem = 'Each text label needs an x and a y number.'
    return { x: number(t?.x, problem), y: number(t?.y, problem), text: label(t.text) }
  })
  const points = (Array.isArray(raw.points) ? raw.points : [])
    .filter((p: any) => Number.isFinite(p?.x) && Number.isFinite(p?.y))
    .slice(0, MAX_POINTS)
    .map((p: any) => ({ x: p.x, y: p.y, label: label(p.label) }))
  const vectors = raw.vectors ? readVectors(raw.vectors) : null
  const rest = {
    title: label(raw.title), xLabel: label(raw.xLabel), yLabel: label(raw.yLabel),
    xNumbers: raw.xNumbers !== false, yNumbers: raw.yNumbers !== false, example: raw.example === true,
    equalScale: !bars && !histogram && (typeof raw.equalScale === 'boolean' ? raw.equalScale : !!vectors),
    functions, curves, lines, scatter, bars, histogram, vectors, texts, points, joinPoints: raw.joinPoints === true
  }
  const ranges = readRanges(raw, { ...rest, areas: [] })
  const areas = items(raw.areas, 'shaded areas', MAX_FUNCTIONS).map((a) => {
    const top = readEdge(a?.top, rest)
    const bottom = readEdge(a.bottom ?? '0', rest)
    // Checks that both edges can be shaded.
    for (const edge of [top, bottom]) edgeHeight(edge, rest)
    const end = (n: unknown, axis: number) => (missing(n) ? axis : number(n, 'Enter numbers for where each shaded area starts and ends.'))
    const [from, to] = [end(a.from, ranges.xMin), end(a.to, ranges.xMax)]
    if (from >= to) throw new Error('Each shaded area must end at a larger number than it starts.')
    const [kind, position] = top.split(' ')
    const edge = kind === 'curve' ? curves[Number(position) - 1] : kind === 'function' ? functions[Number(position) - 1] : null
    return { from, to, top, bottom, label: label(a.label), color: PLOT_COLOURS.includes(a.color) ? a.color : edge?.color ?? PLOT_COLOURS[0] }
  })
  return { ...rest, ...ranges, areas }
}

/** True if a graph only has axes. */
export const isEmptyGraph = (spec: GraphSpec): boolean =>
  !spec.bars && !spec.histogram && !spec.vectors &&
  [spec.functions, spec.curves, spec.lines, spec.areas, spec.scatter, spec.texts, spec.points].every((list) => !list.length)

/** The line through all of a curve's points. */
export function curvePath({ points, smooth }: Pick<GraphSpec['curves'][number], 'points' | 'smooth'>): GraphPoint[] {
  const last = points.length - 1
  if (!smooth || last < 2) return points
  const path: GraphPoint[] = [points[0]]
  if (points.every(([x], i) => i === 0 || x > points[i - 1][0])) {
    // The curve never goes past its points, so peaks and flat parts stay exactly where they were put.
    const widths = points.slice(1).map(([x], i) => x - points[i][0])
    const slopes = points.slice(1).map(([, y], i) => (y - points[i][1]) / widths[i])
    const tangents = points.map((_, i) => {
      if (i === 0) return slopes[0]
      if (i === last) return slopes[last - 1]
      const [before, after] = [slopes[i - 1], slopes[i]]
      if (before * after <= 0) return 0
      const [a, b] = [2 * widths[i] + widths[i - 1], widths[i] + 2 * widths[i - 1]]
      return (a + b) / (a / before + b / after)
    })
    for (let i = 0; i < last; i++) {
      const [[x, start], [, end]] = [points[i], points[i + 1]]
      for (let step = 1; step < SMOOTH_STEPS; step++) {
        const t = step / SMOOTH_STEPS
        path.push([
          x + widths[i] * t,
          (1 + 2 * t) * (1 - t) ** 2 * start + t * (1 - t) ** 2 * widths[i] * tangents[i] +
            t * t * (3 - 2 * t) * end + t * t * (t - 1) * widths[i] * tangents[i + 1]
        ])
      }
      path.push(points[i + 1])
    }
    return path
  }
  // Curves that turn back, such as loops.
  const closed = points[0][0] === points[last][0] && points[0][1] === points[last][1]
  const at = (i: number) => {
    if (i < 0) return points[closed ? last - 1 : 0]
    if (i > last) return points[closed ? 1 : last]
    return points[i]
  }
  for (let i = 0; i < last; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    for (let step = 1; step < SMOOTH_STEPS; step++) {
      const t = step / SMOOTH_STEPS
      const along = (n: 0 | 1) =>
        0.5 * (2 * b[n] + (c[n] - a[n]) * t + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t ** 3)
      path.push([along(0), along(1)])
    }
    path.push(c)
  }
  return path
}

/** The least-squares line of best fit. Returns null if there isn't one. */
export function fitLine(points: GraphPoint[]): { slope: number; intercept: number; r2: number } | null {
  if (points.length < 2) return null
  const total = (value: (x: number, y: number) => number) => points.reduce((sum, [x, y]) => sum + value(x, y), 0)
  const meanX = total((x) => x) / points.length
  const meanY = total((_, y) => y) / points.length
  const xx = total((x) => (x - meanX) ** 2)
  const xy = total((x, y) => (x - meanX) * (y - meanY))
  const yy = total((_, y) => (y - meanY) ** 2)
  if (points.every(([x]) => x === points[0][0]) || xx === 0) return null
  const slope = xy / xx
  return { slope, intercept: meanY - slope * meanX, r2: yy === 0 ? 1 : (xy * xy) / (xx * yy) }
}

/** The outlines of a shaded area. There's a gap wherever an edge isn't defined. */
export function areaShapes(area: GraphSpec['areas'][number], spec: GraphSpec): GraphPoint[][] {
  const { xMin, xMax, yMin, yMax } = spec
  const height = yMax - yMin
  const [top, bottom] = [edgeHeight(area.top, spec), edgeHeight(area.bottom, spec)]
  const [from, to] = [Math.max(area.from, xMin), Math.min(area.to, xMax)]
  // Very large values would stop the area from being drawn.
  const limit = (y: number) => Math.max(yMin - height * 5, Math.min(yMax + height * 5, y))
  const shapes: GraphPoint[][] = []
  let upper: GraphPoint[] = []
  let lower: GraphPoint[] = []
  const end = () => {
    if (upper.length > 1) shapes.push([...upper, ...lower.reverse()])
    upper = []
    lower = []
  }
  for (let i = 0; from < to && i <= SAMPLES; i++) {
    const x = i === SAMPLES ? to : from + ((to - from) * i) / SAMPLES
    const [high, low] = [top(x), bottom(x)]
    if (Number.isFinite(high) && Number.isFinite(low)) {
      upper.push([x, limit(high)])
      lower.push([x, limit(low)])
    } else end()
  }
  end()
  return shapes
}

/** Evenly spaced round numbers from min to max. */
export function ticks(min: number, max: number, target: number): number[] {
  const rough = (max - min) / target
  const size = 10 ** Math.floor(Math.log10(rough))
  const step = size * ([1, 2, 5].find((n) => n * size >= rough) ?? 10)
  const out: number[] = []
  for (let i = Math.ceil(min / step - 1e-9); i * step <= max + step * 1e-9; i++) out.push(Number((i * step).toPrecision(12)))
  return out
}

/** Finds the points on a curve. Starts a new line wherever the curve isn't defined or jumps, such as at an asymptote. */
/** The lines that draw a formula such as "y = x^2" or "x = y^2 {y > 0}". */
export function formulaPaths(expr: string, spec: Box): GraphPoint[][] {
  const { vertical, fn } = readFormula(expr)
  if (!vertical) return curve(fn, spec)
  // x = formulas are drawn on their side, then turned back.
  const turned = { xMin: spec.yMin, xMax: spec.yMax, yMin: spec.xMin, yMax: spec.xMax }
  return curve(fn, turned).map((line) => line.map(([y, x]) => [x, y] as GraphPoint))
}

export function curve(fn: (x: number) => number, spec: Box): GraphPoint[][] {
  const { xMin, xMax, yMin, yMax } = spec
  const height = yMax - yMin
  const lines: GraphPoint[][] = []
  let line: GraphPoint[] = []
  const end = () => {
    if (line.length > 1) lines.push(line)
    line = []
  }
  // Very large values would stop the line from being drawn.
  const add = (x: number, y: number) => line.push([x, Math.max(yMin - height * 5, Math.min(yMax + height * 5, y))])

  let x0 = xMin
  let y0 = fn(x0)
  if (Number.isFinite(y0)) add(x0, y0)
  for (let i = 1; i <= SAMPLES; i++) {
    const x1 = xMin + ((xMax - xMin) * i) / SAMPLES
    const y1 = fn(x1)
    const [defined0, defined1] = [Number.isFinite(y0), Number.isFinite(y1)]
    if (defined0 !== defined1) {
      // Find where the curve starts or ends.
      let inside = defined0 ? x0 : x1
      let outside = defined0 ? x1 : x0
      for (let n = 0; n < REFINE_STEPS; n++) {
        const middle = (inside + outside) / 2
        if (Number.isFinite(fn(middle))) inside = middle
        else outside = middle
      }
      add(inside, fn(inside))
      if (defined0) end()
    } else if (defined0 && Math.abs(y1 - y0) > height / 20) {
      // A jump stays large as the gap shrinks, but a steep curve doesn't.
      let [a, ya, b, yb] = [x0, y0, x1, y1]
      let undefinedInside = false
      for (let n = 0; n < REFINE_STEPS && !undefinedInside; n++) {
        const middle = (a + b) / 2
        const value = fn(middle)
        if (!Number.isFinite(value)) undefinedInside = true
        else if (Math.abs(value - ya) > Math.abs(yb - value)) [b, yb] = [middle, value]
        else [a, ya] = [middle, value]
      }
      if (undefinedInside || Math.abs(yb - ya) > Math.abs(y1 - y0) / 2) {
        add(a, ya)
        end()
        add(b, yb)
      }
    }
    if (defined1) add(x1, y1)
    x0 = x1
    y0 = y1
  }
  end()
  return lines
}

export const EMPTY_GRAPH = 'There’s nothing in it to draw.'

/** Says why a graph's JSON can't be drawn. Returns null if there isn't a problem. */
export function sourceProblem(source: string): string | null {
  let spec: unknown
  try {
    spec = JSON.parse(source)
  } catch {
    return 'Its details couldn’t be read.'
  }
  try {
    return isEmptyGraph(readGraph(spec)) ? EMPTY_GRAPH : null
  } catch (error) {
    return (error as Error).message
  }
}
