import { MathfieldElement } from 'mathlive'
import 'mathlive/fonts.css'
import { chemistryLatex, normaliseChemistry, tidyChemistry, wrapChemistry } from './chemistry'
import { GREEK, isWord, tidyEquation, trimEquation, UNWANTED } from './equationText'

// The fonts come with the app, and typing is silent.
MathfieldElement.fontsDirectory = null
MathfieldElement.soundsDirectory = null

const SPACE = '\\:'

export const valueOf = (mf: MathfieldElement) => mf.getValue('latex-without-placeholders')

let mathShortcuts: MathfieldElement['inlineShortcuts'] | null = null
/** Chemistry has arrows, but no shortcuts that would change element symbols. */
const CHEMISTRY_SHORTCUTS = { '->': '\\rightarrow', '<=>': '\\rightleftharpoons', '<->': '\\rightleftharpoons', '*': '\\cdot' }

/** A tilde under a letter, as handwritten vectors have. */
export const underTilde = (letter: string) => `\\underset{\\sim}{${letter}}`

/** Set up after the field is on the page, as MathLive needs that. */
export function setUpMathField(mf: MathfieldElement, chemistry = false): void {
  mf.menuItems = []
  mf.mathModeSpace = SPACE
  if (!mathShortcuts) {
    const shortcuts = { ...mf.inlineShortcuts }
    for (const name of UNWANTED) delete shortcuts[name]
    // Otherwise, typing sintheta makes an integral.
    mathShortcuts = { ...shortcuts, sint: '\\sin t', sintheta: '\\sin\\theta' }
  }
  mf.inlineShortcuts = chemistry ? CHEMISTRY_SHORTCUTS : mathShortcuts
  mf.letterShapeStyle = chemistry ? 'upright' : 'tex'
  mf.smartFence = !chemistry
}

/**
 * Makes a field for typing equations, where words, units, spaces and degrees look right.
 * In chemistry, numbers and states go in subscripts, and the value is marked as chemistry.
 */
export function createMathField({ onChange, onSubmit, chemistry: startAsChemistry = false }: {
  onChange: (latex: string) => void
  onSubmit: (latex: string) => void
  chemistry?: boolean
}) {
  const mf = new MathfieldElement()
  mf.mathVirtualKeyboardPolicy = 'manual'
  mf.popoverPolicy = 'off'
  mf.environmentPopoverPolicy = 'off'
  mf.setAttribute('aria-label', 'Equation')

  /** The letters being typed, and how the equation looked before them. */
  let word: { text: string; before: string; selection: MathfieldElement['selection'] } | null = null
  let afterStar = false
  let typed = false
  let chemistry = startAsChemistry
  const out = (latex: string) => (chemistry ? wrapChemistry(latex) : latex)
  const model = () => (mf as any)._mathfield?.model
  /** Where the cursor is after the last part of the equation, outside any subscript. */
  const rootEnd = (): number => {
    const body = model()?.root?.body
    return body?.length ? model().offsetOf(body[body.length - 1]) : mf.lastOffset
  }
  /** Puts numbers and states in subscripts, but only at the end, so the cursor isn't moved. */
  const tidyChemistryAtEnd = (always = false) => {
    if (!chemistry || mf.mode === 'latex') return
    if (!always && !(mf.selectionIsCollapsed && mf.position === rootEnd())) return
    const latex = valueOf(mf)
    const tidied = tidyChemistry(latex)
    if (tidied === normaliseChemistry(latex)) return
    mf.setValue(tidied, { silenceNotifications: true })
    mf.position = rootEnd()
  }

  /** Symbols such as "int" can appear while a word is being typed, so it's put back as a word. */
  const finishWord = () => {
    const current = word
    word = null
    if (!current || !isWord(current.text) || mf.mode !== 'math') return
    mf.setValue(current.before, { silenceNotifications: true })
    mf.selection = current.selection
    mf.insert(`\\text{${current.text}}`, { format: 'latex', mode: 'math', selectionMode: 'after', silenceNotifications: true })
    mf.mode = 'math'
  }
  const finishStar = () => {
    if (afterStar && mf.mode === 'math') {
      mf.executeCommand('deleteBackward')
      mf.insert('^{\\circ}', { format: 'latex', selectionMode: 'after', silenceNotifications: true })
    }
    afterStar = false
  }
  const tidy = (): string => {
    const latex = valueOf(mf)
    if (chemistry) return mf.mode !== 'latex' ? tidyChemistry(latex) : latex
    return typed && mf.mode !== 'latex' ? tidyEquation(latex) : latex
  }

  const onSpace = () => {
    finishWord()
    finishStar()
    // Space leaves a power or subscript, as well as adding a space.
    const branch = model()?.at(mf.position)?.parentBranch
    if (branch === 'superscript' || branch === 'subscript') mf.executeCommand('moveAfterParent')
    mf.mode = 'math'
    if (chemistry) {
      // Spaces in chemistry are worked out when it's shown.
      tidyChemistryAtEnd()
      onChange(out(valueOf(mf)))
      return
    }
    mf.insert(SPACE, { format: 'latex', mode: 'math', selectionMode: 'after', silenceNotifications: true })
    const tidied = tidy()
    if (mf.position === mf.lastOffset && mf.getValue('latex') === valueOf(mf) && tidied !== valueOf(mf)) {
      mf.setValue(tidied, { silenceNotifications: true })
      mf.position = mf.lastOffset
      mf.mode = 'math'
    }
    onChange(valueOf(mf))
  }

  /** Puts a tilde under the letter before the cursor, if there is one. */
  const addTilde = (): boolean => {
    const at = mf.position
    if (!mf.selectionIsCollapsed || at < 1 || mf.mode !== 'math') return false
    const before = mf.getValue(at - 1, at, 'latex').trim()
    const letter = /^[A-Za-z]$/.test(before) || (before.startsWith('\\') && GREEK.includes(before.slice(1)))
    if (!letter) return false
    mf.executeCommand('deleteBackward')
    mf.insert(underTilde(before), { format: 'latex', mode: 'math', selectionMode: 'after' })
    return true
  }

  const finish = (): string => {
    finishWord()
    finishStar()
    const latex = trimEquation(tidy())
    typed = false
    if (latex !== valueOf(mf)) {
      mf.setValue(latex, { silenceNotifications: true })
      if (chemistry) mf.position = rootEnd()
    }
    return out(latex)
  }

  /** Stops tracking what was just typed, such as when a symbol button is used. */
  const reset = () => {
    finishWord()
    afterStar = false
  }

  /** Shows a different equation, which isn't changed unless the user types here. */
  const load = (latex: string) => {
    word = null
    afterStar = false
    typed = false
    mf.setValue(chemistry ? chemistryLatex(latex) ?? latex : latex, { silenceNotifications: true })
  }

  /** Switches between maths and chemistry, keeping what was typed. */
  const setChemistry = (on: boolean) => {
    if (on === chemistry) return
    chemistry = on
    word = null
    afterStar = false
    if (mf.isConnected) setUpMathField(mf, on)
    if (on) tidyChemistryAtEnd(true)
    onChange(out(valueOf(mf)))
  }

  mf.addEventListener('input', () => {
    tidyChemistryAtEnd()
    onChange(out(valueOf(mf)))
  })
  mf.addEventListener('pointerdown', () => {
    word = null
    afterStar = false
  })
  mf.addEventListener('keydown', (e) => {
    if (e.isComposing || mf.mode === 'latex') return
    if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      onSubmit(finish())
      return
    }
    if (['Shift', 'CapsLock', 'Control', 'Alt', 'AltGraph'].includes(e.key)) return
    const printable = e.key.length === 1 && (!(e.ctrlKey || e.altKey || e.metaKey) || e.getModifierState('AltGraph'))
    if (!printable) {
      word = null
      afterStar = false
      return
    }
    typed = true
    if (e.key === '~' && !chemistry) {
      finishWord()
      afterStar = false
      if (addTilde()) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
      return
    }
    if (e.key === ' ') {
      e.preventDefault()
      e.stopImmediatePropagation()
      onSpace()
      return
    }
    if (chemistry) return
    if (/^[A-Za-z]$/.test(e.key)) {
      if (word) word.text += e.key
      else if (mf.mode === 'math') {
        const start = Math.min(...mf.selection.ranges[0])
        // Doesn't split a word that's being corrected.
        const inWord = start > 0 && /[A-Za-z]$/.test(mf.getValue(start - 1, start, 'latex'))
        word = { text: inWord ? '' : e.key, before: mf.getValue('latex'), selection: structuredClone(mf.selection) }
        if (inWord) word.text = '-'
      }
      afterStar = false
      return
    }
    finishWord()
    afterStar = e.key === '*' && mf.mode === 'math' && mf.position > 0 && /\d$/.test(mf.getValue(mf.position - 1, mf.position, 'latex'))
  }, true)

  return { mf, finish, reset, load, setChemistry, isChemistry: () => chemistry }
}
