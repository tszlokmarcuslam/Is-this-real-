import { VerdictSchema, type Verdict } from './types'

/** Models often wrap JSON in prose or code fences: take the outermost {...}. */
export function extractJSON(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
}

export function unsure(claim: string): Verdict {
  return {
    verdict: 'unsure',
    claim,
    summary: 'I am not sure, there are no reputable sources I can compare this to online.',
    sources: []
  }
}

/** Parse a model verdict, keeping only sources that came from our search results. */
export function parseVerdict(text: string, claim: string, allowedUrls: string[]): Verdict | null {
  const parsed = VerdictSchema.safeParse(extractJSON(text))
  if (!parsed.success) return null
  const v = parsed.data
  const allowed = new Set(allowedUrls)
  const sources = v.sources.filter((s) => allowed.has(s.url))
  // A true/false call with no real source is a hallucination risk.
  const verdict = v.verdict !== 'unsure' && sources.length === 0 ? 'unsure' : v.verdict
  return { verdict, claim: v.claim.trim() || claim, summary: v.summary, sources }
}
