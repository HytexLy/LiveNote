/**
 * Chemistry is kept as ordinary LaTeX inside {\rm …}, so it's edited the same way as maths and stays upright.
 * Older notes used \ce{…}, which is changed to this when it's edited.
 */

const STATE = /\((?:s|l|g|aq)\)$/
const ARROWS: Record<string, string> = {
  '\\to': '\\rightarrow', '\\longrightarrow': '\\rightarrow', '\\iff': '\\rightleftharpoons', '\\Leftrightarrow': '\\rightleftharpoons',
  '\\leftrightarrow': '\\rightleftharpoons', '\\rightleftarrows': '\\rightleftharpoons'
}

/** Finds the end of a {group}, starting at its opening brace. */
function groupEnd(latex: string, start: number): number {
  let depth = 0
  for (let i = start; i < latex.length; i++) {
    if (latex[i] === '\\') i++
    else if (latex[i] === '{') depth++
    else if (latex[i] === '}' && --depth === 0) return i + 1
  }
  return latex.length
}

/** Returns what's inside `start…}` if that's the whole of the LaTeX. */
function wholeGroup(latex: string, start: RegExp): string | null {
  const text = latex.trim()
  const opening = start.exec(text)
  if (!opening || groupEnd(text, opening[0].indexOf('{')) !== text.length) return null
  return text.slice(opening[0].length, -1)
}

/** The LaTeX to edit if this is chemistry, or null if it's maths. */
export function chemistryLatex(latex: string): string | null {
  const inner = wholeGroup(latex, /^\{\\rm(?![A-Za-z])\s*/)
  if (inner !== null) return inner.trim()
  const ce = wholeGroup(latex, /^\\ce\s*\{/)
  return ce === null ? null : ceToLatex(ce)
}

export const isChemistry = (latex: string): boolean => chemistryLatex(latex) !== null

/** Marks LaTeX as chemistry. Nothing stays empty. */
export const wrapChemistry = (latex: string): string => (latex.trim() ? `{\\rm ${latex.trim()}}` : '')

type Atom = { base: string; kind: 'letter' | 'digit' | 'open' | 'close' | 'other'; sub?: string; sup?: string }

/** Splits LaTeX into symbols, each with its subscript and superscript. */
function atomsOf(latex: string): Atom[] {
  const atoms: Atom[] = []
  let i = 0
  while (i < latex.length) {
    const c = latex[i]
    if (c === '_' || c === '^') {
      let j = i + 1
      while (latex[j] === ' ') j++
      let end = j + 1
      if (latex[j] === '{') end = groupEnd(latex, j)
      else if (latex[j] === '\\') end = j + (/^\\(?:[A-Za-z]+|.)/.exec(latex.slice(j))?.[0].length ?? 1)
      const arg = latex[j] === '{' ? latex.slice(j + 1, end - 1) : latex.slice(j, end)
      const key = c === '_' ? 'sub' : 'sup'
      let target = atoms.at(-1)
      if (!target || target[key] !== undefined) atoms.push(target = { base: '{}', kind: 'other' })
      target[key] = arg
      i = end
    } else if (/\s/.test(c)) i++
    else if (c === '\\') {
      const name = /^\\(?:[A-Za-z]+|.)/.exec(latex.slice(i))![0]
      let end = i + name.length
      // A command keeps its arguments.
      while (/[A-Za-z]$/.test(name)) {
        let k = end
        while (latex[k] === ' ') k++
        if (latex[k] === '{') end = groupEnd(latex, k)
        else if (latex[k] === '[' && /^\\(?:xrightarrow|xleftarrow|sqrt)$/.test(name) && latex.indexOf(']', k) > 0) end = latex.indexOf(']', k) + 1
        else break
      }
      const base = latex.slice(i, end)
      atoms.push({ base, kind: base === '\\rbrack' ? 'close' : base === '\\lbrack' ? 'open' : 'other' })
      i = end
    } else if (c === '{') {
      const end = groupEnd(latex, i)
      atoms.push({ base: latex.slice(i, end), kind: 'other' })
      i = end
    } else {
      atoms.push({ base: c, kind: /[A-Za-z]/.test(c) ? 'letter' : /\d/.test(c) ? 'digit' : /[)\]]/.test(c) ? 'close' : /[([]/.test(c) ? 'open' : 'other' })
      i++
    }
  }
  return atoms
}

function latexOf(atoms: Atom[]): string {
  return atoms.map(({ base, sub, sup }, i) => {
    const scripts = (sub === undefined ? '' : `_{${sub}}`) + (sup === undefined ? '' : `^{${sup}}`)
    const gap = !scripts && /\\[A-Za-z]+$/.test(base) && i < atoms.length - 1 ? ' ' : ''
    return base + scripts + gap
  }).join('')
}

/** A state such as (aq), starting at atoms[i]. */
function stateAt(atoms: Atom[], i: number): string | null {
  const plain = (a?: Atom) => a && a.sub === undefined && a.sup === undefined
  if (atoms[i]?.base !== '(' || !plain(atoms[i])) return null
  for (const name of ['aq', 's', 'l', 'g']) {
    const parts = atoms.slice(i + 1, i + 2 + name.length)
    if (parts.length === name.length + 1 && parts.every(plain) && parts.map((a) => a.base).join('') === `${name})`) return `(${name})`
  }
  return null
}

/** Writes LaTeX the same way each time, without changing it. */
export const normaliseChemistry = (latex: string): string => latexOf(atomsOf(latex))

/**
 * Puts numbers after symbols, such as H2O, and states, such as (aq), in subscripts, and uses chemistry arrows.
 * Subscripts can be longer than one character, so H22 becomes H_{22}.
 */
export function tidyChemistry(latex: string): string {
  const atoms = atomsOf(latex)
  const out: Atom[] = []
  for (let i = 0; i < atoms.length; i++) {
    const atom = atoms[i]
    const previous = out.at(-1)
    if (atom.kind === 'other' && ARROWS[atom.base]) atom.base = ARROWS[atom.base]
    const afterSymbol = previous && (previous.kind === 'letter' || previous.kind === 'close') && previous.sup === undefined
    if (
      atom.kind === 'digit' && atom.sub === undefined && atom.sup === undefined && afterSymbol &&
      (previous.sub === undefined || /^\d+$/.test(previous.sub))
    ) {
      previous.sub = (previous.sub ?? '') + atom.base
      continue
    }
    const state = stateAt(atoms, i)
    const formula = previous && (previous.kind === 'letter' || previous.kind === 'close' || previous.sub !== undefined || previous.sup !== undefined)
    if (state && formula && !STATE.test(previous.sub ?? '')) {
      previous.sub = (previous.sub ?? '') + state
      i += state.length - 1
      continue
    }
    out.push(atom)
  }
  return latexOf(out)
}

const CE_ARROWS: Record<string, string> = { '->': '\\rightarrow', '<=>': '\\rightleftharpoons', '<->': '\\leftrightarrow', '<-': '\\leftarrow' }

/** Changes mhchem, such as 2H2 + O2 -> 2H2O, to plain LaTeX. */
export function ceToLatex(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const rest = text.slice(i)
    let m: RegExpExecArray | null
    if ((m = /^(<=>|<->|->|<-)(?:\[([^\]]*)\])?(?:\[([^\]]*)\])?/.exec(rest))) {
      const [, arrow, above, below] = m
      out += arrow === '->' && (above || below)
        ? `\\xrightarrow${below ? `[\\text{${below}}]` : ''}{${above ? `\\text{${above}}` : ''}} `
        : `${CE_ARROWS[arrow]} `
    } else if ((m = /^\s+\^(?=\s|$)/.exec(rest))) out += '\\uparrow '
    else if ((m = /^\s+v(?=\s|$)/.exec(rest))) out += '\\downarrow '
    else if (i > 0 && /[A-Za-z)\]]/.test(text[i - 1]) && (m = /^(\d*[+-])(?=\s|$)/.exec(rest))) out += `^{${m[1]}}`
    else if ((m = /^\^(\{[^{}]*\}|\d*[+-]|\d+)/.exec(rest))) out += `^{${m[1].replace(/^\{|\}$/g, '')}}`
    else if ((m = /^_(\{[^{}]*\}|[^\s{])/.exec(rest))) out += `_{${m[1].replace(/^\{|\}$/g, '')}}`
    else if ((m = /^\\[A-Za-z]+\s*/.exec(rest))) out += m[0]
    else if ((m = /^\*/.exec(rest))) out += '\\cdot '
    else if ((m = /^\s+/.exec(rest))) { /* Spaces are worked out when it's shown. */ }
    else {
      m = /^[\s\S]/.exec(rest)!
      out += m[0]
    }
    i += m[0].length
  }
  return tidyChemistry(out)
}
