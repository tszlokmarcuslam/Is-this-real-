import './api.ts'
import { useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Box } from '../../shared/types'

type Pt = { x: number; y: number }

function toBox(a: Pt, b: Pt): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) }
}

function Snip(): ReactNode {
  const [image, setImage] = useState('')
  const [start, setStart] = useState<Pt | null>(null)
  const [end, setEnd] = useState<Pt | null>(null)

  useEffect(() => {
    window.api.invoke<string>('snip:image').then(setImage)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') window.api.send('snip:done', null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const box = start && end ? toBox(start, end) : null

  return (
    <div
      style={{ position: 'fixed', inset: 0 }}
      onMouseDown={(e) => {
        if (e.button !== 0) return
        setStart({ x: e.clientX, y: e.clientY })
        setEnd({ x: e.clientX, y: e.clientY })
      }}
      onMouseMove={(e) => start && setEnd({ x: e.clientX, y: e.clientY })}
      onMouseUp={() => {
        if (!box) return
        setStart(null)
        setEnd(null)
        if (box.width >= 4 && box.height >= 4) window.api.send('snip:done', box) // a bare click just resets
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        window.api.send('snip:done', null)
      }}
    >
      {image && <img className="shot" src={image} alt="" draggable={false} />}
      {box ? <div className="sel" style={{ left: box.x, top: box.y, width: box.width, height: box.height }} /> : <div className="dim" />}
      <div className="hint">Drag to select what to fact-check · Esc to cancel</div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Snip />)
