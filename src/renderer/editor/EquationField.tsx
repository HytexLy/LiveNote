import type { MathfieldElement } from 'mathlive'
import { SquarePen } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { IconButton } from '../ui'
import { isChemistry } from './chemistry'
import { trimEquation } from './equationText'
import { createMathField, setUpMathField } from './mathField'

/** Where the cursor goes after editing. It stays where it is if the user clicked somewhere else. */
export type After = 'before' | 'after' | null

/** Edits an equation where it is in the note. */
export function EquationField({ latex, current, onChange, onDone, onFullEditor }: {
  latex: string
  /** Gets what's in the note now, as latex can be older while typing quickly. */
  current: () => string | undefined
  /** Called while typing. It's never empty. */
  onChange: (latex: string) => void
  onDone: (latex: string, after: After) => void
  onFullEditor: (latex: string) => void
}) {
  const wrapper = useRef<HTMLSpanElement>(null)
  const holder = useRef<HTMLSpanElement>(null)
  const field = useRef<ReturnType<typeof createMathField> | null>(null)
  const original = useRef(latex)
  const saved = useRef(latex)
  const isDone = useRef(false)
  const handlers = useRef({ onChange, onDone })
  handlers.current = { onChange, onDone }

  useEffect(() => {
    const finish = (value: string, after: After) => {
      if (isDone.current) return
      isDone.current = true
      handlers.current.onDone(value, after)
    }
    const created = createMathField({
      onChange: (value) => {
        const trimmed = trimEquation(value)
        if (!trimmed || isDone.current) return
        saved.current = trimmed
        handlers.current.onChange(trimmed)
      },
      onSubmit: (value) => finish(value, 'after'),
      chemistry: isChemistry(original.current)
    })
    const { mf } = created
    field.current = created
    mf.addEventListener('move-out', (e) => {
      const { direction } = (e as CustomEvent<{ direction: string }>).detail
      e.preventDefault()
      finish(created.finish(), direction === 'backward' || direction === 'upward' ? 'before' : 'after')
    })
    mf.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || mf.mode === 'latex') return
      e.preventDefault()
      e.stopPropagation()
      finish(original.current, 'after')
    }, true)
    // The note would otherwise select or copy the whole equation.
    const stop = (e: Event) => e.stopPropagation()
    const own = holder.current!
    for (const type of ['mousedown', 'copy', 'cut', 'paste', 'drop']) own.addEventListener(type, stop)
    const onFocusOut = (e: FocusEvent) => {
      // Switching to another app isn't leaving the equation.
      if (!document.hasFocus() || wrapper.current?.contains(e.relatedTarget as Node | null)) return
      finish(created.finish(), null)
    }
    const outer = wrapper.current!
    outer.addEventListener('focusout', onFocusOut)
    own.append(mf)
    setUpMathField(mf, created.isChemistry())
    created.load(original.current)
    mf.focus()
    mf.executeCommand('moveToMathfieldEnd')
    return () => {
      isDone.current = true
      outer.removeEventListener('focusout', onFocusOut)
      ;(mf as MathfieldElement).remove()
    }
  }, [])

  // Shows changes made outside the field, such as with Undo.
  useEffect(() => {
    const value = current()
    if (value === undefined || value === saved.current) return
    saved.current = value
    field.current?.load(value)
  }, [latex])

  return (
    <span className="equation-field math-field" ref={wrapper} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <span ref={holder} />
      <span onMouseDown={(e) => e.preventDefault()}>
        <IconButton
          label="Open full equation editor"
          onClick={() => {
            const value = field.current?.finish() || original.current
            isDone.current = true
            onFullEditor(value)
          }}
        >
          <SquarePen size={15} />
        </IconButton>
      </span>
    </span>
  )
}
