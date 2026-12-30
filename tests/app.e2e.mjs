// Uses the real app with its own temporary data and a pretend Ollama server.
//   LIVENOTE_EXE        tests this program instead of the development build
//   LIVENOTE_SHOTS      saves screenshots in this folder
//   LIVENOTE_SPEECH     a 16 kHz WAV file to use as the microphone
//   LIVENOTE_MODELS     a folder of downloaded speech models, needed with LIVENOTE_SPEECH
//   LIVENOTE_ONLINE     also downloads real outlines from each state's website
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { _electron } from 'playwright-core'
import { CODE, startAccountServer } from './accountServer.mjs'

const { LIVENOTE_EXE, LIVENOTE_SHOTS, LIVENOTE_SPEECH, LIVENOTE_MODELS, LIVENOTE_ONLINE } = process.env
const temp = mkdtempSync(join(tmpdir(), 'livenote-test-'))
const dataDir = join(temp, 'data')
mkdirSync(dataDir)
if (LIVENOTE_SHOTS) mkdirSync(LIVENOTE_SHOTS, { recursive: true })
if (LIVENOTE_MODELS) cpSync(LIVENOTE_MODELS, join(dataDir, 'models'), { recursive: true })

// The pretend Ollama server

const GRAPH = '```graph\n{"title":"A parabola","xMin":-4,"xMax":4,"functions":[{"expr":"x^2 - 4","label":"y = x² − 4"}]}\n```\n\nThis shows a parabola.'
const PATHWAY = {
  title: 'Exothermic reaction', xLabel: 'Reaction progress', yLabel: 'Enthalpy (kJ mol^{-1})', xNumbers: false, example: true,
  curves: [{ points: [[0, 60], [2, 60], [5, 110], [8, 20], [10, 20]] }],
  lines: [
    { x1: 2, y1: 60, x2: 9, y2: 60, dashed: true },
    { x1: 5, y1: 60, x2: 5, y2: 110, arrow: 'both', label: 'E_{a} = 50' },
    { x1: 9, y1: 60, x2: 9, y2: 20, arrow: 'end', label: 'ΔH = −40' }
  ],
  texts: [{ x: 1, y: 66, text: 'Reactants' }, { x: 9, y: 12, text: 'Products' }],
  points: [{ x: 5, y: 110, label: 'Transition state' }]
}
const HIGHER = {
  ...PATHWAY,
  curves: [{ points: [[0, 60], [2, 60], [5, 140], [8, 20], [10, 20]] }],
  lines: PATHWAY.lines.map((line, i) => (i === 1 ? { ...line, y2: 140, label: 'E_{a} = 80' } : line)),
  points: [{ x: 5, y: 140, label: 'Transition state' }]
}
const GALLERY = [
  {
    title: 'With and without a catalyst', xLabel: 'Reaction progress', yLabel: 'Energy', xNumbers: false, yNumbers: false, example: true,
    curves: [
      { points: [[0, 60], [2, 60], [5, 110], [8, 20], [10, 20]], label: 'Without a catalyst' },
      { points: [[0, 60], [2, 60], [5, 80], [8, 20], [10, 20]], label: 'With a catalyst', dashed: true }
    ]
  },
  {
    title: 'Area between curves', xMin: -1, xMax: 4, xLabel: 'x', yLabel: 'y',
    functions: [{ expr: '4x - x^2', label: 'y = 4x − x²' }, { expr: 'x', label: 'y = x', dashed: true }],
    areas: [{ from: 0, to: 3, top: 'function 1', bottom: 'function 2', label: 'Area = 4.5' }]
  },
  {
    title: 'Current and voltage', xLabel: 'Voltage (V)', yLabel: 'Current (A)', example: true,
    scatter: [
      { points: [[1, 0.21], [2, 0.38], [3, 0.63], [4, 0.79], [5, 1.02]], bestFit: true, label: 'Resistor A' },
      { points: [[1, 0.1], [2, 0.22], [3, 0.29], [4, 0.42], [5, 0.5]], bestFit: true, label: 'Resistor B' }
    ]
  },
  {
    title: 'Melting points', yLabel: 'Melting point (°C)', example: true,
    bars: { categories: ['Sodium chloride', 'Water', 'Methane'], series: [{ label: 'Trial 1', values: [801, 0, -182] }, { label: 'Trial 2', values: [795, 1, -180] }] }
  },
  { title: 'Test results', xLabel: 'Mark', yLabel: 'Frequency', example: true, histogram: { data: [42, 48, 51, 55, 58, 61, 63, 64, 67, 72, 75, 83], start: 40, width: 10 } }
]
const asBlock = (graph) => '```graph\n' + JSON.stringify(graph) + '\n```'
const requests = []
let chatReply = ''
let inOutline = false
/** Whether the pretend server has Quillium's own model. */
let installed = false
const jsonReply = (schema) => {
  if (schema.properties.graph) {
    const [, graph, explanation] = /```graph\n([\s\S]*?)\n```\s*([\s\S]*)/.exec(chatReply)
    const spec = { title: '', xLabel: '', yLabel: '', xMin: 0, xMax: 0, example: false, ...JSON.parse(graph) }
    return { graph: { ...spec, curves: spec.curves?.map((curve) => ({ smooth: true, ...curve })) }, explanation }
  }
  if (schema.properties.claims) {
    if (inOutline) {
      return {
        claims: [
          { excerpt: 'Velocity is a vector', accuracy: 'correct', accuracyReason: 'It has a direction.', sace: 'covered', saceReason: 'It’s in the outline.', sectionId: 1, quote: 'Velocity is a vector', suggestion: '' },
          { excerpt: 'Velocity', accuracy: 'correct', accuracyReason: 'True.', sace: 'covered', saceReason: 'It’s in the outline.', sectionId: 1, quote: 'These words are made up', suggestion: '' }
        ]
      }
    }
    return {
      claims: [
        { excerpt: 'Velocity is a vector', accuracy: 'correct', accuracyReason: 'It has a direction.', sace: 'not found', saceReason: 'The sections don’t mention it.', sectionId: 0, quote: '', suggestion: '' },
        { excerpt: 'Speed is a vector', accuracy: 'incorrect', accuracyReason: 'Speed has no direction.', sace: 'not found', saceReason: 'The sections don’t mention it.', sectionId: 0, quote: '', suggestion: 'Speed is a **scalar**.' }
      ]
    }
  }
  if (schema.properties.awarded) return { awarded: 2, feedback: 'You used the right formula, $v = u + at$.', improvements: 'Include the units.' }
  if (schema.properties.grade) return { grade: 'B+', feedback: 'Clear argument.', improvements: 'Use more evidence.' }
  const item = schema.properties.items.items.properties
  if (item.front) return { items: [{ front: 'What is velocity?', back: 'The rate of change of displacement, $v = \\frac{\\Delta s}{\\Delta t}$' }, { front: 'What is speed?', back: 'A scalar' }] }
  if (item.markingGuide) {
    return {
      items: [
        { type: 'marks', question: 'Find $v$ after 3 s if $u = 2$ and $a = 4$.', marks: 3, solution: '$v = 2 + 4 \\times 3 = 14\\ \\text{m s}^{-1}$', markingGuide: '1 mark for the formula, 1 for substituting, 1 for the answer.' },
        { type: 'essay', question: 'Discuss vectors.', marks: 0, solution: 'A model essay.', markingGuide: 'A to E.' }
      ]
    }
  }
  return {
    items: [
      { type: 'choice', question: 'Which is a vector?', options: ['Speed', 'Velocity', 'Mass', 'Time'], answer: '', correctIndex: 1, explanation: 'It has a direction.' },
      { type: 'short', question: 'Name a scalar.', options: [], answer: 'Speed', correctIndex: 0, explanation: 'It has no direction.' }
    ]
  }
}
const server = http.createServer(async (request, response) => {
  let body = ''
  for await (const part of request) body += part
  if (request.url === '/api/pull') {
    response.write(JSON.stringify({ status: 'pulling', digest: 'a', total: 100, completed: 40 }) + '\n')
    await new Promise((done) => setTimeout(done, 1500))
    installed = true
    return response.end(JSON.stringify({ status: 'success' }) + '\n')
  }
  if (request.url === '/api/tags') return response.end(JSON.stringify({ models: [{ name: 'test:latest' }] }))
  if (request.url === '/api/show' && !installed && body.includes('note-1.0')) {
    response.statusCode = 404
    return response.end(JSON.stringify({ error: 'model not found' }))
  }
  if (request.url === '/api/show') return response.end(JSON.stringify({ capabilities: ['completion', 'vision'] }))
  const chat = JSON.parse(body)
  requests.push(chat)
  if (chatReply === 'HANG') return response.flushHeaders()
  const text = chat.format ? JSON.stringify(jsonReply(chat.format)) : chatReply
  for (const piece of text.match(/[\s\S]{1,12}/g)) {
    response.write(JSON.stringify({ message: { content: piece } }) + '\n')
    await new Promise((done) => setTimeout(done, 5))
  }
  response.end(JSON.stringify({ done: true, done_reason: 'stop', message: { content: '' } }))
})
await new Promise((done) => server.listen(0, '127.0.0.1', done))

const accountServer = await startAccountServer()

// Helpers

let app
let page
let pid = 0
let problems = []

async function open() {
  app = await _electron.launch({
    ...(LIVENOTE_EXE ? { executablePath: LIVENOTE_EXE } : {}),
    args: [
      ...(LIVENOTE_EXE ? [] : ['.']),
      '--use-fake-device-for-media-stream',
      ...(LIVENOTE_SPEECH ? [`--use-file-for-fake-audio-capture=${resolve(LIVENOTE_SPEECH)}%noloop`] : [])
    ],
    // Playwright would otherwise always use the light theme.
    colorScheme: null,
    env: { ...process.env, LIVENOTE_DATA_DIR: dataDir, LIVENOTE_ACCOUNTS_URL: accountServer.url }
  })
  app.process().stderr.on('data', (data) => {
    if (LIVENOTE_SHOTS) process.stderr.write(data)
  })
  pid = await app.evaluate(() => process.pid)
  page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  page.on('console', (message) => {
    // ProseMirror logs this when a graph is double-clicked, but doesn't use that selection.
    if (message.text().startsWith('TextSelection endpoint not pointing into a node')) return
    if (['error', 'warning'].includes(message.type())) problems.push(message.text())
  })
  page.on('pageerror', (error) => problems.push(String(error)))
  await page.locator('.app, .welcome').waitFor()
}

const call = async (name, ...args) => {
  const { value, error } = await page.evaluate(([n, a]) => window.livenote.call(n, ...a), [name, args])
  assert.equal(error, undefined)
  return value
}
const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
const modal = () => page.locator('dialog[open]').last()
const editor = () => page.getByRole('textbox', { name: 'Note', exact: true })
const savePdf = async (name) => {
  const file = join(LIVENOTE_SHOTS, `${name}.pdf`)
  await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }) }, file)
  rmSync(file, { force: true })
  await button('Note options').click()
  await page.getByRole('menuitem', { name: 'Export PDF' }).click()
  for (let i = 0; i < 100 && !existsSync(file); i++) await page.waitForTimeout(100)
  await page.waitForTimeout(500)
}
const saved = () => page.locator('.save-state.saved').waitFor()
const resize = (width, height) => app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height])

async function shot(name) {
  if (!LIVENOTE_SHOTS) return
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(LIVENOTE_SHOTS, `${name}.png`) })
}

async function step(name, run) {
  try {
    await run()
    assert.deepEqual(problems, [], 'The page reported problems')
    console.log(`✓ ${name}`)
  } catch (error) {
    console.error(`✗ ${name}`)
    await shot('failed').catch(() => {})
    throw error
  }
}

// Tests

const steps = async () => {
  await step('starts without a login and with a strict content policy', async () => {
    await open()
    await page.getByRole('heading', { name: 'Welcome to Quillium' }).waitFor()
    await shot('01-welcome')
    const response = await page.evaluate(async () => (await fetch('/index.html')).headers.get('content-security-policy'))
    assert.match(response, /default-src 'none'/)
    const ran = await page.evaluate(() => {
      const script = document.createElement('script')
      script.textContent = 'window.injected = true'
      document.head.append(script)
      return 'injected' in window
    })
    assert.equal(ran, false)
    assert.ok(problems.length >= 1)
    problems = []
    await call('setSettings', { ollamaUrl: `http://127.0.0.1:${server.address().port}`, theme: 'light' })
    await page.reload()
    await page.locator('.welcome').waitFor()
  })

  await step('asks where the student studies and sets up the AI with one button', async () => {
    assert.equal(await button('Continue').isEnabled(), false)
    await page.getByLabel('State or territory').selectOption({ label: 'South Australia' })
    await page.getByRole('combobox', { name: /^Year/ }).selectOption({ label: 'Year 12' })
    await button('Continue').click()
    await button('Skip for now').waitFor()
    await shot('01-welcome-ai')
    await button('Set up the AI').click()
    await page.getByText('downloading Quillium’s study model (40%)').waitFor()
    await shot('01-welcome-progress')
    // Notes can be taken while it downloads.
    await button('Start taking notes').click()
    await page.getByRole('heading', { name: 'Create your first notebook' }).waitFor()
    await page.locator('.toast', { hasText: 'Your study AI is ready.' }).waitFor()
    await shot('01-first-run')
    const { settings } = await call('boot')
    assert.deepEqual([settings.region, settings.level, settings.showModels], ['SA', 'year12', false])
    await call('setSettings', { ollamaModel: 'test:latest' })
    await page.reload()
    await page.locator('.app').waitFor()
  })

  await step('builds a tree of notebooks, stacked topics and notes', async () => {
    await button('Create a notebook').click()
    // The website can't be reached, so the outline can be imported or skipped.
    await app.evaluate(() => {
      globalThis.realFetch = globalThis.fetch
      globalThis.fetch = async () => { throw new Error('offline') }
    })
    await page.getByRole('textbox', { name: 'Name' }).fill('Physics')
    await page.keyboard.press('Enter')
    await modal().getByText('Couldn’t reach the official website').waitFor()
    await shot('01-course-offline')
    await button('Not now', modal()).click()
    problems = []
    const add = async (parent, kind, name) => {
      const row = page.getByRole('treeitem', { name: parent, exact: true })
      await row.hover()
      await button(`Options for ${parent}`).click()
      await page.getByRole('menuitem', { name: kind, exact: true }).click()
      await page.getByRole('textbox', { name: 'Name' }).fill(name)
      await page.keyboard.press('Enter')
      await page.getByRole('treeitem', { name, exact: true }).waitFor()
    }
    await add('Physics', 'New topic', 'Motion')
    await add('Motion', 'New subtopic', 'Vectors')
    const [book, topic, subtopic] = await call('tree')
    assert.equal(topic.parentId, book.id)
    assert.equal(subtopic.parentId, topic.id)
    await page.getByRole('treeitem', { name: 'Vectors', exact: true }).hover()
    await button('New note in Vectors').click()
    await page.getByRole('textbox', { name: 'Note title' }).fill('Velocity')
    await saved()
    assert.equal((await call('tree')).find((n) => n.kind === 'note').title, 'Velocity')
  })

  await step('formats and autosaves text', async () => {
    await editor().click()
    const placeholder = () => editor().evaluate((el) => getComputedStyle(el.firstElementChild, '::before').content)
    assert.match(await placeholder(), /Start writing/)
    await page.keyboard.type('Velocity is a vector')
    await page.keyboard.press('Enter')
    // The line being typed on is empty, but the note isn't.
    const hints = () => editor().evaluate((el) => [...el.children].map((child) => getComputedStyle(child, '::before').content).join())
    assert.doesNotMatch(await hints(), /Start writing/)
    await page.keyboard.type('Speed is a vector')
    await page.keyboard.press('Shift+Home')
    await page.getByRole('button', { name: /^Highlighter/ }).click()
    await page.getByRole('button', { name: 'Highlight: pink' }).click()
    await page.getByRole('button', { name: 'Text colour' }).click()
    await page.getByRole('button', { name: 'Text: red' }).click()
    await page.keyboard.press('Control+b')
    await page.locator('.tiptap strong', { hasText: 'Speed is a vector' }).waitFor()
    assert.equal(await page.locator('.tiptap mark[data-highlight=pink]').count() > 0, true)
    assert.equal(await page.locator('.tiptap [data-colour=red]').count() > 0, true)
    await page.keyboard.press('End')
    await page.keyboard.press('Control+b')
    await page.keyboard.press('Enter')
    const size = page.getByRole('button', { name: 'Font size' })
    const setSize = async (name) => {
      await size.click()
      await shot('01-sizes')
      await page.getByRole('button', { name, exact: true }).click()
    }
    await setSize('24')
    await page.keyboard.type('Big words')
    await page.waitForFunction(() => document.querySelector('.tiptap [data-size="24"]')?.textContent === 'Big words')
    assert.equal(await page.locator('.tiptap [data-size="24"]').evaluate((el) => getComputedStyle(el).fontSize), '32px')
    assert.match(await size.textContent(), /24/)
    await page.keyboard.press('Shift+Home')
    await setSize('Normal')
    assert.equal(await page.locator('.tiptap [data-size]').count(), 0)
    await setSize('12')
    await page.locator('.tiptap [data-size="12"]', { hasText: 'Big words' }).waitFor()
    await shot('01-text')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await setSize('Normal')
    await page.waitForTimeout(1500)
    await saved()
    const note = (await call('tree')).find((n) => n.kind === 'note')
    const content = JSON.stringify((await call('getNote', note.id)).content)
    assert.match(content, /Speed is a vector/)
    assert.match(content, /"type":"fontSize","attrs":{"size":"12"}/)
  })

  await step('adds equations, including chemistry', async () => {
    await page.keyboard.press('Control+m')
    const field = modal().locator('math-field')
    await field.waitFor()
    await field.click()
    await page.keyboard.type('v=s/t')
    await page.waitForTimeout(200)
    assert.match(await modal().locator('textarea').inputValue(), /v=\\frac\{?s\}?\{?t\}?/)
    await shot('02-equation')
    await button('Insert', modal()).click()
    await page.locator('.tiptap .katex').first().waitFor()
    await page.keyboard.press('Control+m')
    await button('Chemistry', modal()).click()
    // Chemistry is typed in the same box as maths, and numbers and states go in the subscript.
    await modal().locator('math-field').click()
    await page.waitForTimeout(150)
    await page.keyboard.type('2H2+O2->2H2O(l)', { delay: 5 })
    await page.waitForTimeout(200)
    const chemistry = await modal().locator('textarea').inputValue()
    assert.match(chemistry, /^\{\\rm /)
    assert.match(chemistry, /O_\{?2\}?\\rightarrow/)
    assert.match(chemistry, /O_\{\(l\)\}/)
    await shot('03-chemistry')
    await button('Insert', modal()).click()
    assert.equal(await page.locator('.tiptap .katex-error').count(), 0)
    assert.ok(await page.locator('.tiptap .katex').count() >= 2)

    // Alt+= adds an equation in the note, and a~ puts a tilde under a. Escape takes the empty equation away again.
    await page.keyboard.press('Alt+Equal')
    const inPlace = page.locator('.tiptap math-field')
    await inPlace.waitFor()
    await page.waitForTimeout(150)
    await page.keyboard.type('a~', { delay: 20 })
    await page.waitForTimeout(150)
    assert.match(await inPlace.evaluate((el) => el.value), /\\underset\{\\sim\}\{a\}/)
    await page.keyboard.press('Escape')
    await inPlace.waitFor({ state: 'detached' })
    assert.equal(await page.locator('.tiptap .inline-math').count(), 2)
  })

  await step('types words, units and degrees in equations, and edits them in the note', async () => {
    const latex = async () => {
      await page.waitForTimeout(1300)
      await saved()
      const note = (await call('tree')).find((n) => n.kind === 'note')
      return [...JSON.stringify((await call('getNote', note.id)).content).matchAll(/"latex":("(?:[^"\\\\]|\\\\.)*")/g)].map((m) => JSON.parse(m[1]))
    }
    const EXAMPLE = '\\mathrm{ms}^{-1}\\:@\\:69^{\\circ}\\:\\text{below}\\:\\text{the}\\:\\text{horizontal}'
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Control+m')
    await modal().locator('math-field').click()
    await page.waitForTimeout(150)
    await page.keyboard.type('ms^-1 @ 69* below the horizontal', { delay: 5 })
    await shot('03-words')
    await button('Insert', modal()).click()
    await page.waitForFunction(() => document.querySelectorAll('.tiptap .inline-math').length === 3)
    assert.equal((await latex())[2], EXAMPLE)

    const equation = (i) => page.locator('.tiptap .inline-math').nth(i)
    // Playwright can miss text that's made of several boxes, so this clicks the middle like a person would.
    const edit = async (i) => {
      const box = await equation(i).boundingBox()
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    }
    const field = page.locator('.tiptap math-field')
    // MathLive needs a moment before it takes keys.
    const ready = async () => {
      await field.waitFor()
      await page.waitForTimeout(150)
    }
    await edit(0)
    await ready()
    assert.equal(await modal().count(), 0)
    await page.keyboard.type('+2*3', { delay: 20 })
    assert.match((await latex())[0], /2\\cdot\s?3/)
    await shot('03-in-note')
    await page.keyboard.press('Control+b')
    await page.keyboard.press('Escape')
    await field.waitFor({ state: 'detached' })
    assert.match((await latex())[0], /^v=\\frac\{?s\}?\{?t\}?$/)

    await edit(0)
    await ready()
    await page.keyboard.press('Control+a')
    await page.keyboard.type('25 ms^-1 @ 69* below the horizontal', { delay: 5 })
    await page.keyboard.press('Enter')
    await field.waitFor({ state: 'detached' })
    assert.equal((await latex())[0], `25\\:${EXAMPLE}`)
    // The cursor is after the equation.
    await page.keyboard.type('after')
    await page.waitForFunction(() => document.querySelector('.tiptap').textContent.includes('after'))
    for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace')
    assert.equal(await page.locator('.tiptap .inline-math').count(), 3)
    await shot('03-edited')

    // Clicking somewhere else keeps the change, including the last word and degrees.
    await edit(0)
    await ready()
    await page.keyboard.press('Control+a')
    await page.keyboard.type('theta = 30*')
    await page.locator('.tiptap p', { hasText: 'Velocity is a vector' }).click()
    await field.waitFor({ state: 'detached' })
    assert.equal((await latex())[0], '\\theta\\:=\\:30^{\\circ}')

    await edit(0)
    await button('Open full equation editor').click()
    assert.equal(await modal().locator('textarea').inputValue(), '\\theta\\:=\\:30^{\\circ}')
    assert.equal(await field.count(), 0)
    await modal().locator('textarea').fill('v=\\frac{s}{t}')
    await button('Save', modal()).click()
    assert.equal((await latex())[0], 'v=\\frac{s}{t}')

    // Chemistry is edited in the note too.
    const chemistry = (await latex())[1]
    await edit(1)
    await ready()
    await page.keyboard.press('Escape')
    await field.waitFor({ state: 'detached' })
    assert.equal((await latex())[1], chemistry)

    // Clearing an equation removes it.
    await edit(2)
    await ready()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Delete')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelectorAll('.tiptap .inline-math').length === 2)

    await page.keyboard.press('Control+End')
    await page.keyboard.press('Control+m')
    await modal().locator('math-field').click()
    await page.waitForTimeout(150)
    await page.keyboard.type('F=ma')
    await modal().getByRole('checkbox').check()
    await button('Insert', modal()).click()
    const block = page.locator('.tiptap .block', { has: page.locator('.math-block, .equation-field') })
    await block.dblclick()
    await ready()
    await page.keyboard.type(' = 5 N')
    await shot('03-block')
    await page.keyboard.press('Enter')
    await field.waitFor({ state: 'detached' })
    assert.equal((await latex()).at(-1), 'F=ma\\:=\\:5\\:\\mathrm{N}')
    await page.keyboard.type('Below')
    await page.locator('.tiptap p', { hasText: 'Below' }).waitFor()
    await block.hover()
    await button('Delete equation').click()
    await page.waitForFunction(() => !document.querySelector('.tiptap .math-block'))
  })

  await step('adds tables', async () => {
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Table', exact: true }).click()
    await page.locator('.tiptap table').waitFor()
    for (const text of ['Quantity', 'Type', 'Unit', 'Velocity', 'Vector', 'm/s', 'Speed', 'Scalar', 'm/s']) {
      await page.keyboard.type(text)
      await page.keyboard.press('Tab')
    }
    assert.equal(await page.locator('.tiptap tr').count(), 4)
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+End')
  })

  await step('plots graphs from formulas', async () => {
    await page.keyboard.press('Control+End')
    await page.getByRole('button', { name: 'Graph', exact: true }).first().click()
    await modal().getByRole('textbox', { name: 'Function 1', exact: true }).fill('2sin(x)')
    await modal().locator('path.graph-curve, .graph-curve').first().waitFor()
    await shot('04-graph')
    await button('Insert', modal()).click()
    await page.locator('.tiptap .graph-curve').first().waitFor()
  })

  await step('draws, erases and undoes sketches', async () => {
    await page.keyboard.press('Control+End')
    await page.getByRole('button', { name: 'Sketch', exact: true }).click()
    const pad = modal().locator('.sketch-pad svg')
    const box = await pad.boundingBox()
    const at = (x, y) => [box.x + box.width * x, box.y + box.height * y]
    const drag = async (...points) => {
      await page.mouse.move(...at(...points[0]))
      await page.mouse.down()
      for (const point of points.slice(1)) await page.mouse.move(...at(...point), { steps: 8 })
      await page.mouse.up()
    }
    const shapes = () => pad.locator(':scope > *').count()
    const blank = await shapes()
    await drag([0.2, 0.8], [0.4, 0.3], [0.7, 0.6])
    const one = await shapes()
    assert.ok(one > blank)
    const tools = modal().getByRole('group', { name: 'Drawing tools' })
    await tools.getByRole('button', { name: /line/i }).first().click()
    await drag([0.1, 0.5], [0.9, 0.5])
    await shot('05-sketch')
    await tools.getByRole('button', { name: /rase/i }).click()
    const before = await shapes()
    await drag([0.85, 0.35], [0.85, 0.65])
    assert.ok(await shapes() < before, 'The eraser didn’t remove the line')
    await page.keyboard.press('Control+z')
    assert.equal(await shapes(), before, 'Undo didn’t bring the line back')
    await button('Insert', modal()).click()
    await page.locator('.tiptap .sketch').waitFor()
    await saved()
  })

  await step('stores pasted images on this PC', async () => {
    await page.keyboard.press('Control+End')
    await editor().evaluate(async (element) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 400, height: 120 })
      const context = canvas.getContext('2d')
      context.fillStyle = 'teal'
      context.fillRect(0, 0, 400, 120)
      const blob = await new Promise((done) => canvas.toBlob(done))
      const data = new DataTransfer()
      data.items.add(new File([blob], 'photo.png', { type: 'image/png' }))
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })
    const image = page.locator('.tiptap img[src^="livenote-asset:"]')
    await image.waitFor()
    await page.waitForFunction(() => document.querySelector('.tiptap img[src^="livenote-asset:"]').naturalWidth === 400)
    await page.locator('.editor-scroll').first().evaluate((el) => { el.scrollTop = 0 })
    await page.mouse.move(5, 5)
    await shot('06-note')
    await page.locator('.editor-scroll').first().evaluate((el) => { el.scrollTop = el.scrollHeight })
    await shot('07-note-end')
    await page.locator('.editor-scroll').first().evaluate((el) => { el.scrollTop = 0 })
  })

  await step('chats, and only changes the note when asked', async () => {
    await page.locator('.tiptap p').nth(0).click()
    await page.keyboard.press('End')
    await page.locator('.top-bar').getByRole('button', { name: 'AI' }).click()
    chatReply = GRAPH
    const before = await editor().innerHTML()
    await page.getByRole('textbox', { name: 'Message' }).fill('Graph a parabola')
    await page.keyboard.press('Enter')
    await page.locator('.chat .graph-curve').waitFor()
    assert.match(JSON.stringify(requests.at(-1).messages), /Velocity is a vector/)
    assert.equal(await page.locator('.tiptap .graph').count(), 1)
    assert.equal(await editor().innerHTML(), before)
    await shot('08-chat')
    await page.locator('.chat').getByRole('button', { name: 'Insert', exact: true }).click()
    await page.waitForFunction(() => document.querySelectorAll('.tiptap .graph').length === 2)
  })

  await step('summarises long replies before adding them to the note', async () => {
    const words = 'Velocity is how quickly displacement changes. '.repeat(25)
    chatReply = `${words}\n\n$$v = \\frac{s}{t}$$\n\n${GRAPH}`
    await page.getByRole('textbox', { name: 'Message' }).fill('Tell me about velocity')
    await page.keyboard.press('Enter')
    await button('Insert summary').waitFor()
    assert.equal(await page.locator('.chat').getByRole('button', { name: 'Insert', exact: true }).count(), 0)
    const before = await editor().innerHTML()
    chatReply = '- A short summary\n\n[[1]]'
    await button('Insert summary').click()
    await page.locator('.chat').getByText('A short summary').waitFor()
    assert.match(JSON.stringify(requests.at(-1).messages), /\[\[2\]\]/)
    assert.doesNotMatch(JSON.stringify(requests.at(-1).messages.at(-1)), /xMin/)
    await page.waitForFunction(() => document.querySelectorAll('.chat .graph-curve').length >= 3)
    assert.equal(await editor().innerHTML(), before)
    await shot('08-summary')
    const equations = await page.locator('.tiptap .math-block').count()
    await page.locator('.chat').getByRole('button', { name: 'Insert', exact: true }).last().click()
    await page.locator('.tiptap', { hasText: 'A short summary' }).waitFor()
    assert.equal(await page.locator('.tiptap .math-block').count(), equations + 1)
    assert.equal(await page.locator('.tiptap .graph').count(), 3)
    assert.equal(await page.locator('.tiptap', { hasText: 'how quickly displacement changes' }).count(), 0)
    await page.keyboard.press('Control+z')
    await page.waitForFunction(() => document.querySelectorAll('.tiptap .graph').length === 2)
    chatReply = ''
  })

  await step('stops a reply', async () => {
    chatReply = 'HANG'
    await page.getByRole('textbox', { name: 'Message' }).fill('Wait')
    await page.keyboard.press('Enter')
    await page.locator('.working').waitFor()
    await page.locator('.composer').getByRole('button', { name: 'Stop' }).click()
    await page.locator('.working').waitFor({ state: 'detached' })
    chatReply = ''
  })

  await step('checks selected text and replaces it with a suggestion', async () => {
    const line = page.locator('.tiptap p', { hasText: 'Speed is a vector' }).first()
    await line.click({ clickCount: 3 })
    await page.getByText('Using the selected text').waitFor()
    await page.locator('.quick-actions').getByRole('button', { name: 'Check' }).click()
    await page.locator('.verdict.incorrect').waitFor()
    assert.match(JSON.stringify(requests.at(-1).messages), /Speed is a vector/)
    assert.equal(await page.locator('.verdict.correct').count(), 1)
    await page.locator('.claims').scrollIntoViewIfNeeded()
    await shot('09-check')
    await page.locator('.claim').getByRole('button', { name: 'Replace' }).first().click()
    await page.locator('.tiptap', { hasText: 'Speed is a scalar.' }).waitFor()
    await saved()
  })

  await step('searches notes', async () => {
    await page.keyboard.press('Control+k')
    await modal().getByRole('textbox').or(modal().getByRole('searchbox')).or(modal().getByRole('combobox')).first().fill('scalar')
    await modal().locator('.snippet mark').first().waitFor()
    await shot('10-search')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('dialog[open]'))
  })

  await step('makes and reviews flashcards', async () => {
    await button('Practice').click()
    await page.getByRole('heading', { name: 'Practice', exact: true }).waitFor()
    await button('Create practice').click()
    await shot('11-create')
    await button('Create', modal()).click()
    await page.locator('.flashcard').waitFor()
    await page.waitForFunction(() => !document.querySelector('dialog[open]'))
    await page.locator('.session-head').getByRole('button').first().click()
    await page.getByRole('button', { name: 'Review 2 due cards' }).click()
    await page.locator('.flashcard').waitFor()
    await page.keyboard.press('Space')
    await page.locator('.flashcard-back').waitFor()
    await shot('12-flashcard')
    await page.keyboard.press('3')
    await page.locator('.flashcard-back').waitFor({ state: 'detached' })
    await page.locator('.session-head').getByRole('button').first().click()
    await page.getByRole('button', { name: 'Review 1 due card', exact: true }).waitFor()
  })

  const create = async (kind) => {
    await button('Create practice').click()
    await modal().getByRole('radio', { name: kind }).check()
    await modal().getByRole('spinbutton').fill('2')
    await button('Create', modal()).click()
    await page.locator('.question').waitFor()
  }

  await step('makes and marks a quiz', async () => {
    await create(/Quick quiz/)
    await page.locator('.options button', { hasText: 'Velocity' }).click()
    const check = page.getByRole('button', { name: /^Check/ })
    if (await check.count()) await check.click()
    await page.locator('.options .right').waitFor()
    await shot('13-quiz')
    await page.locator('.session-head').getByRole('button').first().click()
  })

  await step('marks exam-style answers with equations, sketches and photos, and grades essays', async () => {
    await create(/Exam-style/)
    const answer = page.locator('.answer-editor .tiptap')
    await answer.click()
    await page.keyboard.type('v = 14 m/s $v=u+at$ ')
    await page.locator('.answer-editor .katex').waitFor()
    await page.locator('.answer-editor').getByRole('button', { name: 'Sketch', exact: true }).click()
    const box = await modal().locator('.sketch-pad svg').boundingBox()
    await page.mouse.move(box.x + 100, box.y + 100)
    await page.mouse.down()
    await page.mouse.move(box.x + 300, box.y + 200, { steps: 8 })
    await page.mouse.up()
    await button('Insert', modal()).click()
    await page.locator('.answer-editor .sketch').waitFor()
    await button('Next').click()
    await page.getByText('Graded using performance standards').waitFor()
    await answer.click()
    await page.keyboard.type('Vectors have a direction.')
    const photo = await page.evaluate(() => Object.assign(document.createElement('canvas'), { width: 300, height: 200 }).toDataURL('image/jpeg'))
    const chooser = page.waitForEvent('filechooser')
    await button('Add a photo of your work').click()
    await (await chooser).setFiles({ name: 'work.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(photo.split(',')[1], 'base64') })
    await page.locator('.answer-editor img[src^="livenote-asset:"]').waitFor()
    await button('Mark answers').click()
    await page.locator('.mark-result', { hasText: 'B+' }).waitFor()
    await page.getByText('No performance standards were found').waitFor()
    await shot('32-essay')
    await button('Previous').click()
    await page.getByText('2/3').first().waitFor()
    const [marks, essay] = requests.slice(-2).map((r) => r.messages)
    assert.equal(marks.at(-1).images.length, 1)
    assert.match(JSON.stringify(marks), /v=u\+at/)
    assert.equal(essay.at(-1).images.length, 1)
    assert.match(JSON.stringify(essay), /Vectors have a direction/)
    await page.locator('.mark-result').first().scrollIntoViewIfNeeded()
    await shot('14-exam')
    await page.locator('.session-head').getByRole('button', { name: /back|practice|close/i }).first().click()
    await page.getByRole('heading', { name: 'Practice', exact: true }).waitFor()
    await shot('15-practice')
  })

  await step('saves a summary sheet as a note', async () => {
    chatReply = '# Motion summary\n\n- Velocity is a **vector**\n- $$v = u + at$$'
    await button('Create practice').click()
    await modal().getByRole('radio', { name: /Summary/ }).check()
    await button('Create', modal()).click()
    await page.locator('.tiptap', { hasText: 'Motion summary' }).waitFor()
    await page.waitForFunction(() => !document.querySelector('dialog[open]'))
    await page.getByRole('treeitem', { name: 'Velocity', exact: true }).click()
    await page.locator('.tiptap', { hasText: 'Speed is a scalar.' }).waitFor()
  })

  await step('exports a note as a PDF', async () => {
    const file = join(temp, 'note.pdf')
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, file)
    await button('Note options').click()
    await page.getByRole('menuitem', { name: 'Export PDF' }).click()
    for (let i = 0; i < 100 && !existsSync(file); i++) await page.waitForTimeout(100)
    await page.waitForTimeout(500)
    assert.equal(readFileSync(file).subarray(0, 5).toString(), '%PDF-')
    assert.ok(readFileSync(file).length > 20_000)
    if (LIVENOTE_SHOTS) cpSync(file, join(LIVENOTE_SHOTS, 'note.pdf'))
  })

  await step('records from the microphone', async () => {
    await page.locator('.top-bar').getByRole('button', { name: 'Transcript' }).click()
    if (!LIVENOTE_SPEECH) return
    await button('Start recording').click()
    await button('I have permission', modal()).click()
    await page.locator('.record.active').waitFor()
    await page.locator('.segment').first().waitFor({ timeout: 60_000 })
    await page.waitForTimeout(6_000)
    await page.locator('.record-bar').getByRole('button', { name: 'Stop' }).click()
    await button('Start recording').waitFor()
    await page.waitForTimeout(4_000)
    console.log('  Heard:', (await page.locator(".segment").allTextContents()).join(' '))
    await shot('16-transcript')
  })

  await step('has usable settings, history and trash screens', async () => {
    await button('Settings').click()
    const sections = modal().locator('nav button')
    for (let i = 0; i < await sections.count(); i++) {
      await sections.nth(i).click()
      await shot(`17-settings-${i}`)
    }
    await button('Updates', modal()).click()
    await button('Check for updates', modal()).waitFor()
    await modal().getByText('Updates only work in the installed app.').waitFor()
    assert.equal(await button('Check for updates', modal()).isDisabled(), true)
    await page.keyboard.press('Escape')
    await button('Note options').click()
    await page.getByRole('menuitem', { name: 'Page history' }).click()
    await modal().locator('.history').or(modal().locator('.modal-body')).first().waitFor()
    await shot('18-history')
    await page.keyboard.press('Escape')
    const row = page.getByRole('treeitem', { name: 'Vectors', exact: true })
    await row.hover()
    await button('Options for Vectors').click()
    await shot('19-menu')
    await page.getByRole('menuitem', { name: 'Move to trash' }).click()
    await row.waitFor({ state: 'detached' })
    await button('Trash').click()
    await shot('20-trash')
    await modal().getByRole('button', { name: /Restore/ }).first().click()
    await page.keyboard.press('Escape')
    await row.waitFor()
    await page.getByRole('treeitem', { name: 'Velocity', exact: true }).click()
    await page.locator('.tiptap', { hasText: 'Speed is a scalar.' }).waitFor()
  })

  await step('adds a summary of the selected part of a transcript', async () => {
    const { id } = (await call('tree')).find((n) => n.title === 'Velocity' && n.kind === 'note')
    const db = new DatabaseSync(join(dataDir, 'livenote.db'), { timeout: 5000 })
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run('test-session', id, Date.now())
    for (const [i, text] of ['Displacement has a direction.', 'Homework is question five.'].entries()) {
      const row = db.prepare('INSERT INTO segments (session_id, at, text) VALUES (?, ?, ?)').run('test-session', i * 5000, text)
      db.prepare('INSERT INTO segment_search (rowid, body) VALUES (?, ?)').run(row.lastInsertRowid, text)
    }
    db.close()
    await page.getByRole('treeitem', { name: 'Velocity summary', exact: true }).click()
    await page.locator('.tiptap', { hasText: 'Motion summary' }).waitFor()
    await page.getByRole('treeitem', { name: 'Velocity', exact: true }).click()
    await page.locator('.tiptap', { hasText: 'Speed is a scalar.' }).waitFor()
    const before = await editor().textContent()
    await page.locator('.segment', { hasText: 'question five' }).click()
    await page.getByText('Using 1 selected').waitFor()
    await shot('54-transcript')
    chatReply = '- Do question five'
    await button('Insert summary').click()
    await page.locator('.chat').getByText('Do question five').waitFor()
    const sent = JSON.stringify(requests.at(-1).messages)
    assert.match(sent, /Homework is question five/)
    assert.doesNotMatch(sent, /Displacement has a direction/)
    assert.equal(await editor().textContent(), before)
    const reply = page.locator('.chat .message.assistant').last()
    await button('Dismiss', reply).waitFor()
    await shot('55-transcript-summary')
    await button('Insert', reply).click()
    await page.locator('.tiptap', { hasText: 'Do question five' }).waitFor()
    assert.equal(await page.locator('.tiptap', { hasText: 'Homework is question five' }).count(), 0)
    await page.keyboard.press('Control+z')
    await page.waitForFunction(() => !document.querySelector('.tiptap').textContent.includes('Do question five'))
    chatReply = ''
    await page.locator('.top-bar').getByRole('button', { name: 'Transcript' }).click()
  })

  await step('restores an earlier version of a page', async () => {
    await page.getByRole('treeitem', { name: 'Velocity summary', exact: true }).click()
    await page.locator('.tiptap', { hasText: 'Motion summary' }).waitFor()
    await editor().click()
    await page.keyboard.press('Control+a')
    await page.keyboard.type('Everything was replaced')
    await page.waitForTimeout(1500)
    await saved()
    await button('Note options').click()
    await page.getByRole('menuitem', { name: 'Page history' }).click()
    await modal().locator('.preview', { hasText: 'Motion summary' }).waitFor()
    await shot('27-version')
    await button('Restore this version', modal()).click()
    await page.locator('.page .tiptap', { hasText: 'Motion summary' }).waitFor()
    assert.equal(await page.locator('.page .tiptap', { hasText: 'Everything was replaced' }).count(), 0)
    await page.getByRole('treeitem', { name: 'Velocity', exact: true }).click()
    await page.locator('.tiptap', { hasText: 'Speed is a scalar.' }).waitFor()
  })

  await step('imports an outline and quotes it when checking notes', async () => {
    const bad = join(temp, 'broken.pdf')
    writeFileSync(bad, 'This is not a PDF')
    const choose = (...filePaths) => app.evaluate(({ dialog }, paths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths })
    }, filePaths)
    await button('Settings').click()
    await modal().locator('nav').getByRole('button', { name: 'Courses' }).click()
    await button('Add a subject', modal()).click()
    await modal().getByLabel('Subject', { exact: true }).fill('Physics')
    await button('Add without an outline', modal()).click()
    await choose(bad)
    await button('Import outline', modal()).click()
    // Messages must be usable while a dialog is open.
    const toast = page.locator('.toast.error', { hasText: 'broken.pdf' })
    await toast.waitFor()
    await shot('28-import-error')
    await button('Dismiss', toast).click()
    await toast.waitFor({ state: 'detached' })
    await choose(join(temp, 'note.pdf'))
    await button('Import outline', modal()).click()
    await modal().locator('.list-row', { hasText: 'Outline' }).waitFor()
    await button('Import past exams', modal()).click()
    await modal().locator('.list-row', { hasText: 'Past exam' }).waitFor()
    await shot('30-subjects')
    await page.keyboard.press('Escape')

    await page.getByRole('treeitem', { name: 'Physics', exact: true }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Choose course…' }).click()
    await modal().getByRole('combobox').selectOption({ label: 'Physics (Stage 2)' })
    await button('Save', modal()).click()
    await page.waitForFunction(() => !document.querySelector('dialog[open]'))

    inOutline = true
    await page.locator('.top-bar').getByRole('button', { name: 'AI', exact: true }).click()
    await page.locator('.tiptap p', { hasText: 'Velocity is a vector' }).first().click({ clickCount: 3 })
    await page.getByText('Using the selected text').waitFor()
    await page.locator('.quick-actions').getByRole('button', { name: 'Check' }).click()
    await page.locator('.claim summary').click()
    await page.locator('.claim .quote', { hasText: 'Velocity is a vector' }).waitFor()
    // A made-up quote isn't shown as a source.
    await page.getByText('The AI’s quote couldn’t be found in the outline').waitFor()
    assert.match(JSON.stringify(requests.at(-1).messages), /Speed is a scalar/)
    await page.locator('.claim').last().scrollIntoViewIfNeeded()
    await shot('31-outline-check')
  })

  await step('finds and downloads the course for a new notebook', async () => {
    const pdf = readFileSync(join(temp, 'note.pdf')).toString('base64')
    await app.evaluate((_electron, file) => {
      const pages = {
        '/studying/subjects': '<a href="/studying/subjects/chemistry">Chemistry</a><a href="/studying/subjects/physics">Physics</a>',
        '/web/chemistry': '<a href="/documents/1/a.pdf">Stage 1 Chemistry Subject Outline.pdf 1MB</a><a href="/documents/1/b.pdf">Stage 2 Chemistry Subject Outline.pdf 1MB</a><a href="/documents/1/c.pdf">Stage 2 Chemistry Subject Outline (for teaching in 2020).pdf 1MB</a>',
        '/documents/1/b.pdf': Buffer.from(file, 'base64')
      }
      globalThis.fetch = async (url) => {
        const body = pages[new URL(url).pathname]
        return new Response(body ?? '', { status: body ? 200 : 404 })
      }
    }, pdf)
    await button('New notebook').click()
    await page.getByRole('textbox', { name: 'Name' }).fill('Year 12 Chem')
    await page.keyboard.press('Enter')
    await modal().getByText('Stage 2 Chemistry Subject Outline', { exact: true }).first().waitFor()
    await shot('32-course')
    await button('Download outline', modal()).click()
    await page.locator('.toast', { hasText: 'Chemistry is ready.' }).waitFor()
    const subject = (await call('subjects')).find((s) => s.name === 'Chemistry')
    assert.equal(subject.stage, 'Stage 2')
    assert.deepEqual(subject.docs.map((d) => d.name), ['Stage 2 Chemistry Subject Outline'])
    const book = (await call('tree')).find((n) => n.title === 'Year 12 Chem')
    assert.equal(book.subjectId, subject.id)
    // Other names don't ask anything.
    await button('New notebook').click()
    await page.getByRole('textbox', { name: 'Name' }).fill('Shopping')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(400)
    assert.equal(await page.locator('dialog[open]').count(), 0)
    for (const node of (await call('tree')).filter((n) => ['Year 12 Chem', 'Shopping'].includes(n.title))) await call('trashNode', node.id)
    await call('purge')
    await call('deleteSubject', subject.id)
    await app.evaluate(() => { globalThis.fetch = globalThis.realFetch })
    if (LIVENOTE_ONLINE) {
      const failed = []
      for (const region of ['SA', 'NT', 'VIC', 'QLD', 'WA', 'TAS', 'ACT', 'NSW']) {
        try {
          await call('setSettings', { region })
          const courses = await call('listCourses')
          const course = courses.find((c) => /^physics\b/i.test(c.name))
          const stage = { SA: 'Stage 2', NT: 'Stage 2', VIC: 'Units 3 and 4', QLD: 'Units 3 and 4' }[region] ?? 'Year 12'
          const { outlines } = await call('listOutlines', course.id, stage)
          const outline = outlines.find((o) => !o.stage || o.stage === stage)
          const id = await call('addSubject', `Physics ${region}`, stage)
          await call('downloadOutline', id, outline.title, outline.url)
          console.log(`  ${region}: ${courses.length} courses, downloaded “${outline.title}”`)
          await call('deleteSubject', id)
        } catch (error) {
          failed.push(`${region}: ${error.message}`)
        }
      }
      await call('setSettings', { region: 'SA' })
      assert.deepEqual(failed, [])
    }
    await page.reload()
    await page.locator('.app').waitFor()
  })

  await step('encrypts and deletes the Claude API key', async () => {
    const secret = 'not-a-real-key-12345'
    await call('setClaudeKey', secret)
    assert.equal(await call('hasClaudeKey'), true)
    assert.ok(!readFileSync(join(dataDir, 'claude-key.bin')).includes(secret))
    await call('setClaudeKey', '')
    assert.equal(await call('hasClaudeKey'), false)
  })

  await step('creates an account, resets its password and deletes it', async () => {
    const field = (name) => modal().getByLabel(name, { exact: true })
    const signedIn = () => modal().getByText('Signed in as sam@example.com').waitFor()
    await button('Settings').click()
    await button('Account', modal()).click()
    await field('Email').fill('sam@example.com')
    await field('Password').fill('correct horse')
    await shot('21-account-create')
    await button('Create account', modal()).click()
    await field('Code').fill('000000')
    await button('Confirm', modal()).click()
    await modal().getByRole('alert').getByText('wrong or has expired').waitFor()
    await field('Code').fill(CODE)
    await button('Confirm', modal()).click()
    await signedIn()
    await shot('21-account')
    assert.ok(!readFileSync(join(dataDir, 'account.bin')).includes('sam@example.com'))
    await button('Sign out', modal()).click()
    await button('I already have an account', modal()).click()
    await field('Email').fill('sam@example.com')
    await field('Password').fill('wrong horse')
    await button('Sign in', modal()).click()
    await modal().getByRole('alert').getByText('don’t match').waitFor()
    await button('Forgot password', modal()).click()
    await button('Send code', modal()).click()
    await field('Code').fill(CODE)
    await field('New password').fill('battery staple')
    await shot('21-account-reset')
    await button('Save password', modal()).click()
    await signedIn()
    await field('Your password').fill('battery staple')
    await button('Delete account', modal()).click()
    await modal().getByRole('heading', { name: 'Create an account' }).waitFor()
    assert.equal(await call('account'), null)
    assert.equal(accountServer.users.size, 0)
    await page.keyboard.press('Escape')
  })

  await step('backs up and restores everything', async () => {
    const backups = async () => {
      await button('Settings').click()
      await modal().locator('nav').getByRole('button', { name: 'Backups' }).click()
    }
    await backups()
    await button('Back up now', modal()).click()
    await page.locator('.toast', { hasText: 'Backup saved.' }).waitFor()
    await page.keyboard.press('Escape')
    const before = await call('tree')
    await call('trashNode', before.find((n) => n.kind === 'notebook').id)
    assert.equal((await call('tree')).length, 0)
    await backups()
    await modal().getByRole('button', { name: /^Restore the backup/ }).first().click()
    await button('Restore', modal()).click()
    await page.waitForFunction(() => !document.querySelector('dialog[open]'))
    await page.getByRole('treeitem', { name: 'Velocity', exact: true }).click()
    await page.locator('.tiptap', { hasText: 'Speed is a scalar.' }).waitFor()
    assert.deepEqual((await call('tree')).map((n) => n.id).sort(), before.map((n) => n.id).sort())
    await page.locator('.tiptap img[src^="livenote-asset:"]').first().evaluate((image) => image.decode())
  })

  await step('keeps working after changes can’t be saved', async () => {
    await app.evaluate(({ dialog }) => {
      globalThis.warnings = []
      dialog.showMessageBox = async (_window, options) => {
        globalThis.warnings.push(options.message)
        return { response: 0 }
      }
    })
    const lock = new DatabaseSync(join(dataDir, 'livenote.db'))
    lock.exec('BEGIN IMMEDIATE')
    try {
      await editor().click()
      await page.keyboard.press('Control+End')
      await page.keyboard.type('Typed while locked')
      await page.locator('.save-state.error').waitFor({ timeout: 20_000 })
      await app.evaluate(({ BrowserWindow }) => { setTimeout(() => BrowserWindow.getAllWindows()[0].close(), 0) })
      for (let i = 0; i < 200 && !(await app.evaluate(() => globalThis.warnings.length)); i++) await page.waitForTimeout(100)
      assert.deepEqual(await app.evaluate(() => globalThis.warnings), ['Your latest changes couldn’t be saved'])
    } finally {
      lock.exec('ROLLBACK')
      lock.close()
    }
    await page.keyboard.type(' and after')
    await page.locator('.save-state.saved').waitFor({ timeout: 20_000 })
    const note = (await call('tree')).find((n) => n.title === 'Velocity')
    assert.match(JSON.stringify(await call('getNote', note.id)), /Typed while locked and after/)
  })

  await step('works in the dark theme and at the smallest size', async () => {
    await call('setSettings', { theme: 'dark' })
    await page.waitForFunction(() => matchMedia('(prefers-color-scheme: dark)').matches)
    await page.locator('.top-bar').getByRole('button', { name: 'AI' }).click()
    await shot('21-dark')
    await resize(760, 520)
    await page.waitForTimeout(300)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    const outside = await page.evaluate(() => [...document.querySelectorAll('.top-bar button')]
      .filter((b) => b.offsetParent && b.getBoundingClientRect().right > innerWidth).map((b) => b.textContent))
    assert.deepEqual(outside, [])
    await shot('22-small')
    await button('Sketch').click()
    await shot('23-small-sketch')
    await page.keyboard.press('Escape')
    await button('Graph').first().click()
    await shot('24-small-graph')
    await page.keyboard.press('Escape')
    await button('Settings').click()
    await shot('25-small-settings')
    await page.keyboard.press('Escape')
    await button('Practice').click()
    await shot('26-small-practice')
    await button('Notes').click()
  })

  await step('saves the latest typing when it closes, and opens the same note again', async () => {
    await editor().click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type('Typed just before closing')
    const closed = app.waitForEvent('close')
    await app.evaluate(({ BrowserWindow }) => { setTimeout(() => BrowserWindow.getAllWindows()[0].close(), 0) })
    await closed
    await open()
    await page.locator('.tiptap', { hasText: 'Typed just before closing' }).waitFor()
    await page.locator('.tiptap .graph-curve').first().waitFor()
  })

  const graphs = () => page.locator('.tiptap .graph')
  const message = () => page.getByRole('textbox', { name: 'Message' })
  const lastReply = () => page.locator('.chat .message.assistant').last()
  const graphNote = async () => {
    await page.waitForTimeout(1500)
    await saved()
    const { id } = (await call('tree')).find((n) => n.title === 'Reaction graphs')
    return { id, graphs: (await call('getNote', id)).content.content.filter((n) => n.type === 'graph').map((n) => n.attrs.spec) }
  }

  await step('draws accurate vectors without AI, and edits them by hand', async () => {
    await call('setSettings', { theme: 'light' })
    await resize(1280, 860)
    await page.getByRole('treeitem', { name: 'Vectors', exact: true }).hover()
    await button('New note in Vectors').click()
    await page.getByRole('textbox', { name: 'Note title' }).fill('Vector graphs')
    await saved()
    await editor().click()
    await page.keyboard.type('Projectiles')
    if (!(await message().isVisible())) await page.locator('.top-bar').getByRole('button', { name: 'AI' }).click()
    const count = requests.length
    const replies = [
      ['Draw a velocity triangle for 25 m/s at 69° below the horizontal', '69° below'],
      ['Draw velocity vectors for a projectile launched at 20 m/s at 50°', 'Velocity of a projectile'],
      ['Projectile path with velocity vectors for a ball thrown at 15 m/s horizontally from 20 m high', '15 m s⁻¹ horizontally'],
      ['Add 5 N right, 4 N up and 3 N left', 'Resultant'],
      ['Draw the change in velocity from 12 m/s at 30° below the horizontal to 10 m/s at 40° above the horizontal', 'Δv'],
      ['Add 5 N left and 5 N right', 'Resultant'],
      ['Draw the resultant of 3 km north and 4 km east', 'east']
    ]
    for (const [i, [text, shown]] of replies.entries()) {
      const before = await page.locator('.chat .message.assistant').count()
      await message().fill(text)
      await page.keyboard.press('Enter')
      await page.waitForFunction((n) => document.querySelectorAll('.chat .message.assistant').length > n, before)
      await button('Insert', lastReply()).waitFor()
      assert.match(await lastReply().textContent(), new RegExp(shown))
      assert.equal(await graphs().count(), i)
      await lastReply().locator('.graph').screenshot({ path: join(LIVENOTE_SHOTS ?? temp, `50-panel-${i}.png`) })
      await button('Insert', lastReply()).click()
      await page.waitForFunction((n) => document.querySelectorAll('.tiptap .graph').length === n, i + 1)
    }
    assert.equal(requests.length, count)
    assert.equal(await page.locator('.tiptap .graph-error').count(), 0)
    if (LIVENOTE_SHOTS) {
      for (const theme of ['light', 'dark']) {
        await call('setSettings', { theme })
        await page.waitForFunction((dark) => matchMedia('(prefers-color-scheme: dark)').matches === dark, theme === 'dark')
        for (let i = 0; i < replies.length; i++) await graphs().nth(i).screenshot({ path: join(LIVENOTE_SHOTS, `51-${theme}-${i}.png`) })
      }
      await call('setSettings', { theme: 'light' })
    }

    await editor().focus()
    await page.keyboard.press('Control+End')
    await button('Graph').first().click()
    const field = (name) => modal().getByLabel(name, { exact: true })
    for (let i = 0; i < 2; i++) await button('Add vector', modal()).click()
    await field('Size (vector 1)').fill('3')
    await field('Angle (°) (vector 1)').fill('0')
    await field('Enter as (vector 2)').selectOption('parts')
    await field('x part (vector 2)').fill('zero')
    await modal().getByText('Enter numbers for each vector’s x and y parts.').waitFor()
    await field('x part (vector 2)').fill('0')
    await field('y part (vector 2)').fill('4')
    await field('Unit (vectors)').fill('N')
    await field('Join tip to tail').check()
    await field('Show the resultant').check()
    const label = () => modal().locator('.graph svg').first().getAttribute('aria-label')
    await page.waitForFunction(() => /5 N at 53.1° above/.test(document.querySelector('dialog .graph svg')?.getAttribute('aria-label')))
    assert.match(await label(), /Resultant/)
    // Dragging a vector moves it. Joined vectors all move with the first one's start.
    const tips = modal().locator('.graph-drag-end')
    assert.equal(await tips.count(), 2)
    const centre = async (handle) => {
      const box = await handle.boundingBox()
      return [box.x + box.width / 2, box.y + box.height / 2]
    }
    const [[, firstTip], [, secondTip]] = [await centre(tips.nth(0)), await centre(tips.nth(1))]
    const unit = (firstTip - secondTip) / 4
    const [fromX, fromY] = await centre(modal().locator('.graph-drag-body').nth(1))
    await page.mouse.move(fromX, fromY)
    await page.mouse.down()
    await page.mouse.move(fromX + unit / 2, fromY, { steps: 3 })
    await page.mouse.move(fromX + unit, fromY, { steps: 3 })
    await page.mouse.up()
    assert.equal(await field('Start (vector 1)').inputValue(), '1, 0')
    assert.equal(await field('y part (vector 2)').inputValue(), '4')
    await shot('52-vector-editor')
    await field('Show the resultant').scrollIntoViewIfNeeded()
    await shot('53-vector-editor')
    await button('Insert', modal()).click()
    await page.waitForFunction((n) => document.querySelectorAll('.tiptap .graph').length === n, replies.length + 1)
    await page.waitForTimeout(1500)
    await saved()
    const { id } = (await call('tree')).find((n) => n.title === 'Vector graphs')
    const { spec } = (await call('getNote', id)).content.content.filter((n) => n.type === 'graph').at(-1).attrs
    assert.deepEqual(spec.vectors.items.map((v) => [v.dx, v.dy, v.byParts]), [[3, 0, false], [0, 4, true]])
    assert.equal(spec.vectors.joined && spec.equalScale, true)
    if (LIVENOTE_SHOTS) await savePdf('vectors')
  })

  await step('makes graphs from descriptions, and previews them first', async () => {
    await call('setSettings', { theme: 'light' })
    await resize(1280, 860)
    await page.getByRole('treeitem', { name: 'Vectors', exact: true }).hover()
    await button('New note in Vectors').click()
    await page.getByRole('textbox', { name: 'Note title' }).fill('Reaction graphs')
    await saved()
    await editor().click()
    await page.keyboard.type('Private words')
    if (!(await message().isVisible())) await page.locator('.top-bar').getByRole('button', { name: 'AI' }).click()
    await page.getByText('You can also describe a graph').waitFor()
    await shot('30-describe')
    chatReply = `${asBlock(PATHWAY)}\n\nThe products have less enthalpy than the reactants.`
    const box = page.getByRole('checkbox', { name: 'Use this note' })
    await box.uncheck()
    // The app draws common graphs itself.
    const count = requests.length
    await message().fill('an exothermic reaction pathway')
    await page.keyboard.press('Enter')
    await button('Insert', lastReply()).waitFor()
    assert.equal(requests.length, count)
    await message().fill('an exothermic reaction pathway called Burning')
    await page.locator('.quick-actions').getByRole('button', { name: 'Make a graph' }).click()
    while (requests.length === count) await page.waitForTimeout(50)
    await page.waitForTimeout(300)
    await button('Insert', lastReply()).waitFor()
    const sent = JSON.stringify(requests.at(-1).messages)
    assert.match(sent, /an exothermic reaction pathway called Burning/)
    assert.doesNotMatch(sent, /Private words/)
    await box.check()
    await lastReply().getByText('Example values, not real data').waitFor()
    assert.match(await lastReply().locator('.graph svg').first().getAttribute('aria-label'), /example values.*Ea = 50/)
    assert.equal(await graphs().count(), 0)
    await shot('31-pathway-chat')
    await button('Insert', lastReply()).click()
    await graphs().waitFor()
    assert.equal(await page.locator('.tiptap .graph-head').count(), 2)
    await page.locator('.tiptap .graph-example').waitFor()
  })

  await step('lets the AI fix a graph, and only replaces the selected graph', async () => {
    await graphs().click()
    await page.getByText('Using the selected graph').waitFor()
    chatReply = asBlock({ ...HIGHER, curves: [{ points: [[0, 60]] }] })
    const before = requests.length
    await message().fill('Make the activation energy higher')
    await page.getByText('Using the selected graph').waitFor()
    await page.keyboard.press('Enter')
    const alert = lastReply().getByRole('alert')
    await alert.waitFor()
    // It was sent back once automatically.
    assert.equal(requests.length, before + 2)
    assert.match(JSON.stringify(requests.at(-1).messages), /last try can’t be drawn/)
    assert.match(await alert.textContent(), /at least two points/)
    assert.match(JSON.stringify(requests.at(-1).messages), /Transition state/)
    assert.equal(await button('Replace', lastReply()).count(), 0)
    assert.equal(await button('Insert', lastReply()).count(), 0)
    await shot('32-broken-graph')
    // The fixed graph replaces the one that was selected first, even if something else is selected now.
    await page.locator('.tiptap p', { hasText: 'Private words' }).click({ clickCount: 3 })
    chatReply = `${asBlock(HIGHER)}\n\nThis explanation stays in the chat.`
    await button('Ask AI to fix it').click()
    await button('Replace', lastReply()).waitFor()
    await page.getByText('leaves out the explanation').waitFor()
    assert.match(JSON.stringify(requests.at(-1).messages), /at least two points/)
    assert.equal((await graphNote()).graphs[0].lines[1].y2, 110)
    await shot('33-changed-graph')
    await button('Replace', lastReply()).click()
    await page.waitForFunction(() => document.querySelector('.tiptap .graph svg')?.getAttribute('aria-label').includes('80'))
    assert.equal(await graphs().count(), 1)
    assert.equal(await page.locator('.tiptap', { hasText: 'This explanation' }).count(), 0)
    assert.equal(await page.locator('.tiptap', { hasText: 'Private words' }).count(), 1)
    assert.equal((await graphNote()).graphs[0].lines[1].y2, 140)
  })

  await step('edits every part of a graph by hand', async () => {
    await graphs().dblclick()
    const field = (name) => modal().getByLabel(name, { exact: true })
    await field('Label for line 2').fill('E_{a} = 70')
    await field('End (line 2)').fill('5, 130')
    await field('Points on curve 1').fill('0, 60\n2, 60\n5, half')
    await modal().getByText('Write the point “5, half” as x, y.').waitFor()
    assert.equal(await button('Save', modal()).isDisabled(), true)
    await field('Points on curve 1').fill('0, 60\n2, 60\n5, 130\n8, 20\n10, 20')
    await modal().getByLabel('Points, one per line as x, y, label').fill('5, 130, Transition state')
    await field('Uses example values, not real data').uncheck()
    await page.waitForFunction(() => !document.querySelector('dialog .graph-example'))
    await field('Uses example values, not real data').check()
    await shot('34-edit-graph')
    await button('Save', modal()).click()
    await page.waitForFunction(() => document.querySelector('.tiptap .graph svg').getAttribute('aria-label').includes('70'))
    const { lines, curves, example } = (await graphNote()).graphs[0]
    assert.deepEqual([lines[1].y2, lines[1].label, curves[0].points[2], example], [130, 'E_{a} = 70', [5, 130], true])

    // Areas still use the right curve or function after others are removed.
    await page.keyboard.press('Control+End')
    await button('Graph').first().click()
    const add = (name) => button(`Add ${name}`, modal()).click()
    const tops = () => modal().getByLabel(/^Top \(area/).evaluateAll((all) => all.map((input) => input.value))
    await field('Function 1').fill('')
    await add('function')
    await field('Function 2').fill('x + 1')
    for (const part of ['curve', 'curve', 'shaded area', 'shaded area', 'shaded area']) await add(part)
    await field('Top (area 1)').fill('curve 1')
    await field('Top (area 2)').fill('curve 2')
    await field('Top (area 3)').fill('function 2')
    await button('Remove curve 1', modal()).click()
    assert.deepEqual(await tops(), ['curve 1', 'function 2'])
    for (const part of ['line or arrow', 'scatter plot', 'text label', 'bar chart']) await add(part)
    assert.equal(await button('Add histogram', modal()).count(), 0)
    await button('Remove bar chart', modal()).click()
    await add('histogram')
    await field('Line of best fit (scatter plot 1)').check()
    await field('Dashed (function 2)').check()
    await modal().locator('.graph-fit').waitFor()
    await button('Fit to everything', modal()).click()
    await modal().locator('.graph-part').nth(4).scrollIntoViewIfNeeded()
    await shot('35-all-parts')
    await button('Insert', modal()).click()
    await page.waitForFunction(() => document.querySelectorAll('.tiptap .graph').length === 2)
    const all = (await graphNote()).graphs[1]
    assert.deepEqual(all.areas.map((a) => a.top), ['curve 1', 'function 1'])
    assert.deepEqual([all.functions.length, all.functions[0].dashed, all.histogram.bins.length, all.bars], [1, true, 3, null])

    // Sets of bars, and categories with commas.
    await button('Graph').first().click()
    await button('Remove function 1', modal()).click()
    await add('bar chart')
    await button('Add set of bars', modal()).click()
    await field('Categories and values').fill('Salt, pure, 3, 4\nWater, 5, −6')
    await modal().locator('.graph-bar').nth(3).waitFor()
    await shot('36-edit-bars')
    await button('Remove bars 1', modal()).click()
    assert.equal(await field('Categories and values').inputValue(), 'Salt, pure, 4\nWater, −6')
    await button('Insert', modal()).click()
    await page.waitForFunction(() => document.querySelectorAll('.tiptap .graph').length === 3)
    assert.deepEqual((await graphNote()).graphs[2].bars.categories, ['Salt, pure', 'Water'])
  })

  await step('draws every type of graph, and keeps them after restarting', async () => {
    await page.keyboard.press('Control+End')
    chatReply = GALLERY.map(asBlock).join('\n\n')
    await message().fill('Show every type of graph')
    await page.keyboard.press('Enter')
    await button('Insert', lastReply()).waitFor()
    await button('Insert', lastReply()).click()
    await page.waitForFunction(() => document.querySelectorAll('.tiptap .graph').length === 8)
    await graphNote()
    assert.equal(await page.locator('.tiptap .graph-error').count(), 0)
    assert.equal(await page.locator('.tiptap .graph-example').count(), 5)
    if (LIVENOTE_SHOTS) {
      for (const theme of ['light', 'dark']) {
        await call('setSettings', { theme })
        await page.waitForFunction((dark) => matchMedia('(prefers-color-scheme: dark)').matches === dark, theme === 'dark')
        await page.mouse.move(5, 5)
        await page.waitForTimeout(250)
        for (let i = 0; i < 8; i++) await graphs().nth(i).screenshot({ path: join(LIVENOTE_SHOTS, `40-${theme}-${i}.png`) })
        await lastReply().locator('.graph').nth(2).screenshot({ path: join(LIVENOTE_SHOTS, `40-${theme}-panel.png`) })
      }
      await savePdf('graphs')
    }
    const closed = app.waitForEvent('close')
    await app.evaluate(({ BrowserWindow }) => { setTimeout(() => BrowserWindow.getAllWindows()[0].close(), 0) })
    await closed
    await open()
    await page.waitForFunction(() => document.querySelectorAll('.tiptap .graph').length === 8)
    assert.equal(await page.locator('.tiptap .graph-example').count(), 5)
    await page.keyboard.press('Control+k')
    await modal().getByRole('textbox').or(modal().getByRole('searchbox')).or(modal().getByRole('combobox')).first().fill('catalyst')
    await modal().locator('.snippet mark').first().waitFor()
    await page.keyboard.press('Escape')
  })
}

try {
  await steps()
  console.log('Everything passed.')
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  // The process Playwright starts can be a wrapper around the app.
  try {
    if (pid) process.kill(pid)
  } catch {
    // It has already closed.
  }
  server.closeAllConnections()
  server.close()
  accountServer.close()
  await new Promise((done) => setTimeout(done, 1000))
  rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
}
