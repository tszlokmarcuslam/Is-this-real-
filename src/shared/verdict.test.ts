import { describe, expect, it } from 'vitest'
import { extractJSON, parseVerdict, unsure } from './verdict'

describe('extractJSON', () => {
  it('extracts JSON wrapped in prose and fences', () => {
    expect(extractJSON('Sure!\n```json\n{"a":{"b":1}}\n```')).toEqual({ a: { b: 1 } })
  })
  it('returns null on garbage', () => {
    expect(extractJSON('no json')).toBeNull()
    expect(extractJSON('{broken')).toBeNull()
    expect(extractJSON('} {')).toBeNull()
  })
})

describe('parseVerdict', () => {
  const ok = 'https://nasa.gov/a'
  it('keeps allowed sources and fills empty claim', () => {
    const v = parseVerdict(
      JSON.stringify({ verdict: 'false', claim: '', summary: 's', sources: [{ title: 'N', url: ok }, { title: 'X', url: 'https://fake.com' }] }),
      'the claim',
      [ok]
    )
    expect(v).toEqual({ verdict: 'false', claim: 'the claim', summary: 's', sources: [{ title: 'N', url: ok }] })
  })
  it('downgrades true/false without allowed sources to unsure', () => {
    const v = parseVerdict('{"verdict":"true","sources":[{"title":"X","url":"https://fake.com"}]}', 'c', [ok])
    expect(v?.verdict).toBe('unsure')
    expect(v?.sources).toEqual([])
  })
  it('returns null on invalid verdict', () => {
    expect(parseVerdict('{"verdict":"maybe"}', 'c', [])).toBeNull()
    expect(parseVerdict('nope', 'c', [])).toBeNull()
  })
  it('unsure() builds an unsure verdict', () => {
    expect(unsure('c')).toMatchObject({ verdict: 'unsure', claim: 'c', sources: [] })
  })
})
