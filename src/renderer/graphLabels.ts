import type { GraphPoint } from '../shared/types'

/** Everything here is in SVG units, not the graph's own. */
export const LINE_HEIGHT = 16
const CHAR_WIDTH = 7
const GAP = 6
/** How far apart the checks along each line are. */
const SPACING = 4

export interface Rect { x: number; y: number; w: number; h: number }
export interface LabelRequest {
  text: string
  /** Where the middle of the label could go, best first. */
  spots: (w: number, h: number) => GraphPoint[]
  /** Leaves the label out if it would cover something. */
  optional?: boolean
  /** The arrow it describes. It stays closer to this than to any other arrow. */
  arrow?: [GraphPoint, GraphPoint]
}
export interface PlacedLabel { lines: string[]; x: number; y: number }

/** a~ puts a tilde under a, as handwritten vectors have. */
const withTildes = (text: string): string => text.replace(/(\p{L})~/gu, '$1̰')

/** Splits a label into normal text, subscripts such as _{a} and superscripts such as ^{-1}. */
export function richParts(text: string): { text: string; kind: '' | 'sub' | 'sup' }[] {
  return text.split(/([_^]\{[^{}]*\})/).filter(Boolean).map((part) =>
    /^[_^]\{[^{}]*\}$/.test(part)
      ? { text: withTildes(part.slice(2, -1)), kind: part[0] === '_' ? 'sub' : 'sup' }
      : { text: withTildes(part), kind: '' }
  )
}

export const plainLabel = (text: string): string => richParts(text).map((part) => part.text).join('').replaceAll(' ', ' ')

export const textWidth = (text: string): number =>
  richParts(text).reduce((sum, part) => sum + [...part.text.replace(/\p{M}/gu, '')].length * CHAR_WIDTH * (part.kind ? 0.78 : 1), 0)

/** Splits a label into lines of up to about `max` characters, without splitting words or at non-breaking spaces. */
export function wrapLabel(text: string, max = 24): string[] {
  const lines: string[] = []
  for (const word of text.match(/(?:[_^]\{[^{}]*\}|\S| )+/g) ?? []) {
    const last = lines.at(-1)
    if (last !== undefined && plainLabel(`${last} ${word}`).length <= max) lines[lines.length - 1] = `${last} ${word}`
    else lines.push(word)
  }
  return lines
}

/** The part of a line that's inside a rectangle, or null if it's all outside. */
export function clipLine([x1, y1]: GraphPoint, [x2, y2]: GraphPoint, { x, y, w, h }: Rect): [GraphPoint, GraphPoint] | null {
  const [dx, dy] = [x2 - x1, y2 - y1]
  let [start, end] = [0, 1]
  for (const [change, space] of [[-dx, x1 - x], [dx, x + w - x1], [-dy, y1 - y], [dy, y + h - y1]]) {
    if (change === 0) {
      if (space < 0) return null
    } else if (change < 0) start = Math.max(start, space / change)
    else end = Math.min(end, space / change)
  }
  if (start > end) return null
  const at = (t: number): GraphPoint => [x1 + dx * t, y1 + dy * t]
  return [at(start), at(end)]
}

/** Spots on both sides of a line. Labels go to the right of steep lines and above other lines if they fit. */
export function besideLine([x1, y1]: GraphPoint, [x2, y2]: GraphPoint, along = [0.5, 0.35, 0.65, 0.2, 0.8], gap = GAP): LabelRequest['spots'] {
  const length = Math.hypot(x2 - x1, y2 - y1) || 1
  let [nx, ny] = [(y2 - y1) / length, -(x2 - x1) / length]
  if (Math.abs(nx) > Math.abs(ny) ? nx < 0 : ny > 0) [nx, ny] = [-nx, -ny]
  return (w, h) =>
    along.flatMap((t) =>
      [1, -1].map((side): GraphPoint => {
        const distance = side * ((Math.abs(nx) * w) / 2 + (Math.abs(ny) * h) / 2 + gap)
        return [x1 + (x2 - x1) * t + nx * distance, y1 + (y2 - y1) * t + ny * distance]
      })
    )
}

/** Spots just past each end of a line, for when there's no room beside it. */
export function pastEnds([x1, y1]: GraphPoint, [x2, y2]: GraphPoint): LabelRequest['spots'] {
  const length = Math.hypot(x2 - x1, y2 - y1) || 1
  const [dx, dy] = [(x2 - x1) / length, (y2 - y1) / length]
  return (w, h) => {
    const distance = (Math.abs(dx) * w) / 2 + (Math.abs(dy) * h) / 2 + GAP
    return [[x1 - dx * distance, y1 - dy * distance], [x2 + dx * distance, y2 + dy * distance]]
  }
}

/** Spots around a point. */
export const aroundPoint = ([x, y]: GraphPoint): LabelRequest['spots'] => (w, h) =>
  [4, 16].flatMap((gap): GraphPoint[] => {
    const [across, down] = [w / 2 + gap, h / 2 + gap]
    return [
      [x + across, y - down], [x - across, y - down], [x + across, y + down], [x - across, y + down],
      [x, y - down - 3], [x, y + down + 3], [x + across + 5, y], [x - across - 5, y]
    ]
  })

/** A label's own spot, then others close to it. */
export const atPoint = ([x, y]: GraphPoint): LabelRequest['spots'] => (w, h) => [
  [x, y], ...[0.6, 1.1, 1.6].flatMap((n): GraphPoint[] => [[x, y - h * n], [x, y + h * n], [x + w * n, y], [x - w * n, y]])
]

/** Spots beside an arrow, at either end, and a bit further away if those are taken. */
export const aroundArrow = (start: GraphPoint, end: GraphPoint): LabelRequest['spots'] => (w, h) => [
  ...besideLine(start, end)(w, h), ...pastEnds(start, end)(w, h), ...besideLine(start, end, [0, 1])(w, h),
  ...besideLine(start, end, [0.5, 0, 1], 18)(w, h), ...besideLine(start, end, [0.5, 0, 1], 30)(w, h)
]

/** Splits paths into points, to check what labels would cover. */
function pointsAlong(paths: GraphPoint[][], bounds: Rect): GraphPoint[] {
  const marks: GraphPoint[] = []
  for (const path of paths) {
    if (path.length === 1) marks.push(path[0])
    for (let i = 1; i < path.length; i++) {
      const part = clipLine(path[i - 1], path[i], bounds)
      if (!part) continue
      const [[x1, y1], [x2, y2]] = part
      const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / SPACING) || 1
      for (let step = 0; step < steps; step++) marks.push([x1 + ((x2 - x1) * step) / steps, y1 + ((y2 - y1) * step) / steps])
    }
  }

  return marks
}

/** Chooses where each label goes, so it stays inside the plot and covers as little as possible. */
export function placeLabels(requests: LabelRequest[], paths: GraphPoint[][], bounds: Rect): PlacedLabel[] {
  return place(requests, pointsAlong(paths, bounds), [], bounds, [24]).placed
}

/** Vector labels are long and close together, so this tries different orders and widths. It also avoids the axes. */
export function placeVectorLabels(requests: LabelRequest[], paths: GraphPoint[][], axes: GraphPoint[][], bounds: Rect): PlacedLabel[] {
  const [marks, faint] = [pointsAlong(paths, bounds), pointsAlong(axes, bounds)]
  const longest = [...requests].sort((a, b) => textWidth(b.text) - textWidth(a.text))
  const orders = [requests, [...requests].reverse(), longest, [...longest].reverse()]
  const tries = orders.flatMap((order) => [[24], [24, 14]].map((widths) => place(order, marks, faint, bounds, widths)))
  return tries.reduce((best, next) => (next.cost < best.cost ? next : best)).placed
}

function place(requests: LabelRequest[], marks: GraphPoint[], faint: GraphPoint[], bounds: Rect, widths: number[]) {
  const used: Rect[] = []
  const placed: PlacedLabel[] = []
  let total = 0
  const arrows = requests.flatMap(({ arrow }) => (arrow ? [{ arrow, points: pointsAlong([arrow], bounds) }] : []))
  for (const { text, spots, optional, arrow } of requests) {
    let best: (Rect & { lines: string[]; cost: number }) | null = null
    for (const max of widths) {
      const lines = wrapLabel(text, max)
      if (!lines.length) continue
      const w = lines.reduce((widest, line) => Math.max(widest, textWidth(line)), 0) + 4
      const h = lines.length * LINE_HEIGHT
      spots(w, h).forEach(([midX, midY], i) => {
        // Moves the label inside the plot if it's partly outside.
        const x = Math.max(bounds.x + w / 2 + 2, Math.min(bounds.x + bounds.w - w / 2 - 2, midX))
        const y = Math.max(bounds.y + h / 2 + 2, Math.min(bounds.y + bounds.h - h / 2 - 2, midY))
        const covers = (px: number, py: number) => Math.abs(px - x) < w / 2 + 2 && Math.abs(py - y) < h / 2 + 1
        let cost = (Math.abs(x - midX) + Math.abs(y - midY)) / 10
        for (const box of used) {
          const across = (w + box.w) / 2 - Math.abs(box.x - x)
          const down = (h + box.h) / 2 - Math.abs(box.y - y)
          if (across > 0 && down > 0) cost += 40 + across * down
        }
        for (const [px, py] of marks) if (covers(px, py)) cost += 3
        if (optional && cost >= 3) return
        if (arrow) {
          const away = (points: GraphPoint[]) =>
            Math.min(...points.map(([px, py]) => Math.hypot(Math.max(0, Math.abs(px - x) - w / 2), Math.max(0, Math.abs(py - y) - h / 2))))
          const own = away(arrows.find((a) => a.arrow === arrow)!.points)
          if (arrows.some((other) => other.arrow !== arrow && away(other.points) < own)) cost += 25
          cost += own / 4
        }
        for (const [px, py] of faint) if (covers(px, py)) cost += 0.5
        cost += i * 0.4
        if (!best || cost < best.cost) best = { x, y, w, h, lines, cost }
      })
    }
    if (!best) continue
    const { x, y, w, h, lines, cost } = best as Rect & { lines: string[]; cost: number }
    used.push({ x, y, w, h })
    placed.push({ lines, x, y })
    total += cost
  }
  return { placed, cost: total }
}
