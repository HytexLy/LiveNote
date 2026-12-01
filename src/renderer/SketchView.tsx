import { memo, useMemo } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { arrowPath, axisLines, penPath, PLAIN_INK, readSketch, textSize, type SketchData, type SketchItem } from './sketch'

const GRID = 25

export function SketchShape({ item, plain }: { item: SketchItem; plain?: boolean }) {
  const colour = plain ? PLAIN_INK[item.color] : `var(--c-${item.color})`
  const line = {
    fill: 'none', stroke: colour, strokeWidth: item.width, strokeLinecap: 'round', strokeLinejoin: 'round'
  } as const
  switch (item.type) {
    case 'pen':
      return <path d={penPath(item.points)} {...line} />
    case 'line':
      return <path d={`M${item.x1} ${item.y1}L${item.x2} ${item.y2}`} {...line} />
    case 'arrow':
      return <path d={arrowPath(item.x1, item.y1, item.x2, item.y2, item.width)} {...line} />
    case 'axes':
      return <path d={axisLines(item).map((l) => arrowPath(...l, item.width)).join('')} {...line} />
    case 'rect':
      return (
        <rect
          x={Math.min(item.x1, item.x2)} y={Math.min(item.y1, item.y2)}
          width={Math.abs(item.x2 - item.x1)} height={Math.abs(item.y2 - item.y1)} {...line}
        />
      )
    case 'ellipse':
      return (
        <ellipse
          cx={(item.x1 + item.x2) / 2} cy={(item.y1 + item.y2) / 2}
          rx={Math.abs(item.x2 - item.x1) / 2} ry={Math.abs(item.y2 - item.y1) / 2} {...line}
        />
      )
    case 'text':
      return (
        <text x={item.x} y={item.y} fontSize={textSize(item.width)} fill={colour} style={plain ? { fontFamily: 'sans-serif' } : undefined}>
          {item.text}
        </text>
      )
  }
}

export function SketchGrid({ plain }: { plain?: boolean }) {
  const stroke = plain ? '#D5DDDB' : 'var(--line)'
  const lines = []
  for (let x = GRID; x < 800; x += GRID) lines.push(`M${x} 0V450`)
  for (let y = GRID; y < 450; y += GRID) lines.push(`M0 ${y}H800`)
  return <path d={lines.join('')} stroke={stroke} strokeWidth="1" fill="none" />
}

export const SketchView = memo(function SketchView({ data: value }: { data: unknown }) {
  const data = useMemo(() => readSketch(value), [value])
  const labels = data.items.flatMap((i) => (i.type === 'text' ? [i.text] : []))
  return (
    <svg
      className="sketch" viewBox={`0 0 ${data.width} ${data.height}`} role="img"
      aria-label={labels.length ? `Sketch labelled ${labels.join(', ')}` : 'Sketch'}
    >
      {data.grid && <SketchGrid />}
      {data.items.map((item, i) => <SketchShape key={i} item={item} />)}
    </svg>
  )
})

/** Draws an image on a canvas and returns it as a data URL. */
export async function drawImage(src: string, type: 'image/png' | 'image/jpeg', maxSize: number): Promise<string> {
  const image = new Image()
  image.src = src
  await image.decode()
  const scale = Math.min(1, maxSize / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const context = canvas.getContext('2d')!
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL(type, 0.88)
}

/** A PNG copy of a sketch, as a data URL. */
export function sketchToPng(value: unknown): Promise<string> {
  const data: SketchData = readSketch(value)
  const svg = renderToStaticMarkup(
    <svg xmlns="http://www.w3.org/2000/svg" width={data.width} height={data.height} viewBox={`0 0 ${data.width} ${data.height}`}>
      {data.grid && <SketchGrid plain />}
      {data.items.map((item, i) => <SketchShape key={i} item={item} plain />)}
    </svg>
  )
  return drawImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, 'image/png', 1568)
}
