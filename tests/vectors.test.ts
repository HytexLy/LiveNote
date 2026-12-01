import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { asksForGraph } from '../src/main/tasks'
import { drawVectors } from '../src/main/vectorRequests'
import { tidyEquation, trimEquation } from '../src/renderer/editor/equationText'
import { DocView } from '../src/renderer/DocView'
import { isLong, restoreReply, splitReply } from '../src/renderer/summary'
import { readGraph } from '../src/shared/graph'
import { describeVector, showUnit, sumOf, toParts, toSizeAndAngle, vectorLines } from '../src/shared/vectors'

vi.mock('electron', () => ({ app: {} }))

const draw = (request: string) => {
  const drawn = drawVectors(request)
  if (!drawn) throw new Error(`Nothing was drawn for “${request}”.`)
  const graph = readGraph(drawn.graph as any)
  return { graph, vectors: graph.vectors!, total: toSizeAndAngle(sumOf(graph.vectors!.items)), explanation: drawn.explanation }
}

describe('vectors', () => {
  it('changes between sizes, angles and parts', () => {
    expect(toParts(5, 90)).toEqual({ dx: 0, dy: 5 })
    expect(toSizeAndAngle({ dx: 3, dy: -4 })).toEqual({ size: 5, angle: -53.13010235 })
    expect(sumOf([toParts(1, 0), toParts(1, 120), toParts(1, 240)])).toEqual({ dx: 0, dy: 0 })
    expect(showUnit('m/s')).toBe('m s^{-1}')
    expect(describeVector(toParts(25, -69), 'm/s')).toBe('25 m s^{-1} at 69° below the horizontal')
    expect(describeVector(toParts(5, 60), 'N', true)).toBe('5 N 60° north of east')
  })

  it('joins vectors and works out the resultant', () => {
    const { vectors } = readGraph({ vectors: { items: [{ size: 3, angle: 0 }, { dx: 0, dy: 4 }], joined: true, resultant: {} } } as any)
    const { lines, zero } = vectorLines(vectors)
    expect(zero).toBeNull()
    expect(lines.map((l) => [l.x1, l.y1, l.x2, l.y2])).toEqual([[0, 0, 3, 0], [3, 0, 3, 4], [0, 0, 3, 4]])
    expect(() => readGraph({ vectors: { items: [{ size: -1, angle: 0 }] } } as any)).toThrow('more than 0')
  })

  it.each([
    ['velocity triangle for 25 m/s at 69° below the horizontal', 25, -69],
    ['draw a 10 m/s velocity vector at 40°', 10, 40],
    ['add vectors 3i + 4j and 2i - j', 5.8309518948, 30.9637565321],
    ['draw the resultant of 10 N left and 10 N up', 14.1421356237, 135],
    ['find and draw nothing', 0, 0],
    ['draw the change in velocity of a ball initially moving 10 m/s right then 8 m/s left', 18, 180],
    ['draw a - b where a = (2,3) and b = (4,-1) as vectors', 4.472135955, 116.5650511771],
    ['draw the velocity triangle when it lands for a ball thrown at 10 m/s horizontally from 20 m', 22.1810730128, -63.2],
    ['draw a velocity triangle for a projectile with a horizontal velocity of 3 m/s and a vertical velocity of 4 m/s downwards', 5, -53.1]
  ])('draws “%s”', (request, size, angle) => {
    if (!size) return expect(drawVectors(request)).toBeNull()
    const { total } = draw(request)
    expect(total.size).toBeCloseTo(size, 6)
    expect(total.angle).toBeCloseTo(angle, 1)
  })

  it('draws a projectile’s velocity along its path', () => {
    const { graph, vectors, explanation } = draw('draw velocity vectors for a projectile launched at 20 m/s at 30° from a height of 10 m')
    expect(graph.example).toBe(false)
    expect(graph.equalScale).toBe(true)
    const full = vectors.items.filter((v) => v.dx && v.dy).map((v) => toSizeAndAngle(v))
    expect(full[0]).toEqual({ size: 20, angle: 30 })
    expect(full.at(-1)!.size).toBeCloseTo(Math.sqrt(400 + 2 * 9.8 * 10), 6)
    // The horizontal velocity never changes.
    for (const v of vectors.items.filter((v) => v.dx)) expect(v.dx).toBeCloseTo(20 * Math.cos(Math.PI / 6), 6)
    expect(explanation).toContain('g = 9.8')
    expect(draw('projectile path with velocity vectors').graph.example).toBe(true)
  })

  it('leaves requests it can’t draw accurately to the AI', () => {
    for (const request of [
      'draw velocity vectors for a projectile launched at 20 m/s at 60° landing on a 5 m platform',
      'draw vectors for a ball kicked from 20 m away at 15 m/s at 40°', 'draw vectors for a projectile on the moon at 20 m/s at 40°',
      'draw b - a where a = (2,3) and b = (4,-1) as vectors', 'add 5 N right and 3 m up', 'add 5 to 3', 'graph of resultant force against time',
      'draw three vectors', 'graph y = x^2 with vectors'
    ]) expect([request, drawVectors(request)]).toEqual([request, null])
    expect(() => drawVectors('draw velocity vectors for a ball launched horizontally at 15 m/s')).toThrow('starting height')
  })

  it('knows which messages ask for vectors', () => {
    const graph = [{ role: 'assistant' as const, content: '```graph\n{"vectors":{"items":[{"size":1,"angle":0}]}}\n```' }]
    const asks = (message: string, history: any[] = []) => [message, asksForGraph({ message, selection: '', history })]
    for (const message of [
      'draw a velocity triangle for 25 m/s at 69° below the horizontal', 'show me the vectors for a projectile', 'add 5 N right and 3 N up',
      'projectile path with velocity vectors', 'make a vector diagram', 'change in velocity from 10 m/s right to 10 m/s up'
    ]) expect(asks(message)).toEqual([message, true])
    for (const message of ['make the vectors longer', 'show the resultant', 'add a 5 N right vector']) {
      expect(asks(message, graph)).toEqual([message, true])
    }
    for (const message of [
      'how do vectors add?', 'how do vectors add', 'make notes on vectors', 'add two vectors', 'what is a resultant?', 'explain velocity vectors',
      'make a quiz on vectors', 'give me examples of vectors'
    ]) expect(asks(message)).toEqual([message, false])
  })
})

describe('equation text', () => {
  it('tidies words, units and degrees', () => {
    const tidied: [string, string][] = [
      [String.raw`\mathrm{ms}^{-1}\:@\:69^{\circ}\:\text{below}\:\text{the}\:horizontal`, String.raw`\mathrm{ms}^{-1}\:@\:69^{\circ}\:\text{below}\:\text{the}\:\text{horizontal}`],
      [String.raw`5\:m`, String.raw`5\:\mathrm{m}`], ['msx', 'msx'], ['E=mc^2', 'E=mc^2'], [String.raw`\sin\:x`, String.raw`\sin\:x`]
    ]
    for (const [typed, shown] of tidied) expect(tidyEquation(typed)).toBe(shown)
    expect(trimEquation(String.raw`\:x\:y\:`)).toBe(String.raw`x\:y`)
  })
})

describe('summaries', () => {
  const reply = 'Words here.\n\n$$v = \\frac{s}{t}$$\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nMore words.'

  it('only summarises long replies', () => {
    expect(isLong(reply)).toBe(false)
    expect(isLong('word '.repeat(100))).toBe(false)
    expect(isLong('word '.repeat(101))).toBe(true)
  })

  it('keeps equations and tables', () => {
    const { text, kept } = splitReply(reply)
    expect(kept).toHaveLength(2)
    expect(text).toContain('[[1]]')
    expect(text).not.toContain('frac')
    const count = (summary: string) => {
      const restored = restoreReply(summary, reply)
      expect(restored).not.toMatch(/\[\[\d+\]\]/)
      return [restored.split('\\frac{s}{t}').length - 1, restored.split('| 1 | 2 |').length - 1]
    }
    for (const summary of ['Short.', 'Short.\n\n[[1]]\n\n[[2]]', '[[2]] Short. [[2]]', 'Short.\n\n[[1]]\n\n[[9]]', '- One\n- [[1]]\n- Two']) {
      expect([summary, count(summary)]).toEqual([summary, [1, 1]])
    }
  })
})

describe('printed notes', () => {
  it('keep font sizes', () => {
    const text = (size: string) => ({ type: 'text', text: 'Word', marks: [{ type: 'fontSize', attrs: { size } }] })
    const print = (size: string) => renderToStaticMarkup(createElement(DocView, { doc: { type: 'doc', content: [{ type: 'paragraph', content: [text(size)] }] } }))
    expect(print('24')).toContain('<span data-size="24">Word</span>')
    expect(print('999')).not.toContain('data-size')
  })
})
