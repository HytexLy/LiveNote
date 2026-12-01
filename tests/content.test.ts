import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { compile } from '../src/shared/expression'
import { areaShapes, curve, curvePath, fitLine, isEmptyGraph, newGraph, readGraph, ticks } from '../src/shared/graph'
import { placeLabels, plainLabel, wrapLabel } from '../src/renderer/graphLabels'
import { graphProblem, markdownToDoc } from '../src/renderer/markdown'
import { hits, readSketch, simplify, snap, type XY } from '../src/renderer/sketch'
import { docToMarkdown, docToPlain, findNodes } from '../src/shared/noteText'

describe('formulas', () => {
  it('follows the order of operations', () => {
    const at2: [string, number][] = [
      ['2x^2 - 3', 5], ['-x^2', -4], ['2^-1', 0.5], ['2^3^2', 512], ['y = 2(x+1)', 6], ['f(x) = xsin(0) + x', 2],
      ['8/x/2', 2], ['6/2x', 6], ['3pi/3', Math.PI], ['max(1, x, 3)', 3], ['√(x+2)', 2], ['x²', 4], ['log(100)', 2], ['ln(e)', 1]
    ]
    for (const [source, value] of at2) expect(compile(source)(2), source).toBeCloseTo(value, 10)
  })

  it('rejects anything that isn’t maths', () => {
    for (const bad of ['', '2+', '(x', 'x)', 'alert(1)', 'sin x', 'sin(1, 2)', 'constructor', 'x;x', '*x', '('.repeat(500)]) {
      expect(() => compile(bad), bad).toThrow(/[.]$/)
    }
  })
})

describe('graphs', () => {
  const box = { xMin: -5, xMax: 5, yMin: -5, yMax: 5 }

  it('breaks curves at asymptotes and gaps, but not on steep slopes', () => {
    expect(curve(compile('1/x'), box)).toHaveLength(2)
    expect(curve(compile('tan(x)'), box)).toHaveLength(5)
    expect(curve(compile('floor(x)'), box).length).toBeGreaterThanOrEqual(10)
    expect(curve(compile('50x^3'), box)).toHaveLength(1)
    expect(curve(compile('exp(10x)'), box)).toHaveLength(1)
    const [root] = curve(compile('sqrt(x - 1.003)'), box)
    expect(root[0][0]).toBeCloseTo(1.003, 3)
  })

  it('checks graph details and fills in colours', () => {
    const graph = readGraph({ ...box, functions: [{ expr: 'x' }, { expr: 'x^2', color: 'javascript' }], points: [{ x: 1, y: 'no' }, { x: 1, y: 2 }] })
    expect(graph.functions.map((f) => f.color)).toEqual(['blue', 'red'])
    expect(graph.points).toEqual([{ x: 1, y: 2, label: '' }])
    expect(() => readGraph({ ...newGraph(), xMin: 5, xMax: 5 })).toThrow()
    expect(() => readGraph({ ...newGraph(), xMax: '5' })).toThrow()
    expect(() => readGraph(null)).toThrow()
    const fitted = readGraph({ xMin: -4, xMax: 4, functions: [{ expr: 'x^2 - 4' }] })
    expect(fitted.yMin).toBeLessThan(-4)
    expect(fitted.yMax).toBeGreaterThan(10)
    expect(readGraph({ points: [] })).toMatchObject({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 })
    expect(readGraph({ xMin: -2, xMax: 2, functions: [{ expr: '1/x' }] }).yMax).toBeLessThan(100)
  })

  it('uses round numbers on the axes', () => {
    expect(ticks(-1, 1, 5)).toEqual([-1, -0.5, 0, 0.5, 1])
    expect(ticks(0, 0.3, 3)).toEqual([0, 0.1, 0.2, 0.3])
  })

  it('can draw the graphs in the AI’s instructions', () => {
    const source = readFileSync('src/main/tasks.ts', 'utf8').replaceAll('\\`', '`')
    const examples = [...source.matchAll(/```graph\n(\{.*\})\n```/g)].map(([, json]) => readGraph(JSON.parse(json)))
    const pathway = examples.find((graph) => graph.title === 'Exothermic reaction')!
    expect(examples.length).toBeGreaterThanOrEqual(2)
    expect(pathway).toMatchObject({ example: true, xNumbers: false, yNumbers: true })
    const heights = curvePath(pathway.curves[0]).map(([, y]) => Number(y.toFixed(9)))
    expect([Math.max(...heights), Math.min(...heights)]).toEqual([110, 20])
    expect(heights[0]).toBeGreaterThan(heights.at(-1)!)
    expect(pathway.lines.filter((l) => l.arrow !== 'none').map((l) => l.y2 - l.y1)).toEqual([50, -40])
    expect(pathway.yMax).toBeGreaterThan(110)
  })

  it('reads every part, and stays the same when read again', () => {
    const graph = readGraph({
      functions: [{ expr: 'x^2' }], xMin: -2, xMax: 12,
      curves: [{ points: [[0, 1], { x: 5, y: 9 }, [10, 1]], label: 'Demand' }],
      lines: [{ x1: 0, y1: 0, x2: 1, y2: 1, arrow: 'sideways', color: 'url(x)' }],
      areas: [{ top: 'demand' }, { from: 0, to: 2, top: 'function 1', bottom: -1 }],
      scatter: [{ points: [[1, 3], [2, 5], [3, 7]], bestFit: true }],
      texts: [{ x: 1, y: 2, text: '$\\Delta H$' }]
    })
    expect(graph.lines[0]).toMatchObject({ arrow: 'none', color: 'ink' })
    expect(graph.areas).toMatchObject([
      { from: -2, to: 12, top: 'curve 1', bottom: '0', color: 'red' }, { from: 0, to: 2, top: 'function 1', bottom: '-1', color: 'blue' }
    ])
    expect(graph.scatter[0].color).toBe('green')
    expect(graph.texts[0].text).toBe('ΔH')
    expect(readGraph(JSON.parse(JSON.stringify(graph)))).toEqual(graph)
    // The area only covers the part of the x axis that the curve does.
    const xs = areaShapes(graph.areas[0], graph).flat().map(([x]) => x)
    expect([Math.min(...xs), Math.max(...xs)].map((x) => Number(x.toFixed(1)))).toEqual([0, 10])
    const fit = fitLine(graph.scatter[0].points)!
    expect([fit.slope, fit.intercept, fit.r2].map((n) => Number(n.toFixed(6)))).toEqual([2, 1, 1])
    expect(isEmptyGraph(graph)).toBe(false)
    expect(isEmptyGraph(readGraph({}))).toBe(true)
  })

  it('makes bar charts and histograms that start at 0', () => {
    const bars = readGraph({ bars: { categories: ['A', 2], series: [{ values: [30, 50] }] }, xMin: 7, xMax: 9 })
    expect(bars).toMatchObject({ xMin: 0.5, xMax: 2.5, yMin: 0, bars: { categories: ['A', '2'] } })
    expect(readGraph({ bars: { categories: ['A'], series: [{ values: [-3] }] } }).yMax).toBeGreaterThanOrEqual(0)
    const { histogram } = readGraph({ histogram: { data: [10, 12, 15, 19.9, 20, 31], start: 10, width: 5 } })
    expect(histogram!.bins.map((bin) => bin.value)).toEqual([2, 2, 1, 0, 1])
    // 0.3 / 0.1 isn't exactly 3, but 0.3 still belongs in the bin that starts there.
    expect(readGraph({ histogram: { data: [0.3], start: 0, width: 0.1 } }).histogram!.bins.at(-1)!.from).toBeCloseTo(0.3)
  })

  it('explains what’s wrong with new parts', () => {
    for (const bad of [
      { curves: [{ points: [[0, 0]] }] }, { curves: [{ points: [[0, '1/2'], [1, 1]] }] }, { curves: 'x' },
      { lines: [{ x1: 1, y1: 1, x2: 1, y2: 1 }] }, { lines: [null] }, { areas: [{ top: 'curve 1' }] }, { areas: [{ top: 'x', from: 2, to: 1 }] },
      { areas: [{ top: 'curve 1' }], curves: [{ points: [[1, 0], [0, 1]] }] }, { scatter: [{ points: [[1, 1], [1, 2]], bestFit: true }] },
      { bars: { categories: ['A', 'B'], series: [{ values: [1] }] } }, { histogram: { bins: [{ from: 0, to: 2, value: 1 }, { from: 1, to: 3, value: 1 }] } },
      { bars: { categories: ['A'], series: [{ values: [1] }] }, histogram: { bins: [{ from: 0, to: 1, value: 1 }] } }, { texts: [{ text: 'A' }] }
    ]) expect(() => readGraph(bad), JSON.stringify(bad)).toThrow(/[.]$/)
  })

  it('keeps labels inside the graph and apart', () => {
    expect(plainLabel('E_{a} (kJ mol^{-1})')).toBe('Ea (kJ mol-1)')
    expect(wrapLabel('A fairly long label that needs wrapping').length).toBe(2)
    const bounds = { x: 0, y: 0, w: 200, h: 100 }
    const request = { text: 'Label', spots: (): [number, number][] => [[500, 50], [100, 20], [100, 80]] }
    const placed = placeLabels([request, request, request], [], bounds)
    expect(placed.every((l) => l.x > 0 && l.x < 200 && l.y > 0 && l.y < 100)).toBe(true)
    expect(new Set(placed.map((l) => `${l.x},${l.y}`)).size).toBe(3)
  })
})

describe('Markdown', () => {
  it('keeps notes the same when converted both ways', () => {
    const source = [
      '## Heading', 'Text with **bold**, *italic*, `code` and $E = mc^2$.', '- One\n  - Two\n- Three', '3. First\n4. Second',
      '| A | B |\n| --- | --- |\n| 1 | $x$ |', '$$\n\\ce{2H2 + O2 -> 2H2O}\n$$', '> Quote', '---',
      '```graph\n{"xMin":-5}\n```'
    ].join('\n\n')
    expect(docToMarkdown(markdownToDoc(source))).toBe(source)
  })

  it('reads every maths style and leaves prices alone', () => {
    const latex = (text: string) => findNodes(markdownToDoc(text), ['mathInline', 'mathBlock']).map((n) => `${n.type}:${n.attrs?.latex}`)
    expect(latex('so \\(a_1\\) and\n$$b$$\nthen')).toEqual(['mathInline:a_1', 'mathBlock:b'])
    expect(latex('\\[\nc = d\n\\]')).toEqual(['mathBlock:c = d'])
    expect(latex('a $$b$$ c')).toEqual(['mathInline:b'])
    expect(latex('It costs $5 and then $10, or $5-$10.')).toEqual([])
  })

  it('never lets HTML, remote images or unsafe links through', () => {
    const doc = markdownToDoc('<script>bad()</script>\n\n![cat](https://example.com/c.png) [a](javascript:alert) [b](https://example.com) x < y &amp; z')
    const json = JSON.stringify(doc)
    expect(findNodes(doc, ['image'])).toEqual([])
    expect(json).not.toContain('javascript:')
    expect(json).not.toContain('c.png')
    expect(json).toContain('"href":"https://example.com"')
    expect(docToMarkdown(doc)).toContain('<script>bad()</script>')
    expect(docToMarkdown(doc)).toContain('x < y & z')
  })

  it('handles combined styles, task lists and unfinished replies', () => {
    const doc = markdownToDoc('***[`code`](https://example.com)*** and ***both***\n\n- [x] Done\n- ```\n  code\n  ```')
    expect(docToMarkdown(doc)).toContain('***both***')
    expect(docToMarkdown(doc)).toContain('☑ Done')
    for (const partial of ['```graph\n{"xMin"', '$$\nx', '**bold', '| a |\n|', '# ', '- ', '']) {
      expect(markdownToDoc(partial).type).toBe('doc')
    }
  })

  it('checks the AI’s graphs, marks made-up values and makes labels searchable', () => {
    const block = (spec: unknown) => `Here it is:\n\n\`\`\`graph\n${typeof spec === 'string' ? spec : JSON.stringify(spec)}\n\`\`\`\n\nDone.`
    const curves = [{ points: [[0, 0], [1, 1]], label: 'E_{a} barrier', color: 'purple' }]
    const isExample = (spec: object) => findNodes(markdownToDoc(block(spec)), ['graph'])[0].attrs!.spec.example
    expect(isExample({ curves })).toBe(true)
    expect(isExample({ curves, example: false })).toBe(false)
    expect(isExample({ functions: [{ expr: 'x' }] })).toBeFalsy()
    expect(graphProblem(block({ curves }))).toBeNull()
    expect(graphProblem('No graph')).toBeNull()
    for (const bad of ['{"a": 1/2}', '[', '{}', { curves: [{ points: [] }] }]) expect(graphProblem(block(bad)), JSON.stringify(bad)).toMatch(/[.]$/)
    const words = docToPlain(markdownToDoc(block({ curves })))
    expect(words).toContain('Ea barrier')
    expect(words).not.toContain('purple')
    expect(docToMarkdown(markdownToDoc(block({ curves })))).toContain('E_{a} barrier')
  })
})

describe('sketches', () => {
  it('drops bad data', () => {
    const { items } = readSketch({
      items: [
        null, { type: 'pen', points: [[1, 2], ['a', 1]], color: 'url(x)', width: 99 }, { type: 'line', x1: 0 },
        { type: 'text', x: 1, y: 2, text: 'Hi' }, { type: 'script' }
      ]
    })
    expect(items).toEqual([
      { type: 'pen', points: [[1, 2]], color: 'ink', width: 2 }, { type: 'text', x: 1, y: 2, text: 'Hi', color: 'ink', width: 2 }
    ])
    expect(readSketch('nonsense').items).toEqual([])
  })

  it('smooths, snaps and selects', () => {
    const wobble = Array.from({ length: 50 }, (_, i): XY => [i * 4, i % 2 ? 0.5 : 0])
    expect(simplify(wobble)).toHaveLength(2)
    expect(snap([0, 0], [100, 4])[1]).toBeCloseTo(0)
    const ellipse = { type: 'ellipse', x1: 0, y1: 0, x2: 200, y2: 100, color: 'ink', width: 2 } as const
    expect(hits(ellipse, [200, 50])).toBe(true)
    expect(hits(ellipse, [100, 50])).toBe(false)
  })
})
