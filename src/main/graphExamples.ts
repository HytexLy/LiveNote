/**
 * Common graphs, worked out by the app. Small models often get these shapes and numbers wrong,
 * so they only find the values in the student's request. They're also examples for other models.
 */
import { compile } from '../shared/expression'
import { drawVectors } from './vectorRequests'

type Graph = Record<string, unknown>
export interface Stage { seconds: number; endVelocity: number }
/** Only has the values that the student gave. */
export interface GraphValues {
  numbers: Record<string, number>
  units: Record<string, string>
  stages: Stage[]
}
export interface DrawnGraph { graph: Graph; explanation: string }

export interface GraphExample {
  match: RegExp
  /** Requests that match, but that this can only be an example for. */
  unless?: RegExp
  /** How the values depend on each other, so the graph can be changed correctly. */
  rule: string
  /** The numbers to look for, with a description of each one. */
  numbers?: Record<string, string>
  units?: Record<string, string>
  stages?: boolean
  /** Uses typical values for any that aren't given. Throws an error for students if the values aren't possible. */
  draw(values: GraphValues, request: string): DrawnGraph
}

/** Means that the AI needs to make the graph instead. */
export class NotReadyMade extends Error {}

export const NO_VALUES: GraphValues = { numbers: {}, units: {}, stages: [] }

const line = (x1: number, y1: number, x2: number, y2: number, more: Graph = {}) => ({ x1, y1, x2, y2, ...more })
const guide = (x1: number, y1: number, x2: number, y2: number, label?: string) =>
  line(x1, y1, x2, y2, { dashed: true, ...(label ? { label } : {}) })
const round = (n: number, digits = 4) => Number(n.toPrecision(digits))
const show = (n: number, digits = 4) => String(round(n, digits)).replace('-', '−')
const positive = (values: Record<string, number | undefined>) => {
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined && !(value > 0)) throw new Error(`The ${name} must be more than 0.`)
  }
}

// Reaction pathways

const PATHWAY_RULE =
  'E_{a} is the peak minus the reactants. ΔH is the products minus the reactants, so it’s negative for exothermic reactions, where the products are lower, and positive for endothermic reactions, where they’re higher. A catalyst lowers the peak but doesn’t change the reactants, products or ΔH. When a level changes, move every line and label that uses it.'
const PATHWAY_NUMBERS = {
  activationEnergy: 'activation energy (Ea) without a catalyst',
  enthalpyChange: 'enthalpy change (ΔH)',
  reactants: 'energy level of the reactants',
  products: 'energy level of the products',
  peak: 'energy level of the peak or transition state'
}

/** Other graphs about these reactions, and reactions where it isn't clear which way the energy goes. */
const NOT_A_PATHWAY = new RegExp([
  '\\b(temperature|time|rates?|equilibrium|concentration|yield|two|multi|steps?|stages?|intermediates?|reverse|SN[12]|levels?|ionisation|ionization)\\b',
  '^(?=.*exothermic)(?=.*endothermic)',
  '^(?!.*(exo|endo)thermic).*(\\b(of|for)\\b(?! (an? )?(typical |general |chemical |catalysed )*reaction\\b)|absorb|photosynth|decompos|respirat)'
].join('|'), 'i')

function pathway(always: 'exothermic' | 'endothermic' | null, hasCatalyst: boolean): Pick<GraphExample, 'rule' | 'unless' | 'numbers' | 'draw'> {
  return {
    unless: NOT_A_PATHWAY,
    rule: PATHWAY_RULE,
    numbers: hasCatalyst ? { ...PATHWAY_NUMBERS, catalysedEnergy: 'activation energy with the catalyst' } : PATHWAY_NUMBERS,
    draw({ numbers: n }, request) {
      positive({ 'activation energy': n.activationEnergy, 'activation energy with a catalyst': n.catalysedEnergy })
      const isExothermic = always ? always === 'exothermic'
        : n.reactants !== undefined && n.products !== undefined ? n.products < n.reactants
          // Small models sometimes leave out the minus sign.
          : n.enthalpyChange === undefined || n.enthalpyChange < 0 || new RegExp(`[-−–]\\s*${Math.abs(n.enthalpyChange)}\\b`).test(request)
      const kind = isExothermic ? 'exothermic' : 'endothermic'
      let change = n.enthalpyChange === undefined ? undefined : Math.abs(n.enthalpyChange) * (isExothermic ? -1 : 1)
      if (n.reactants !== undefined && n.products !== undefined) {
        if (change !== undefined && Math.abs(n.products - n.reactants - change) > 1e-6) {
          throw new Error('Those values don’t match. ΔH must be the energy of the products minus the energy of the reactants.')
        }
        change = n.products - n.reactants
      }
      change ??= isExothermic ? -40 : 40
      if (change === 0 || change < 0 !== isExothermic) {
        throw new Error(`Those values don’t match an ${kind} reaction, as its products must have ${isExothermic ? 'less' : 'more'} energy than its reactants.`)
      }
      const start = n.reactants ?? (n.products === undefined ? (isExothermic ? 20 - change : 20) : n.products - change)
      const end = start + change
      if (n.activationEnergy !== undefined && n.peak !== undefined && Math.abs(n.peak - start - n.activationEnergy) > 1e-6 && n.reactants !== undefined) {
        throw new Error('Those values don’t match. The activation energy must be the peak minus the energy of the reactants.')
      }
      const energy = n.activationEnergy ?? (n.peak === undefined ? Math.max(0, change) + 50 : n.peak - start)
      const peak = start + energy
      const highest = Math.max(start, end)
      if (peak <= highest) throw new Error('Those values aren’t possible, as the peak must be higher than both the reactants and the products.')
      const lowered = n.catalysedEnergy ?? round(highest + (peak - highest) / 2 - start)
      if (hasCatalyst && (lowered >= energy || start + lowered <= highest)) {
        throw new Error('Those values aren’t possible. A catalyst must lower the peak, but it must still be higher than the reactants and products.')
      }
      const path = (top: number) => [[0, start], [2, start], [5, top], [8, end], [10, end]].map(([x, y]) => [x, round(y, 8)])
      const gap = (peak - Math.min(start, end)) * 0.08
      const label = `ΔH = ${change < 0 ? '−' : '+'}${show(Math.abs(change))}`
      return {
        graph: {
          title: `${isExothermic ? 'Exothermic' : 'Endothermic'} reaction${hasCatalyst ? ' with and without a catalyst' : ''}`,
          xLabel: 'Reaction progress', yLabel: 'Enthalpy (kJ mol^{-1})', xNumbers: false, example: true,
          curves: hasCatalyst
            ? [
                { points: path(peak), smooth: true, label: 'Without a catalyst' },
                { points: path(start + lowered), smooth: true, label: 'With a catalyst', dashed: true }
              ]
            : [{ points: path(peak), smooth: true }],
          lines: [
            guide(2, start, 9, start),
            ...(hasCatalyst
              ? [
                  guide(3, peak, 5, peak),
                  line(3, start, 3, peak, { arrow: 'both', label: `E_{a} = ${show(energy)}` }),
                  line(5, start, 5, start + lowered, { arrow: 'both', label: `E_{a} = ${show(lowered)}` })
                ]
              : [line(5, start, 5, peak, { arrow: 'both', label: `E_{a} = ${show(energy)}` })]),
            line(9, start, 9, end, { arrow: 'end', label })
          ],
          texts: [
            { x: 1, y: start + (isExothermic ? gap : -gap), text: 'Reactants' },
            { x: 9, y: end + (isExothermic ? -gap : gap), text: 'Products' }
          ]
        },
        explanation: `The products have ${isExothermic ? 'less' : 'more'} energy than the reactants, so energy is ${isExothermic ? 'released' : 'absorbed'} and ΔH is ${isExothermic ? 'negative' : 'positive'}.` +
          (hasCatalyst ? ' The catalyst gives a pathway with a lower activation energy, but doesn’t change ΔH.' : ' The activation energy is the difference between the reactants and the peak.')
      }
    }
  }
}

// Titrations

const TITRATION_RULE =
  'The volume at the equivalence point is (moles in the flask × mole ratio) ÷ the concentration being added. Its pH is 7 for a strong acid and strong base, above 7 for a weak acid and strong base, and below 7 for a weak base and strong acid. At half of that volume, the pH is about the pK_{a} of the weak acid, or of the weak base’s conjugate acid. If the volume changes, scale every x value together, including the guide lines.'
/** These need more than one step, or two weak solutions. */
const COMPLEX_TITRATION =
  /H_?\{?[23₂₃]\}?(SO|C|PO|S\b)|sul(f|ph)uric|oxalic|carbonic|phosphoric|citric|carbonate|CO_?3|CO₃|diprotic|polyprotic|Ba\(OH\)|Ca\(OH\)|barium|calcium|magnesium|weak.*weak|back titration|conduct|temperature|derivative|\bHF\b|HCO|methanoic|formic|benzoic|lactic|hypochlorous|propanoic|butanoic|amine|pyridine|(hydroxide|NaOH|strong base).*\b(with|by|using)\b.*(weak|ethanoic|acetic)|(acid|HCl)\b.*\b(with|by|using)\b.*(weak base|ammonia|NH_?3)/i

/** The pH when a base is added to an acid, at 25 °C. Both react in a 1 : 1 ratio. */
export function titrationPH(acid: number, acidVolume: number, base: number, baseVolume: number, pKa: number | null): number {
  const total = acidVolume + baseVolume
  const salt = (base * baseVolume) / total
  const acidTotal = (acid * acidVolume) / total
  let [low, high] = [-2, 16]
  for (let i = 0; i < 60; i++) {
    const pH = (low + high) / 2
    const h = 10 ** -pH
    const ions = pKa === null ? acidTotal : acidTotal / (1 + h / 10 ** -pKa)
    if (h + salt - 1e-14 / h - ions > 0) low = pH
    else high = pH
  }
  return (low + high) / 2
}

function titration(adding: 'acid' | 'base', weak: boolean): Pick<GraphExample, 'rule' | 'unless' | 'numbers' | 'draw'> {
  const flask = adding === 'base' ? 'acid' : 'base'
  return {
    rule: TITRATION_RULE,
    unless: COMPLEX_TITRATION,
    numbers: {
      flaskVolume: `volume of the ${flask} in the flask, in mL`,
      flaskConcentration: `concentration of the ${flask}, in mol/L`,
      addedConcentration: `concentration of the ${adding}, in mol/L`,
      ...(weak ? { pKa: `pKa of the ${adding === 'base' ? 'weak acid' : 'weak base’s conjugate acid'}` } : {})
    },
    draw({ numbers: n }) {
      const { flaskVolume = 25, flaskConcentration = 0.1, addedConcentration = 0.1 } = n
      const pKa = n.pKa ?? (adding === 'base' ? 4.76 : 9.25)
      positive({ volume: flaskVolume, concentration: Math.min(flaskConcentration, addedConcentration), 'pKₐ': pKa })
      const needed = (flaskVolume * flaskConcentration) / addedConcentration
      // Adding acid to a base is the same with pOH.
      const pK = weak ? (adding === 'base' ? pKa : 14 - pKa) : null
      const pH = (volume: number) => {
        const result = titrationPH(flaskConcentration, flaskVolume, addedConcentration, volume, pK)
        return Number((adding === 'base' ? result : 14 - result).toFixed(2))
      }
      const before = [0, 0.04, 0.1, 0.2, 0.35, 0.5, 0.65, 0.8, 0.9, 0.95, 0.98, 0.99, 0.996, 0.999]
      const volumes = [...before, 1, ...before.map((part) => 2 - part).reverse()].map((part) => round(part * needed, 6))
      const middle = pH(needed)
      const name = { acid: weak && flask === 'acid' ? 'weak acid' : 'strong acid', base: weak && flask === 'base' ? 'weak base' : 'strong base' }
      const isGiven = [n.flaskVolume, n.flaskConcentration, n.addedConcentration, ...(weak ? [n.pKa] : [])].every((v) => v !== undefined)
      return {
        graph: {
          title: `Titration of a ${name[flask]} with a ${name[adding]}`,
          xLabel: `Volume of ${adding} added (mL)`, yLabel: 'pH',
          xMin: 0, xMax: round(2 * needed), yMin: 0, yMax: 14, example: !isGiven,
          curves: [{ points: volumes.map((v) => [v, pH(v)]), smooth: true }],
          lines: [guide(round(needed), 0, round(needed), middle), guide(0, middle, round(needed), middle)],
          points: [
            { x: round(needed), y: middle, label: `Equivalence point (pH ${middle})` },
            ...(weak ? [{ x: round(needed / 2), y: pH(needed / 2), label: 'Half-equivalence point' }] : [])
          ]
        },
        explanation: `The equivalence point is at ${show(needed)} mL, where the pH is ${middle}.` +
          (weak ? ` At the half-equivalence point, the pH is about ${adding === 'base' ? 'the weak acid’s pKₐ' : 'the pKₐ of the weak base’s conjugate acid'} (${show(pKa)}).` : '') +
          (n.flaskVolume === undefined || n.flaskConcentration === undefined || n.addedConcentration === undefined
            ? ` This uses ${show(flaskVolume)} mL of ${show(flaskConcentration)} mol L⁻¹ ${flask} and ${show(addedConcentration)} mol L⁻¹ ${adding}, which react in a 1 : 1 ratio.` : '')
      }
    }
  }
}

// Other graphs

/** The share of molecules at each energy. The total area is always 1. */
const molecules = (temperature: number) => `2*sqrt(x/pi)*${temperature}^(-1.5)*exp(-x/${temperature})`

/** Known half-lives. */
const ISOTOPES: [RegExp, string, number, string][] = [
  [/carbon[-\s]?14|\bC[-\s]?14\b/i, 'carbon-14', 5730, 'years'],
  [/iodine[-\s]?131|\bI[-\s]?131\b/i, 'iodine-131', 8.02, 'days'],
  [/cobalt[-\s]?60|\bCo[-\s]?60\b/i, 'cobalt-60', 5.27, 'years'],
  [/caesium[-\s]?137|cesium[-\s]?137|\bCs[-\s]?137\b/i, 'caesium-137', 30.1, 'years'],
  [/technetium[-\s]?99m?|\bTc[-\s]?99m?\b/i, 'technetium-99m', 6.01, 'hours'],
  [/fluorine[-\s]?18|\bF[-\s]?18\b/i, 'fluorine-18', 110, 'minutes']
]

/** The share of a normal distribution below z, accurate to about 7 decimal places. */
export function normalBelow(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z))
  const tail = (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)) *
    t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  return z > 0 ? 1 - tail : tail
}

const changeOfState = (isHeating: boolean): Pick<GraphExample, 'unless' | 'rule' | 'numbers' | 'draw'> => ({
  unless: /curve (of|for) (?!(a |an )?(pure )?(water|ice|steam|substance))/i,
  rule: 'Temperature stays flat while a substance changes state.',
  numbers: { melting: 'melting or freezing point, in °C', boiling: 'boiling point, in °C' },
  draw({ numbers: n }) {
    const { melting = 0, boiling = 100 } = n
    if (melting >= boiling) throw new Error('The boiling point must be higher than the melting point.')
    const gap = round((boiling - melting) * 0.2)
    const isWater = melting === 0 && boiling === 100
    const heating = [[0, melting - gap], [2, melting], [7, melting], [13, boiling], [26, boiling], [28, boiling + gap]]
    const points = isHeating ? heating : heating.map(([x, y]) => [28 - x, y]).reverse()
    const above = (boiling - melting) * 0.08
    return {
      graph: {
        title: `${isHeating ? 'Heating' : 'Cooling'} curve${isWater ? ' of water' : ''}`,
        xLabel: 'Time (min)', yLabel: 'Temperature (°C)', example: true,
        curves: [{ points, smooth: false }],
        texts: [
          { x: isHeating ? 4.5 : 23.5, y: melting + above, text: isHeating ? 'Melting' : 'Freezing' },
          { x: isHeating ? 19.5 : 8.5, y: boiling + above, text: isHeating ? 'Boiling' : 'Condensing' }
        ]
      },
      explanation: `The temperature stays at ${show(isHeating ? melting : boiling)} °C and then ${show(isHeating ? boiling : melting)} °C during the changes of state, because energy is ${isHeating ? 'being used to overcome' : 'released as particles form'} the forces between particles.`
    }
  }
})

/** Which line moves, and which way. Returns null if it isn't exactly one clear shift. */
function shiftOf(request: string): { line: 'demand' | 'supply'; isRight: boolean } | null {
  const shifts = [...request.matchAll(
    /\b(increas|decreas|ris|fall|higher|lower|rightwards?|leftwards?|right|left)\w*\b(?: shift)?(?: (?:in|of|for))?(?: the)? (demand|supply)\b|\b(demand|supply)(?: curve)? (?:(?:shifts?|shifting|moves?|moving|to|the) )*(increas|decreas|ris|fall|right|left)/gi
  )]
  if (shifts.length !== 1) return null
  const [, before, line, otherLine, after] = shifts[0]
  return { line: (line ?? otherLine).toLowerCase() as 'demand' | 'supply', isRight: /increas|ris|higher|right/i.test(before ?? after) }
}

/** Only an example for the AI, as drawVectors makes these from requests it understands. */
const vectorExample = (match: RegExp, rule: string, request: string): GraphExample =>
  ({ match, unless: /^/, rule, draw: () => drawVectors(request)! })

/** More specific graphs come first, as only the first match is used. */
export const GRAPH_EXAMPLES: GraphExample[] = [
  vectorExample(
    /(?=.*(projectile|trajector|launch|thrown|kicked|cannon|\bball\b))(?=.*\b(vectors?|arrows)\b)/i,
    'The horizontal velocity never changes. The vertical velocity is 0 at the top and changes by −g each second. Each vector starts on the path where it applies, and “scale” is how many metres are drawn for each 1 m s⁻¹.',
    'projectile path with velocity vectors'
  ),
  vectorExample(
    /\bchange in (velocity|momentum)\b|\bvector subtraction\b|\bsubtract\w*\b.*\bvectors?\b/i,
    'A change is the final vector minus the initial vector, so add the reversed initial vector to the final one.',
    'change in velocity vectors'
  ),
  vectorExample(
    /\b(velocity|vector|force)\b.*\b(triangle|components?)\b|\bcomponents?\b.*\b(velocity|vector|force)\b/i,
    'The horizontal part is size × cos(angle) and the vertical part is size × sin(angle). Join the parts, and let the app work out the resultant.',
    'velocity vector triangle'
  ),
  vectorExample(
    /\bvectors?\b|\b(tip|head)[- ]to[- ]tail\b/i,
    'Give each vector’s size and angle, and let the app join them and work out the resultant.',
    'add two force vectors'
  ),
  {
    match: /(?=.*(maxwell|boltzmann|molecular energ|energy distribution))(?=.*catalys)/i,
    rule: 'A catalyst doesn’t change the curve. It only moves the activation energy to the left, so more molecules have enough energy. Activation energy is a vertical line at one energy, because energy is on the x axis.',
    draw: () => ({
      graph: {
        title: 'Maxwell–Boltzmann distribution with a catalyst', xLabel: 'Kinetic energy', yLabel: 'Number of molecules',
        xMin: 0, xMax: 6, yMin: 0, yMax: 0.6, xNumbers: false, yNumbers: false, example: true,
        functions: [{ expr: molecules(1) }],
        areas: [{ from: 2, to: 6, top: 'function 1', bottom: '0' }],
        lines: [guide(2, 0, 2, 0.45, 'E_{a} with a catalyst'), guide(3.5, 0, 3.5, 0.3, 'E_{a} without a catalyst')]
      },
      explanation: 'The catalyst lowers the activation energy without changing the curve. The shaded area shows that more molecules now have enough energy to react.'
    })
  },
  {
    match: /maxwell|boltzmann|molecular energ|energy distribution/i,
    unless: /different gases|molar mass|speed/i,
    rule: 'Every curve starts at 0. At a higher temperature, the peak is lower and further right, more molecules have high energies, and the total area stays the same. Activation energy is one vertical line at the same energy for every temperature, because energy is on the x axis. The shaded areas show the molecules with at least that energy.',
    numbers: { temperature1: 'first temperature', temperature2: 'second temperature' },
    draw({ numbers: n }, request) {
      const isCelsius = /°\s*C|celsius|degrees C\b/i.test(request)
      const given = [n.temperature1, n.temperature2].filter((t) => t !== undefined).sort((a, b) => a - b)
      const kelvin = given.map((t) => (isCelsius ? t + 273.15 : t))
      positive({ temperature: kelvin[0] })
      const ratio = kelvin.length === 2 ? kelvin[1] / kelvin[0] : 2
      if (ratio > 4) throw new Error('Those temperatures are too far apart to compare clearly on one graph.')
      const isPair = given.length !== 1 || /temperatures|higher|lower|hotter|colder/i.test(request)
      const names = given.length === 2 ? given.map((t) => `${show(t)} ${isCelsius ? '°C' : 'K'}`) : ['Low temperature', 'High temperature']
      const xMax = Math.max(8, Math.ceil(ratio * 4))
      const first = { expr: molecules(1), ...(isPair ? { label: names[0] } : {}) }
      const high = round(ratio, 6)
      return {
        graph: {
          title: 'Maxwell–Boltzmann distribution', xLabel: 'Kinetic energy', yLabel: 'Number of molecules',
          xMin: 0, xMax, yMin: 0, yMax: 0.6, xNumbers: false, yNumbers: false, example: true,
          functions: isPair ? [first, { expr: molecules(high), label: names[1] }] : [first],
          areas: (isPair ? [1, 2] : [1]).map((i) => ({ from: 4, to: xMax, top: `function ${i}`, bottom: '0' })),
          lines: [guide(4, 0, 4, 0.4, 'E_{a}')]
        },
        explanation: 'The shaded areas show the molecules with at least the activation energy.' +
          (isPair ? ' At the higher temperature, the peak is lower and further right, so more molecules have enough energy to react. The total area stays the same.' : '')
      }
    }
  },
  {
    match: /(?=.*(two|2|multi)[-\s]?(step|stage))(?=.*(exothermic|pathway|profile))/i,
    unless: /endothermic|catalys|rate|time|\d{2}|slow|fast|first|second|determining/i,
    rule: 'Each step has its own peak. The intermediate is the dip between the peaks. Each step’s E_{a} goes from the level before it to its peak, and ΔH is the final products minus the first reactants.',
    draw: () => ({
      graph: {
        title: 'Two-step exothermic reaction', xLabel: 'Reaction progress', yLabel: 'Enthalpy (kJ mol^{-1})', xNumbers: false, example: true,
        curves: [{ points: [[0, 60], [1.5, 60], [3.5, 120], [5.5, 80], [7.5, 105], [10, 20], [12, 20]], smooth: true }],
        lines: [
          guide(1.5, 60, 11, 60), guide(5.5, 80, 7.5, 80),
          line(3.5, 60, 3.5, 120, { arrow: 'both', label: 'E_{a1} = 60' }),
          line(7.5, 80, 7.5, 105, { arrow: 'both', label: 'E_{a2} = 25' }),
          line(11, 60, 11, 20, { arrow: 'end', label: 'ΔH = −40' })
        ],
        texts: [{ x: 0.9, y: 68, text: 'Reactants' }, { x: 5.5, y: 71, text: 'Intermediate' }, { x: 11, y: 12, text: 'Products' }]
      },
      explanation: 'Each step has its own peak and activation energy, with an intermediate between them. The first step has the higher activation energy here, so it’s slower. The products have less energy than the reactants, so ΔH is negative.'
    })
  },
  { match: /(?=.*photosynth)(?=.*(pathway|profile|energy (change|level|diagram)|enthalpy))/i, ...pathway('endothermic', false), unless: /light intensity|rate|z[- ]scheme|electron|catalys|enzyme|temperature/i },
  { match: /(?=.*endothermic)(?=.*catalys)/i, ...pathway('endothermic', true) },
  { match: /endothermic/i, ...pathway('endothermic', false) },
  { match: /(?=.*exothermic)(?=.*catalys)/i, ...pathway('exothermic', true) },
  { match: /exothermic/i, ...pathway('exothermic', false) },
  { match: /(?=.*(pathway|profile|energy|enthalpy))(?=.*catalys)/i, ...pathway(null, true) },
  { match: /reaction (pathway|profile|coordinate)|(energy|enthalpy) (profile|diagram)/i, ...pathway(null, false) },
  { match: /(?=.*(titrat|pH curve))(?=.*(weak base|ammonia|\bNH_?3\b))/i, ...titration('acid', true) },
  { match: /(?=.*(titrat|pH curve))(?=.*(weak|ethanoic|acetic|CH_?3COOH))/i, ...titration('base', true) },
  { match: /(?=.*(titrat|pH curve))(?=.*(base|NaOH|hydroxide) (with|by|using) )/i, ...titration('acid', false) },
  { match: /titrat|pH curve/i, ...titration('base', false) },
  {
    match: /(?=.*concentration)(?=.*equilibrium)/i,
    unless: /^(?!.*(N_?2|N₂|haber|ammonia))|\b(add|added|disturb|le ch[aâ]telier|increas|decreas|chang|shift|remov)/i,
    rule: 'The changes in concentration follow the mole ratio, which is 1 : 3 : 2 here. Reactants fall and products rise, then every line becomes flat at the same time. The concentrations don’t have to be equal.',
    numbers: {
      nitrogen: 'starting concentration of N2', hydrogen: 'starting concentration of H2', ammonia: 'concentration of NH3 at equilibrium'
    },
    draw({ numbers: n }) {
      const { nitrogen = 1, hydrogen = 3 } = n
      positive({ 'starting concentration': Math.min(nitrogen, hydrogen), 'concentration of NH₃': n.ammonia })
      const most = Math.min(nitrogen, hydrogen / 3)
      const used = n.ammonia === undefined ? most * 0.4 : n.ammonia / 2
      if (used >= most) throw new Error('That isn’t possible, as there isn’t enough N₂ and H₂ to make that much NH₃.')
      const falls = (from: number, change: number) => `${round(from - change)} + ${round(change)}*exp(-x/1.5)`
      const top = Math.max(nitrogen, hydrogen, used * 2)
      return {
        graph: {
          title: 'N₂ + 3H₂ ⇌ 2NH₃ reaching equilibrium', xLabel: 'Time (min)', yLabel: 'Concentration (mol L^{-1})',
          xMin: 0, xMax: 12, yMin: 0, yMax: round(top * 1.2), example: true,
          functions: [
            { expr: falls(nitrogen, used), label: 'N₂' },
            { expr: falls(hydrogen, used * 3), label: 'H₂' },
            { expr: `${round(used * 2)}*(1 - exp(-x/1.5))`, label: 'NH₃' }
          ],
          lines: [guide(8, 0, 8, round(top * 1.08), 'Equilibrium reached')]
        },
        explanation: 'The concentrations of N₂, H₂ and NH₃ change in the ratio 1 : 3 : 2. They stay constant once equilibrium is reached, as the forward and reverse rates are equal.'
      }
    }
  },
  {
    match: /volume of gas|gas (produced|volume)|(rate of reaction|reaction rate|surface area).*time/i,
    unless: /concentration|rate (against|vs\.?|versus|over) time|excess|limiting|twice|double|half/i,
    rule: 'A faster reaction is steeper at the start and becomes flat sooner. If the reactants that run out have the same amounts, every line ends at the same height.',
    numbers: { volume: 'final volume of gas, in mL' },
    draw({ numbers: { volume = 60 } }, request) {
      positive({ volume })
      const names = /catalys/i.test(request) ? ['With a catalyst', 'Without a catalyst']
        : /surface|powder|chips/i.test(request) ? ['Larger surface area', 'Smaller surface area']
          : /temperature|hot|cold/i.test(request) ? ['Higher temperature', 'Lower temperature'] : ['Faster reaction', 'Slower reaction']
      return {
        graph: {
          title: 'Gas produced over time', xLabel: 'Time (s)', yLabel: 'Volume of gas (mL)',
          xMin: 0, xMax: 180, yMin: 0, yMax: round(volume * 1.2), example: true,
          functions: [
            { expr: `${volume}*(1 - exp(-x/15))`, label: names[0] },
            { expr: `${volume}*(1 - exp(-x/35))`, label: names[1] }
          ]
        },
        explanation: 'The faster reaction is steeper at the start and becomes flat sooner. Both make the same volume of gas, as they start with the same amounts of reactants.'
      }
    }
  },
  { match: /heating curve/i, ...changeOfState(true) },
  { match: /cooling curve/i, ...changeOfState(false) },
  {
    match: /(?=.*enzyme)(?=.*\bpH\b)/i,
    unless: /temperature| and (pepsin|trypsin|amylase)|two enzymes/i,
    rule: 'Activity is highest at the optimum pH and falls on both sides. Use the same optimum in the formula, point and guide line.',
    numbers: { optimum: 'optimum pH' },
    draw({ numbers: n }, request) {
      const optimum = n.optimum ?? (/pepsin/i.test(request) ? 2 : /trypsin/i.test(request) ? 8 : 7)
      if (optimum < 0 || optimum > 14) throw new Error('The optimum pH must be from 0 to 14.')
      return {
        graph: {
          title: 'Enzyme activity and pH', xLabel: 'pH', yLabel: 'Enzyme activity (%)',
          xMin: Math.max(0, optimum - 4), xMax: Math.min(14, optimum + 4), yMin: 0, yMax: 120, example: true,
          functions: [{ expr: `100*exp(-(x-${optimum})^2/2)` }],
          lines: [guide(optimum, 0, optimum, 100)],
          points: [{ x: optimum, y: 100, label: 'Optimum pH' }]
        },
        explanation: `Activity is highest at the optimum pH of ${show(optimum)}. It falls on both sides, as the active site changes shape.`
      }
    }
  },
  {
    match: /michaelis|enzyme.*saturat|saturat.*enzyme|substrate concentration/i,
    unless: /inhibit|enzyme concentration/i,
    rule: 'The formula is V*x/(K + x), where V is V_{max} and K is K_{m}. The line gets closer to V_{max} but never reaches it, and the rate is half of V_{max} at K_{m}.',
    numbers: { maximum: 'maximum rate (Vmax)', km: 'Michaelis constant (Km)' },
    draw({ numbers: n }) {
      const { maximum = 100, km = 5 } = n
      positive({ 'maximum rate': maximum, 'Kₘ': km })
      return {
        graph: {
          title: 'Enzyme saturation', xLabel: 'Substrate concentration (mmol L^{-1})', yLabel: 'Reaction rate (µmol min^{-1})',
          xMin: 0, xMax: km * 8, yMin: 0, yMax: round(maximum * 1.2), example: n.maximum === undefined || n.km === undefined,
          functions: [{ expr: `${maximum}*x/(${km} + x)` }],
          lines: [guide(0, maximum, km * 8, maximum, 'V_{max}'), guide(km, 0, km, maximum / 2), guide(0, maximum / 2, km, maximum / 2)],
          points: [{ x: km, y: maximum / 2, label: 'Half of V_{max}, at K_{m}' }]
        },
        explanation: 'The rate gets closer to its maximum as more active sites are in use. It’s half of the maximum when the substrate concentration is Kₘ.'
      }
    }
  },
  {
    match: /enzyme/i,
    unless: /^(?!.*temperature)|pathway|profile|concentration|inhibit|activation energy/i,
    rule: 'Activity rises slowly to the optimum temperature, then falls quickly as the enzyme denatures. Keep this uneven shape. The peak, point and guide line must be at the same temperature.',
    numbers: { optimum: 'optimum temperature, in °C' },
    draw({ numbers: { optimum = 37 } }) {
      positive({ 'optimum temperature': optimum })
      const rise = [[0, 5], [0.27, 15], [0.54, 38], [0.81, 78], [1, 100]].map(([part, y]) => [round(part * optimum), y])
      const fall = [[6, 70], [13, 15], [18, 3], [23, 0]].map(([after, y]) => [round(optimum + after), y])
      return {
        graph: {
          title: 'Enzyme activity and temperature', xLabel: 'Temperature (°C)', yLabel: 'Enzyme activity (%)',
          yMin: 0, yMax: 120, example: true,
          curves: [{ points: [...rise, ...fall], smooth: true }],
          lines: [guide(optimum, 0, optimum, 100)],
          points: [{ x: optimum, y: 100, label: 'Optimum temperature' }]
        },
        explanation: `Activity rises to its highest at the optimum temperature of ${show(optimum)} °C, as there are more successful collisions. It then falls quickly as the enzyme denatures.`
      }
    }
  },
  {
    match: /action potential/i,
    rule: 'The membrane starts at its resting potential, reaches the threshold, rises to its peak, falls below the resting potential, then returns to it.',
    numbers: { resting: 'resting potential, in mV', threshold: 'threshold potential, in mV', peak: 'peak potential, in mV' },
    draw({ numbers: n }) {
      const { resting = -70, threshold = -55, peak = 40 } = n
      if (!(resting < threshold && threshold < peak)) throw new Error('The threshold must be between the resting potential and the peak.')
      const lowest = resting - 10
      return {
        graph: {
          title: 'Action potential', xLabel: 'Time (ms)', yLabel: 'Membrane potential (mV)',
          yMin: lowest - 20, yMax: peak + 20, example: true,
          curves: [{ points: [[0, resting], [1, resting], [1.5, threshold], [2, peak], [3, resting], [3.5, lowest], [5, resting], [6, resting]], smooth: true }],
          lines: [guide(0, threshold, 6, threshold, 'Threshold')],
          points: [{ x: 2, y: peak, label: 'Peak' }],
          texts: [{ x: 0.6, y: resting - 8, text: 'Resting' }, { x: 3.8, y: lowest - 10, text: 'Hyperpolarised' }]
        },
        explanation: `Once the membrane reaches the threshold of ${show(threshold)} mV, it depolarises to ${show(peak)} mV. It then repolarises, briefly falls below its resting potential, and returns to ${show(resting)} mV.`
      }
    }
  },
  {
    match: /predator|\bprey\b/i,
    unless: /lynx|hare|fox|rabbit|wol(f|ves)|lion|data|phase|against prey|\d/i,
    rule: 'Each predator peak comes soon after a prey peak. There are usually more prey than predators.',
    draw: () => ({
      graph: {
        title: 'Predator and prey populations', xLabel: 'Time (years)', yLabel: 'Population',
        xMin: 0, xMax: 20, yMin: 0, yMax: 100, example: true,
        functions: [
          { expr: '60 + 25*sin(pi*x/5)', label: 'Prey' },
          { expr: '25 + 12*sin(pi*(x - 2)/5)', label: 'Predators' }
        ]
      },
      explanation: 'When there are more prey, the number of predators rises soon after. More predators then make the number of prey fall, and the cycle repeats.'
    })
  },
  {
    match: /logistic|carrying capacity|s-shaped|sigmoid/i,
    unless: /exponential|y\s*=|titrat|overshoot|j-shaped|crash/i,
    rule: 'The formula is K/(1 + A*exp(-r*x)), where K is the carrying capacity and A is K ÷ the starting population − 1. Growth is fastest at half of K, when x = ln(A)/r.',
    numbers: { capacity: 'carrying capacity', start: 'starting population', rate: 'growth rate, as a decimal' },
    draw({ numbers: n }) {
      const { capacity = 1000, rate = 0.6 } = n
      const start = n.start ?? capacity / 20
      positive({ 'starting population': start, 'growth rate': rate })
      if (start >= capacity / 2) throw new Error('For an S-shaped curve, the starting population must be less than half of the carrying capacity.')
      const a = round(capacity / start - 1, 8)
      const middle = Math.log(a) / rate
      const xMax = Math.ceil(middle + 6 / rate)
      return {
        graph: {
          title: 'Logistic population growth', xLabel: 'Time (years)', yLabel: 'Population',
          xMin: 0, xMax, yMin: 0, yMax: round(capacity * 1.2), example: true,
          functions: [{ expr: `${capacity}/(1 + ${a}*exp(-${rate}*x))` }],
          lines: [guide(0, capacity, xMax, capacity, 'Carrying capacity')],
          points: [{ x: round(middle), y: capacity / 2, label: 'Fastest growth' }]
        },
        explanation: `The population grows fastest at half of the carrying capacity (${show(capacity / 2, 6)}). Growth then slows as the population gets closer to ${show(capacity, 8)}.`
      }
    }
  },
  {
    match: /half[-\s]?li(fe|ves)|radioactive|\bdecay/i,
    unless: /y\s*=|capacitor|charge|tooth|\b(alpha|beta|gamma)\b|spectrum|binding|damp|sound|parent|chain|activity|\bBq\b|becquerel|count rate|\band\b.*\bisotopes?\b/i,
    rule: 'The formula is N*0.5^(x/h), where N is the starting amount and h is the half-life. The amount is N/2 at x = h, and N/4 at x = 2h. Show about 5 half-lives.',
    numbers: { amount: 'starting amount', halfLife: 'half-life' },
    units: { amountUnit: 'unit of the starting amount, such as g', timeUnit: 'unit of the half-life, such as years' },
    draw({ numbers: n, units }, request) {
      const [, name, knownHalfLife, knownUnit] = ISOTOPES.find(([pattern]) => pattern.test(request)) ?? []
      const halfLife = n.halfLife ?? knownHalfLife ?? 8
      const unit = n.halfLife === undefined ? knownUnit ?? 'days' : units.timeUnit ?? 'time units'
      const amount = n.amount ?? 100
      const amountUnit = n.amount === undefined ? '%' : units.amountUnit ?? ''
      positive({ 'starting amount': amount, 'half-life': halfLife })
      const marks = [1, 2].map((count) => ({ x: round(halfLife * count, 8), y: round(amount / 2 ** count, 8) }))
      return {
        graph: {
          title: name ? `Decay of ${name}` : /radioact|isotope|nucle|sample/i.test(request) ? 'Radioactive decay' : 'Exponential decay', xLabel: `Time (${unit})`,
          yLabel: amountUnit ? `Amount left (${amountUnit})` : 'Amount left',
          xMin: 0, xMax: round(halfLife * 5, 8), yMin: 0, yMax: round(amount * 1.1), example: n.halfLife === undefined || n.amount === undefined,
          functions: [{ expr: `${amount}*0.5^(x/${halfLife})` }],
          lines: marks.flatMap(({ x, y }) => [guide(x, 0, x, y), guide(0, y, x, y)]),
          points: marks.map((mark, i) => ({ ...mark, label: i ? '2 half-lives' : '1 half-life' }))
        },
        explanation: `The amount halves every ${show(halfLife, 6)} ${unit}, from ${show(amount, 8)} to ${show(marks[0].y, 8)} and then ${show(marks[1].y, 8)}${amountUnit === '%' ? '%' : amountUnit && ` ${amountUnit}`}.`
      }
    }
  },
  {
    match: /exponential growth|doubling time/i,
    unless: /logistic|y\s*=|%|per ?cent/i,
    rule: 'The formula is N*2^(x/d), where N is the starting amount and d is the doubling time. The amount is 2N at x = d, and 4N at x = 2d.',
    numbers: { start: 'starting amount', doubling: 'doubling time' },
    units: { timeUnit: 'unit of the doubling time, such as hours' },
    draw({ numbers: n, units }) {
      const { start = 50, doubling = 3 } = n
      const unit = n.doubling === undefined ? 'hours' : units.timeUnit ?? 'time units'
      positive({ 'starting amount': start, 'doubling time': doubling })
      return {
        graph: {
          title: 'Exponential growth', xLabel: `Time (${unit})`, yLabel: 'Population',
          xMin: 0, xMax: round(doubling * 4, 8), yMin: 0, yMax: start * 18, example: n.start === undefined || n.doubling === undefined,
          functions: [{ expr: `${start}*2^(x/${doubling})` }],
          points: [
            { x: doubling, y: start * 2, label: 'Doubled once' },
            { x: round(doubling * 2, 8), y: start * 4, label: 'Doubled twice' }
          ]
        },
        explanation: `The population doubles every ${show(doubling, 6)} ${unit}, so it grows faster and faster.`
      }
    }
  },
  {
    match: /photoelectric|work function|threshold frequency/i,
    unless: /intensity|current|voltage|stopping|wavelength|two metals|\bjoules?\b|\bJ\b/i,
    rule: 'With frequency in 10^{14} Hz and energy in eV, the kinetic energy is 0.4136*x − W, where W is the work function in eV. The gradient is always 0.4136, and the threshold frequency is W ÷ 0.4136. No electrons are released below it, so the solid curve starts there. The dashed line extends it back to −W on the y axis.',
    numbers: { work: 'work function, in eV', threshold: 'threshold frequency, in units of 10^14 Hz' },
    draw({ numbers: n }) {
      const gradient = 0.4136
      positive({ 'work function': n.work, 'threshold frequency': n.threshold })
      // It may be given in Hz instead.
      const frequency = n.threshold !== undefined && n.threshold > 1e6 ? n.threshold / 1e14 : n.threshold
      const work = round(n.work ?? (frequency === undefined ? 2.3 : frequency * gradient))
      const threshold = round(work / gradient)
      const xMax = Math.ceil(threshold * 2)
      return {
        graph: {
          title: 'Photoelectric effect', xLabel: 'Frequency (10^{14} Hz)', yLabel: 'Maximum kinetic energy (eV)',
          xMin: 0, xMax, yMin: -round(work * 1.3), yMax: round(work * 1.3), example: n.work === undefined && n.threshold === undefined,
          curves: [{ points: [[threshold, 0], [xMax, round(gradient * xMax - work)]], smooth: false }],
          lines: [guide(0, -work, threshold, 0)],
          points: [{ x: threshold, y: 0, label: 'Threshold frequency' }, { x: 0, y: -work, label: '−W' }]
        },
        explanation: `The gradient is Planck’s constant. Electrons are only released above the threshold frequency of ${show(threshold, 3)} × 10¹⁴ Hz, and the dashed line meets the y axis at −W (−${show(work)} eV).`
      }
    }
  },
  {
    match: /(projectile|thrown|launched|\bball\b).*\b(height|time|path|up|upwards|trajectory)\b|(height|path|trajectory|motion).*(projectile|thrown|launched|\bball\b)/i,
    unless: /air resistance|drag|velocity (against|vs\.?|versus|over|and)|acceleration|horizontally|moon|mars|bounce|dropped|downwards?|y\s*=/i,
    rule: 'For height and time from the ground, the formula is u*x − 4.9*x^2, where u is the starting vertical velocity. The highest point is at x = u ÷ 9.8 and y = u^2 ÷ 19.6, and it lands at x = u ÷ 4.9. Set "xMax" just after it lands and "yMax" just above the highest point.',
    numbers: { speed: 'starting speed, in m/s', angle: 'launch angle above the ground, in degrees', height: 'starting height, in m' },
    draw({ numbers: n }, request) {
      const { speed = 15, height = 0 } = n
      const isPath = !/\btime\b/i.test(request) && (n.angle !== undefined || /path|trajectory|range|horizontal/i.test(request))
      const angle = n.angle ?? (isPath ? 45 : 90)
      positive({ 'starting speed': speed, angle })
      if (height < 0) throw new Error('The starting height can’t be less than 0.')
      if (angle > 90 || (isPath && angle > 89)) throw new Error('The launch angle must be less than 90°.')
      const up = speed * Math.sin((angle * Math.PI) / 180)
      // For a path, the x axis is the horizontal distance instead of the time.
      const across = isPath ? speed * Math.cos((angle * Math.PI) / 180) : 1
      const top = up ** 2 / 19.6 + height
      const land = (up + Math.sqrt(up ** 2 + 19.6 * height)) / 9.8
      return {
        graph: {
          title: isPath ? 'Path of a projectile' : 'Height of a projectile',
          xLabel: isPath ? 'Horizontal distance (m)' : 'Time (s)', yLabel: 'Height (m)',
          xMin: 0, xMax: round(land * across * 1.05, 3), yMin: 0, yMax: round(top * 1.25, 3),
          example: n.speed === undefined || (isPath && n.angle === undefined),
          functions: [{ expr: `${height ? `${height} + ` : ''}${round(up / across, 8)}*x - ${round(4.9 / across ** 2, 8)}*x^2` }],
          points: [
            { x: round((up / 9.8) * across, 6), y: round(top, 6), label: `Highest point (${show(top, 3)} m)` },
            { x: round(land * across, 6), y: 0, label: 'Lands' }
          ]
        },
        explanation: `The projectile’s highest point is ${show(top, 3)} m, after ${show(up / 9.8, 3)} s. It lands after ${show(land, 3)} s${isPath ? `, ${show(land * across, 3)} m away` : ''}, using g = 9.8 m s⁻² and ignoring air resistance.`
      }
    }
  },
  {
    match: /terminal (velocity|speed)/i,
    unless: /distance|height|acceleration|displacement|parachute|force|radius|mass/i,
    rule: 'The line starts steep, as the acceleration is 9.8 at first. It becomes less steep as air resistance increases, and is flat at the terminal velocity. The formula is V*(1 - exp(-9.8*x/V)), where V is the terminal velocity.',
    numbers: { terminal: 'terminal velocity, in m/s' },
    draw({ numbers: { terminal = 55 } }) {
      positive({ 'terminal velocity': terminal })
      const xMax = round((terminal / 9.8) * 5, 2)
      return {
        graph: {
          title: 'Reaching terminal velocity', xLabel: 'Time (s)', yLabel: 'Velocity (m s^{-1})',
          xMin: 0, xMax, yMin: 0, yMax: round(terminal * 1.25), example: true,
          functions: [{ expr: `${terminal}*(1 - exp(-9.8*x/${terminal}))` }],
          lines: [guide(0, terminal, xMax, terminal, 'Terminal velocity')]
        },
        explanation: 'The acceleration is 9.8 m s⁻² at first. It decreases as air resistance increases, and becomes zero when air resistance equals the object’s weight.'
      }
    }
  },
  {
    match: /boyle/i,
    unless: /1 ?\/ ?(v|p)|inverse|temperatures|isotherms|\bpv\b.*against|\d/i,
    rule: 'Pressure × volume stays the same, so the formula is k/x. Doubling the volume halves the pressure.',
    draw: () => ({
      graph: {
        title: 'Boyle’s law', xLabel: 'Volume (L)', yLabel: 'Pressure (kPa)', xMin: 0, xMax: 10, yMin: 0, yMax: 250, example: true,
        functions: [{ expr: '200/x' }],
        lines: [guide(2, 0, 2, 100), guide(0, 100, 2, 100), guide(4, 0, 4, 50), guide(0, 50, 4, 50)],
        points: [{ x: 2, y: 100, label: '2 L, 100 kPa' }, { x: 4, y: 50, label: '4 L, 50 kPa' }]
      },
      explanation: 'At a constant temperature, pressure is inversely proportional to volume. Doubling the volume from 2 L to 4 L halves the pressure from 100 kPa to 50 kPa.'
    })
  },
  {
    match: /(\bI\s*[-–—]?\s*V\b|current\b.*\b(voltage|potential difference)|voltage\b.*\bcurrent).*(filament|lamp|bulb)|(filament|lamp|bulb).*(\bI\s*[-–—]?\s*V\b|\bcurrent\b.*\bvoltage|\bvoltage\b.*\bcurrent)/i,
    unless: /diode|resistor|ohmic|V\s*[-–—]\s*I\b|voltage (against|vs\.?|versus) current|\d|LED/i,
    rule: 'With current on the y axis, the line goes through the origin and is the same in both directions. It becomes less steep at higher voltages, as the resistance increases.',
    draw: () => ({
      graph: {
        title: 'Current and voltage for a filament lamp', xLabel: 'Voltage (V)', yLabel: 'Current (A)',
        xMin: -12, xMax: 12, yMin: -3, yMax: 3, example: true, functions: [{ expr: '2*x/sqrt(25 + x^2)' }]
      },
      explanation: 'The line becomes less steep at higher voltages. The filament gets hotter, so its resistance increases.'
    })
  },
  {
    match: /(velocity|speed)\s*[-–—]?\s*time|\bv\s*[-–—]\s*t\b|(velocity|speed) (against|vs\.?|versus|over|and) time/i,
    unless: /terminal|air resistance|two (cars|objects)|reverse|backwards|accelerat\w* (of|at)|m\/s\/s|m ?\/ ?s(\^|²)|km/i,
    rule: 'Each x value is the total time so far, so stages of 4 s, 6 s and 3 s end at 4, 10 and 13. Use sloped straight sections for constant acceleration and flat ones for constant velocity.',
    numbers: { start: 'starting velocity, in m/s, but only if it doesn’t start from rest' },
    stages: true,
    draw({ numbers: { start = 0 }, stages }) {
      const parts = stages.length ? stages : [{ seconds: 4, endVelocity: 12 }, { seconds: 6, endVelocity: 12 }, { seconds: 3, endVelocity: 0 }]
      const points = [[0, start]]
      let distance = 0
      for (const { seconds, endVelocity } of parts) {
        positive({ 'time for each stage': seconds })
        const [time, velocity] = points[points.length - 1]
        distance += ((velocity + endVelocity) / 2) * seconds
        points.push([round(time + seconds, 8), endVelocity])
      }
      const isForward = points.every(([, v]) => v >= 0)
      return {
        graph: {
          title: 'Velocity–time graph', xLabel: 'Time (s)', yLabel: 'Velocity (m s^{-1})', example: !stages.length,
          curves: [{ points, smooth: false }]
        },
        explanation: `The gradient is the acceleration, so flat sections show a constant velocity.${isForward ? ` The area under the graph is the displacement, which is ${show(distance)} m.` : ''}`
      }
    }
  },
  {
    match: /normal (distribution|curve)|normally distributed|bell curve/i,
    unless: /two (normal|distributions|curves)|\bz[- ]?score|standard normal|binomial|sample mean|outside/i,
    rule: 'The formula is exp(-(x-m)^2/(2*s^2))/(s*sqrt(2*pi)), where m is the mean and s is the standard deviation. Show 3.5 standard deviations on each side. About 68% of values are within 1 standard deviation of the mean, 95% within 2 and 99.7% within 3. Only label an area with a percentage if it’s one of these.',
    numbers: {
      mean: 'mean', deviation: 'standard deviation',
      from: 'lower end of the shaded area, if there is one', to: 'upper end of the shaded area, if there is one'
    },
    draw({ numbers: n }, request) {
      const { mean = 50, deviation = 10 } = n
      positive({ 'standard deviation': deviation })
      const [xMin, xMax] = [round(mean - 3.5 * deviation, 8), round(mean + 3.5 * deviation, 8)]
      const isGiven = n.mean !== undefined && n.deviation !== undefined
      const hasEnds = n.from !== undefined || n.to !== undefined
      const isShaded = hasEnds || /shad|\barea\b|standard deviation of the mean|68/i.test(request)
      const from = n.from ?? (hasEnds ? -Infinity : mean - deviation)
      const to = n.to ?? (hasEnds ? Infinity : mean + deviation)
      if (from >= to) throw new Error('The shaded area must end at a larger number than it starts.')
      if (from >= xMax || to <= xMin) throw new Error('That area is more than 3.5 standard deviations from the mean, so it’s too small to show.')
      const share = round((normalBelow((to - mean) / deviation) - normalBelow((from - mean) / deviation)) * 100, 3)
      return {
        graph: {
          title: 'Normal distribution', xLabel: 'x', yLabel: 'Probability density', xMin, xMax, example: !isGiven,
          functions: [{ expr: `exp(-(x-(${mean}))^2/(2*${deviation}^2))/(${deviation}*sqrt(2*pi))` }],
          ...(isShaded ? { areas: [{ from: Math.max(from, xMin), to: Math.min(to, xMax), top: 'function 1', bottom: '0', label: `${share}%` }] } : {})
        },
        explanation: `The mean is ${show(mean, 8)} and the standard deviation is ${show(deviation, 8)}.${isShaded ? ` The shaded area includes about ${share}% of the values.` : ' The curve is symmetrical about the mean.'}`
      }
    }
  },
  {
    match: /(?=.*\bsupply\b)(?=.*\bdemand\b)/i,
    unless: /tax|subsid|ceiling|floor|surplus|shortage|elastic|quota/i,
    rule: 'Demand slopes down and supply slopes up. Equilibrium is where they cross, with guide lines to both axes. For a shift, keep the old line, add a parallel dashed one, and mark the new equilibrium where the lines now cross. If demand is 10 − x and supply is 2 + x, they cross at x = 4 and y = 6. If demand then rises to 14 − x, they cross at x = 6 and y = 8.',
    numbers: { price: 'equilibrium price', quantity: 'equilibrium quantity' },
    draw({ numbers: n }, request) {
      const { price = 6, quantity = 4 } = n
      const shift = shiftOf(request)
      if (!shift && /shift|increas|decreas|\bris(e|ing)|fall|higher|lower|left|right|change|move|\bnew\b/i.test(request)) throw new NotReadyMade()
      positive({ 'equilibrium price': price, 'equilibrium quantity': quantity })
      const slope = round((price * 2) / (3 * quantity), 10)
      if (shift) {
        const { line: name, isRight } = shift
        const Name = name === 'demand' ? 'Demand' : 'Supply'
        // The line moves sideways by half of the original quantity.
        const moved = round(quantity * (isRight ? 0.5 : -0.5), 8)
        const newQuantity = round(quantity + moved / 2, 8)
        const newPrice = round(price + (name === 'demand' ? 1 : -1) * slope * (moved / 2), 8)
        const straight = (isDemand: boolean, by = 0) => `${price} ${isDemand ? '-' : '+'} ${slope}*(x - ${round(quantity + by, 8)})`
        return {
          graph: {
            title: `${isRight ? 'Increase' : 'Decrease'} in ${name}`, xLabel: 'Quantity', yLabel: 'Price ($)',
            xMin: 0, xMax: quantity * 2.25, yMin: 0, yMax: round(price * 2.25), example: true,
            functions: [
              { expr: straight(true), label: name === 'demand' ? 'D_{1}' : 'Demand' },
              { expr: straight(false), label: name === 'supply' ? 'S_{1}' : 'Supply' },
              { expr: straight(name === 'demand', moved), label: `${Name[0]}_{2}`, dashed: true }
            ],
            lines: [
              guide(quantity, 0, quantity, price), guide(0, price, quantity, price),
              guide(newQuantity, 0, newQuantity, newPrice), guide(0, newPrice, newQuantity, newPrice)
            ],
            points: [{ x: quantity, y: price, label: 'E_{1}' }, { x: newQuantity, y: newPrice, label: 'E_{2}' }]
          },
          explanation: `${Name} shifts ${isRight ? 'right' : 'left'}, so the equilibrium moves from E₁ to E₂. The price ${newPrice > price ? 'rises' : 'falls'} from $${show(price)} to $${show(newPrice)}, and the quantity ${isRight ? 'rises' : 'falls'} from ${show(quantity)} to ${show(newQuantity)}.`
        }
      }
      return {
        graph: {
          title: 'Supply and demand', xLabel: 'Quantity', yLabel: 'Price ($)',
          xMin: 0, xMax: quantity * 2, yMin: 0, yMax: price * 2, example: true,
          functions: [
            { expr: `${price} - ${slope}*(x - ${quantity})`, label: 'Demand' },
            { expr: `${price} + ${slope}*(x - ${quantity})`, label: 'Supply' }
          ],
          lines: [guide(quantity, 0, quantity, price), guide(0, price, quantity, price)],
          points: [{ x: quantity, y: price, label: 'Equilibrium' }]
        },
        explanation: `The market is in equilibrium where the lines cross, at a price of $${show(price)} and a quantity of ${show(quantity)}.`
      }
    }
  },
  {
    match: /wavelength|transverse wave|harmonic motion/i,
    unless: /standing|two waves|interfer|superposition|spectr|absor|emission|black ?body|de broglie|photo|energy|velocity|acceleration|intensity|chlorophyll|damp|speed/i,
    rule: 'The formula is A*sin(2*pi*x/L), where A is the amplitude and L is the wavelength, or the period if time is on the x axis. The first two crests are at x = L/4 and x = 5L/4. The wavelength arrow joins them, and the amplitude arrow goes from 0 to a crest.',
    numbers: { amplitude: 'amplitude, in m', wavelength: 'wavelength in m, or period in s if there isn’t a wavelength' },
    draw({ numbers: n }, request) {
      const { amplitude = 3, wavelength: length = 4 } = n
      positive({ amplitude, 'wavelength or period': length })
      const isTime = /\btime\b|period|harmonic/i.test(request) && !/wavelength/i.test(request)
      const name = isTime ? 'Period' : 'Wavelength'
      return {
        graph: {
          title: isTime ? 'Simple harmonic motion' : 'Transverse wave',
          xLabel: isTime ? 'Time (s)' : 'Distance (m)', yLabel: 'Displacement (m)',
          xMin: 0, xMax: length * 2, yMin: round(-amplitude * 1.6), yMax: round(amplitude * 1.6),
          example: n.amplitude === undefined || n.wavelength === undefined,
          functions: [{ expr: `${amplitude}*sin(2*pi*x/${length})` }],
          lines: [
            line(length / 4, amplitude, (length * 5) / 4, amplitude, { arrow: 'both', label: `${name} = ${show(length)} ${isTime ? 's' : 'm'}` }),
            line(length / 4, 0, length / 4, amplitude, { arrow: 'both', label: `Amplitude = ${show(amplitude)} m` })
          ]
        },
        explanation: `The ${name.toLowerCase()} is the ${isTime ? 'time' : 'distance'} between two crests. The amplitude is the largest displacement from the middle.`
      }
    }
  }
]

export function findGraphExample(text: string): GraphExample | undefined {
  const oneLine = text.replace(/\s+/g, ' ')
  return GRAPH_EXAMPLES.find((example) => example.match.test(oneLine))
}

const WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12,
  fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100
}

/** Finds the numbers in a request, but not ones in names such as N2, 3H2 and carbon-14. */
export function numbersIn(text: string): number[] {
  const found: number[] = []
  // The app already uses this value for gravity.
  const plain = text.replace(/\bg\s*=\s*9\.80?(?!\d)/gi, '').replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/[−–]/g, '-')
  for (const [, digits, power] of plain.matchAll(
    /(?<![\w.}^]|[A-Za-z^{]-)(\d+(?:\.\d+)?|\.\d+)(?![\d.]*\d|[A-Z][a-z]?\d|[A-Z][A-Z])(?:\s*[x×*]\s*10\^?[{(]?([-+]?\d+)[})]?)?/g
  )) {
    found.push(Number(digits) * 10 ** Number(power ?? 0))
  }
  return found
}

/** True if a value comes from this number, including after changing its units. */
function isSame(value: number, number: number): boolean {
  if (value === number || Math.abs(value) === number) return true
  if (!value || !number) return false
  const ratio = Math.abs(value) / number
  return [1000, 0.001, 100, 0.01, 60, 1 / 60, 1e14, 1e-14].some((scale) => Math.abs(ratio / scale - 1) < 1e-6)
}

/**
 * Keeps the values that are really in the request, as small models can make them up.
 * Returns null if a number in the request wasn't used.
 */
export function checkValues(found: GraphValues, request: string, reference: string): GraphValues | null {
  const asked = numbersIn(request)
  const words = Object.entries(WORDS).filter(([word]) => new RegExp(`\\b${word}\\b`, 'i').test(request)).map(([, n]) => n)
  const known = [...asked, ...words, ...numbersIn(reference)]
  const isKnown = (value: number) => known.some((n) => isSame(value, n))
  const numbers = Object.fromEntries(Object.entries(found.numbers).filter(([, value]) => isKnown(value)))
  const text = `${request} ${reference}`.toLowerCase()
  const units = Object.fromEntries(
    Object.entries(found.units).filter(([, unit]) => unit.trim() && unit.length < 20 && text.includes(unit.trim().toLowerCase()))
  )
  const stages = found.stages.every((s) => isKnown(s.seconds) && (s.endVelocity === 0 || isKnown(s.endVelocity))) ? found.stages : []
  const used = [...Object.values(numbers), ...stages.flatMap((s) => [s.seconds, s.endVelocity])]
  return asked.every((n) => used.some((value) => isSame(value, n))) ? { numbers, units, stages } : null
}

/** A number that can include pi, such as 2pi or -π/2. */
function readNumber(text: string): number {
  try {
    return compile(text.replace(/[−–]/g, '-').replace(/π/g, 'pi'))(0)
  } catch {
    return NaN
  }
}

/** Draws a request for a formula, such as "plot y = x^2 - 4 from -3 to 3". Returns null if it asks for anything more. */
export function drawFormula(request: string): DrawnGraph | null {
  const found = request.trim().replace(/[−–]/g, '-').replace(/π/g, 'pi').match(
    /^(?:(?:please|can you|could you|plot|graph|draw|sketch|make|show|me|a|the|graph|of|function|equation)\s+)*(?:y|f\(x\))\s*=\s*(.+?)(?:,?\s+(?:from|between|for)\s+(?:x\s*=\s*)?(\S+?)\s*(?:to|and|<=?\s*x\s*<=?|≤\s*x\s*≤)\s*(?:x\s*=\s*)?(\S+?))?[.?]?$/i
  )
  if (!found) return null
  const [, written, low, high] = found
  const expr = written.replace(/²/g, '^2').replace(/³/g, '^3').replace(/×/g, '*').replace(/÷/g, '/')
  let formula: (x: number) => number
  try {
    formula = compile(expr)
  } catch {
    return null
  }
  const isWave = /\b\d*(sin|cos|tan)/i.test(expr)
  const [xMin, xMax] = low ? [readNumber(low), readNumber(high)] : isWave ? [-2 * Math.PI, 2 * Math.PI].map((x) => round(x, 8)) : [-5, 5]
  if (!(xMin < xMax)) return null
  const range = fitHeight([formula], xMin, xMax)
  return range && {
    graph: { title: `y = ${written}`, xLabel: 'x', yLabel: 'y', xMin, xMax, ...range, example: false, functions: [{ expr }] },
    explanation: `This shows y = ${written} from x = ${show(xMin)} to ${show(xMax)}.`
  }
}

/** Finds a y range that shows the formulas. If one goes off to infinity, it shows the middle part. */
export function fitHeight(formulas: ((x: number) => number)[], xMin: number, xMax: number): { yMin: number; yMax: number } | null {
  const values = formulas
    .flatMap((formula) => Array.from({ length: 401 }, (_, i) => formula(xMin + ((xMax - xMin) * i) / 400)))
    .filter(Number.isFinite)
    .sort((a, b) => a - b)
  if (!values.length) return null
  const at = (part: number) => values[Math.round((values.length - 1) * part)]
  let [low, high] = [values[0], values[values.length - 1]]
  const middle = at(0.9) - at(0.1)
  if (middle > 0 && high - low > middle * 12) [low, high] = [Math.max(low, at(0.1) - middle), Math.min(high, at(0.9) + middle)]
  const gap = (high - low) * 0.1 || Math.abs(high) * 0.5 || 1
  return { yMin: low >= 0 && low < gap * 2 ? 0 : round(low - gap, 3), yMax: high <= 0 && high > -gap * 2 ? 0 : round(high + gap, 3) }
}
