import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import mammoth from 'mammoth'
import { extractText, getDocumentProxy } from 'unpdf'
import type { SaceOutlineLink, SaceSubjectLink } from '../shared/types'

const SITE = 'https://www.sace.sa.edu.au'
const MAX_BYTES = 30 * 1024 * 1024
const CHUNK_SIZE = 1400
const UNREADABLE = '[formula or image not readable]'

/** An error whose message is written for the user. */
class UserError extends Error {}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘'
}

/** Plain text from a piece of HTML. */
export const decode = (html: string): string =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, code: string) => {
      if (!code.startsWith('#')) return ENTITIES[code.toLowerCase()] ?? all
      const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : ''
    })
    .replace(/\s+/g, ' ')
    .trim()

export function siteUrl(url: string): URL {
  const parsed = new URL(url, SITE)
  if (parsed.origin !== SITE) throw new UserError('Outlines can only be downloaded from the SACE website.')
  return parsed
}

async function download(address: string): Promise<Buffer> {
  try {
    let url = siteUrl(address)
    for (let hops = 0; hops < 6; hops++) {
      const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(60_000) })
      const next = response.headers.get('location')
      if (response.status >= 300 && response.status < 400 && next) {
        url = siteUrl(new URL(next, url).href)
        continue
      }
      if (response.status === 404) {
        throw new UserError('This subject’s page wasn’t at the expected address. Download its outline from the SACE website, then import the file.')
      }
      if (!response.ok || !response.body) {
        throw new UserError(`The SACE website returned an error (${response.status}). Try again later, or import the outline as a file.`)
      }
      const parts: Uint8Array[] = []
      let size = 0
      for await (const part of response.body) {
        size += part.length
        if (size > MAX_BYTES) throw new UserError('That file is too large to import.')
        parts.push(part)
      }
      return Buffer.concat(parts)
    }
    throw new UserError('The SACE website redirected too many times. Import the outline as a file instead.')
  } catch (error) {
    if (error instanceof UserError) throw error
    throw new UserError('Couldn’t reach the SACE website. Check your internet connection, or import the outline as a file.')
  }
}

export function parseSubjectLinks(html: string): SaceSubjectLink[] {
  const found = new Map<string, string>()
  for (const m of html.matchAll(/<a\b[^>]*href="[^"]*\/studying\/subjects\/([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const name = decode(m[2])
    if (name && !found.has(m[1])) found.set(m[1], name)
  }
  return [...found].map(([slug, name]) => ({ slug, name })).sort((a, b) => a.name.localeCompare(b.name))
}

export function parseOutlineLinks(html: string): SaceOutlineLink[] {
  const found = new Map<string, SaceOutlineLink>()
  for (const m of html.matchAll(/<a\b[^>]*href="([^"]*\/documents\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const title = decode(m[2]).replace(/\.(docx|pdf)\b.*$/i, '')
    if (!/outline/i.test(title) || !/\.(docx|pdf)/i.test(m[1])) continue
    try {
      const url = siteUrl(decode(m[1])).href
      found.set(url, { title, url, stage: title.match(/Stage [12]/i)?.[0] ?? '' })
    } catch {
      // Ignore links to other sites.
    }
  }
  return [...found.values()]
}

export async function listSaceSubjects(): Promise<SaceSubjectLink[]> {
  const subjects = parseSubjectLinks((await download('/studying/subjects')).toString('utf8'))
  if (!subjects.length) throw new Error('No subjects were found because the SACE website has changed. Import the outline as a file instead.')
  return subjects
}

export async function listSaceOutlines(slug: string): Promise<SaceOutlineLink[]> {
  if (!/^[a-z0-9-]+$/.test(slug)) throw new Error('That subject address isn’t valid.')
  const outlines = parseOutlineLinks((await download(`/web/${slug}`)).toString('utf8'))
  if (!outlines.length) {
    throw new Error('No outline was found on this subject’s page. Download it from the SACE website, then import the file.')
  }
  return outlines
}

export interface ParsedDoc { chunks: { heading: string; text: string }[]; unreadable: number }
interface Block { level: number; text: string }

/** Splits text into sections for searching. Each keeps the headings above it. */
export function buildChunks(blocks: Block[]): ParsedDoc['chunks'] {
  const chunks: ParsedDoc['chunks'] = []
  const path: string[] = []
  let text = ''
  const flush = () => {
    if (text.trim()) chunks.push({ heading: path.filter(Boolean).join(' > ') || 'General', text: text.trim() })
    text = ''
  }
  for (const block of blocks) {
    if (block.level) {
      flush()
      path.length = Math.min(path.length, block.level - 1)
      path[block.level - 1] = block.text
      continue
    }
    let rest = block.text
    while (rest) {
      if (text && text.length + rest.length > CHUNK_SIZE) flush()
      let cut = rest.length
      if (cut > CHUNK_SIZE) {
        const space = rest.lastIndexOf(' ', CHUNK_SIZE)
        cut = space > 0 ? space : CHUNK_SIZE
      }
      text += (text ? '\n' : '') + rest.slice(0, cut)
      rest = rest.slice(cut).trimStart()
    }
  }
  flush()
  return chunks
}

/** Heading level for a Word style used in SACE outlines, or 0 for normal text. */
export function headingLevel(style: string | null): number {
  if (!style || /body text|contents|cover|toc/i.test(style)) return 0
  // Topics replace the last strand heading, as all the strands are listed before the topics.
  if (/content table head 1\b/i.test(style)) return 3
  if (/content table head 2a?\b.*left/i.test(style)) return 4
  // Column titles aren't sections.
  if (/(content|performance|ps) table head/i.test(style)) return 0
  const level = Number(style.match(/head(?:ing)? (\d)/i)?.[1] ?? 0)
  return Math.min(level, 6)
}

async function parseDocx(data: Buffer): Promise<ParsedDoc> {
  let unreadable = 0
  const transforms = (mammoth as unknown as { transforms: { paragraph(f: (p: any) => any): (doc: any) => any } }).transforms
  const { value } = await mammoth.convertToHtml(
    { buffer: data },
    {
      includeDefaultStyleMap: false,
      styleMap: [1, 2, 3, 4, 5, 6].map((n) => `p[style-name='LiveNote ${n}'] => h${n}:fresh`),
      convertImage: mammoth.images.imgElement(async () => {
        unreadable++
        return { src: 'x' }
      }),
      transformDocument: transforms.paragraph((p) => {
        const level = headingLevel(p.styleName)
        return level ? { ...p, styleId: `LiveNote${level}`, styleName: `LiveNote ${level}`, numbering: null } : p
      })
    }
  )
  const html = value.replace(/<img\b[^>]*>/g, ` ${UNREADABLE} `)
  const blocks: Block[] = []
  for (const m of html.matchAll(/<(?:h([1-6])|p)\b[^>]*>([\s\S]*?)<\/(?:h[1-6]|p)>/g)) {
    const text = decode(m[2])
    if (!text) continue
    blocks.push({ level: text.includes(UNREADABLE) ? 0 : Number(m[1] ?? 0), text })
  }
  return { chunks: buildChunks(blocks), unreadable }
}

async function parsePdf(data: Buffer): Promise<ParsedDoc> {
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(data)), { mergePages: false })
  const blocks = text.flatMap((page, i) => [
    { level: 1, text: `Page ${i + 1}` },
    { level: 0, text: page.replace(/\s+/g, ' ').trim() }
  ])
  return { chunks: buildChunks(blocks), unreadable: 0 }
}

export async function parseDocument(data: Buffer): Promise<ParsedDoc> {
  const isPdf = data.subarray(0, 1024).includes('%PDF-')
  if (!isPdf && data.toString('latin1', 0, 2) !== 'PK') throw new Error('Choose a PDF or Word (.docx) file.')
  let parsed: ParsedDoc
  try {
    parsed = await (isPdf ? parsePdf(data) : parseDocx(data))
  } catch {
    throw new Error('This file couldn’t be read. It may be damaged or password-protected.')
  }
  if (!parsed.chunks.length) throw new Error('No text was found in this file. Scanned documents aren’t supported.')
  return parsed
}

export const downloadOutline = async (url: string): Promise<ParsedDoc> => parseDocument(await download(url))

export async function importFile(path: string): Promise<{ name: string; parsed: ParsedDoc }> {
  if ((await stat(path)).size > MAX_BYTES) throw new Error('That file is too large to import.')
  return { name: basename(path), parsed: await parseDocument(await readFile(path)) }
}
