import type { Box } from './types'

export interface TextBlock {
  text: string
  box: Box
}

const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim()

/** Blocks not seen in the previous frame; `seen` is then replaced with this frame's texts. */
export function newBlocks(seen: Set<string>, blocks: TextBlock[], minLen = 40): TextBlock[] {
  const fresh = blocks.filter((b) => {
    const t = norm(b.text)
    return t.length >= minLen && !seen.has(t)
  })
  seen.clear()
  for (const b of blocks) seen.add(norm(b.text))
  return fresh
}

export function intersects(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}
