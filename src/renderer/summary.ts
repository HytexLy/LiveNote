import { docToMarkdown, findNodes } from '../shared/noteText'
import type { DocNode } from '../shared/types'
import { markdownToDoc } from './markdown'

/** Replies with more words than this are summarised before they're added to a note. */
const LONG_REPLY = 100
const KEPT = ['graph', 'mathBlock', 'table']

const toMarkdown = (node: DocNode) => docToMarkdown({ type: 'doc', content: [node] })

/** Swaps graphs, equations and tables for markers, so a summary can't change them. */
export function splitReply(markdown: string): { text: string; kept: string[] } {
  const kept: string[] = []
  const swap = (node: DocNode): DocNode => {
    if (KEPT.includes(node.type ?? '')) {
      return { type: 'paragraph', content: [{ type: 'text', text: `[[${kept.push(toMarkdown(node))}]]` }] }
    }
    return node.content ? { ...node, content: node.content.map(swap) } : node
  }
  return { text: docToMarkdown(swap(markdownToDoc(markdown))), kept }
}

export function isLong(markdown: string): boolean {
  const { text } = splitReply(markdown)
  return text.replace(/\[\[\d+\]\]/g, '').split(/\s+/).filter(Boolean).length > LONG_REPLY
}

const squash = (latex: unknown) => String(latex ?? '').replace(/\s+/g, '')

/** Puts the graphs, equations and tables back. Any the summary left out go at the end. */
export function restoreReply(summary: string, original: string): string {
  const { text, kept } = splitReply(original)
  const used = new Set<number>()
  const result = summary
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])?[ \t]*\[\[(\d+)\]\][ \t]*$/gm, (_, marker: string) => {
      const index = Number(marker) - 1
      if (!kept[index] || used.has(index)) return ''
      used.add(index)
      return `\n${kept[index]}\n`
    })
    .replace(/[ \t]*\[\[\d+\]\]/g, '')
  const missing = kept.filter((_, i) => !used.has(i))

  // Equations within sentences are kept too, but single symbols such as x aren't equations.
  const found = findNodes(markdownToDoc(result), ['mathInline', 'mathBlock']).map((node) => squash(node.attrs?.latex))
  const equations = findNodes(markdownToDoc(text), ['mathInline'])
    .map((node) => String(node.attrs?.latex))
    .filter((latex, i, all) =>
      /[=<>≈≤≥→⇌]|\\(?:approx|leq?|geq?|propto|equiv|rightarrow|to|rightleftharpoons)\b/.test(latex) &&
      all.indexOf(latex) === i && !found.some((other) => other.includes(squash(latex))))
  return [result.trim(), ...missing, ...equations.map((latex) => `$$\n${latex}\n$$`)].filter(Boolean).join('\n\n').replace(/\n{3,}/g, '\n\n')
}
