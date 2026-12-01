import { describeVector, MAX_VECTORS, showUnit, showValue, sumOf, toParts, toSizeAndAngle } from '../shared/vectors'
import type { DrawnGraph } from './graphExamples'

/**
 * Draws vectors using only the numbers in a request, so they're always correct. If anything in a request isn't
 * understood, the AI makes the graph instead.
 */

interface Vector {
  dx: number
  dy: number
  byParts: boolean
  unit: string
  compass: boolean
  /** Where it is in the request. */
  start: number
  end: number
}

const NUM = '(?:\\d+(?:\\.\\d+)?|\\.\\d+)'
// Units are case-sensitive, as N is newtons.
const UNIT = '(?:kg ?m ?/ ?s|kg ?m ?s ?\\^?-1|km ?/ ?hr?|km ?h ?\\^?-1|kmh|m ?/ ?s(?! ?\\^)|m ?s ?\\^?-1|N ?s|kN|mN|N|km|cm|mm|m)(?![A-Za-z\\d/^])'

const UNITS: [RegExp, string, string, string][] = [
  // Matches, unit, symbol and name
  [/^kg/, 'kg m s^{-1}', 'p', 'momentum'],
  [/^N ?s/, 'N s', 'I', 'impulse'],
  [/^km ?(\/|h)/, 'km h^{-1}', 'v', 'velocity'],
  [/^m ?(\/|s)/, 'm s^{-1}', 'v', 'velocity'],
  [/^[km]?N$/, '', 'F', 'force'],
  [/^[kcm]?m$/, '', 's', 'displacement']
]
const unitOf = (text: string) => (text ? UNITS.find(([match]) => match.test(text))?.[1] || text : '')
const quantity = (unit: string) => UNITS.find(([match]) => match.test(unit))

const POWERS = '⁰¹²³⁴⁵⁶⁷⁸⁹'
const plain = (text: string) =>
  text.replace(/\^\{(-?)(\d+)\}/g, (_, sign: string, digits: string) => (sign ? '⁻' : '') + [...digits].map((d) => POWERS[Number(d)]).join(''))
const describe = (vector: { dx: number; dy: number }, unit: string, compass = false) =>
  plain(describeVector(vector, unit, compass)) + (!compass && vector.dy && vector.dx < 0 ? ' to the left' : '')

/** Writes numbers, units and degrees the same way each time. */
function tidy(text: string): string {
  return text
    .replace(/[−–]/g, '-')
    .replace(/⁻?[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (power) => `^${[...power].map((c) => (c === '⁻' ? '-' : POWERS.indexOf(c))).join('')}`)
    .replace(/[$\\]/g, '')
    .replace(/\^\{(-?\d+)\}/g, '^$1')
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/\bkilomet(?:re|er)s? (?:per|an) hour\b/gi, 'km/h')
    .replace(/\bmet(?:re|er)s? (?:per|a) second\b(?! (?:per|squared))/gi, 'm/s')
    .replace(/(\d ?)kilomet(?:re|er)s?\b/gi, '$1km')
    .replace(/(\d ?)met(?:re|er)s?\b/gi, '$1m')
    .replace(/(\d ?)newtons?\b/gi, '$1N')
    .replace(/(\d)\s*(?:degrees?|deg\b|[º˚]|\*(?!\s*\d))/gi, '$1°')
    .replace(/\s+/g, ' ')
    .trim()
}

const COMPASS: Record<string, number> = { e: 0, n: 90, w: 180, s: 270 }
const compassAngle = (name: string) => COMPASS[name[0].toLowerCase()]
/** Such as 30° north of east. */
function towards(degrees: number, to: string, from: string): number | null {
  const [toAngle, fromAngle] = [compassAngle(to), compassAngle(from)]
  const turn = (toAngle - fromAngle + 360) % 360
  return turn === 90 ? fromAngle + degrees : turn === 270 ? fromAngle - degrees : null
}

type Direction = { angle: number; compass: boolean }
const POINT = '(north|south|east|west|[NSEW])'
const HORIZONTAL = '(?:the )?(?:horizontal|ground|x[- ]axis)\\b'
const SIDE = '(?:,? (?:and )?to the (left|right))?'

/** Each one matches at the start of the text. */
const DIRECTIONS: [RegExp, (m: RegExpExecArray) => Direction | null][] = [
  [new RegExp(`^([NS]) ?(${NUM})°? ?([EW])\\b`), (m) => {
    const angle = towards(Number(m[2]), m[3], m[1])
    return angle === null ? null : { angle, compass: true }
  }],
  [new RegExp(`^(${NUM})°? ${POINT} of ${POINT}\\b`), (m) => {
    const angle = towards(Number(m[1]), m[2], m[3])
    return angle === null ? null : { angle, compass: true }
  }],
  [new RegExp(`^(?:a )?(?:true )?bearing (?:of )?(${NUM})°?(?: ?T\\b)?`, 'i'), (m) => ({ angle: 90 - Number(m[1]), compass: true })],
  [/^(\d{3})°? ?T\b/, (m) => ({ angle: 90 - Number(m[1]), compass: true })],
  [new RegExp(`^(${NUM})°? (above|below|from|to) ${HORIZONTAL}${SIDE}`, 'i'), (m) => {
    const angle = m[2].toLowerCase() === 'below' ? -Number(m[1]) : Number(m[1])
    return Number(m[1]) > 90 ? null : { angle: m[3]?.toLowerCase() === 'left' ? 180 - angle : angle, compass: false }
  }],
  [new RegExp(`^(${NUM})°? (?:from|to) (?:the )?vertical\\b${SIDE}`, 'i'), (m) => {
    if (Number(m[1]) > 90) return null
    return { angle: 90 + (m[2]?.toLowerCase() === 'left' ? 1 : -1) * Number(m[1]), compass: false }
  }],
  [new RegExp(`^(-?${NUM})°(?: (anti-?clockwise|counter-?clockwise|clockwise)(?: from (?:the )?(?:right|x[- ]axis|horizontal))?)?`, 'i'), (m) =>
    ({ angle: (m[2]?.toLowerCase() === 'clockwise' ? -1 : 1) * Number(m[1]), compass: false })],
  [/^(?:due |to the )?(north|south)[- ]?(east|west)\b/i, (m) => {
    const [up, across] = [compassAngle(m[1]), compassAngle(m[2])]
    return { angle: up === 90 ? (across ? 135 : 45) : across ? 225 : 315, compass: true }
  }],
  [/^(?:due |to the )?(?:(north|south|east|west)(?:wards?)?|([NSEW]))\b/, (m) => ({ angle: compassAngle(m[1] ?? m[2]), compass: true })],
  [/^(?:due |to the )?(North|South|East|West)\b/, (m) => ({ angle: compassAngle(m[1]), compass: true })],
  [/^(?:horizontally )?(?:to the )?(right|left)(?:wards?)?\b(?![- ]angle)/i, (m) => ({ angle: m[1].toLowerCase() === 'left' ? 180 : 0, compass: false })],
  [/^(?:(?:vertically |straight )?(up|down)(?:wards?)?|vertically)\b/i, (m) => ({ angle: m[1]?.toLowerCase() === 'down' ? -90 : 90, compass: false })],
  [/^(?:horizontally|horizontal(?= (?:and|velocity|component|part|force)))\b/i, () => ({ angle: 0, compass: false })],
  [/^vertical\b(?= (?:velocity|component|part|force))/i, () => ({ angle: 90, compass: false })]
]

function readDirection(text: string): (Direction & { length: number }) | null {
  for (const [match, read] of DIRECTIONS) {
    const found = match.exec(text)
    if (!found) continue
    const direction = read(found)
    return direction && { ...direction, length: found[0].length }
  }
  return null
}

const CONNECT = /^(?: (?:(?:velocity|force|displacement|momentum)(?: vector)?|vector)\b)?,? ?(?:(?:@|at|and|with|in|on|to|acting|directed|pointing|moving|travelling)(?= |\d|-) ?){0,2}(?:(?:an?|the) )?(?:launch )?(?:angle (?:of |is |= ?)?)?/i

/** Replaces text that's been read with spaces, so anything left over wasn't understood. */
class Reader {
  constructor(public text: string) {}
  take(match: RegExp): RegExpExecArray | null {
    const found = match.exec(this.text)
    if (found) this.blank(found.index, found[0].length)
    return found
  }
  blank(start: number, length: number) {
    this.text = this.text.slice(0, start) + ' '.repeat(length) + this.text.slice(start + length)
  }
}

function readVectors(reader: Reader): Vector[] {
  const vectors: Vector[] = []
  const add = (vector: Omit<Vector, 'start' | 'end'>, start: number, length: number) => {
    vectors.push({ ...vector, start, end: start + length })
    reader.blank(start, length)
  }
  const parts = (dx: number, dy: number, unit = '') => ({ dx, dy, byParts: true, unit: unitOf(unit), compass: false })
  for (const m of reader.text.matchAll(new RegExp(`[(<[] ?(-?${NUM}) ?, ?(-?${NUM}) ?[)>\\]](?: ?(${UNIT}))?`, 'g'))) {
    add(parts(Number(m[1]), Number(m[2]), m[3]), m.index, m[0].length)
  }
  for (const m of reader.text.matchAll(new RegExp(`(?<![\\w.])(-?${NUM}|-|) ?i ?([-+]) ?(${NUM}|) ?j\\b(?: ?(${UNIT}))?`, 'g'))) {
    const across = m[1] === '-' ? -1 : Number(m[1] || 1)
    add(parts(across, Number(m[2] + (m[3] || 1)), m[4]), m.index, m[0].length)
  }
  const COMPONENT = new RegExp(
    `\\b(?:([Hh]orizontal|[Vv]ertical) (?:velocity |speed |force |displacement )?(?:component |part )?|[vFs]_?\\{?([xy])\\}? ?)(?:of |is |= ?|: ?)?(-?${NUM})(?: ?(${UNIT}))?(?: (up|down)(?:wards?)?\\b)?`, 'g'
  )
  for (const m of reader.text.matchAll(COMPONENT)) {
    const size = Number(m[3]) * (m[5] === 'down' ? -1 : 1)
    const across = m[2] ? m[2] === 'x' : m[1].toLowerCase() === 'horizontal'
    if (!across || !m[5]) add(across ? parts(size, 0, m[4]) : parts(0, size, m[4]), m.index, m[0].length)
  }
  for (const m of reader.text.matchAll(new RegExp(`(?<![\\w.°^{-])(${NUM})(?![\\d.]|\\s?°)(?: ?(${UNIT}))?`, 'g'))) {
    // It could already be part of another direction.
    if (reader.text.slice(m.index, m.index + m[0].length) !== m[0]) continue
    const after = m.index + m[0].length
    const gap = CONNECT.exec(reader.text.slice(after))![0]
    const rest = reader.text.slice(after + gap.length)
    // "At 30" is an angle even without a degree sign, but "at 30 m/s" isn't.
    const bare = /(?:@|\bat|angle (?:of|is|=)?) ?$/i.test(gap) && new RegExp(`^(-?${NUM})(?= ?(?:$|[,.;)]|and\\b|to the\\b))`).exec(rest)
    const direction = readDirection(rest) ?? (bare ? { angle: Number(bare[1]), compass: false, length: bare[0].length } : null)
    if (!direction) continue
    const { angle, compass, length } = direction
    add({ ...toParts(Number(m[1]), angle), byParts: false, unit: unitOf(m[2]), compass }, m.index, m[0].length + gap.length + length)
  }
  return vectors.sort((a, b) => a.start - b.start)
}

/** Requests that need something else, so the AI makes them. */
const UNSUPPORTED = new RegExp(`\\b(?:${[
  'air resistance', 'drag', 'moon', 'mars', 'jupiter', 'planets?', 'bounc\\w*', 'inclin\\w*', 'slope', 'ramp', 'fields?', '3-?d', 'three[- ]dimension\\w*',
  '(?:dot|cross|scalar) products?', '(?:position|unit) vectors?', 'compar\\w*', 'relative', 'equilib\\w*', 'tension', 'friction', 'normal force',
  'title\\w*', 'called', 'named', 'annotat\\w*', 'colou?r\\w*', 'red', 'blue', 'green', 'purple', 'orange', 'black', 'dashed', 'legend', 'also', 'as well',
  'instead', 'same', 'twice', 'double', 'half', 'parallelogram', 'circ\\w*', 'orbit\\w*', 'centripetal', 'against', 'vs', 'versus', 'over time', 'time',
  'collision\\w*', 'between', 'each other', 'opposite', 'perpendicular', 'without', 'not', 'no', 'don[’\']?t', 'only', 'times', 'multipl\\w*', 'if',
  'initial and final positions?', 'land\\w* (?:on|in|at) (?:an?|the) (?!ground\\b|same)', 'onto', 'walls?', 'target', 'range (?:of|is|=)', 'max\\w* height (?:of|is|=)', 'unknown', 'find', 'acceleration (?!due to gravity)'
].join('|')})\\b|/ ?s ?\\^ ?2(?! ?\\))|[→×]`, 'i')

const COUNTS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const PROJECTILE = /\b(projectiles?|trajector(?:y|ies)|launch\w*|thrown|throw\w*|fired|kicked|cannon\w*|balls?|arrow is shot)\b/i
const LAUNCHED = /\b(launch\w*|thrown|throw\w*|fired|kicked|projected|initial|starting)\b/i
const CHANGE = /\bchange in (?:the )?(?:velocity|momentum)\b|\bdelta[- ]?[vp]\b|Δ ?[vp]\b|\binitial\b.*\bfinal\b|\bfinal\b.*\binitial\b|\bfinal minus initial\b/i
const SUBTRACT = /\b(subtract\w*|minus|difference|a ?- ?b|b ?- ?a)\b/i
const ADD = /\b(add|adds|adding|added|addition|sum|resultants?|net force|(?:tip|head)[- ]to[- ]tail|a ?\+ ?b)\b/i
const TRIANGLE = /\b(triangles?|components?|resolv\w*|(?:horizontal and vertical|velocity) parts)\b/i
const VECTOR = /\b(vectors?|arrows|velocities)\b/i
/** Other kinds of graphs, unless they're of vectors. */
const OTHER_GRAPH = /^(?!.*\b(?:vectors?|triangles?|arrows|tail)\b).*\b(?:graphs?|plots?|charts?|curves?|histograms?|distributions?|axes)\b/i
/** If any of these are left over, part of a direction wasn't understood. */
const LEFT_OVER = /(?<![A-Za-z])\d|°|\b(?:left|right|up|upwards?|down|downwards?|north\w*|south\w*|east\w*|west\w*|above|below|clockwise|anticlockwise|horizontal(?:ly)?|vertical(?:ly)?|angle of|bearing|diagonal\w*)\b/i

type Item = { size: number; angle: number } | { dx: number; dy: number }
const item = ({ dx, dy, byParts }: Pick<Vector, 'dx' | 'dy' | 'byParts'>): Item => (byParts ? { dx, dy } : toSizeAndAngle({ dx, dy }))
const negative = <T extends { dx: number; dy: number }>(vector: T): T => ({ ...vector, dx: -vector.dx || 0, dy: -vector.dy || 0 })

function axes(unit: string, compass: boolean) {
  const inUnit = unit ? ` (${showUnit(unit)})` : ''
  if (compass) return { xLabel: `East${inUnit}`, yLabel: `North${inUnit}` }
  const name = quantity(unit)?.[3]
  return name ? { xLabel: `Horizontal ${name}${inUnit}`, yLabel: `Vertical ${name}${inUnit}` } : { xLabel: `x${inUnit}`, yLabel: `y${inUnit}` }
}

/** Draws a vector and its horizontal and vertical parts. The vector is always worked out from its parts. */
function drawTriangle(vector: Pick<Vector, 'dx' | 'dy' | 'unit' | 'compass'>, example: boolean, note = '', title = ''): DrawnGraph {
  const { dx, dy, unit, compass } = vector
  const [, , symbol, name] = quantity(unit) ?? [0, 0, 'A', 'vector']
  const [x, y] = compass ? ['E', 'N'] : ['x', 'y']
  const items = [
    ...(dx ? [{ dx, dy: 0, label: `${symbol}_{${x}}`, color: 'green' }] : []),
    ...(dy ? [{ dx: 0, dy, label: `${symbol}_{${y}}`, color: 'orange' }] : [])
  ]
  const isTriangle = items.length === 2
  return {
    graph: {
      title: title || `${name[0].toUpperCase()}${name.slice(1)}${isTriangle ? ' triangle' : ''}`, ...axes(unit, compass), example,
      vectors: {
        unit, compass, joined: true,
        ...(isTriangle
          ? { items, resultant: { label: symbol, color: 'blue' } }
          : { items: [{ dx, dy, label: dx && note ? `${symbol} = ${symbol}_{x}` : symbol, color: 'blue' }] })
      }
    },
    explanation: [
      isTriangle
        ? `The ${name} is ${describe(vector, unit, compass)}. Its ${compass ? `${dx < 0 ? 'west' : 'east'}` : 'horizontal'} part is ${describe({ dx: Math.abs(dx), dy: 0 }, unit)}, and its ${compass ? (dy < 0 ? 'south' : 'north') : 'vertical'} part is ${describe({ dx: 0, dy: Math.abs(dy) }, unit)}${compass ? '' : dy < 0 ? ' downwards' : ' upwards'}.`
        : `The ${name} is ${describe(vector, unit, compass)}${compass ? '' : dx ? (dx < 0 ? ' to the left' : ' horizontally') : dy < 0 ? ' downwards' : ' upwards'}.`,
      note
    ].filter(Boolean).join(' ')
  }
}

function drawSum(vectors: Vector[], labels: string[], result: { label: string; title: string } | null, example: boolean, note = ''): DrawnGraph {
  const { unit } = vectors.find((v) => v.unit) ?? vectors[0]
  const { compass } = vectors[0]
  const total = sumOf(vectors)
  const isZero = !total.dx && !total.dy
  const way = compass || (total.dx && total.dy) || isZero ? '' : total.dx ? (total.dx < 0 ? ' to the left' : ' to the right') : total.dy < 0 ? ' downwards' : ' upwards'
  return {
    graph: {
      title: result?.title ?? (vectors.length > 1 ? 'Vectors' : 'Vector'), ...axes(unit, compass), example,
      vectors: {
        unit, compass, joined: !!result, items: vectors.map((v, i) => ({ ...item(v), label: labels[i] })),
        ...(result ? { resultant: { label: result.label } } : {})
      }
    },
    explanation: [
      result
        ? `The vectors go tip to tail. ${result.label === 'Resultant' ? 'The resultant' : result.label} ${isZero ? 'is 0, as they end where they started' : `goes from the start of the first to the end of the last, and is ${describe(total, unit, compass)}${way}`}.`
        : vectors.length > 1 ? 'The vectors start from the same point.' : `The vector is ${describe(vectors[0], unit, compass)}.`,
      note
    ].filter(Boolean).join(' ')
  }
}

const round = (n: number, figures: number) => Number(n.toPrecision(figures))

interface Launch { speed: number; angle: number; height: number; g: number }
const MS = 'm s^{-1}'

function flight({ speed, angle, height, g }: Launch) {
  const { dx: across, dy: up } = toParts(speed, angle)
  return { across, up, land: (up + Math.sqrt(up ** 2 + 2 * g * height)) / g }
}

/** Says what's wrong with a launch, if it can't make a path. */
function checkLaunch({ speed, angle, height }: Launch) {
  if (speed <= 0) throw new Error('The launch speed must be more than 0.')
  if (Math.abs(angle) >= 90) throw new Error('The launch angle must be between −90° and 90° from the horizontal to make a path.')
  if (angle <= 0 && !height) throw new Error('Add the starting height, such as “from 20 m high”, as it would already be on the ground.')
}

function drawPath(launch: Launch, example: boolean, note: string): DrawnGraph {
  checkLaunch(launch)
  const { height, g } = launch
  const { across, up, land } = flight(launch)
  const range = across * land
  const topTime = Math.max(0, up / g)
  const at = (t: number) => ({ x: round(across * t, 8), y: Math.max(0, round(height + up * t - (g * t * t) / 2, 8)) })
  const top = at(topTime).y
  const fastest = Math.max(launch.speed, Math.hypot(across, up - g * land))
  const size = Math.max(range, top)
  const scale = round((0.3 * size) / fastest, 2)
  const points = Array.from({ length: 41 }, (_, i) => { const { x, y } = at((land * i) / 40); return [x, y] })
  const times = up > 0 ? [0, topTime, land] : [0, land]
  const items = times.flatMap((t): Record<string, unknown>[] => {
    // It's exactly 0 at the top.
    const dy = t === topTime ? 0 : up - g * t
    const start = at(t)
    const when = t === 0 ? 'Launch' : t === land ? 'Landing' : 'Top'
    if (!dy) return [{ ...start, dx: across, dy: 0, label: `${when} v = v_{x}`, color: 'blue' }]
    return [
      { ...start, dx: across, dy: 0, label: 'v_{x}', color: 'green', dashed: true, showValue: false },
      { ...start, dx: 0, dy, label: 'v_{y}', color: 'orange', dashed: true, showValue: false },
      { ...start, ...toSizeAndAngle({ dx: across, dy }), label: `${when} v`, color: 'blue' }
    ]
  })
  const length = 0.2 * size
  // Gravity goes under the top of the path, if it fits.
  const below = top > length * 1.6 && up > 0
  const gravity = below
    ? { x1: at(topTime).x, y1: top * 0.8, y2: top * 0.8 - length }
    : { x1: range * 0.8, y1: top + length * 1.4, y2: top + length * 0.4 }
  const landing = { dx: across, dy: up - g * land }
  const level = (y: number) => `${showValue(y)} ${plain(MS)}`
  return {
    graph: {
      title: 'Velocity of a projectile', xLabel: 'Horizontal distance (m)', yLabel: 'Height (m)', example,
      curves: [{ points, smooth: true, color: 'purple' }],
      lines: [{ ...gravity, x2: gravity.x1, arrow: 'end', label: `g = ${showValue(g)} m s^{-2}`, color: 'red' }],
      vectors: { unit: MS, scale, items }
    },
    explanation: [
      `At launch, v is ${describe({ dx: across, dy: up }, MS)}${up ? '' : ' horizontally'}.`,
      up > 0 ? `At the top (${showValue(round(top, 3))} m, after ${showValue(round(topTime, 3))} s), v is ${level(across)} horizontally.` : '',
      `It lands after ${showValue(round(land, 3))} s, ${showValue(round(range, 3))} m away, at ${describe(landing, MS)}.`,
      `v_x stays at ${level(across)}, while v_y changes from ${level(up)} to ${level(landing.dy)}, taking up as positive.`,
      `Each 1 m s⁻¹ is drawn ${showValue(scale)} m long, and the gravity arrow isn’t to scale. This ignores air resistance.`,
      note
    ].filter(Boolean).join(' ')
  }
}

/** Reads a launch, such as 20 m/s at 50° from a 10 m cliff. Missing values are undefined. */
function readLaunch(reader: Reader, vectors: Vector[]): { speed?: number; angle?: number; unit: string } | null {
  if (vectors.length === 1) {
    const { size, angle } = toSizeAndAngle(vectors[0])
    return { speed: size, angle, unit: vectors[0].unit }
  }
  const across = vectors.find((v) => !v.dy)
  const up = vectors.find((v) => !v.dx)
  if (vectors.length === 2 && across && up && across.unit === up.unit) {
    const { size, angle } = toSizeAndAngle({ dx: across.dx, dy: up.dy })
    return { speed: size, angle, unit: across.unit }
  }
  if (vectors.length) return null
  const speed = reader.take(new RegExp(`(?<![\\w.°^{-])(${NUM}) ?(${UNIT})`))
    ?? reader.take(new RegExp(`(?<=\\b(?:speed|velocity) (?:of |is |= ?)?)(${NUM})(?![\\d.]| ?°)()`))
  let angle: number | undefined
  for (const { index } of reader.text.matchAll(/(?<![\w.-])(?=-?\d|horizontally\b)/gi)) {
    const direction = readDirection(reader.text.slice(index))
      ?? (/angle (?:of |is |= ?)?$/i.test(reader.text.slice(0, index)) ? { angle: parseFloat(reader.text.slice(index)), compass: false, length: /^-?[\d.]*\d/.exec(reader.text.slice(index))?.[0].length ?? 0 } : null)
    if (!direction) continue
    if (direction.compass) return null
    angle = direction.angle
    reader.blank(index, direction.length)
    break
  }
  return { speed: speed ? Number(speed[1]) : undefined, angle, unit: unitOf(speed?.[2] ?? '') }
}

function drawProjectile(reader: Reader, request: string): DrawnGraph | null {
  const take = (...matches: string[]) => {
    for (const match of matches) {
      const found = reader.take(new RegExp(match, 'i'))
      if (found) return Number(found[1])
    }
    return undefined
  }
  const g = take(`\\bg ?= ?(${NUM})(?: ?m ?(?:/ ?s ?\\^ ?2|s ?\\^?-2))?`)
  const height = take(
    `(?:\\b(?:from|off) )?(?:\\ban? )?(?:\\b(?:starting |initial )?height (?:of |is |= ?)?)(${NUM}) ?m\\b(?! ?/| ?s)(?: above (?:the )?ground)?`,
    `(?:\\b(?:from|off|on) )?(?:\\b(?:an?|the) )?(?:(?:cliff|building|tower|table|roof|platform|ledge) (?:that is |of )?)?(${NUM})[- ]?m\\b(?! ?/| ?s\\b| ?s\\^)(?:[- ](?:high|tall|up|above (?:the )?ground)| (?:cliff|building|tower|table|roof|platform|ledge))+`,
    `\\bfrom (${NUM}) ?m\\b(?! ?/| ?s\\b| ?s\\^| (?:away|out|back|from|behind|in front)\\b)`
  )
  const seconds = take(`\\b(?:after |at t ?= ?|at )(${NUM}) ?(?:s|seconds?)\\b(?!\\^)`)
  const isPath = VECTOR.test(request) && (!TRIANGLE.test(request) || /^(?!.*triangle).*\b(path|trajectory)\b/i.test(request))
  const lands = /\b(land\w*|hits?|impact|strikes?)\b/i.test(request)
  const atTop = /\b(top|highest point|peak|maximum height)\b/i.test(request)
  const vectors = readVectors(reader)
  const launch = readLaunch(reader, vectors)
  if (!launch || vectors.some((v) => v.compass)) return null
  const given = { speed: launch.unit === 'km h^{-1}' && launch.speed !== undefined ? launch.speed / 3.6 : launch.speed, angle: launch.angle }
  if (launch.unit && launch.unit !== MS && launch.unit !== 'km h^{-1}') return null
  reader.take(/\bhorizontal (?:and|&) vertical (?:velocity )?(?:components?|parts?|velocit(?:y|ies)|arrows?)\b/i)
  if (LEFT_OVER.test(reader.text)) return null
  // A landing velocity doesn't need a launch.
  const known = given.speed !== undefined && given.angle !== undefined && given.angle < 0 && lands && !LAUNCHED.test(request)
  if (known) {
    if (seconds !== undefined || height !== undefined || /\b(path|trajectory)\b/i.test(request)) return null
    return drawTriangle({ ...toParts(given.speed!, given.angle!), unit: MS, compass: false }, false, '', 'Landing velocity')
  }
  if (Math.abs(given.angle ?? 0) > 90) return null

  const isTypical = given.speed === undefined || given.angle === undefined
  const typical = isPath ? { speed: 20, angle: 50 } : { speed: 25, angle: 40 }
  const full: Launch = { speed: given.speed ?? typical.speed, angle: given.angle ?? typical.angle, height: height ?? 0, g: g ?? 9.8 }
  const used = [given.speed === undefined ? `a launch speed of ${full.speed} m s⁻¹` : '', given.angle === undefined ? `a launch angle of ${full.angle}°` : '']
    .filter(Boolean).join(' and ')
  const notes = [
    used && `${used[0].toUpperCase()}${used.slice(1)} ${used.includes(' and ') ? 'are' : 'is'} used as an example.`,
    height === undefined && (isPath || lands) ? 'It starts and lands at the same height.' : '',
    g === undefined ? 'g = 9.8 m s⁻² is used.' : ''
  ]
  const note = notes.filter(Boolean).join(' ')
  if (isPath) return seconds === undefined ? drawPath(full, isTypical, note) : null
  if ([seconds !== undefined, lands, atTop].filter(Boolean).length > 1) return null
  const isLater = seconds !== undefined || lands || atTop
  if (!isLater) {
    if (Math.abs(full.angle) === 90 || !full.angle) return null
    return drawTriangle({ ...toParts(full.speed, full.angle), unit: MS, compass: false }, isTypical, notes[0] || '', isTypical || LAUNCHED.test(request) ? 'Launch velocity' : 'Velocity triangle')
  }
  checkLaunch(full)
  const { across, up, land } = flight(full)
  if (atTop && up <= 0) throw new Error('This projectile is highest at launch, as it isn’t launched upwards.')
  if (seconds !== undefined && height !== undefined && seconds > land) throw new Error(`The projectile lands after ${showValue(round(land, 3))} s, so choose an earlier time.`)
  const dy = atTop ? 0 : up - full.g * (seconds ?? land)
  return drawTriangle(
    { dx: across, dy: Math.abs(dy) < 1e-9 * full.speed ? 0 : dy, unit: MS, compass: false }, isTypical,
    `${note} This ignores air resistance.`.trim(), atTop ? 'Velocity at the top' : lands ? 'Landing velocity' : `Velocity after ${showValue(seconds!)} s`
  )
}

/** Whether the first vector is the final one. Null means it isn't clear. */
function finalIsFirst(request: string, [first, second]: Vector[]): boolean {
  const between = request.slice(first.end, second.start)
  const words = [...request.matchAll(/\b(initial|final)(ly)?\b/gi)].filter((m) => !/^final minus initial/i.test(request.slice(m.index)) && !/minus $/i.test(request.slice(0, m.index)))
  const only = new Set(words.map((m) => m[1].toLowerCase())).size === 1
  if (words.length && !(only && !words[0][2] && words[0].index > first.end)) return words[0][1].toLowerCase() === 'final'
  if (words.length) return words[0][1].toLowerCase() === 'initial'
  return /\bfrom\b/i.test(between)
}

/** Returns null if the AI should make the graph instead. */
export function drawVectors(text: string): DrawnGraph | null {
  const request = tidy(text)
  if (request.length > 500 || UNSUPPORTED.test(request.replace(/\bg ?= ?[\d.]+ ?m ?(?:\/ ?s ?\^ ?2|s ?\^?-2)/i, ''))) return null
  if (OTHER_GRAPH.test(request)) return null
  const isChange = CHANGE.test(request)
  const [isSubtract, isAdd, isTriangle] = [SUBTRACT, ADD, TRIANGLE].map((match) => match.test(request))
  const reader = new Reader(request)
  if (PROJECTILE.test(request) && !isChange && !isSubtract && !isAdd && (isTriangle || VECTOR.test(request))) return drawProjectile(reader, request)

  const count = reader.take(/\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+) (?=(?:\w+ )?(?:vectors|forces|velocities|displacements)\b)/i)?.[1].toLowerCase()
  const vectors = readVectors(reader)
  if (!vectors.length && isTriangle && !isAdd && !isChange) {
    // The size and angle can be in either order.
    const single = readLaunch(reader, [])
    if (single?.speed && single.angle !== undefined) {
      vectors.push({ ...toParts(single.speed, single.angle), byParts: false, unit: single.unit, compass: false, start: 0, end: 0 })
    } else if (single?.speed || single?.angle !== undefined) return null
  }
  reader.take(/\bhorizontal (?:and|&) vertical (?:\w+ )?(?:components?|parts?)\b/i)
  reader.take(/\bright[- ]angled?\b/i)
  if (LEFT_OVER.test(reader.text)) return null
  if (count && vectors.length && vectors.length !== (COUNTS.indexOf(count) + 1 || Number(count))) return null
  if (count && !vectors.length && count !== 'two') return null
  if (vectors.length > MAX_VECTORS || vectors.some((v) => !v.dx && !v.dy)) return null
  const units = new Set(vectors.map((v) => v.unit).filter(Boolean))
  if (units.size > 1 || new Set(vectors.filter((v) => !v.byParts).map((v) => v.compass)).size > 1) return null
  if (vectors.some((v) => v.compass) && vectors.some((v) => v.byParts)) return null
  const unit = [...units][0] ?? (/\bvelocit/i.test(request) && !vectors.length ? MS : '')
  for (const v of vectors) v.unit = unit
  const typical = (size: number, angle: number, unit: string): Vector => ({ ...toParts(size, angle), byParts: false, unit, compass: false, start: 0, end: 0 })
  const symbol = quantity(unit)?.[2] ?? (/\bvelocit/i.test(request) ? 'v' : /\bmomentum\b/i.test(request) ? 'p' : /\bforces?\b/i.test(request) ? 'F' : '')

  if (isChange || (isSubtract && (vectors.length === 2))) {
    if (isChange && !vectors.length && !isAdd && !/\bmomentum\b|Δ ?p|delta[- ]?p/i.test(request)) {
      return drawSum(
        [typical(12, 50, MS), negative(typical(10, 0, MS))], ['v_{f}', '−v_{i}'], { label: 'Δv', title: 'Change in velocity' }, true,
        'Δv = v_f − v_i, so v_i is reversed. As an example, v changes from 10 m s⁻¹ to the right to 12 m s⁻¹ at 50° above the horizontal.'
      )
    }
    if (vectors.length !== 2) return null
    const between = request.slice(vectors[0].end, vectors[1].start)
    if (!isChange) {
      const isFrom = /\bsubtract/i.test(request.slice(0, vectors[0].start)) && /\bfrom\b/i.test(between)
      const isMinus = /\bminus\b/i.test(between) || /\ba ?(?:minus|-) ?b\b/i.test(request)
      if (isFrom === isMinus || /\bb ?(?:minus|-) ?a\b|\bb ?=.*\ba ?=/i.test(request)) return null
      const [a, b] = isFrom ? [vectors[1], vectors[0]] : vectors
      const names = symbol ? [`${symbol}_{1}`, `−${symbol}_{2}`] : ['A', '−B']
      return drawSum([a, negative(b)], names, { label: 'Resultant', title: 'Vector subtraction' }, false, `The second vector is reversed, as ${plain(names[0]).replace(/[{}]/g, '')} − ${names[1].slice(1).replace(/[{}]/g, '')} = ${names[0].replace(/[{}]/g, '')} + (${names[1].replace(/[{}]/g, '')}).`)
    }
    const letter = symbol || 'v'
    if (!'vp'.includes(letter)) return null
    const [final, initial] = finalIsFirst(request, vectors) ? vectors : [vectors[1], vectors[0]]
    return drawSum(
      [final, negative(initial)], [`${letter}_{f}`, `−${letter}_{i}`],
      { label: `Δ${letter}`, title: `Change in ${letter === 'v' ? 'velocity' : 'momentum'}` }, false, `Δ${letter} = ${letter}_f − ${letter}_i, so ${letter}_i is reversed.`
    )
  }
  if (isSubtract) return null

  const across = vectors.find((v) => !v.dy)
  const up = vectors.find((v) => !v.dx)
  if (isTriangle && !isAdd) {
    if (!vectors.length) {
      if (!VECTOR.test(request) && !/\b(velocity|force)\b/i.test(request)) return null
      return /\bforces?\b/i.test(request)
        ? drawTriangle(typical(25, 40, 'N'), true, 'These are example values.')
        : drawTriangle(typical(25, 40, MS), true, 'These are example values.')
    }
    if (vectors.length === 1) return vectors[0].dx && vectors[0].dy ? drawTriangle(vectors[0], false) : null
    if (vectors.length === 2 && across && up) return drawTriangle({ ...across, dy: up.dy }, false)
    if (!/\btriangle/i.test(request)) return null
  }
  const isSum = isAdd || isTriangle
  if (!vectors.length) {
    if (!isAdd || !VECTOR.test(request) && !/\bforces?\b|tail/i.test(request) || /\bvelocit|displacement|momentum/i.test(request)) return null
    return drawSum([typical(8, 0, 'N'), typical(6, 60, 'N')], ['F_{1}', 'F_{2}'], { label: 'Resultant', title: 'Vector addition' }, true, 'These are example values.')
  }
  if (isSum && vectors.length < 2) return null
  if (!isSum && !VECTOR.test(request)) return null
  const names = vectors.map((_, i) => (symbol ? (vectors.length > 1 ? `${symbol}_{${i + 1}}` : symbol) : 'ABCDEFGHIJKL'[i]))
  return drawSum(vectors, names, isSum ? { label: 'Resultant', title: 'Vector addition' } : null, false)
}
