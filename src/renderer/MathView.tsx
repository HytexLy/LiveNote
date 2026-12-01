import katex from 'katex'
import 'katex/contrib/mhchem'
import { memo, useMemo } from 'react'

export const MathView = memo(function MathView({ latex, block = false }: { latex: string; block?: boolean }) {
  const html = useMemo(
    () => katex.renderToString(latex, { displayMode: block, throwOnError: false, trust: false, maxExpand: 500, maxSize: 20 }),
    [latex, block]
  )
  // KaTeX escapes its input, and "trust: false" turns off links and HTML.
  return <span className={block ? 'math math-block' : 'math'} dangerouslySetInnerHTML={{ __html: html }} />
})
