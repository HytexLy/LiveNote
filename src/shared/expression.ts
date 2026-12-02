type Fn = (x: number) => number

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs,
  exp: Math.exp, ln: Math.log, log: Math.log10, floor: Math.floor, ceil: Math.ceil, sign: Math.sign,
  min: Math.min, max: Math.max
}
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E }
const NAMES = [...Object.keys(FUNCTIONS), ...Object.keys(CONSTANTS)]
const SYMBOLS: Record<string, string> = {
  '−': '-', '–': '-', '×': '*', '·': '*', '÷': '/', 'π': 'pi', '√': 'sqrt', '²': '^2', '³': '^3'
}
const MAX_DEPTH = 100

/** The right-hand side of a formula such as "y = 2x" or "f(x) = 2x". */
export const rightSide = (source: string): string => source.replace(/^\s*(y|[a-z]\s*\(\s*x\s*\))\s*=\s*/i, '')

/** Formulas such as "x = y^2" give x for each y, so their line can go up and down. */
const VERTICAL = /^\s*x\s*=\s*/i

function tokenise(source: string, variable: string): string[] {
  const text = source.replace(/[−–×·÷π√²³]/g, (c) => SYMBOLS[c]).toLowerCase()
  const names = [...NAMES, variable].sort((a, b) => b.length - a.length)
  const tokens: string[] = []
  let at = 0
  while (at < text.length) {
    const rest = text.slice(at)
    if (/^\s/.test(rest)) {
      at++
      continue
    }
    const token = rest.match(/^(\d+\.?\d*|\.\d+|[-+*/^(),])/)?.[0] ?? names.find((name) => rest.startsWith(name))
    if (!token) throw new Error(`“${rest[0]}” can’t be used here. Use ${variable}, numbers and functions such as sin(${variable}).`)
    tokens.push(token)
    at += token.length
  }
  return tokens
}

/** Turns a formula such as "2x^2 - 3" into a function. Only maths is allowed, so it can't run code. */
export function compile(source: string): Fn {
  if (VERTICAL.test(source)) throw new Error('Only y = formulas can be used here.')
  return compileIn(rightSide(source), 'x')
}

function compileIn(source: string, variable: string): Fn {
  const tokens = tokenise(source, variable)
  if (!tokens.length) throw new Error('Enter a formula.')
  let at = 0
  let depth = 0
  const take = (token: string) => {
    if (tokens[at] !== token) return false
    at++
    return true
  }
  const nested = (read: () => Fn): Fn => {
    if (++depth > MAX_DEPTH) throw new Error('This formula is too complicated.')
    const value = read()
    depth--
    return value
  }
  const misplaced = (token: string) => new Error(`“${token}” isn’t in the right place.`)

  const sum = (): Fn => {
    let left = product()
    while (tokens[at] === '+' || tokens[at] === '-') {
      const a = left
      const add = tokens[at++] === '+'
      const b = product()
      left = add ? (x) => a(x) + b(x) : (x) => a(x) - b(x)
    }
    return left
  }
  const product = (): Fn => {
    let left = unary()
    for (;;) {
      const a = left
      if (take('/')) {
        const b = unary()
        left = (x) => a(x) / b(x)
      } else if (take('*') || (at < tokens.length && !/^[-+^),]$/.test(tokens[at]))) {
        // Values side by side, such as 2x, are multiplied.
        const b = unary()
        left = (x) => a(x) * b(x)
      } else return left
    }
  }
  const unary = (): Fn => {
    let negative = false
    while (tokens[at] === '-' || tokens[at] === '+') if (tokens[at++] === '-') negative = !negative
    const value = power()
    return negative ? (x) => -value(x) : value
  }
  const power = (): Fn => {
    const base = atom()
    if (!take('^')) return base
    const exponent = nested(unary)
    return (x) => base(x) ** exponent(x)
  }
  const atom = (): Fn => {
    const token = tokens[at++]
    if (token === undefined) throw new Error('This formula isn’t finished.')
    if (token === '(') {
      const value = nested(sum)
      if (!take(')')) throw new Error('A closing bracket is missing.')
      return value
    }
    if (token === variable) return (x) => x
    if (token in CONSTANTS) return () => CONSTANTS[token]
    if (token in FUNCTIONS) {
      if (!take('(')) throw new Error(`Put brackets after ${token}, such as ${token}(x).`)
      const args = [nested(sum)]
      while (take(',')) args.push(nested(sum))
      if (!take(')')) throw new Error('A closing bracket is missing.')
      if (args.length > 1 && token !== 'min' && token !== 'max') {
        throw new Error(`Put only one value in the brackets after ${token}.`)
      }
      return (x) => FUNCTIONS[token](...args.map((arg) => arg(x)))
    }
    const value = Number(token)
    if (Number.isNaN(value)) throw misplaced(token)
    return () => value
  }

  const result = sum()
  if (at < tokens.length) throw misplaced(tokens[at])
  return result
}


export interface Formula {
  /** True for x = formulas, which give x for each y. */
  vertical: boolean
  /** Gives y for each x, or x for each y if it's vertical. Outside the limits, it gives NaN. */
  fn: Fn
  /** How the formula is shown, such as "y = x^2, 0 ≤ x < 3". */
  text: string
}

const LIMITS_PROBLEM = 'Write limits such as {0 < x < 3}.'
const COMPARE: Record<string, (a: number, b: number) => boolean> = {
  '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b
}

/** Splits at commas that aren't in brackets, such as the one in max(1, 2). */
function splitCommas(text: string): string[] {
  const parts = ['']
  let depth = 0
  for (const char of text) {
    if (char === '(') depth++
    if (char === ')') depth--
    if (char === ',' && depth === 0) parts.push('')
    else parts[parts.length - 1] += char
  }
  return parts
}

/** Reads limits such as "0 < x <= 3" or "y > -1". Each check is on x or y. */
function readLimits(text: string): { variable: 'x' | 'y'; test: Fn }[] {
  const checks: { variable: 'x' | 'y'; test: Fn }[] = []
  for (const condition of splitCommas(text.replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/=</g, '<=').replace(/=>/g, '>='))) {
    if (!condition.trim()) continue
    const parts = condition.split(/(<=|>=|<|>)/).map((part) => part.trim())
    if (parts.length < 3) throw new Error(LIMITS_PROBLEM)
    const named = (part: string) => (/^[xy]$/i.test(part) ? (part.toLowerCase() as 'x' | 'y') : null)
    const value = (part: string) => {
      let n = NaN
      try {
        n = compileIn(part, 'x')(NaN)
      } catch {
        throw new Error(LIMITS_PROBLEM)
      }
      if (!Number.isFinite(n)) throw new Error(LIMITS_PROBLEM)
      return n
    }
    for (let i = 0; i + 2 < parts.length; i += 2) {
      const [left, sign, right] = parts.slice(i, i + 3)
      const compare = COMPARE[sign]
      const [a, b] = [named(left), named(right)]
      if (a && !b) {
        const limit = value(right)
        checks.push({ variable: a, test: (v) => (compare(v, limit) ? 1 : 0) })
      } else if (b && !a) {
        const limit = value(left)
        checks.push({ variable: b, test: (v) => (compare(limit, v) ? 1 : 0) })
      } else throw new Error(LIMITS_PROBLEM)
    }
  }
  return checks
}

/**
 * Reads a formula to draw, such as "y = x^2", "x = y^2 - 1" or "y = 2x {0 < x < 3}".
 * Limits in {curly brackets} keep the line between those values of x or y.
 */
export function readFormula(source: string): Formula {
  const limits: string[] = []
  const equation = source.replace(/\{([^{}]*)\}/g, (_, inside: string) => {
    limits.push(inside.trim())
    return ' '
  }).replace(/[\s,;]+$/, '').trim()
  if (/[{}]/.test(equation)) throw new Error(LIMITS_PROBLEM)
  const vertical = VERTICAL.test(equation)
  const body = vertical ? equation.replace(VERTICAL, '') : rightSide(equation)
  const [input, output] = vertical ? ['y', 'x'] : ['x', 'y']
  const formula = compileIn(body, input)
  const checks = limits.flatMap(readLimits)
  const fn: Fn = checks.length
    ? (v) => {
        const result = formula(v)
        return checks.every((check) => check.test(check.variable === input ? v : result)) ? result : NaN
      }
    : formula
  const shown = limits.filter(Boolean).map((limit) => limit.replace(/<=|=</g, '≤').replace(/>=|=>/g, '≥').replace(/\s*([<>≤≥])\s*/g, ' $1 '))
  return { vertical, fn, text: [`${output} = ${body.trim()}`, ...shown].join(', ') }
}
