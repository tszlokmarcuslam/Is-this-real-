import { DEFAULT_SETTINGS, type Provider, type Settings, type Task } from './types'

export function resolveRoute(s: Settings, task: Task): { provider: Provider; model: string } {
  const route = s.routes[task] ?? DEFAULT_SETTINGS.routes[task]
  const provider = s.providers.find((p) => p.id === route.provider)
  if (provider) return { provider, model: route.model }
  const ollama = s.providers.find((p) => p.id === 'ollama') ?? DEFAULT_SETTINGS.providers[0]
  return { provider: ollama, model: DEFAULT_SETTINGS.routes[task].model }
}
