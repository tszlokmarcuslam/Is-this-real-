import { CORE_PROMPT, personaPrompt, TRIAGE_PROMPT, VISION_PROMPT } from '../shared/prompts'
import { ClaimsSchema, type Persona, type Verdict } from '../shared/types'
import { extractJSON, parseVerdict, unsure } from '../shared/verdict'
import { chat } from './llm'
import { search, type SearchResult } from './search'
import { getSettings } from './settings'

async function judge(claim: string, results: SearchResult[], persona: Persona): Promise<Verdict> {
  if (!results.length) return unsure(claim)
  const user = `CLAIM: ${claim}\n\nSEARCH RESULTS:\n${results
    .map((r, i) => `${i + 1}. ${r.title}\nURL: ${r.url}\n${r.snippet}`)
    .join('\n\n')}`
  const urls = results.map((r) => r.url)
  for (let attempt = 0; attempt < 2; attempt++) {
    const v = parseVerdict(await chat('factcheck', CORE_PROMPT + personaPrompt(persona), user), claim, urls)
    if (v) return v
  }
  return unsure(claim)
}

export async function checkClaim(claim: string): Promise<Verdict> {
  return judge(claim, await search(claim), getSettings().persona)
}

function claims(text: string): string[] {
  const parsed = ClaimsSchema.safeParse(extractJSON(text))
  return parsed.success ? parsed.data.claims.map((c) => c.trim()).filter(Boolean) : []
}

export async function triage(text: string, task: 'triage' | 'autopilot'): Promise<string[]> {
  return claims(await chat(task, TRIAGE_PROMPT, text))
}

export async function claimsFromImage(dataUrl: string): Promise<string[]> {
  return claims(
    await chat('vision', VISION_PROMPT, [
      { type: 'text', text: 'Extract the checkable claims from this screenshot.' },
      { type: 'image_url', image_url: { url: dataUrl } }
    ])
  )
}

export async function previewPersona(p: Persona): Promise<Verdict> {
  return judge('The Great Wall of China is visible from space with the naked eye', [
    {
      title: 'Great Wall - NASA',
      url: 'https://www.nasa.gov/image-article/great-wall/',
      snippet: 'Despite the myth, the Great Wall of China is generally not visible to the naked eye from low Earth orbit, and astronauts confirm it is very difficult to see.'
    }
  ], p)
}
