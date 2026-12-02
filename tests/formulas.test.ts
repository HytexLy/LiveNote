import { describe, expect, it } from 'vitest'
import { compile, readFormula } from '../src/shared/expression'
import { formulaPaths } from '../src/shared/graph'
import { richParts } from '../src/renderer/graphLabels'
import { chemistryLatex, tidyChemistry } from '../src/renderer/editor/chemistry'
import { vectorName } from '../src/shared/vectors'

describe('x = formulas and limits', () => {
  it('reads y = and x = formulas', () => {
    expect(readFormula('y = 2x + 1').fn(3)).toBe(7)
    const sideways = readFormula('x = y^2')
    expect(sideways.vertical).toBe(true)
    expect(sideways.fn(3)).toBe(9)
    expect(sideways.text).toBe('x = y^2')
    expect(() => compile('x = y^2')).toThrow(/y = formulas/)
  })

  it('keeps lines inside their limits', () => {
    const part = readFormula('y = x^2 {0 < x <= 3}')
    expect(part.fn(2)).toBe(4)
    expect(part.fn(3)).toBe(9)
    expect(part.fn(-1)).toBeNaN()
    expect(part.fn(4)).toBeNaN()
    expect(part.text).toBe('y = x^2, 0 < x ≤ 3')
    const range = readFormula('y = 2x {y < 4}, {x >= -1}')
    expect(range.fn(1)).toBe(2)
    expect(range.fn(3)).toBeNaN()
    expect(range.fn(-2)).toBeNaN()
    expect(readFormula('x = y {y > pi}').fn(3)).toBeNaN()
  })

  it('explains bad limits', () => {
    expect(() => readFormula('y = x {0 < z}')).toThrow('Write limits such as {0 < x < 3}.')
    expect(() => readFormula('y = x {x}')).toThrow('Write limits such as {0 < x < 3}.')
    expect(() => readFormula('y = x {0 < x')).toThrow('Write limits such as {0 < x < 3}.')
  })

  it('draws x = formulas up and down', () => {
    const [line] = formulaPaths('x = 2', { xMin: -5, xMax: 5, yMin: -3, yMax: 3 })
    expect(line.every(([x]) => x === 2)).toBe(true)
    expect(line[0][1]).toBe(-3)
    expect(line.at(-1)![1]).toBe(3)
  })
})

describe('chemistry', () => {
  it('puts numbers and states in subscripts', () => {
    expect(tidyChemistry('H2O')).toBe('H_{2}O')
    expect(tidyChemistry('CO2(g)')).toBe('CO_{2(g)}')
    expect(tidyChemistry('SO_4^{2-}(aq)')).toBe('SO_{4(aq)}^{2-}')
  })

  it('turns old \\ce equations into ones that can be edited', () => {
    expect(chemistryLatex('\\ce{2H2 + O2 -> 2H2O}')).toBe('2H_{2}+O_{2}\\rightarrow 2H_{2}O')
    expect(chemistryLatex('{\\rm a}+{\\rm b}')).toBeNull()
  })
})

describe('tildes under vectors', () => {
  it('adds them to one-letter vector names', () => {
    expect(vectorName('v')).toBe('v~')
    expect(vectorName('F_{1}')).toBe('F~_{1}')
    expect(vectorName('Resultant')).toBe('Resultant')
  })

  it('draws a~ with a tilde under the letter', () => {
    expect(richParts('a~ + b')[0].text).toBe('a̰ + b')
  })
})
