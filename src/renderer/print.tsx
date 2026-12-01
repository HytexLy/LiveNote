import type { ReactNode } from 'react'
import { api } from './api'
import { get, set, toast, useStore } from './store'

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))

/** Prints content or exports it as a PDF. */
export async function printOut(kind: 'pdf' | 'print', title: string, content: ReactNode): Promise<void> {
  if (get().print) throw new Error('Wait for the current print or export to finish.')
  set({ print: <><h1 className="print-title">{title}</h1>{content}</> })
  try {
    await frame()
    await frame()
    const images = [...document.querySelectorAll<HTMLImageElement>('#print-root img')]
    // An image that can't be shown shouldn't stop the rest from printing.
    await Promise.all(images.map((image) => image.decode().catch(() => {})))
    await document.fonts.ready
    await frame()
    if (kind === 'print') await api.print()
    else if (await api.exportPdf(title)) toast('PDF exported.')
  } finally {
    set({ print: null })
  }
}

/** Content to print. It's kept off the screen so its fonts and images still load. */
export function PrintRoot() {
  const content = useStore((s) => s.print)
  return <div id="print-root" aria-hidden="true" inert>{content}</div>
}
