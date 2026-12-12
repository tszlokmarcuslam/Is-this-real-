import { screen } from 'electron'
import { createWorker, type Worker } from 'tesseract.js'
import type { Box, Verdict } from '../shared/types'
import { intersects, newBlocks, type TextBlock } from '../shared/diff'
import { captureScreen } from './capture'
import { checkClaim, triage } from './factcheck'

export function startAutopilot(opts: {
  intervalMs: number
  petBounds: () => Electron.Rectangle
  onMisinfo: (box: Box, verdict: Verdict) => Promise<void>
}): () => void {
  let stopped = false
  let timer: NodeJS.Timeout | undefined
  let worker: Promise<Worker> | undefined
  const seen = new Set<string>()

  async function tick(): Promise<void> {
    const display = screen.getPrimaryDisplay()
    const png = (await captureScreen(display)).toPNG()
    if (stopped) return // don't spawn a worker after stop
    worker ??= createWorker('eng')
    const { data } = await (await worker).recognize(png, {}, { blocks: true })
    const s = display.scaleFactor
    const pet = opts.petBounds()
    const petBox = { ...pet, x: pet.x - display.bounds.x, y: pet.y - display.bounds.y }
    const blocks: TextBlock[] = (data.blocks ?? [])
      .flatMap((b) => b.paragraphs)
      .map((p) => ({
        text: p.text,
        // OCR runs on physical pixels; overlay and pet work in DIP
        box: { x: p.bbox.x0 / s, y: p.bbox.y0 / s, width: (p.bbox.x1 - p.bbox.x0) / s, height: (p.bbox.y1 - p.bbox.y0) / s }
      }))
      .filter((b) => !intersects(b.box, petBox)) // never fact-check the pet's own bubble
    // shortcut: exact-text diff, so OCR jitter between frames re-checks unchanged text; use fuzzy matching if that costs too much
    for (const block of newBlocks(seen, blocks).slice(0, 3)) {
      if (stopped) return
      const [claim] = await triage(block.text, 'autopilot')
      if (!claim) continue
      const verdict = await checkClaim(claim)
      if (!stopped && verdict.verdict === 'false') await opts.onMisinfo(block.box, verdict)
    }
  }

  async function loop(): Promise<void> {
    try {
      await tick()
    } catch (e) {
      console.error('autopilot tick failed:', e)
    }
    if (!stopped) timer = setTimeout(loop, opts.intervalMs) // schedule after the run so ticks never overlap
  }
  timer = setTimeout(loop, 0)

  return () => {
    stopped = true
    clearTimeout(timer)
    worker?.then((w) => w.terminate()).catch(() => {})
    worker = undefined
  }
}
