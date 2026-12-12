import OpenAI, { APIConnectionError, toFile } from 'openai'
import type { ChatCompletionContentPart } from 'openai/resources/chat/completions'
import { resolveRoute } from '../shared/route'
import { OLLAMA_URL, type Task } from '../shared/types'
import { getKey, getSettings } from './settings'

const OLLAMA_GUIDE =
  "Ollama isn't running. Install it from https://ollama.com, then run `ollama pull llama3.2-vision` and `ollama pull llama3.2:3b`."

function client(task: Task) {
  const { provider, model } = resolveRoute(getSettings(), task)
  const openai = new OpenAI({ baseURL: provider.baseURL, apiKey: getKey(provider.id) ?? 'ollama' })
  return { openai, model, isOllama: provider.id === 'ollama' }
}

async function friendly<T>(isOllama: boolean, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (e) {
    if (isOllama && e instanceof APIConnectionError) throw new Error(OLLAMA_GUIDE)
    throw e
  }
}

export async function ollamaStatus(): Promise<{ running: boolean; models: string[] }> {
  const base = (getSettings().providers.find((p) => p.id === 'ollama')?.baseURL ?? OLLAMA_URL).replace(/\/v1\/?$/, '')
  try {
    const res = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(2000) })
    const data = (await res.json()) as { models?: { name: string }[] }
    return { running: res.ok, models: (data.models ?? []).map((m) => m.name) }
  } catch {
    return { running: false, models: [] }
  }
}

export async function chat(task: Task, system: string, user: string | ChatCompletionContentPart[]): Promise<string> {
  const { openai, model, isOllama } = client(task)
  const res = await friendly(isOllama, () =>
    openai.chat.completions.create({
      model,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ]
    })
  )
  return res.choices[0]?.message?.content ?? ''
}

export async function transcribe(wav: ArrayBuffer): Promise<string> {
  const { openai, model, isOllama } = client('stt')
  const res = await friendly(isOllama, async () =>
    openai.audio.transcriptions.create({ model, file: await toFile(Buffer.from(wav), 'audio.wav', { type: 'audio/wav' }) })
  )
  return res.text
}
