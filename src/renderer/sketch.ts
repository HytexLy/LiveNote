export const INKS = ['ink', 'blue', 'red', 'green', 'purple', 'orange'] as const
export type Ink = (typeof INKS)[number]
export const WIDTHS = [2, 4, 8]

/** Colours for pictures sent to the AI, which can't use the app's styles. */
export const PLAIN_INK: Record<Ink, string> = {
  ink: '#17262B', blue: '#1F62B5', red: '#B83227', green: '#2A7442', purple: '#7443A8', orange: '#A95508'
}

export type XY = [x: number, y: number]
interface Style { color: Ink; width: number }
export type Shape = Style & { type: 'line' | 'arrow' | 'rect' | 'ellipse'; x1: number; y1: number; x2: number; y2: number }
export type Axes = Style & { type: 'axes'; x1: number; y1: number; x2: number; y2: number; quadrants: 1 | 4 }
export type Pen = Style & { type: 'pen'; points: XY[] }
export type Label = Style & { type: 'text'; x: number; y: number; text: string }
export type SketchItem = Shape | Axes | Pen | Label
export interface SketchData { width: number; height: number; grid: boolean; items: SketchItem[] }

export const SKETCH_W = 800
export const SKETCH_H = 450
const MAX_ITEMS = 2000
const MAX_PEN_POINTS = 5000

export const newSketch = (): SketchData => ({ width: SKETCH_W, height: SKETCH_H, grid: false, items: [] })

const clamp = (n: number) => Math.round(Math.max(-2000, Math.min(4000, n)) * 10) / 10
const isPoint = (p: any): p is XY => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)

/** Checks saved or pasted sketch data and leaves out anything that can't be drawn. */
export function readSketch(value: unknown): SketchData {
  const raw = (value ?? {}) as Record<string, any>
  const items: SketchItem[] = []
  for (const item of (Array.isArray(raw.items) ? raw.items : []).slice(0, MAX_ITEMS)) {
    const style: Style = {
      color: INKS.includes(item?.color) ? item.color : 'ink',
      width: WIDTHS.includes(item?.width) ? item.width : WIDTHS[0]
    }
    if (item?.type === 'pen') {
      const points = (Array.isArray(item.points) ? item.points : [])
        .filter(isPoint).slice(0, MAX_PEN_POINTS).map(([x, y]: XY): XY => [clamp(x), clamp(y)])
      if (points.length) items.push({ ...style, type: 'pen', points })
    } else if (item?.type === 'text') {
      const text = typeof item.text === 'string' ? item.text.slice(0, 200) : ''
      if (text && Number.isFinite(item.x) && Number.isFinite(item.y)) {
        items.push({ ...style, type: 'text', x: clamp(item.x), y: clamp(item.y), text })
      }
    } else if (['line', 'arrow', 'rect', 'ellipse', 'axes'].includes(item?.type)) {
      const corners = [item.x1, item.y1, item.x2, item.y2]
      if (!corners.every(Number.isFinite)) continue
      const [x1, y1, x2, y2] = corners.map(clamp)
      items.push(
        item.type === 'axes'
          ? { ...style, type: 'axes', x1, y1, x2, y2, quadrants: item.quadrants === 1 ? 1 : 4 }
          : { ...style, type: item.type, x1, y1, x2, y2 }
      )
    }
  }
  return { width: SKETCH_W, height: SKETCH_H, grid: raw.grid === true, items }
}

const distance = ([x1, y1]: XY, [x2, y2]: XY) => Math.hypot(x2 - x1, y2 - y1)

function distanceToLine(p: XY, a: XY, b: XY): number {
  const length = distance(a, b) ** 2
  if (!length) return distance(p, a)
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / length))
  return distance(p, [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])])
}

/** Removes small wobbles by keeping only the points that shape the line (Ramer-Douglas-Peucker). */
export function simplify(points: XY[], tolerance = 1.2): XY[] {
  if (points.length < 3) return points
  const keep = new Set([0, points.length - 1])
  const ranges = [[0, points.length - 1]]
  while (ranges.length) {
    const [start, end] = ranges.pop()!
    let furthest = 0
    let at = -1
    for (let i = start + 1; i < end; i++) {
      const d = distanceToLine(points[i], points[start], points[end])
      if (d > furthest) [furthest, at] = [d, i]
    }
    if (furthest > tolerance) {
      keep.add(at)
      ranges.push([start, at], [at, end])
    }
  }
  return points.filter((_, i) => keep.has(i)).map(([x, y]) => [clamp(x), clamp(y)])
}

/** A smooth SVG path through the points. */
export function penPath(points: XY[]): string {
  const [first, ...rest] = points
  if (!first) return ''
  // A tiny line makes a single click show as a dot.
  if (!rest.length) return `M${first[0]} ${first[1]}l0.01 0`
  let path = `M${first[0]} ${first[1]}`
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [points[i - 1] ?? points[i], points[i], points[i + 1], points[i + 2] ?? points[i + 1]]
    const a = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const b = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    path += `C${[...a, ...b, ...p2].map((n) => n.toFixed(1)).join(' ')}`
  }
  return path
}

/** A straight line with an arrowhead at its end. */
export function arrowPath(x1: number, y1: number, x2: number, y2: number, width: number): string {
  const angle = Math.atan2(y2 - y1, x2 - x1)
  const size = 8 + width * 2
  const side = (turn: number) => `${(x2 - size * Math.cos(angle + turn)).toFixed(1)} ${(y2 - size * Math.sin(angle + turn)).toFixed(1)}`
  return `M${x1} ${y1}L${x2} ${y2}M${side(0.45)}L${x2} ${y2}L${side(-0.45)}`
}

/** Both axis lines, as [x1, y1, x2, y2]. Each one points towards its positive end. */
export function axisLines(axes: Axes): [number, number, number, number][] {
  const [left, right] = [Math.min(axes.x1, axes.x2), Math.max(axes.x1, axes.x2)]
  const [top, bottom] = [Math.min(axes.y1, axes.y2), Math.max(axes.y1, axes.y2)]
  const x = axes.quadrants === 1 ? left : (left + right) / 2
  const y = axes.quadrants === 1 ? bottom : (top + bottom) / 2
  return [[left, y, right, y], [x, bottom, x, top]]
}

export const textSize = (width: number) => 14 + width * 2

/** The area an item covers. */
export function bounds(item: SketchItem): { x: number; y: number; w: number; h: number } {
  if (item.type === 'text') {
    const size = textSize(item.width)
    return { x: item.x, y: item.y - size, w: Math.max(size, item.text.length * size * 0.55), h: size * 1.3 }
  }
  const points: XY[] = item.type === 'pen' ? item.points : [[item.x1, item.y1], [item.x2, item.y2]]
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  const [x, y] = [Math.min(...xs), Math.min(...ys)]
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

/** True if a point is on an item's lines, or inside its text. */
export function hits(item: SketchItem, p: XY, tolerance = 8): boolean {
  const reach = tolerance + item.width / 2
  if (item.type === 'text') {
    const b = bounds(item)
    return p[0] >= b.x - 4 && p[0] <= b.x + b.w + 4 && p[1] >= b.y - 4 && p[1] <= b.y + b.h + 4
  }
  if (item.type === 'pen') {
    return item.points.length === 1
      ? distance(p, item.points[0]) <= reach
      : item.points.some((point, i) => i > 0 && distanceToLine(p, item.points[i - 1], point) <= reach)
  }
  const { x1, y1, x2, y2 } = item
  if (item.type === 'axes') return axisLines(item).some(([a, b, c, d]) => distanceToLine(p, [a, b], [c, d]) <= reach)
  if (item.type === 'rect') {
    const corners: XY[] = [[x1, y1], [x2, y1], [x2, y2], [x1, y2]]
    return corners.some((corner, i) => distanceToLine(p, corner, corners[(i + 1) % 4]) <= reach)
  }
  if (item.type === 'ellipse') {
    const centre: XY = [(x1 + x2) / 2, (y1 + y2) / 2]
    const [rx, ry] = [Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2]
    const angle = Math.atan2((p[1] - centre[1]) * rx, (p[0] - centre[0]) * ry)
    return distance(p, [centre[0] + rx * Math.cos(angle), centre[1] + ry * Math.sin(angle)]) <= reach
  }
  return distanceToLine(p, [x1, y1], [x2, y2]) <= reach
}

export function moveItem(item: SketchItem, dx: number, dy: number): SketchItem {
  if (item.type === 'pen') return { ...item, points: item.points.map(([x, y]): XY => [clamp(x + dx), clamp(y + dy)]) }
  if (item.type === 'text') return { ...item, x: clamp(item.x + dx), y: clamp(item.y + dy) }
  return { ...item, x1: clamp(item.x1 + dx), y1: clamp(item.y1 + dy), x2: clamp(item.x2 + dx), y2: clamp(item.y2 + dy) }
}

/** Snaps a line's end to the nearest 15 degrees. */
export function snap([x1, y1]: XY, [x2, y2]: XY): XY {
  const step = Math.PI / 12
  const angle = Math.round(Math.atan2(y2 - y1, x2 - x1) / step) * step
  const length = Math.hypot(x2 - x1, y2 - y1)
  return [x1 + length * Math.cos(angle), y1 + length * Math.sin(angle)]
}
