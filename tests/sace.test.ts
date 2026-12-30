import { expect, test } from 'vitest'
import { buildChunks, decode, headingLevel, parseDocument, parseOutlineLinks, parseSubjectLinks, siteUrl } from '../src/main/sace'

/** A small PDF with one line of text. */
function pdf(text: string): Buffer {
  const stream = `BT /F1 18 Tf 50 700 Td (${text}) Tj ET`
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'
  ]
  let out = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const at = out.length
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const xref = out.length
  out += `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  return Buffer.from(`${out}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`)
}

test('finds subjects and outlines on SACE pages', () => {
  expect(parseSubjectLinks('<a href="/studying/subjects/physics"><b>Physics</b></a><a href="/studying/subjects/art">Art &amp; design</a>')).toEqual([
    { slug: 'art', name: 'Art & design' },
    { slug: 'physics', name: 'Physics' }
  ])
  const links = parseOutlineLinks(`
    <a href="/documents/1/Physics.docx?a=1&amp;b=2">Stage 2 Physics Subject Outline.docx (1 MB)</a>
    <a href="https://example.com/documents/outline.docx">Stage 1 Subject Outline</a>
    <a href="/documents/1/other.docx">Assessment task</a>`)
  expect(links).toEqual([
    { title: 'Stage 2 Physics Subject Outline', url: 'https://www.sace.sa.edu.au/documents/1/Physics.docx?a=1&b=2', stage: 'Stage 2' }
  ])
  expect(() => siteUrl('https://example.com/x')).toThrow('official website')
  expect(decode('a&nbsp;<i>b</i> &#x41;')).toBe('a b A')
})

test('keeps the right headings above each section', () => {
  const styles: [string, string][] = [
    ['SO Final Head 1', 'Scope'], ['SO Final Head 2', 'Content'], ['SO Final Head 3', 'Calculus'], ['SO Final Head 3', 'Statistics'],
    ['SO Final Content Table Head 1 TOP', 'Topic 1'], ['SO Final Content Table Head 2 (Left)', 'Subtopic 1.1'],
    ['SO Final Content Table Head 2', 'Key questions'], ['SO Final Head 1', 'Assessment'], ['SO Final Body Text', 'Tasks']
  ]
  const chunks = buildChunks(styles.map(([style, text]) => ({ level: headingLevel(style), text })))
  expect(chunks).toEqual([
    { heading: 'Scope > Content > Topic 1 > Subtopic 1.1', text: 'Key questions' },
    { heading: 'Assessment', text: 'Tasks' }
  ])
  const long = buildChunks([{ level: 0, text: 'word '.repeat(1000) }])
  expect(long.length).toBeGreaterThan(3)
  expect(Math.max(...long.map((c) => c.text.length))).toBeLessThanOrEqual(1400)
})

test('reads PDFs and rejects other files', async () => {
  expect(await parseDocument(pdf('Projectile motion exam'))).toEqual({
    chunks: [{ heading: 'Page 1', text: 'Projectile motion exam' }],
    unreadable: 0
  })
  await expect(parseDocument(pdf(''))).rejects.toThrow('Scanned')
  await expect(parseDocument(Buffer.from('hello'))).rejects.toThrow('Choose a PDF')
  await expect(parseDocument(Buffer.from('PK broken'))).rejects.toThrow('couldn’t be read')
})
