import type { GraphSpec, GraphVectors } from './types'

export const MAX_VECTORS = 12

type Parts = { dx: number; dy: number }

/** A vector named with one letter, such as v or F_{1}, gets a tilde under it, as handwritten vectors have. */
export const vectorName = (label: string): string =>
  /^\p{L}(?:_\{[^{}]*\})?$/u.test(label.trim()) ? label.trim().replace(/^\p{L}/u, '$&~') : label

/** Removes tiny errors, such as cos 90° not being exactly 0. */
const clean = (n: number, size: number) => (Math.abs(n) < 1e-10 * size ? 0 : n)
const exact = (n: number) => Number(n.toPrecision(10))

/** Angles go anticlockwise from the right, in degrees. */
export function toParts(size: number, angle: number): Parts {
  const radians = (angle * Math.PI) / 180
  return { dx: clean(size * Math.cos(radians), size), dy: clean(size * Math.sin(radians), size) }
}

export const toSizeAndAngle = ({ dx, dy }: Parts): { size: number; angle: number } =>
  ({ size: exact(Math.hypot(dx, dy)), angle: exact((Math.atan2(dy, dx) * 180) / Math.PI) })

/** Values that were worked out have 3 significant figures. Values that were entered are usually short enough to show in full. */
export function showValue(n: number): string {
  const short = Number(n.toPrecision(5))
  return String(Math.abs(n - short) <= 1e-9 * Math.abs(n) ? short : Number(n.toPrecision(3))).replace('-', '−')
}

const POWERS = '⁰¹²³⁴⁵⁶⁷⁸⁹'

/** Shows units the same way each time, such as m/s as m s^{-1}. */
export function showUnit(unit: string): string {
  return unit.trim()
    .replace(/⁻?[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (power) => `^${[...power].map((c) => (c === '⁻' ? '-' : POWERS.indexOf(c))).join('')}`)
    .replace(/−/g, '-')
    .replace(/\^\{?(-?\d+)\}?/g, '^{$1}')
    .replace(/^([^/]+)\/\s*([^/^\s]+)(?:\^\{(\d+)\})?$/, (_, top: string, bottom: string, power = '1') => `${top.trim()} ${bottom}^{-${power}}`)
}

/** Describes a direction. Horizontal and vertical arrows only need this for compass directions. */
function direction({ dx, dy }: Parts, compass: boolean): string {
  const [across, up] = compass ? [dx < 0 ? 'west' : 'east', dy < 0 ? 'south' : 'north'] : ['', dy < 0 ? 'below' : 'above']
  if (!dx || !dy) return dx ? across : compass ? up : ''
  const angle = showValue(toSizeAndAngle({ dx: Math.abs(dx), dy: Math.abs(dy) }).angle)
  return compass ? `${angle}° ${up} of ${across}` : `at ${angle}° ${up} the horizontal`
}

const sizeWithUnit = (vector: Parts, unit: string) => [showValue(toSizeAndAngle(vector).size), showUnit(unit)].filter(Boolean).join(' ')

/** For example, 25 m s^{-1} at 69° below the horizontal. */
export const describeVector = (vector: Parts, unit: string, compass = false): string =>
  [sizeWithUnit(vector, unit), direction(vector, compass)].filter(Boolean).join(' ')

export function sumOf(items: Parts[]): Parts {
  const size = items.reduce((total, v) => total + Math.hypot(v.dx, v.dy), 0)
  const add = (key: 'dx' | 'dy') => clean(items.reduce((total, v) => total + v[key], 0), size)
  return { dx: add('dx'), dy: add('dy') }
}

type Line = GraphSpec['lines'][number]
export interface VectorLine extends Line {
  /** Arrows along the same line go next to each other, so they don't cover each other. */
  lane: number
}

/** Whether two arrows are on the same line and one covers part of the other. */
function overlap(a: Line, b: Line): boolean {
  const [dx, dy] = [a.x2 - a.x1, a.y2 - a.y1]
  const length = Math.hypot(dx, dy)
  const small = 1e-6 * Math.max(length, Math.hypot(b.x2 - b.x1, b.y2 - b.y1))
  const away = (x: number, y: number) => Math.abs((x - a.x1) * dy - (y - a.y1) * dx) / length
  if (away(b.x1, b.y1) > small || away(b.x2, b.y2) > small) return false
  const along = (x: number, y: number) => ((x - a.x1) * dx + (y - a.y1) * dy) / length
  const ends = [along(b.x1, b.y1), along(b.x2, b.y2)]
  return Math.min(length, Math.max(...ends)) - Math.max(0, Math.min(...ends)) > small
}

/**
 * Works out where each vector's arrow goes. The resultant always comes from the other vectors, so it stays correct
 * when they change.
 */
export function vectorLines(vectors: GraphVectors | null): { lines: VectorLine[]; zero: { x: number; y: number; text: string } | null } {
  if (!vectors?.items.length) return { lines: [], zero: null }
  const { items, joined, resultant, unit, scale, compass } = vectors
  const lines: VectorLine[] = []
  const add = (x: number, y: number, vector: Parts, look: Pick<Line, 'label' | 'color' | 'dashed'> & { showValue: boolean }) => {
    const size = sizeWithUnit(vector, unit)
    // The size and its unit stay on the same line.
    const value = look.showValue ? describeVector(vector, unit, compass).replace(size, size.replaceAll(' ', ' ')) : ''
    const line: VectorLine = {
      x1: x, y1: y, x2: x + vector.dx * scale, y2: y + vector.dy * scale, arrow: 'end',
      label: [vectorName(look.label), value].filter(Boolean).join(' = '), color: look.color, dashed: look.dashed, lane: 0
    }
    while (lines.some((other) => other.lane === line.lane && overlap(other, line))) line.lane++
    lines.push(line)
    return line
  }

  const { x, y } = items[0]
  let end = { x2: x, y2: y }
  for (const item of items) end = joined ? add(end.x2, end.y2, item, item) : add(item.x, item.y, item, item)
  if (!resultant) return { lines, zero: null }
  const total = sumOf(items)
  if (!total.dx && !total.dy) return { lines, zero: { x, y, text: `${resultant.label || 'Resultant'} = 0` } }
  add(x, y, total, { ...resultant, dashed: false })
  return { lines, zero: null }
}
