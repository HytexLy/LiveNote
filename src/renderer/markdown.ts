import { Mark } from '@tiptap/pm/model'
import { Marked, type Token, type Tokens } from 'marked'
import { sourceProblem } from '../shared/graph'
import { emptyDoc } from '../shared/noteText'
import type { DocNode } from '../shared/types'
import { SAFE_LINK, schema } from './editor/schema'

type Marks = NonNullable<DocNode['marks']>

const marked = new Marked({
  gfm: true,
  extensions: [
    {
      name: 'mathBlock',
      level: 'block',
      start: (src) => {
        const at = src.search(/\n {0,3}(?:\$\$|\\\[)/)
        return at < 0 ? undefined : at + 1
      },
      tokenizer: (src) => {
        const match = src.match(/^ {0,3}(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])[ \t]*(?:\n+|$)/)
        return match ? { type: 'mathBlock', raw: match[0], latex: (match[1] ?? match[2]).trim() } : undefined
      }
    },
    {
      name: 'mathInline',
      level: 'inline',
      start: (src) => {
        const at = src.search(/\$|\\[([]/)
        return at < 0 ? undefined : at
      },
      tokenizer: (src) => {
        const match =
          src.match(/^\$\$([^$]+)\$\$/) ??
          src.match(/^\\\(([\s\S]+?)\\\)/) ??
          src.match(/^\\\[([\s\S]+?)\\\]/) ??
          // Keeps prices such as "$5 and $10" as text.
          src.match(/^\$(?!\s)((?:\\[\s\S]|[^$\\\n])+?)(?<!\s)\$(?!\d)/)
        return match ? { type: 'mathInline', raw: match[0], latex: match[1].trim() } : undefined
      }
    }
  ]
})

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' }
const decode = (text: string) => text.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name: string) => ENTITIES[name])

const textNode = (text: string, marks: Marks): DocNode[] =>
  text ? [marks.length ? { type: 'text', text, marks } : { type: 'text', text }] : []

function inline(tokens: Token[] = [], marks: Marks = []): DocNode[] {
  return tokens.flatMap((token): DocNode[] => {
    switch (token.type) {
      case 'strong':
        return inline(token.tokens, [...marks, { type: 'bold' }])
      case 'em':
        return inline(token.tokens, [...marks, { type: 'italic' }])
      case 'del':
        return inline(token.tokens, [...marks, { type: 'strike' }])
      case 'codespan':
        return textNode(token.text, [...marks, { type: 'code' }])
      case 'link':
        return inline(token.tokens, SAFE_LINK.test(token.href) ? [...marks, { type: 'link', attrs: { href: token.href } }] : marks)
      case 'br':
        return [{ type: 'hardBreak' }]
      case 'mathInline':
        return [{ type: 'mathInline', attrs: { latex: token.latex } }]
      case 'html':
        return /^<br\s*\/?>$/i.test(token.raw.trim()) ? [{ type: 'hardBreak' }] : textNode(token.raw, marks)
      case 'image':
        return textNode(token.text, marks)
      default:
        return 'tokens' in token && token.tokens
          ? inline(token.tokens, marks)
          : textNode(decode('text' in token ? token.text : token.raw), marks)
    }
  })
}

const paragraph = (content: DocNode[]): DocNode => (content.length ? { type: 'paragraph', content } : { type: 'paragraph' })

function listItem(item: Tokens.ListItem): DocNode {
  const content = blocks(item.tokens)
  if (item.task) {
    const box = { type: 'text', text: item.checked ? '☑ ' : '☐ ' }
    if (content[0]?.type === 'paragraph') content[0] = paragraph([box, ...(content[0].content ?? [])])
    else content.unshift(paragraph([box]))
  }
  // List items must start with a paragraph.
  if (content[0]?.type !== 'paragraph') content.unshift(paragraph([]))
  return { type: 'listItem', content }
}

/** Marks the AI's values as examples unless it says whether they are. Formulas are exact, so they don't need this. */
function markExample(spec: Record<string, any>): object {
  const hasValues = spec.joinPoints === true || spec.histogram || spec.bars || spec.vectors ||
    ['curves', 'lines', 'scatter'].some((key) => Array.isArray(spec[key]) && spec[key].length > 0)
  return typeof spec.example !== 'boolean' && hasValues ? { ...spec, example: true } : spec
}

const GRAPH_BLOCK = /^[ \t]*```+[ \t]*graph[ \t]*\r?\n([\s\S]*?)(?:^[ \t]*```|(?![\s\S]))/gim

/** Says why a graph in the AI's reply can't be drawn. Returns null if there isn't a problem. */
export function graphProblem(markdown: string): string | null {
  for (const [, source] of markdown.matchAll(GRAPH_BLOCK)) {
    const problem = sourceProblem(source)
    if (problem) return problem
  }
  return null
}

function codeBlock(token: Tokens.Code): DocNode {
  if (token.lang?.trim().toLowerCase() === 'graph') {
    try {
      const spec = JSON.parse(token.text)
      if (spec && typeof spec === 'object') return { type: 'graph', attrs: { spec: markExample(spec) } }
    } catch {
      // Show it as text instead.
    }
  }
  return token.text ? { type: 'codeBlock', content: [{ type: 'text', text: token.text }] } : { type: 'codeBlock' }
}

function blocks(tokens: Token[] = []): DocNode[] {
  return tokens.flatMap((token): DocNode[] => {
    switch (token.type) {
      case 'space':
      case 'def':
      case 'checkbox':
        return []
      case 'heading':
        return [{ type: 'heading', attrs: { level: Math.min(3, token.depth) }, content: inline(token.tokens) }]
      case 'mathBlock':
        return [{ type: 'mathBlock', attrs: { latex: token.latex } }]
      case 'code':
        return [codeBlock(token as Tokens.Code)]
      case 'hr':
        return [{ type: 'horizontalRule' }]
      case 'blockquote': {
        const content = blocks(token.tokens)
        return [{ type: 'blockquote', content: content.length ? content : [paragraph([])] }]
      }
      case 'list': {
        const content = (token as Tokens.List).items.map(listItem)
        return [token.ordered ? { type: 'orderedList', attrs: { start: Number(token.start) || 1 }, content } : { type: 'bulletList', content }]
      }
      case 'table': {
        const table = token as Tokens.Table
        const row = (cells: Tokens.TableCell[], type: string): DocNode => ({
          type: 'tableRow',
          content: cells.map((cell) => ({ type, content: [paragraph(inline(cell.tokens))] }))
        })
        return [{ type: 'table', content: [row(table.header, 'tableHeader'), ...table.rows.map((r) => row(r, 'tableCell'))] }]
      }
      case 'html':
        return token.raw.trim() ? [paragraph(textNode(token.raw.trim(), []))] : []
      case 'paragraph':
      case 'text': {
        const content = token.tokens ? inline(token.tokens) : textNode(decode(token.text), [])
        // A line with only an equation is shown as a block.
        if (token.type === 'paragraph' && content.length === 1 && content[0].type === 'mathInline' && /^\s*(\$\$|\\\[)/.test(token.raw)) {
          return [{ type: 'mathBlock', attrs: content[0].attrs }]
        }
        return [paragraph(content)]
      }
      default:
        return token.raw.trim() ? [paragraph(textNode(token.raw.trim(), []))] : []
    }
  })
}

/** Puts text styles in the order the editor needs, and removes any that can't be used together. */
function tidy(node: DocNode): DocNode {
  if (node.marks) {
    const marks = node.marks.reduce((set, m) => schema.marks[m.type].create(m.attrs).addToSet(set), Mark.none)
    return { ...node, marks: marks.map((m) => m.toJSON()) }
  }
  return node.content ? { ...node, content: node.content.map(tidy) } : node
}

/** Turns the AI's Markdown into a note. It never uses HTML, so it's safe to show. */
export function markdownToDoc(markdown: string): DocNode {
  const content = blocks(marked.lexer(markdown)).map(tidy)
  if (!content.length) return emptyDoc()
  try {
    const doc = schema.nodeFromJSON({ type: 'doc', content })
    doc.check()
    return JSON.parse(JSON.stringify(doc.toJSON()))
  } catch (error) {
    console.error('Some Markdown couldn’t be converted:', error)
    return { type: 'doc', content: markdown.split(/\n{2,}/).map((text) => paragraph(textNode(text, []))) }
  }
}
