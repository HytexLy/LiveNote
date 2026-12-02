export const GREEK = [
  'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta', 'theta', 'vartheta', 'iota', 'kappa', 'lambda', 'mu', 'nu',
  'xi', 'pi', 'rho', 'sigma', 'tau', 'upsilon', 'phi', 'varphi', 'chi', 'psi', 'omega', 'Gamma', 'Delta', 'Theta', 'Lambda', 'Xi', 'Pi',
  'Sigma', 'Phi', 'Psi', 'Omega'
]

/** Names that become symbols in the equation editor, so they aren't treated as words. */
export const SYMBOLS = [
  ...GREEK, 'sin', 'cos', 'tan', 'sec', 'cot', 'csc', 'cosec', 'sinh', 'cosh', 'tanh', 'arcsin', 'arccos', 'arctan',
  'log', 'ln', 'exp', 'lim', 'max', 'min', 'sqrt', 'cbrt', 'nthroot', 'frac', 'int', 'defint', 'sum', 'prod', 'infty', 'infinity', 'nabla', 'grad', 'deg',
  'forall', 'exists', 'times', 'xx', 'oo', 'dx', 'dy', 'dt', 'det', 'gcd', 'lcm', 'iff'
]

/** Shortcuts that get in the way of words and units. The symbol buttons and LaTeX can still add them. */
export const UNWANTED = [
  '@', '^-1', 'ii', 'jj', 'ee', 'th', 'sh', 'ch', 'tg', 'ctg', 'cth', 'lb', 'lg', 'mi', 'ft', 'inch', 'mm', 'cm', 'km', 'kg', 'in', 'or', 'and',
  'of', 'not', 'del', 'sub', 'sup', 'sube', 'supe', 'mod', 'mean', 'median', 'square', 'union', 'floor', 'ceil', 'diamond', 'divide',
  'approaches', 'prop', 'arg', 'xin', 'Re', 'Im', 'lt', 'gt', 'erf', 'fft', 'asterisk', 'uu', 'vv', 'nn', 'bessel'
]

const WORDS = new Set((
  'the and for from with to of in is are if or on per due not but so this that then when where into has was its out under over using ' +
  'must metal print sprint cost mint pint unit tank sing pink east west north south fast slow ball mass time path rest away down left ' +
  'right up end top large total final expand causes starts dust dusty just'
).split(' '))

/** True for symbols with a couple of letters, such as mgsintheta. */
function isSymbols(text: string): boolean {
  const split = (rest: string, letters: number, found: boolean): boolean => {
    if (!rest) return found
    if (SYMBOLS.some((name) => rest.startsWith(name) && split(rest.slice(name.length), letters, true))) return true
    return letters < 2 && !/[eio]/.test(rest[0]) && split(rest.slice(1), letters + 1, found)
  }
  return split(text, 0, false)
}

/** Whether letters typed in an equation are a word, not variables such as mgh. */
export function isWord(text: string): boolean {
  if (WORDS.has(text) || WORDS.has(text.toLowerCase()) && /^[A-Z][a-z]{2,}$/.test(text)) return true
  return /^[A-Za-z]?[a-z]{3,}$/.test(text) && /[aeiouy]/i.test(text) && !isSymbols(text)
}

const UNIT = '(?:mol|rad|min|eV|Hz|Pa|Wb|(?:[kMGmcn](?:eV|Hz|Pa|Wb|mol|[mgsJWVANCLTK]))|[mgsJWVANCLTKh])'
const ONE_UNIT = new RegExp(`^${UNIT}$`)
const UNITS = new RegExp(`^(?:${UNIT}){1,3}$`)
/** Combined units that can't be mistaken for variables after a number. */
const CLEAR_UNITS = /^(?:kg|km|cm|mm|nm|Hz|kHz|MHz|Pa|kPa|mol|kJ|kN|kW|mL|eV|ms|Nm|Ns|rad|min|kgm|kgms)$/
const SPACE = String.raw`\\[:,; ]|\\quad|~`

type Part = { kind: 'letters' | 'text' | 'space' | 'power' | 'other'; source: string; letters: string }

/** Copies a {group}, starting at its opening brace. */
function groupAt(latex: string, start: number): string {
  let depth = 0
  for (let i = start; i < latex.length; i++) {
    if (latex[i] === '\\') i++
    else if (latex[i] === '{') depth++
    else if (latex[i] === '}' && --depth === 0) return latex.slice(start, i + 1)
  }
  return latex.slice(start)
}

function partsOf(latex: string): Part[] {
  const parts: Part[] = []
  const add = (kind: Part['kind'], source: string, letters = '') => parts.push({ kind, source, letters })
  let i = 0
  while (i < latex.length) {
    const rest = latex.slice(i)
    const named = /^\\(text|mathrm|operatorname\*?|begin|end|ce|textbf|textit|color|textcolor|placeholder)\s*(?=\{)/.exec(rest)
    const power = /^\^\s*(?=\{)/.exec(rest)
    const other = new RegExp(`^(?:(${SPACE})\\s*|([A-Za-z]+)|\\^[A-Za-z0-9]|\\\\(?:[A-Za-z]+\\s*|.)|[\\s\\S])`).exec(rest)!
    let source = other[0]
    if (named) {
      const group = groupAt(latex, i + named[0].length)
      source = named[0] + group
      add(named[1] === 'text' ? 'text' : 'other', source, named[1] === 'mathrm' ? group.slice(1, -1) : '')
    } else if (power) {
      const group = groupAt(latex, i + power[0].length)
      source = power[0] + group
      add('power', /^\{\s*-?\d+\s*\}$/.test(group) ? source : `${power[0]}{${tidyParts(group.slice(1, -1))}}`)
    } else if (other[1]) add('space', source)
    else if (other[2]) add('letters', source, source)
    else add(source[0] === '^' ? 'power' : 'other', source)
    i += source.length
  }
  return parts
}

const NEXT_TO_WORDS = /^(?:at|as|an|by|it|be|no|up)$/

function tidyParts(latex: string): string {
  const parts = partsOf(latex)
  const isDigit = (part?: Part) => part?.kind === 'other' && (/^\d$/.test(part.source) || part.source === '\\cdot10')
  /** Whether a part continues units, such as the s in m s^-1. */
  let afterUnit = false
  parts.forEach((part, i) => {
    const [previous, next] = [parts[i - 1], parts[i + 1]]
    if (part.kind === 'letters') {
      const { letters } = part
      const negative = next?.kind === 'power' && /^\^\{?\s*-/.test(next.source)
      const beforeSpace = previous?.kind === 'space' ? parts[i - 2] : undefined
      const afterNumber = isDigit(previous) || isDigit(beforeSpace) ||
        (previous?.kind === 'space' && beforeSpace?.kind === 'power' && isDigit(parts[i - 3]))
      const isUnit = UNITS.test(letters) && (
        (negative && (letters.length > 1 || afterNumber || afterUnit)) ||
        (afterNumber && CLEAR_UNITS.test(letters)) ||
        (ONE_UNIT.test(letters) && ((previous?.kind === 'space' && afterNumber) || (afterUnit && previous?.kind === 'space')))
      )
      if (isUnit) {
        part.source = `\\mathrm{${letters}}`
        afterUnit = true
        return
      }
      const afterWord = previous?.kind === 'space' && beforeSpace?.kind === 'text'
      if (isWord(letters) || (afterWord && NEXT_TO_WORDS.test(letters))) {
        part.source = `\\text{${letters}}`
        part.kind = 'text'
      }
    }
    if (part.kind === 'other' && part.source.startsWith('\\mathrm') && UNITS.test(part.letters)) afterUnit = true
    else if (part.kind !== 'space' && part.kind !== 'power') afterUnit = false
  })
  // Words such as "at" and "a" could be variables, unless there's a word after them.
  parts.forEach((part, i) => {
    const spaced = [i - 1, i + 1].every((at) => parts[at]?.kind === 'space') && parts[i + 2]?.kind === 'text'
    const before = parts[i - 2]
    if (spaced && (part.letters === 'a' ? before.kind === 'text' : NEXT_TO_WORDS.test(part.letters) && !/^[-+=]$/.test(before.source))) {
      part.source = `\\text{${part.letters}}`
    }
  })
  return parts.map((part) => part.source).join('')
}

/** Makes words and units upright in an equation that was typed. */
export const tidyEquation = (latex: string): string => tidyParts(latex)

/** Removes spaces from the ends, as a note adds its own. */
export const trimEquation = (latex: string): string =>
  latex.trim().replace(new RegExp(`^(?:(?:${SPACE})\\s*)+`), '').replace(new RegExp(`(?:(?:\\\\[:,;]|\\\\quad|~)\\s*|\\\\\\s+)+$`), '').trim()
