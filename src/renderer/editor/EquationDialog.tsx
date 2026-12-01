import { useEffect, useRef, useState, type RefObject } from 'react'
import { MathView } from '../MathView'
import { Modal } from '../ui'
import { createMathField, setUpMathField, valueOf } from './mathField'

type Key = [label: string, latex: string, name: string]
const KEYS: { name: string; keys: Key[] }[] = [
  {
    name: 'Basics',
    keys: [
      ['\\frac{a}{b}', '\\frac{#@}{#?}', 'Fraction'], ['x^{n}', '#@^{#?}', 'Power'], ['x_{n}', '#@_{#?}', 'Subscript'],
      ['\\sqrt{x}', '\\sqrt{#@}', 'Square root'], ['\\sqrt[n]{x}', '\\sqrt[#?]{#@}', 'Other root'],
      ['(x)', '\\left(#@\\right)', 'Brackets'], ['|x|', '\\left|#@\\right|', 'Absolute value'],
      ['\\times', '\\times', 'Multiply'], ['\\div', '\\div', 'Divide'], ['\\pm', '\\pm', 'Plus or minus'],
      ['\\neq', '\\neq', 'Not equal'], ['\\le', '\\le', 'Less than or equal'], ['\\ge', '\\ge', 'Greater than or equal'],
      ['\\approx', '\\approx', 'Approximately'], ['{}^{\\circ}', '^{\\circ}', 'Degrees']
    ]
  },
  {
    name: 'Calculus',
    keys: [
      ['\\frac{dy}{dx}', '\\frac{d#?}{d#?}', 'Derivative'], ["f'(x)", "f'(#?)", 'Derivative of f'], ['\\int', '\\int #?\\,dx', 'Integral'],
      ['\\int_a^b', '\\int_{#?}^{#?} #?\\,dx', 'Definite integral'], ['\\lim', '\\lim_{#?\\to #?}', 'Limit'],
      ['\\sum', '\\sum_{#?}^{#?}', 'Sum'], ['\\infty', '\\infty', 'Infinity'], ['\\ln', '\\ln', 'Natural log'],
      ['\\log_n', '\\log_{#?}', 'Log'], ['e^x', 'e^{#?}', 'Exponential']
    ]
  },
  {
    name: 'Vectors and matrices',
    keys: [
      ['\\vec{v}', '\\vec{#@}', 'Vector'], ['\\overrightarrow{AB}', '\\overrightarrow{#@}', 'Vector between points'], ['\\hat{n}', '\\hat{#@}', 'Unit vector'],
      ['\\binom{a}{b}', '\\begin{pmatrix}#?\\\\#?\\end{pmatrix}', 'Column vector'],
      ['\\begin{smallmatrix}a&b\\\\c&d\\end{smallmatrix}', '\\begin{bmatrix}#?&#?\\\\#?&#?\\end{bmatrix}', '2 by 2 matrix'],
      ['\\{', '\\begin{cases}#?&#?\\\\#?&#?\\end{cases}', 'Function in parts'], ['\\cdot', '\\cdot', 'Dot product'],
      ['\\bar{x}', '\\bar{#@}', 'Mean or conjugate'], ['\\in', '\\in', 'In a set'], ['\\mathbb{R}', '\\mathbb{R}', 'Real numbers'],
      ['\\cup', '\\cup', 'Union'], ['\\cap', '\\cap', 'Intersection'], ['\\to', '\\to', 'Arrow'], ['\\Rightarrow', '\\Rightarrow', 'Implies']
    ]
  },
  {
    name: 'Greek letters',
    keys: ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'theta', 'lambda', 'mu', 'nu', 'pi', 'rho', 'sigma', 'tau', 'phi', 'omega', 'Delta', 'Sigma', 'Phi', 'Omega']
      .map((name): Key => [`\\${name}`, `\\${name}`, name])
  }
]

const CHEMISTRY: [label: string, text: string, name: string][] = [
  ['→', ' -> ', 'Forms'], ['⇌', ' <=> ', 'Equilibrium'], ['⁺', '^+', 'Positive ion'], ['⁻', '^-', 'Negative ion'],
  ['²⁺', '^2+', 'Charge of 2+'], ['(s)', '(s)', 'Solid'], ['(l)', '(l)', 'Liquid'], ['(g)', '(g)', 'Gas'], ['(aq)', '(aq)', 'In water'],
  ['↑', ' ^', 'Gas given off'], ['↓', ' v', 'Solid formed']
]

/** Returns what's inside \ce{…}, if that's the whole equation. */
export function chemistryIn(latex: string): string | null {
  const inner = latex.trim().match(/^\\ce\{([\s\S]*)\}$/)?.[1]
  if (inner === undefined) return null
  let depth = 0
  for (const char of inner) {
    if (char === '{') depth++
    if (char === '}' && --depth < 0) return null
  }
  return depth === 0 ? inner : null
}

type Field = ReturnType<typeof createMathField>

function MathInput({ latex, field, onChange, onSubmit }: {
  latex: string
  field: RefObject<Field | null>
  onChange: (latex: string) => void
  onSubmit: () => void
}) {
  const holder = useRef<HTMLDivElement>(null)
  const handlers = useRef({ onChange, onSubmit })
  handlers.current = { onChange, onSubmit }
  const [group, setGroup] = useState(0)

  useEffect(() => {
    const created = createMathField({
      onChange: (value) => handlers.current.onChange(value),
      onSubmit: () => handlers.current.onSubmit()
    })
    holder.current!.append(created.mf)
    setUpMathField(created.mf)
    created.load(latex)
    created.mf.focus()
    field.current = created
    return () => {
      field.current = null
      created.mf.remove()
    }
  }, [])

  return (
    <>
      <div className="math-field" ref={holder} />
      <div className="tabs" role="group" aria-label="Symbols">
        {KEYS.map((k, i) => (
          <button key={k.name} type="button" aria-pressed={i === group} onClick={() => setGroup(i)}>{k.name}</button>
        ))}
      </div>
      <div className="math-keys">
        {KEYS[group].keys.map(([label, insert, name]) => (
          <button
            key={name} type="button" title={name} aria-label={name}
            onClick={() => {
              if (!field.current) return
              const { mf, reset } = field.current
              reset()
              mf.insert(insert, { format: 'latex', focus: true, selectionMode: 'placeholder' })
              onChange(valueOf(mf))
            }}
          >
            <MathView latex={label} />
          </button>
        ))}
      </div>
      <p className="hint">Type <kbd>/</kbd> for a fraction, <kbd>^</kbd> for a power, <kbd>_</kbd> for a subscript, or words such as sqrt, pi and theta. Space leaves a power and adds a space. Words and units are upright, and 69* becomes 69°. The arrow keys move between parts.</p>
    </>
  )
}

function ChemistryInput({ text, onChange }: { text: string; onChange: (text: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])
  const insert = (value: string) => {
    const el = input.current!
    el.focus()
    el.setRangeText(value, el.selectionStart ?? text.length, el.selectionEnd ?? text.length, 'end')
    onChange(el.value)
  }
  return (
    <>
      <div className="chem-preview"><MathView latex={`\\ce{${text}}`} block /></div>
      <label className="field">
        Chemical equation
        <input ref={input} value={text} placeholder="2H2 + O2 -> 2H2O" spellCheck={false} onChange={(e) => onChange(e.target.value)} />
      </label>
      <div className="math-keys">
        {CHEMISTRY.map(([label, value, name]) => (
          <button key={name} type="button" title={name} aria-label={name} onClick={() => insert(value)}>{label}</button>
        ))}
      </div>
      <p className="hint">Numbers are placed for you, so type H2SO4 or Cu^2+. Put conditions above the arrow with -&gt;[heat].</p>
    </>
  )
}

export function EquationDialog({ latex: initial, block, isNew, close }: {
  latex: string
  block: boolean
  isNew: boolean
  close: (value?: { latex: string; block: boolean }) => void
}) {
  const [latex, setLatex] = useState(initial)
  const [ownLine, setOwnLine] = useState(block)
  const [mode, setMode] = useState<'maths' | 'chemistry'>(chemistryIn(initial) !== null ? 'chemistry' : 'maths')
  const chemistry = chemistryIn(latex)
  const field = useRef<Field | null>(null)
  const submit = () => {
    const value = (mode === 'maths' ? field.current?.finish() : undefined) ?? latex.trim()
    if (value) close({ latex: value, block: ownLine })
  }
  return (
    <Modal
      title={isNew ? 'Insert equation' : 'Edit equation'} onClose={() => close()}
      footer={
        <>
          {isNew && (
            <label className="check">
              <input type="checkbox" checked={ownLine} onChange={(e) => setOwnLine(e.target.checked)} />
              Put it on its own line
            </label>
          )}
          <span className="spacer" />
          <button type="button" onClick={() => close()}>Cancel</button>
          <button type="submit" form="equation" className="primary" disabled={!latex.trim()}>{isNew ? 'Insert' : 'Save'}</button>
        </>
      }
    >
      <form id="equation" className="stack" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <div className="segmented" role="group" aria-label="Equation type">
          <button type="button" aria-pressed={mode === 'maths'} onClick={() => setMode('maths')}>Maths</button>
          <button
            type="button" aria-pressed={mode === 'chemistry'} disabled={Boolean(latex.trim()) && chemistry === null}
            title={latex.trim() && chemistry === null ? 'Clear the equation to use chemistry' : undefined}
            onClick={() => setMode('chemistry')}
          >
            Chemistry
          </button>
        </div>
        {mode === 'maths'
          ? <MathInput latex={latex} field={field} onChange={setLatex} onSubmit={submit} />
          : <ChemistryInput text={chemistry ?? ''} onChange={(text) => setLatex(text.trim() ? `\\ce{${text}}` : '')} />}
        <label className="field">
          LaTeX
          <textarea
            className="code" rows={2} value={latex} spellCheck={false}
            onChange={(e) => {
              setLatex(e.target.value)
              field.current?.load(e.target.value)
              if (mode === 'chemistry' && chemistryIn(e.target.value) === null) setMode('maths')
            }}
          />
        </label>
      </form>
    </Modal>
  )
}
