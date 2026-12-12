import './api.ts'
import { useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Box } from '../../shared/types'

function Overlay(): ReactNode {
  const [boxes, setBoxes] = useState<Box[]>([])
  useEffect(() => window.api.on('overlay:boxes', setBoxes), [])
  return boxes.map((b, i) => (
    <div key={i} className="box" style={{ left: b.x, top: b.y, width: b.width, height: b.height }} />
  ))
}

createRoot(document.getElementById('root')!).render(<Overlay />)
