import { useEffect, useRef, type ReactNode } from 'react'
import type { Box, PetState } from '../../../shared/types.ts'
import { CatBrain } from './brain.ts'
import { drawCat, H, W } from './draw.ts'

const FRAME_MS = 1000 / 12 // 12 fps: pixel art doesn't need more, and an idle page then sleeps between ticks

/** Index-space bounding box of the non-transparent pixels, or null if the frame is empty. */
export function opaqueBounds(px: Uint8ClampedArray, w: number, h: number): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (px[(y * w + x) * 4 + 3]) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        y1 = y
      }
  return x1 < 0 ? null : { x0, y0, x1, y1 }
}

function same(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/**
 * Live-rendered pixel cat: a 12 fps timer (not rAF, which wakes the page and compositor 60x/s) advances the brain,
 * and the canvas is only written when the pixels changed (a transparent window repaints on every canvas write).
 * onBounds gets the opaque area in window CSS px whenever it changes (for click-through hit testing).
 */
export function PixelCat({ state, held = false, onBounds }: { state: PetState; held?: boolean; onBounds?: (b: Box | null) => void }): ReactNode {
  const canvas = useRef<HTMLCanvasElement>(null)
  const brain = useRef<CatBrain | null>(null)
  const boundsCb = useRef(onBounds)
  boundsCb.current = onBounds

  useEffect(() => {
    if (brain.current) brain.current.set(state)
    else brain.current = new CatBrain(state)
  }, [state])

  useEffect(() => brain.current?.hold(held), [held])

  useEffect(() => {
    const cv = canvas.current!
    const ctx = cv.getContext('2d')!
    const img = ctx.createImageData(W, H)
    let last = performance.now()
    let asleep = false
    let lastBox = ''
    const timer = setInterval(() => {
      const now = performance.now()
      const b = brain.current!
      const pose = b.update(Math.min(0.2, (now - last) / 1000))
      last = now
      {
        const px = drawCat(pose, b.time)
        if (!same(px, img.data)) {
          img.data.set(px)
          ctx.putImageData(img, 0, 0)
          const o = opaqueBounds(px, W, H)
          const r = cv.getBoundingClientRect()
          const s = r.width / W
          const flip = !!cv.closest('.flip') // mirrored by CSS: the rect is the same, the art isn't
          const box = o && {
            x: Math.floor(r.left + (flip ? W - 1 - o.x1 : o.x0) * s),
            y: Math.floor(r.top + o.y0 * s),
            width: Math.ceil((o.x1 - o.x0 + 1) * s),
            height: Math.ceil((o.y1 - o.y0 + 1) * s)
          }
          const key = JSON.stringify(box)
          if (key !== lastBox) boundsCb.current?.(box)
          lastBox = key
        }
      }
      if (b.asleep !== asleep) window.api.send('pet:resting', (asleep = b.asleep))
    }, FRAME_MS)
    return () => {
      clearInterval(timer)
      boundsCb.current?.(null)
    }
  }, [])

  return <canvas ref={canvas} className="sprite pixel" width={W} height={H} />
}
