import { z } from 'zod'

export const PET_STATES = [
  'idle',
  'walking',
  'running',
  'listening',
  'scanning',
  'thinking',
  'verdict_true',
  'verdict_false',
  'verdict_unsure'
] as const
export type PetState = (typeof PET_STATES)[number]

/** triage = audio claim filter, vision = "Check This" snip, factcheck = verdict synthesis,
 *  autopilot = background screen triage, stt = speech-to-text (provider "local" = in-app Whisper). */
export const TASKS = ['triage', 'vision', 'factcheck', 'autopilot', 'stt'] as const
export type Task = (typeof TASKS)[number]

export const VerdictSchema = z.object({
  verdict: z.enum(['true', 'false', 'unsure']),
  claim: z.string().default(''),
  summary: z.string().default(''),
  sources: z.array(z.object({ title: z.string(), url: z.string() })).default([])
})
export type Verdict = z.infer<typeof VerdictSchema>

export const ClaimsSchema = z.object({ claims: z.array(z.string()) })

export interface Provider {
  id: string // 'ollama' is built in and cannot be removed
  name: string
  baseURL: string // OpenAI-compatible base URL
  hasKey?: boolean // set by main; the key itself never leaves main
}
export interface Route {
  provider: string // Provider.id, or 'local' for stt
  model: string
}
export type SearchProvider = 'duckduckgo' | 'tavily' | 'brave'
export interface Persona {
  preset: string // id from PERSONA_PRESETS
  custom: string // extra user instructions
  slang: number // 0..10
}
export interface Appearance {
  skin: string // skin id from skin:list
  hue: number // -180..180 degrees
  accessories: string[] // ids from ACCESSORIES
}
export interface Settings {
  providers: Provider[]
  routes: Record<Task, Route>
  search: { provider: SearchProvider }
  persona: Persona
  appearance: Appearance
  listen: { mic: boolean; system: boolean }
  autopilotSeconds: number
}

export const OLLAMA_URL = 'http://localhost:11434/v1'

export const DEFAULT_SETTINGS: Settings = {
  providers: [{ id: 'ollama', name: 'Ollama (local)', baseURL: OLLAMA_URL }],
  routes: {
    triage: { provider: 'ollama', model: 'llama3.2:3b' },
    vision: { provider: 'ollama', model: 'llama3.2-vision' },
    factcheck: { provider: 'ollama', model: 'llama3.2:3b' },
    autopilot: { provider: 'ollama', model: 'llama3.2:3b' },
    stt: { provider: 'local', model: 'Xenova/whisper-base.en' }
  },
  search: { provider: 'duckduckgo' },
  persona: { preset: 'default', custom: '', slang: 3 },
  appearance: { skin: 'default', hue: 0, accessories: [] },
  listen: { mic: true, system: true },
  autopilotSeconds: 4
}

/** Templates offered by the settings UI when adding a provider. */
export const PROVIDER_TEMPLATES: Omit<Provider, 'id'>[] = [
  { name: 'OpenAI', baseURL: 'https://api.openai.com/v1' },
  { name: 'Anthropic', baseURL: 'https://api.anthropic.com/v1/' },
  { name: 'Google Gemini', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/' },
  { name: 'OpenRouter', baseURL: 'https://openrouter.ai/api/v1' },
  { name: 'Custom (OpenAI-compatible)', baseURL: 'http://localhost:8000/v1' }
]

export const ACCESSORIES = [
  { id: 'hat', name: 'Detective hat' },
  { id: 'visor', name: 'Cyber visor' },
  { id: 'glasses', name: 'Glasses' },
  { id: 'bowtie', name: 'Bow tie' }
] as const

/** Screen rectangle in DIP, relative to the primary display's top-left. */
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** What the pet's speech bubble shows. Either a verdict or a plain message (errors, guides). */
export interface Bubble {
  verdict?: Verdict
  text?: string
  subtle?: boolean // Listen/Auto Pilot pop-ups: auto-hide sooner
}

export interface Modes {
  listening: boolean
  autopilot: boolean
}

/** Skin manifest (skin.json). States map to an image file, a sequence of image files (each shown
 *  `sequenceSeconds`, holding on the last) or a horizontal sprite sheet.
 *  Keys may be PetState names or the 4-image "PNGTuber Lite" names: idle, talking, happy, alert. */
export const SkinManifestSchema = z
  .object({
    name: z.string(),
    renderer: z.literal('pixel-cat').optional(), // built-in procedural renderer instead of images
    procedural: z.boolean().default(false), // apply bob/squash/bounce physics
    facing: z.enum(['left', 'right']).default('right'), // which way the art faces; mirrored when walking the other way
    sequenceSeconds: z.number().positive().default(9),
    states: z.record(
      z.string(),
      z.union([
        z.string(),
        z.array(z.string()).nonempty(),
        z.object({
          sheet: z.string(),
          frames: z.number().int().positive(),
          fps: z.number().positive().default(8)
        })
      ])
    )
  })
  .refine((m) => m.renderer || 'idle' in m.states, 'skin.json must define an "idle" state')
export type SkinManifest = z.infer<typeof SkinManifestSchema>

/** A loaded skin: manifest plus every referenced file as a data URL keyed by its manifest path. */
export interface LoadedSkin {
  id: string
  manifest: SkinManifest
  images: Record<string, string>
}

const ALIASES: Record<PetState, string[]> = {
  idle: [],
  walking: ['idle'],
  running: ['walking', 'idle'],
  listening: ['idle'],
  scanning: ['thinking', 'talking'],
  thinking: ['talking'],
  verdict_true: ['happy', 'talking'],
  verdict_false: ['alert', 'talking'],
  verdict_unsure: ['talking']
}

/** Which manifest key to show for a pet state (falls back through aliases to idle). */
export function stateKey(m: SkinManifest, state: PetState): string {
  for (const k of [state, ...ALIASES[state]]) if (k in m.states) return k
  return 'idle'
}
