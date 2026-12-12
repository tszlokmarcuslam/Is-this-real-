import { describe, expect, it } from 'vitest'
import { SkinManifestSchema, stateKey } from './types'

const cat = {
  name: 'Monocle Cat',
  procedural: false,
  facing: 'left',
  sequenceSeconds: 9,
  states: {
    idle: ['idle_standing.webp', 'idle_stepping.webp', 'idle_laying_down.webp', 'idle_sleep.webp'],
    walking: 'walking.webp',
    listening: 'listening.webp',
    scanning: 'reading.webp',
    thinking: 'reading.webp'
  }
}

describe('SkinManifestSchema', () => {
  it('accepts the cat manifest with an idle sequence', () => {
    const m = SkinManifestSchema.parse(cat)
    expect(m.states.idle).toHaveLength(4)
    expect(m.facing).toBe('left')
  })

  it('defaults facing and sequenceSeconds', () => {
    const m = SkinManifestSchema.parse({ name: 'x', states: { idle: 'a.png' } })
    expect(m).toMatchObject({ facing: 'right', sequenceSeconds: 9 })
  })

  it('rejects an empty sequence', () => {
    expect(SkinManifestSchema.safeParse({ ...cat, states: { ...cat.states, idle: [] } }).success).toBe(false)
  })

  it('maps verdicts without art to idle', () => {
    expect(stateKey(SkinManifestSchema.parse(cat), 'verdict_true')).toBe('idle')
  })
})
