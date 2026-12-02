import { useEffect, useRef, useState, type RefObject } from 'react'
import { MathView } from '../MathView'
import { Modal } from '../ui'
import { isChemistry } from './chemistry'
import { createMathField, setUpMathField, underTilde } from './mathField'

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
      [underTilde('a'), underTilde('#@'), 'Tilde under (vector)'],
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

const CHEMISTRY: Key[] = [
  ['\\rightarrow', '\\rightarrow', 'Forms'], ['\\rightleftharpoons', '\\rightleftharpoons', 'Equilibrium'],
  ['\\xrightarrow{\\text{heat}}', '\\xrightarrow{\\text{#?}}', 'Conditions over the arrow'],
  ['\\mathrm{X}^{+}', '#@^{+}', 'Positive ion'], ['\\mathrm{X}^{-}', '#@^{-}', 'Negative ion'], ['\\mathrm{X}^{n+}', '#@^{#?+}', 'Charge'],
  ['\\mathrm{X}_{n}', '#@_{#?}', 'Subscript'], ['\\mathrm{(s)}', '(s)', 'Solid'], ['\\mathrm{(l)}', '(l)', 'Liquid'], ['\\mathrm{(g)}', '(g)', 'Gas'],
  ['\\mathrm{(aq)}', '(aq)', 'In water'], ['\\uparrow', '\\uparrow', 'Gas given off'], ['\\downarrow', '\\downarrow', 'Solid formed'],
  ['\\cdot', '\\cdot', 'Water of crystallisation'], ['\\Delta', '\\Delta', 'Change (delta)']
]

type Field = ReturnType<typeof createMathField>

function MathInput({ latex, chemistry, field, onChange, onSubmit }: {
  latex: string
  chemistry: boolean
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
      onSubmit: () => handlers.current.onSubmit(),
      chemistry
    })
    holder.current!.append(created.mf)
    setUpMathField(created.mf, chemistry)
    created.load(latex)
    created.mf.focus()
    field.current = created
    return () => {
      field.current = null
      created.mf.remove()
    }
  }, [])

  useEffect(() => {
    field.current?.setChemistry(chemistry)
    field.current?.mf.focus()
  }, [chemistry])

  return (
    <>
      <div className="math-field" ref={holder} />
      {!chemistry && (
        <div className="tabs" role="group" aria-label="Symbols">
          {KEYS.map((k, i) => (
            <button key={k.name} type="button" aria-pressed={i === group} onClick={() => setGroup(i)}>{k.name}</button>
          ))}
        </div>
      )}
      <div className="math-keys">
        {(chemistry ? CHEMISTRY : KEYS[group].keys).map(([label, insert, name]) => (
          <button
            key={name} type="button" title={name} aria-label={name}
            onClick={() => {
              if (!field.current) return
              const { mf, reset } = field.current
              reset()
              mf.insert(insert, { format: 'latex', focus: true, selectionMode: 'placeholder' })
              mf.dispatchEvent(new InputEvent('input'))
            }}
          >
            <MathView latex={label} />
          </button>
        ))}
      </div>
      {chemistry
        ? <p className="hint">Numbers after a symbol become subscripts, so type H2SO4. Type <kbd>^</kbd> for a charge, such as Cu^2+, and <kbd>_</kbd> for any subscript. States such as (aq) go in the subscript. Type -&gt; for an arrow and &lt;=&gt; for equilibrium. Space leaves a charge or subscript.</p>
        : <p className="hint">Type <kbd>/</kbd> for a fraction, <kbd>^</kbd> for a power, <kbd>_</kbd> for a subscript, or words such as sqrt, pi and theta. Space leaves a power and adds a space. Words and units are upright, 69* becomes 69°, and a~ puts a tilde under a. The arrow keys move between parts.</p>}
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
  const [chemistry, setChemistry] = useState(isChemistry(initial))
  const field = useRef<Field | null>(null)
  const submit = () => {
    const value = field.current?.finish() ?? latex.trim()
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
          <button type="button" aria-pressed={!chemistry} onClick={() => setChemistry(false)}>Maths</button>
          <button type="button" aria-pressed={chemistry} onClick={() => setChemistry(true)}>Chemistry</button>
        </div>
        <MathInput latex={latex} chemistry={chemistry} field={field} onChange={setLatex} onSubmit={submit} />
        <label className="field">
          LaTeX
          <textarea
            className="code" rows={2} value={latex} spellCheck={false}
            onChange={(e) => {
              const value = e.target.value
              setLatex(value)
              const chem = value.trim() ? isChemistry(value) : chemistry
              setChemistry(chem)
              field.current?.setChemistry(chem)
              field.current?.load(value)
            }}
          />
        </label>
      </form>
    </Modal>
  )
}
