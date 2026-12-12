import { describe, expect, it } from 'vitest'
import { resolveRoute } from './route'
import { DEFAULT_SETTINGS, type Settings } from './types'

const openai = { id: 'openai', name: 'OpenAI', baseURL: 'https://api.openai.com/v1' }

describe('resolveRoute', () => {
  it('uses the routed provider and model', () => {
    const s: Settings = { ...DEFAULT_SETTINGS, providers: [...DEFAULT_SETTINGS.providers, openai], routes: { ...DEFAULT_SETTINGS.routes, vision: { provider: 'openai', model: 'gpt-4o' } } }
    expect(resolveRoute(s, 'vision')).toEqual({ provider: openai, model: 'gpt-4o' })
  })
  it('falls back to ollama with the default model for unknown providers', () => {
    const s: Settings = { ...DEFAULT_SETTINGS, routes: { ...DEFAULT_SETTINGS.routes, factcheck: { provider: 'gone', model: 'gpt-4o' } } }
    expect(resolveRoute(s, 'factcheck')).toEqual({ provider: DEFAULT_SETTINGS.providers[0], model: 'llama3.2:3b' })
  })
})
