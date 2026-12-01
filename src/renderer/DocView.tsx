import { Fragment, memo, useMemo, type ReactNode } from 'react'
import type { DocNode } from '../shared/types'
import { FONT_SIZES, HIGHLIGHTS, IMAGE_WIDTHS, SAFE_LINK, TEXT_COLOURS } from './editor/schema'
import { GraphView } from './GraphView'
import { markdownToDoc } from './markdown'
import { MathView } from './MathView'
import { SketchView } from './SketchView'

function Text({ node }: { node: DocNode }) {
  return (node.marks ?? []).reduceRight<ReactNode>((inner, mark) => {
    const colour = mark.attrs?.colour
    switch (mark.type) {
      case 'bold': return <strong>{inner}</strong>
      case 'italic': return <em>{inner}</em>
      case 'underline': return <u>{inner}</u>
      case 'strike': return <s>{inner}</s>
      case 'code': return <code>{inner}</code>
      case 'textColour': return TEXT_COLOURS.includes(colour) ? <span data-colour={colour}>{inner}</span> : inner
      case 'fontSize': return FONT_SIZES.includes(mark.attrs?.size) ? <span data-size={mark.attrs?.size}>{inner}</span> : inner
      case 'highlight': return HIGHLIGHTS.includes(colour) ? <mark data-highlight={colour}>{inner}</mark> : inner
      case 'link': {
        const href = String(mark.attrs?.href ?? '')
        return SAFE_LINK.test(href) ? <a href={href} title={href} target="_blank" rel="noreferrer">{inner}</a> : inner
      }
      default: return inner
    }
  }, node.text ?? '')
}

function View({ node }: { node: DocNode }): ReactNode {
  const attrs = node.attrs ?? {}
  const kids = (node.content ?? []).map((child, i) => <View key={i} node={child} />)
  switch (node.type) {
    case 'text': return <Text node={node} />
    case 'paragraph': return <p>{kids.length ? kids : <br />}</p>
    case 'heading': {
      const Tag = (['h1', 'h2', 'h3'] as const)[attrs.level - 1] ?? 'h3'
      return <Tag>{kids}</Tag>
    }
    case 'bulletList': return <ul>{kids}</ul>
    case 'orderedList': return <ol start={attrs.start ?? 1}>{kids}</ol>
    case 'listItem': return <li>{kids}</li>
    case 'blockquote': return <blockquote>{kids}</blockquote>
    case 'codeBlock': return <pre><code>{kids}</code></pre>
    case 'horizontalRule': return <hr />
    case 'hardBreak': return <br />
    case 'table': return <div className="tableWrapper"><table><tbody>{kids}</tbody></table></div>
    case 'tableRow': return <tr>{kids}</tr>
    case 'tableHeader': return <th colSpan={attrs.colspan} rowSpan={attrs.rowspan}>{kids}</th>
    case 'tableCell': return <td colSpan={attrs.colspan} rowSpan={attrs.rowspan}>{kids}</td>
    case 'mathInline': return <MathView latex={String(attrs.latex ?? '')} />
    case 'mathBlock': return <MathView latex={String(attrs.latex ?? '')} block />
    case 'graph': return <GraphView spec={attrs.spec} />
    case 'sketch': return <SketchView data={attrs.data} />
    case 'image': return String(attrs.src).startsWith('livenote-asset:')
      ? <img src={attrs.src} alt={attrs.alt ?? ''} data-width={IMAGE_WIDTHS.includes(attrs.width) ? attrs.width : 'full'} />
      : null
    default: return <Fragment>{kids}</Fragment>
  }
}

/** Shows a note without letting it be edited. */
export const DocView = memo(function DocView({ doc }: { doc: DocNode }) {
  return <div className="prose"><View node={doc} /></div>
})

export const MarkdownView = memo(function MarkdownView({ text }: { text: string }) {
  const doc = useMemo(() => markdownToDoc(text), [text])
  return <DocView doc={doc} />
})
