import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { DEFAULT_SETTINGS, type Settings } from '../shared/types'

type Stored = Settings & { keys: Record<string, string> } // keys: id -> base64 safeStorage ciphertext

const file = () => join(app.getPath('userData'), 'settings.json')
let cache: Stored | null = null

function merge(saved: Partial<Stored>): Stored {
  const d = DEFAULT_SETTINGS
  const providers = (saved.providers ?? d.providers).map(({ hasKey: _, ...p }) => p)
  // Ollama is built in: a save can never remove it.
  if (!providers.some((p) => p.id === 'ollama')) providers.unshift(d.providers[0])
  return {
    ...d,
    ...saved,
    providers,
    routes: { ...d.routes, ...saved.routes },
    search: { ...d.search, ...saved.search },
    persona: { ...d.persona, ...saved.persona },
    appearance: { ...d.appearance, ...saved.appearance },
    listen: { ...d.listen, ...saved.listen },
    keys: saved.keys ?? {}
  }
}

function load(): Stored {
  if (cache) return cache
  try {
    cache = merge(existsSync(file()) ? JSON.parse(readFileSync(file(), 'utf8')) : {})
  } catch {
    cache = merge({}) // corrupt file: start from defaults rather than crash
  }
  return cache
}

function write(s: Stored): void {
  cache = s
  writeFileSync(file(), JSON.stringify(s, null, 2))
}

export function getSettings(): Settings {
  const { keys, ...s } = load()
  return { ...s, providers: s.providers.map((p) => ({ ...p, hasKey: p.id in keys })) }
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const { keys } = load()
  write(merge({ ...load(), ...patch, keys }))
  return getSettings()
}

export function setKey(id: string, key: string): Settings {
  const keys = { ...load().keys }
  if (key) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure key storage is not available on this system, so the API key was not saved.')
    keys[id] = safeStorage.encryptString(key).toString('base64')
  } else delete keys[id]
  write({ ...load(), keys })
  return getSettings()
}

export function getKey(id: string): string | undefined {
  const enc = load().keys[id]
  if (!enc) return undefined
  try {
    return safeStorage.decryptString(Buffer.from(enc, 'base64'))
  } catch {
    return undefined
  }
}

export function hasKeys(): Record<string, boolean> {
  return Object.fromEntries(Object.keys(load().keys).map((id) => [id, true]))
}
