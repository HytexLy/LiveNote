import { getSchema, InputRule, Mark, markInputRule, Node, type Extensions } from '@tiptap/core'
import { TableKit } from '@tiptap/extension-table'
import { Selection } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'

export const TEXT_COLOURS = ['red', 'orange', 'green', 'blue', 'purple', 'grey']
export const HIGHLIGHTS = ['yellow', 'green', 'blue', 'pink', 'orange']
/** Font sizes in points. Normal text is 12. */
export const FONT_SIZES = ['8', '10', '12', '14', '16', '18', '20', '24', '28', '36', '48']
export const IMAGE_WIDTHS = ['small', 'medium', 'full']
export const SAFE_LINK = /^(https?:\/\/|mailto:)/i

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    colours: {
      /** Sets a text colour. Null removes it. */
      setTextColour: (colour: string | null) => ReturnType
      /** Sets a highlighter colour. Null removes it. */
      setHighlight: (colour: string | null) => ReturnType
      /** Sets a font size. Null removes it. */
      setFontSize: (size: string | null) => ReturnType
    }
  }
}

const colourAttribute = (name: string, fallback: string | null) => ({
  colour: {
    default: fallback,
    parseHTML: (el: HTMLElement) => el.getAttribute(name),
    renderHTML: (attrs: Record<string, any>) => ({ [name]: attrs.colour })
  }
})

const TextColour = Mark.create({
  name: 'textColour',
  addAttributes: () => colourAttribute('data-colour', null),
  parseHTML: () => [{
    tag: 'span[data-colour]',
    getAttrs: (el) => (TEXT_COLOURS.includes(el.getAttribute('data-colour') ?? '') ? null : false)
  }],
  renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes, 0],
  addCommands() {
    return {
      setTextColour: (colour) => ({ commands }) =>
        colour ? commands.setMark(this.name, { colour }) : commands.unsetMark(this.name)
    }
  }
})

const FontSize = Mark.create({
  name: 'fontSize',
  addAttributes: () => ({
    size: {
      default: null,
      parseHTML: (el: HTMLElement) => el.getAttribute('data-size'),
      renderHTML: (attrs: Record<string, any>) => ({ 'data-size': attrs.size })
    }
  }),
  parseHTML: () => [{
    tag: 'span[data-size]',
    getAttrs: (el) => (FONT_SIZES.includes(el.getAttribute('data-size') ?? '') ? null : false)
  }],
  renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes, 0],
  addCommands() {
    return {
      setFontSize: (size) => ({ commands }) => (size ? commands.setMark(this.name, { size }) : commands.unsetMark(this.name))
    }
  }
})

const Highlight = Mark.create({
  name: 'highlight',
  addAttributes: () => colourAttribute('data-highlight', 'yellow'),
  parseHTML: () => [{
    tag: 'mark[data-highlight]',
    getAttrs: (el) => (HIGHLIGHTS.includes(el.getAttribute('data-highlight') ?? '') ? null : false)
  }],
  renderHTML: ({ HTMLAttributes }) => ['mark', HTMLAttributes, 0],
  addCommands() {
    return {
      setHighlight: (colour) => ({ commands }) =>
        colour ? commands.setMark(this.name, { colour }) : commands.unsetMark(this.name)
    }
  },
  addKeyboardShortcuts() {
    return { 'Mod-Shift-h': () => this.editor.commands.toggleMark(this.name, { colour: 'yellow' }) }
  },
  addInputRules() {
    return [markInputRule({ find: /(?:^|\s)(==(?!\s)([^=]+)(?<!\s)==)$/, type: this.type })]
  }
})

const latexAttribute = {
  latex: {
    default: '',
    parseHTML: (el: HTMLElement) => el.getAttribute('data-latex') ?? '',
    renderHTML: (attrs: Record<string, any>) => ({ 'data-latex': attrs.latex })
  }
}

export const MathInline = Node.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => latexAttribute,
  parseHTML: () => [{ tag: 'span[data-latex]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes],
  renderText: ({ node }) => `$${node.attrs.latex}$`,
  addInputRules() {
    return [
      new InputRule({
        // Needs a letter or maths symbol, so prices such as "$5-$10" stay as text.
        find: /(?<![$\\])\$(?=[^$]*[a-z\\^_=])([^$\s](?:[^$]*[^$\s])?)\$$/i,
        handler: ({ state, range, match }) => {
          state.tr.replaceWith(range.from, range.to, this.type.create({ latex: match[1] }))
        }
      })
    ]
  }
})

export const MathBlock = Node.create({
  name: 'mathBlock',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => latexAttribute,
  parseHTML: () => [{ tag: 'div[data-latex]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', HTMLAttributes],
  renderText: ({ node }) => `$$${node.attrs.latex}$$`,
  addInputRules() {
    return [
      new InputRule({
        find: /^\$\$([^$]+)\$\$$/,
        handler: ({ state, range, match }) => {
          const { tr } = state
          const start = tr.doc.resolve(range.from)
          const index = start.index(start.depth - 1)
          const parent = start.node(start.depth - 1)
          if (start.parent.content.size !== range.to - range.from || !parent.canReplaceWith(index, index + 1, this.type)) return null
          const from = start.before()
          const isLast = index === parent.childCount - 1
          tr.replaceWith(from, start.after(), [
            this.type.create({ latex: match[1].trim() }),
            ...(isLast ? [state.schema.nodes.paragraph.create()] : [])
          ])
          tr.setSelection(Selection.near(tr.doc.resolve(from + 1)))
        }
      })
    ]
  }
})

/** A block that stores its details as JSON. */
const dataBlock = (name: 'graph' | 'sketch', key: string) =>
  Node.create({
    name,
    group: 'block',
    atom: true,
    draggable: true,
    addAttributes: () => ({
      [key]: {
        default: null,
        parseHTML: (el: HTMLElement) => {
          try {
            return JSON.parse(el.getAttribute(`data-${name}`) ?? '')
          } catch {
            return null
          }
        },
        renderHTML: (attrs: Record<string, any>) => ({ [`data-${name}`]: JSON.stringify(attrs[key]) })
      }
    }),
    parseHTML: () => [{ tag: `div[data-${name}]` }],
    renderHTML: ({ HTMLAttributes }) => ['div', HTMLAttributes]
  })

export const Graph = dataBlock('graph', 'spec')
export const Sketch = dataBlock('sketch', 'data')

export const ImageBlock = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({
    src: { default: '' },
    alt: { default: '' },
    width: {
      default: 'full',
      parseHTML: (el) => {
        const width = el.getAttribute('data-width') ?? ''
        return IMAGE_WIDTHS.includes(width) ? width : 'full'
      },
      renderHTML: (attrs) => ({ 'data-width': attrs.width })
    }
  }),
  // Only images stored in LiveNote are allowed, so pasted pages can't load images from the internet.
  parseHTML: () => [{ tag: 'img[src^="livenote-asset:"]' }],
  renderHTML: ({ HTMLAttributes }) => ['img', HTMLAttributes]
})

export const baseExtensions: Extensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    link: { openOnClick: false, isAllowedUri: (url) => SAFE_LINK.test(url ?? '') }
  }),
  TableKit.configure({ table: { resizable: true } }),
  TextColour,
  FontSize,
  Highlight
]

export const schema = getSchema([...baseExtensions, MathInline, MathBlock, Graph, Sketch, ImageBlock])
