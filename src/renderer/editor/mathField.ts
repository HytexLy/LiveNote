import { MathfieldElement } from 'mathlive'
import 'mathlive/fonts.css'
import { isWord, tidyEquation, trimEquation, UNWANTED } from './equationText'

// The fonts come with the app, and typing is silent.
MathfieldElement.fontsDirectory = null
MathfieldElement.soundsDirectory = null

const SPACE = '\\:'

export const valueOf = (mf: MathfieldElement) => mf.getValue('latex-without-placeholders')

/** Set up after the field is on the page, as MathLive needs that. */
export function setUpMathField(mf: MathfieldElement): void {
  mf.menuItems = []
  mf.mathModeSpace = SPACE
  const shortcuts = { ...mf.inlineShortcuts }
  for (const name of UNWANTED) delete shortcuts[name]
  // Otherwise, typing sintheta makes an integral.
  mf.inlineShortcuts = { ...shortcuts, sint: '\\sin t', sintheta: '\\sin\\theta' }
}

/** Makes a field for typing equations, where words, units, spaces and degrees look right. */
export function createMathField({ onChange, onSubmit }: {
  onChange: (latex: string) => void
  onSubmit: (latex: string) => void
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
    return typed && mf.mode !== 'latex' ? tidyEquation(latex) : latex
  }

  const onSpace = () => {
    finishWord()
    finishStar()
    // Space leaves a power or subscript, as well as adding a space.
    const branch = (mf as any)._mathfield?.model?.at(mf.position)?.parentBranch
    if (branch === 'superscript' || branch === 'subscript') mf.executeCommand('moveAfterParent')
    mf.mode = 'math'
    mf.insert(SPACE, { format: 'latex', mode: 'math', selectionMode: 'after', silenceNotifications: true })
    const tidied = tidy()
    if (mf.position === mf.lastOffset && mf.getValue('latex') === valueOf(mf) && tidied !== valueOf(mf)) {
      mf.setValue(tidied, { silenceNotifications: true })
      mf.position = mf.lastOffset
      mf.mode = 'math'
    }
    onChange(valueOf(mf))
  }

  const finish = (): string => {
    finishWord()
    finishStar()
    const latex = trimEquation(tidy())
    typed = false
    if (latex !== valueOf(mf)) mf.setValue(latex, { silenceNotifications: true })
    return latex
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
    mf.setValue(latex, { silenceNotifications: true })
  }

  mf.addEventListener('input', () => onChange(valueOf(mf)))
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
    if (e.key === ' ') {
      e.preventDefault()
      e.stopImmediatePropagation()
      onSpace()
      return
    }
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

  return { mf, finish, reset, load }
}
