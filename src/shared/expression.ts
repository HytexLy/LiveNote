type Fn = (x: number) => number

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs,
  exp: Math.exp, ln: Math.log, log: Math.log10, floor: Math.floor, ceil: Math.ceil, sign: Math.sign,
  min: Math.min, max: Math.max
}
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E }
const NAMES = [...Object.keys(FUNCTIONS), ...Object.keys(CONSTANTS), 'x'].sort((a, b) => b.length - a.length)
const SYMBOLS: Record<string, string> = {
  '−': '-', '–': '-', '×': '*', '·': '*', '÷': '/', 'π': 'pi', '√': 'sqrt', '²': '^2', '³': '^3'
}
const MAX_DEPTH = 100

/** The right-hand side of a formula such as "y = 2x" or "f(x) = 2x". */
export const rightSide = (source: string): string => source.replace(/^\s*(y|[a-z]\s*\(\s*x\s*\))\s*=\s*/i, '')

function tokenise(source: string): string[] {
  const text = rightSide(source).replace(/[−–×·÷π√²³]/g, (c) => SYMBOLS[c]).toLowerCase()
  const tokens: string[] = []
  let at = 0
  while (at < text.length) {
    const rest = text.slice(at)
    if (/^\s/.test(rest)) {
      at++
      continue
    }
    const token = rest.match(/^(\d+\.?\d*|\.\d+|[-+*/^(),])/)?.[0] ?? NAMES.find((name) => rest.startsWith(name))
    if (!token) throw new Error(`“${rest[0]}” can’t be used here. Use x, numbers and functions such as sin(x).`)
    tokens.push(token)
    at += token.length
  }
  return tokens
}

/** Turns a formula such as "2x^2 - 3" into a function. Only maths is allowed, so it can't run code. */
export function compile(source: string): Fn {
  const tokens = tokenise(source)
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
    if (token === 'x') return (x) => x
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
