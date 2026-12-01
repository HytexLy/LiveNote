import type { DocNode } from './types'

export const emptyDoc = (): DocNode => ({ type: 'doc', content: [{ type: 'paragraph' }] })

const sketchLabels = (node: DocNode): string[] =>
  (node.attrs?.data?.items ?? []).filter((i: any) => i.type === 'text').map((i: any) => String(i.text))

const GRAPH_SETTINGS = new Set(['color', 'arrow', 'top', 'bottom'])

/** All the formulas and labels in a graph. */
function graphWords(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, part]) => (GRAPH_SETTINGS.has(key) ? [] : graphWords(part)))
}

const inline = (nodes: DocNode[] = []): string =>
  nodes
    .map((n) => {
      if (n.type === 'text') {
        const marks = new Set(n.marks?.map((m) => m.type))
        const text = n.text ?? ''
        if (marks.has('code')) return `\`${text}\``
        if (!text.trim()) return text
        // Markdown needs spaces outside the markers.
        const mark = (marks.has('bold') ? '**' : '') + (marks.has('italic') ? '*' : '')
        const inner = text.trim()
        const start = text.indexOf(inner)
        return text.slice(0, start) + mark + inner + mark + text.slice(start + inner.length)
      }
      if (n.type === 'mathInline') return `$${n.attrs?.latex ?? ''}$`
      if (n.type === 'hardBreak') return '\n'
      return block(n)
    })
    .join('')

const indent = (text: string, first: string): string =>
  text
    .split('\n')
    .map((line, i) => (i === 0 ? first : ' '.repeat(first.length)) + line)
    .join('\n')

function block(n: DocNode): string {
  const kids = n.content ?? []
  switch (n.type) {
    case 'paragraph':
      return inline(kids)
    case 'heading':
      return `${'#'.repeat(n.attrs?.level ?? 1)} ${inline(kids)}`
    case 'mathBlock':
      return `$$\n${n.attrs?.latex ?? ''}\n$$`
    case 'graph':
      return `\`\`\`graph\n${JSON.stringify(n.attrs?.spec ?? {})}\n\`\`\``
    case 'sketch': {
      const labels = sketchLabels(n)
      return `[Sketch${labels.length ? ` labelled: ${labels.join(', ')}` : ''}]`
    }
    case 'image':
      return '[Image]'
    case 'bulletList':
      return kids.map((k) => indent(blocks(k.content, '\n'), '- ')).join('\n')
    case 'orderedList':
      return kids.map((k, i) => indent(blocks(k.content, '\n'), `${(n.attrs?.start ?? 1) + i}. `)).join('\n')
    case 'blockquote':
      return blocks(kids)
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')
    case 'codeBlock':
      return `\`\`\`\n${kids.map((k) => k.text ?? '').join('')}\n\`\`\``
    case 'horizontalRule':
      return '---'
    case 'table': {
      const rows = kids.map((row) =>
        (row.content ?? []).map((cell) => blocks(cell.content, ' ').replace(/\n/g, ' ').replace(/\|/g, '\\|'))
      )
      const width = Math.max(1, ...rows.map((r) => r.length))
      const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? '').join(' | ')} |`
      return [line(rows[0] ?? []), `|${' --- |'.repeat(width)}`, ...rows.slice(1).map(line)].join('\n')
    }
    case 'text':
    case 'mathInline':
    case 'hardBreak':
      return inline([n])
    default:
      return blocks(kids)
  }
}

const blocks = (nodes: DocNode[] = [], separator = '\n\n'): string => nodes.map(block).join(separator)

/** Markdown version of a note, used in AI prompts. */
export function docToMarkdown(doc: DocNode | null | undefined): string {
  if (!doc) return ''
  return (doc.type === 'doc' ? blocks(doc.content) : block(doc)).trim()
}

const INLINE = new Set(['text', 'mathInline', 'doc'])

/** Plain text for search. */
export function docToPlain(doc: DocNode | null | undefined): string {
  if (!doc) return ''
  let own = doc.text ?? ''
  if (doc.type === 'mathInline' || doc.type === 'mathBlock') own = ` ${doc.attrs?.latex ?? ''} `
  else if (doc.type === 'graph') {
    own = graphWords(doc.attrs?.spec).join(' ').replace(/[_^]\{([^{}]*)\}/g, '$1')
  } else if (doc.type === 'sketch') own = sketchLabels(doc).join(' ')
  const end = doc.type && !INLINE.has(doc.type) ? '\n' : ''
  return own + (doc.content ?? []).map(docToPlain).join('') + end
}

/** Every node of the given types, in document order. */
export function findNodes(doc: DocNode | null | undefined, types: string[]): DocNode[] {
  if (!doc) return []
  const own = doc.type && types.includes(doc.type) ? [doc] : []
  return [...own, ...(doc.content ?? []).flatMap((child) => findNodes(child, types))]
}
