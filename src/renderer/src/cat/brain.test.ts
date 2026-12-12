import { describe, expect, it } from 'vitest'
import { GAITS, gaitSpeed } from '../../../shared/cat-gait.ts'
import { SkinManifestSchema } from '../../../shared/types.ts'
import { CatBrain, gaitPose, route } from './brain.ts'
import { drawCat, H, W } from './draw.ts'
import { G, SIT, STAND, lerp } from './pose.ts'

describe('posture routing', () => {
  it('settles down step by step', () => {
    expect(route('stand', 'sleep', false)).toEqual(['sit', 'lie'])
    expect(route('sit', 'lie', false)).toEqual([])
  })
  it('stretches when getting up from lying, unless it must walk off', () => {
    expect(route('sleep', 'stand', false)).toEqual(['lie', 'stretch'])
    expect(route('sleep', 'stand', true)).toEqual(['lie'])
    expect(route('lie', 'sit', false)).toEqual([])
  })
})

describe('gaits', () => {
  it('keeps planted paws on the ground and moves them back at the body speed', () => {
    const { stride, period, stance } = GAITS.walking
    const a = gaitPose('walking', 0.01), b = gaitPose('walking', 0.02)
    expect(a.hny).toBe(G) // near hind starts its stance at phase 0
    expect((a.hnx - b.hnx) / 0.01).toBeCloseTo(stride / (stance * period), 5)
    expect(gaitSpeed('walking')).toBeCloseTo((stride / (stance * period)) * 4, 5)
  })
  it('trots with diagonal pairs in sync', () => {
    for (const t of [0.05, 0.2, 0.33]) {
      const p = gaitPose('running', t)
      expect(p.hny).toBeCloseTo(p.ffy, 5)
      expect(p.hfy).toBeCloseTo(p.fny, 5)
    }
  })
})

describe('brain', () => {
  it('blends smoothly: no pose value jumps between frames during a posture change', () => {
    const brain = new CatBrain('idle')
    let prev = brain.update(1 / 60)
    brain.set('verdict_unsure') // stand -> sit
    for (let i = 0; i < 90; i++) {
      const p = brain.update(1 / 60)
      expect(Math.abs(p.hipY - prev.hipY)).toBeLessThan(1)
      expect(Math.abs(p.headY - prev.headY)).toBeLessThan(1)
      prev = p
    }
    expect(prev.hipY).toBeCloseTo(SIT.hipY, 0)
  })
  it('falls asleep in the idle routine', () => {
    const brain = new CatBrain('idle')
    for (let i = 0; i < 60 * 45; i++) brain.update(1 / 60)
    expect(brain.asleep).toBe(true)
  })
})

it('renders a cat with outline, fur and blue eyes', () => {
  const rgba = drawCat(lerp(STAND, STAND, 0), 0)
  expect(rgba.length).toBe(W * H * 4)
  const colours = new Set<string>()
  for (let i = 0; i < rgba.length; i += 4) colours.add(rgba.slice(i, i + 3).join(','))
  expect(colours).toContain('86,168,240') // eye blue
  expect(colours).toContain('242,190,64') // monocle gold
})

it('accepts the pixel-cat skin manifest without image states', () => {
  expect(SkinManifestSchema.safeParse({ name: 'Cat', renderer: 'pixel-cat', states: {} }).success).toBe(true)
  expect(SkinManifestSchema.safeParse({ name: 'Bad', states: {} }).success).toBe(false)
})

import { opaqueBounds } from './PixelCat.tsx'
describe('opaqueBounds', () => {
  it('finds the alpha bounding box', () => {
    const px = new Uint8ClampedArray(4 * 4 * 4)
    expect(opaqueBounds(px, 4, 4)).toBeNull()
    px[(1 * 4 + 2) * 4 + 3] = 255
    px[(3 * 4 + 1) * 4 + 3] = 10
    expect(opaqueBounds(px, 4, 4)).toEqual({ x0: 1, y0: 1, x1: 2, y1: 3 })
  })
})
