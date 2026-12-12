import './api.ts'
import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ACCESSORIES,
  PROVIDER_TEMPLATES,
  TASKS,
  type Persona,
  type Provider,
  type SearchProvider,
  type Settings,
  type Task,
  type Verdict
} from '../../shared/types'
import { PERSONA_PRESETS } from '../../shared/prompts'

const api = window.api
const TABS = ['Models', 'Search', 'Personality', 'Appearance', 'Listening & Auto Pilot'] as const
type Tab = (typeof TABS)[number]
type Update = (fn: (s: Settings) => Settings) => void

const TASK_LABELS: Record<Task, string> = {
  triage: 'Audio claim triage (fast text)',
  vision: 'Screen snip & vision (Check This)',
  factcheck: 'Deep fact-check & verdict',
  autopilot: 'Auto Pilot background scanning',
  stt: 'Speech-to-text'
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e))

function Link({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault()
        api.send('openExternal', href)
      }}
    >
      {children}
    </a>
  )
}

function App() {
  const [draft, setDraft] = useState<Settings | null>(null)
  const [tab, setTab] = useState<Tab>('Models')
  const [status, setStatus] = useState('')
  const dirty = useRef(false)

  useEffect(() => {
    api.invoke<Settings>('settings:get').then(setDraft)
    // With unsaved edits, only take appearance (saved live) so the draft isn't clobbered.
    return api.on('settings:changed', (s: Settings) =>
      setDraft((d) => (dirty.current && d ? { ...d, appearance: s.appearance } : s))
    )
  }, [])

  if (!draft) return <p style={{ padding: 20 }}>Loading…</p>

  const update: Update = (fn) => {
    setDraft((d) => (d ? fn(d) : d))
    dirty.current = true
    setStatus('')
  }

  const save = async () => {
    try {
      setDraft(await api.invoke<Settings>('settings:save', draft))
      dirty.current = false
      setStatus('Saved')
    } catch (e) {
      setStatus(`Save failed: ${errMsg(e)}`)
    }
  }

  return (
    <div className="app">
      <nav>
        {TABS.map((t) => (
          <button key={t} className={t === tab ? 'active' : ''} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </nav>
      <main>
        {tab === 'Models' && <Models s={draft} update={update} />}
        {tab === 'Search' && <Search s={draft} update={update} />}
        {tab === 'Personality' && <Personality s={draft} update={update} />}
        {tab === 'Appearance' && <Appearance s={draft} update={update} />}
        {tab === 'Listening & Auto Pilot' && <Listening s={draft} update={update} />}
      </main>
      <footer>
        <span className={status.startsWith('Save failed') ? 'bad' : 'ok'}>{status}</span>
        <button className="primary" onClick={save}>
          Save
        </button>
      </footer>
    </div>
  )
}

function Models({ s, update }: { s: Settings; update: Update }) {
  const [ollama, setOllama] = useState<{ running: boolean; models: string[] } | null>(null)
  const [keys, setKeys] = useState<Record<string, string>>({})

  const [missing, setMissing] = useState<string[]>([])
  const [pull, setPull] = useState<{ busy: boolean; text: string }>({ busy: false, text: '' })

  const refresh = () => {
    setOllama(null)
    // 'ollama:missing' also starts Ollama if it is installed but not running
    api
      .invoke<string[]>('ollama:missing')
      .then(setMissing, () => setMissing([]))
      .finally(() =>
        api
          .invoke<{ running: boolean; models: string[] }>('ollama:status')
          .then(setOllama, () => setOllama({ running: false, models: [] }))
      )
  }
  useEffect(refresh, [])
  useEffect(() => api.on('ollama:connected', refresh), [])
  useEffect(
    () =>
      api.on('ollama:pullProgress', (p: { model: string; status: string; completed?: number; total?: number }) => {
        const pct = p.total ? ` ${Math.floor(((p.completed ?? 0) / p.total) * 100)}% of ${(p.total / 1e9).toFixed(1)} GB` : ''
        setPull({ busy: true, text: `${p.model}: ${p.status}${pct}` })
      }),
    []
  )

  const download = async () => {
    setPull({ busy: true, text: 'Starting download…' })
    try {
      await api.invoke('ollama:pull', missing)
      setPull({ busy: false, text: 'Download complete.' })
    } catch (e) {
      setPull({ busy: false, text: String(e) })
    }
    refresh()
  }

  const setProvider = (id: string, patch: Partial<Provider>) =>
    update((d) => ({ ...d, providers: d.providers.map((p) => (p.id === id ? { ...p, ...patch } : p)) }))

  const addProvider = (index: string) => {
    const t = PROVIDER_TEMPLATES[Number(index)]
    if (!t) return
    const slug = t.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    const id = `${slug}-${Math.random().toString(36).slice(2, 6)}`
    update((d) => ({ ...d, providers: [...d.providers, { id, ...t }] }))
  }

  const removeProvider = (id: string) =>
    update((d) => ({
      ...d,
      providers: d.providers.filter((p) => p.id !== id),
      // routes pointing at a removed provider fall back to Ollama
      routes: Object.fromEntries(
        Object.entries(d.routes).map(([k, r]) => [k, r.provider === id ? { ...r, provider: 'ollama' } : r])
      ) as Settings['routes']
    }))

  const saveKey = async (id: string) => {
    // Keep the rest of the draft; only take the provider's new hasKey from main.
    const saved = await api.invoke<Settings>('settings:setKey', id, keys[id] ?? '')
    const hasKey = saved.providers.find((p) => p.id === id)?.hasKey
    setKeys((k) => ({ ...k, [id]: '' }))
    update((d) => ({ ...d, providers: d.providers.map((p) => (p.id === id ? { ...p, hasKey } : p)) }))
  }

  const setRoute = (task: Task, patch: Partial<Settings['routes'][Task]>) =>
    update((d) => ({ ...d, routes: { ...d.routes, [task]: { ...d.routes[task], ...patch } } }))

  return (
    <>
      <section>
        <h2>Ollama (local models)</h2>
        <div className="row">
          {ollama === null ? (
            <span className="muted">Checking…</span>
          ) : ollama.running ? (
            <span className="ok">
              Running — {ollama.models.length} model{ollama.models.length === 1 ? '' : 's'} installed
            </span>
          ) : (
            <span className="bad">Not running</span>
          )}
          <button onClick={refresh}>Refresh</button>
        </div>
        {ollama?.running && missing.length > 0 && (
          <div className="row">
            <span className="bad">Not downloaded yet: {missing.join(', ')}</span>
            <button onClick={download} disabled={pull.busy}>
              {pull.busy ? 'Downloading…' : `Download ${missing.length === 1 ? 'it' : `all ${missing.length}`}`}
            </button>
          </div>
        )}
        {pull.text && <p className="muted">{pull.text}</p>}
        {ollama && !ollama.running && (
          <div>
            <p>
              1. Install Ollama from <Link href="https://ollama.com/download">ollama.com</Link> — the pet starts it for you
              after that.
            </p>
            <p>
              2. Press Refresh, then download the models here (or run <code>ollama pull llama3.2-vision</code> and{' '}
              <code>ollama pull llama3.2:3b</code>).
            </p>
            <p>
              Model library: <Link href="https://ollama.com/library">ollama.com/library</Link>
            </p>
          </div>
        )}
      </section>

      <section>
        <h2>Providers</h2>
        {s.providers.map((p) => (
          <div key={p.id} className="row">
            {p.id === 'ollama' ? (
              <strong style={{ minWidth: 120 }}>{p.name}</strong>
            ) : (
              <label>
                Name
                <input type="text" value={p.name} onChange={(e) => setProvider(p.id, { name: e.target.value })} />
              </label>
            )}
            <label className="grow">
              Base URL
              <input
                type="text"
                className="grow"
                value={p.baseURL}
                onChange={(e) => setProvider(p.id, { baseURL: e.target.value })}
              />
            </label>
            {p.id !== 'ollama' && (
              <>
                <label>
                  API key
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder={p.hasKey ? 'key saved' : 'paste key'}
                    value={keys[p.id] ?? ''}
                    onChange={(e) => setKeys((k) => ({ ...k, [p.id]: e.target.value }))}
                  />
                </label>
                <button onClick={() => saveKey(p.id)} disabled={!keys[p.id]}>
                  Save key
                </button>
                {p.hasKey && <span className="ok">key saved</span>}
                <button onClick={() => removeProvider(p.id)}>Remove</button>
              </>
            )}
          </div>
        ))}
        <div className="row">
          <label>
            Add provider
            <select value="" onChange={(e) => addProvider(e.target.value)}>
              <option value="">Choose…</option>
              {PROVIDER_TEMPLATES.map((t, i) => (
                <option key={t.name} value={i}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p>Add a provider, save its key, then click Save so the routes below can use it.</p>
      </section>

      <section>
        <h2>Task router</h2>
        <datalist id="ollama-models">
          {ollama?.models.map((m) => <option key={m} value={m} />)}
        </datalist>
        <table>
          <thead>
            <tr>
              <th>Task</th>
              <th>Provider</th>
              <th>Model</th>
            </tr>
          </thead>
          <tbody>
            {TASKS.map((task) => {
              const r = s.routes[task]
              return (
                <tr key={task}>
                  <td>{TASK_LABELS[task]}</td>
                  <td>
                    <select
                      aria-label={`${TASK_LABELS[task]} provider`}
                      value={r.provider}
                      onChange={(e) => setRoute(task, { provider: e.target.value })}
                    >
                      {task === 'stt' && <option value="local">In-app Whisper (local)</option>}
                      {s.providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      type="text"
                      aria-label={`${TASK_LABELS[task]} model`}
                      value={r.model}
                      list={r.provider === 'ollama' ? 'ollama-models' : undefined}
                      onChange={(e) => setRoute(task, { model: e.target.value })}
                    />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>
    </>
  )
}

function Search({ s, update }: { s: Settings; update: Update }) {
  const [has, setHas] = useState<Record<string, boolean>>({})
  const [keys, setKeys] = useState<Record<string, string>>({})
  useEffect(() => {
    api.invoke<Record<string, boolean>>('settings:hasKeys').then(setHas)
  }, [])

  const options: [SearchProvider, string][] = [
    ['duckduckgo', 'DuckDuckGo (no key needed)'],
    ['tavily', 'Tavily'],
    ['brave', 'Brave Search']
  ]

  const saveKey = async (id: 'tavily' | 'brave') => {
    await api.invoke('settings:setKey', id, keys[id] ?? '')
    setKeys((k) => ({ ...k, [id]: '' }))
    setHas(await api.invoke<Record<string, boolean>>('settings:hasKeys'))
  }

  return (
    <section>
      <h2>Web search</h2>
      {options.map(([id, label]) => (
        <div key={id} className="row">
          <label>
            <input
              type="radio"
              name="search"
              checked={s.search.provider === id}
              onChange={() => update((d) => ({ ...d, search: { provider: id } }))}
            />
            {label}
          </label>
          {id !== 'duckduckgo' && (
            <>
              <label>
                API key
                <input
                  type="password"
                  autoComplete="off"
                  placeholder={has[id] ? 'key saved' : 'paste key'}
                  value={keys[id] ?? ''}
                  onChange={(e) => setKeys((k) => ({ ...k, [id]: e.target.value }))}
                />
              </label>
              <button onClick={() => saveKey(id)} disabled={!keys[id]}>
                Save key
              </button>
              {has[id] && <span className="ok">key saved</span>}
            </>
          )}
        </div>
      ))}
    </section>
  )
}

function Personality({ s, update }: { s: Settings; update: Update }) {
  const [preview, setPreview] = useState<{ loading?: boolean; verdict?: Verdict; error?: string }>({})
  const setPersona = (patch: Partial<Persona>) => update((d) => ({ ...d, persona: { ...d.persona, ...patch } }))

  const runPreview = async () => {
    setPreview({ loading: true })
    try {
      setPreview({ verdict: await api.invoke<Verdict>('persona:preview', s.persona) })
    } catch (e) {
      setPreview({ error: errMsg(e) })
    }
  }

  return (
    <>
      <section>
        <h2>Personality</h2>
        <div className="cards">
          {PERSONA_PRESETS.map((p) => (
            <label key={p.id} className={`card ${s.persona.preset === p.id ? 'active' : ''}`}>
              <span className="row" style={{ margin: 0 }}>
                <input
                  type="radio"
                  name="preset"
                  checked={s.persona.preset === p.id}
                  onChange={() => setPersona({ preset: p.id })}
                />
                <strong>{p.name}</strong>
              </span>
              <small>{p.prompt}</small>
            </label>
          ))}
        </div>
      </section>
      <section>
        <label htmlFor="custom">Custom instructions</label>
        <textarea
          id="custom"
          value={s.persona.custom}
          placeholder="e.g. Call me captain. Keep it under two sentences."
          onChange={(e) => setPersona({ custom: e.target.value })}
        />
        <div className="row">
          <label>
            Slang intensity
            <input
              type="range"
              min={0}
              max={10}
              value={s.persona.slang}
              onChange={(e) => setPersona({ slang: Number(e.target.value) })}
            />
            {s.persona.slang}/10
          </label>
        </div>
        <p>The personality only changes the wording of the summary, never the verdict or sources.</p>
      </section>
      <section>
        <button onClick={runPreview} disabled={preview.loading}>
          {preview.loading ? 'Generating…' : 'Preview sample verdict'}
        </button>
        {preview.error && <p className="bad">Preview failed: {preview.error}</p>}
        {preview.verdict && (
          <p style={{ color: 'var(--fg)' }}>
            <strong>{preview.verdict.verdict.toUpperCase()}</strong> — {preview.verdict.summary}
          </p>
        )}
      </section>
    </>
  )
}

function Appearance({ s, update }: { s: Settings; update: Update }) {
  const [skins, setSkins] = useState<{ id: string; name: string }[]>([])
  const [msg, setMsg] = useState('')
  const loadSkins = () => api.invoke<{ id: string; name: string }[]>('skin:list').then(setSkins)
  useEffect(() => {
    loadSkins()
  }, [])

  // Appearance saves immediately so the pet updates live.
  const setAppearance = (patch: Partial<Settings['appearance']>) => {
    const appearance = { ...s.appearance, ...patch }
    update((d) => ({ ...d, appearance }))
    api.invoke('settings:save', { appearance }).catch((e) => setMsg(`Save failed: ${errMsg(e)}`))
  }

  const importSkin = async (channel: 'skin:importPngs' | 'skin:importFolder') => {
    setMsg('')
    try {
      const res = await api.invoke<{ id: string } | null>(channel)
      if (!res) return
      await loadSkins()
      setAppearance({ skin: res.id })
      setMsg('Skin imported.')
    } catch (e) {
      setMsg(`Import failed: ${errMsg(e)}`)
    }
  }

  const toggleAccessory = (id: string, on: boolean) =>
    setAppearance({
      accessories: on ? [...s.appearance.accessories, id] : s.appearance.accessories.filter((a) => a !== id)
    })

  return (
    <>
      <section>
        <h2>Skin</h2>
        <div className="row">
          <label>
            Skin
            <select value={s.appearance.skin} onChange={(e) => setAppearance({ skin: e.target.value })}>
              {skins.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="row">
          <label>
            Hue
            <input
              type="range"
              min={-180}
              max={180}
              value={s.appearance.hue}
              onChange={(e) => setAppearance({ hue: Number(e.target.value) })}
            />
            {s.appearance.hue}°
          </label>
          <div className="swatch" style={{ filter: `hue-rotate(${s.appearance.hue}deg)` }} aria-hidden />
        </div>
        <div className="row">
          {ACCESSORIES.map((a) => (
            <label key={a.id}>
              <input
                type="checkbox"
                checked={s.appearance.accessories.includes(a.id)}
                onChange={(e) => toggleAccessory(a.id, e.target.checked)}
              />
              {a.name}
            </label>
          ))}
        </div>
      </section>
      <section>
        <h2>Custom skins</h2>
        <div className="row">
          <button onClick={() => importSkin('skin:importPngs')}>Import 4 PNGs (idle/talking/happy/alert)</button>
          <button onClick={() => importSkin('skin:importFolder')}>Import skin folder (skin.json)</button>
          {msg && <span className={msg.includes('failed') ? 'bad' : 'ok'}>{msg}</span>}
        </div>
        <p>A skin folder holds images plus a skin.json like:</p>
        <pre>{`{
  "name": "My Pet",
  "procedural": true,
  "states": {
    "idle": "idle.png",
    "thinking": { "sheet": "think.png", "frames": 6, "fps": 8 }
  }
}`}</pre>
        <p>
          State names: idle, walking, listening, scanning, thinking, verdict_true, verdict_false, verdict_unsure — or
          the 4-image names idle, talking, happy, alert. Only idle is required; sprite sheets are horizontal strips.
          "procedural" adds bob/squash/bounce motion.
        </p>
      </section>
    </>
  )
}

function Listening({ s, update }: { s: Settings; update: Update }) {
  const setListen = (patch: Partial<Settings['listen']>) => update((d) => ({ ...d, listen: { ...d.listen, ...patch } }))
  return (
    <>
      <section>
        <h2>Listen mode sources</h2>
        <div className="row">
          <label>
            <input type="checkbox" checked={s.listen.mic} onChange={(e) => setListen({ mic: e.target.checked })} />
            Microphone
          </label>
        </div>
        <div className="row">
          <label>
            <input
              type="checkbox"
              checked={s.listen.system}
              onChange={(e) => setListen({ system: e.target.checked })}
            />
            System audio (Discord, Zoom, YouTube)
          </label>
        </div>
      </section>
      <section>
        <h2>Auto Pilot</h2>
        <div className="row">
          <label>
            Scan every
            <input
              type="number"
              min={2}
              max={30}
              value={s.autopilotSeconds}
              onChange={(e) =>
                update((d) => ({ ...d, autopilotSeconds: Math.min(30, Math.max(2, Number(e.target.value) || 2)) }))
              }
            />
            seconds (2–30)
          </label>
        </div>
      </section>
    </>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
