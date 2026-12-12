import { describe, expect, it } from 'vitest'
import { intersects, newBlocks, type TextBlock } from './diff'

const box = { x: 0, y: 0, width: 10, height: 10 }
const long = 'The moon landing in 1969 was filmed in a studio by NASA.'
const b = (text: string): TextBlock => ({ text, box })

describe('newBlocks', () => {
  it('returns long unseen blocks and remembers only the latest frame', () => {
    const seen = new Set<string>()
    expect(newBlocks(seen, [b(long), b('short')])).toEqual([b(long)])
    // same text with different case/whitespace counts as seen
    expect(newBlocks(seen, [b('  ' + long.toUpperCase().replace(/ /g, '\n'))])).toEqual([])
    expect(newBlocks(seen, [])).toEqual([])
    // gone for a frame, so it is new again
    expect(newBlocks(seen, [b(long)])).toEqual([b(long)])
  })

  it('honours minLen', () => {
    expect(newBlocks(new Set(), [b('short')], 3)).toHaveLength(1)
  })
})

describe('intersects', () => {
  it('detects overlap and treats touching edges as disjoint', () => {
    expect(intersects(box, { x: 5, y: 5, width: 10, height: 10 })).toBe(true)
    expect(intersects(box, { x: 10, y: 0, width: 5, height: 5 })).toBe(false)
    expect(intersects(box, { x: 0, y: 20, width: 5, height: 5 })).toBe(false)
  })
})
