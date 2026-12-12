import { useEffect, useRef, type ReactNode } from 'react'
import type { PetState } from '../../../shared/types.ts'
import { CatBrain } from './brain.ts'
import { drawCat, H, W } from './draw.ts'

/** Live-rendered pixel cat: the brain blends poses every frame, so every state change animates smoothly. */
export function PixelCat({ state }: { state: PetState }): ReactNode {
  const canvas = useRef<HTMLCanvasElement>(null)
  const brain = useRef<CatBrain | null>(null)

  useEffect(() => {
    if (brain.current) brain.current.set(state)
    else brain.current = new CatBrain(state)
  }, [state])

  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!
    const img = ctx.createImageData(W, H)
    let last = performance.now()
    let asleep = false
    let raf = requestAnimationFrame(function frame(now) {
      const b = brain.current!
      img.data.set(drawCat(b.update(Math.min(0.1, (now - last) / 1000)), b.time))
      last = now
      ctx.putImageData(img, 0, 0)
      if (b.asleep !== asleep) window.api.send('pet:resting', (asleep = b.asleep))
      raf = requestAnimationFrame(frame)
    })
    return () => cancelAnimationFrame(raf)
  }, [])

  return <canvas ref={canvas} className="sprite pixel" width={W} height={H} />
}
