import './api.ts'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { stateKey, type Box, type Bubble, type LoadedSkin, type Modes, type PetState, type Settings, type Verdict } from '../../shared/types'
import './pet.css'
import { PixelCat } from './cat/PixelCat.tsx'

const api = window.api
type Action = 'check' | 'listen' | 'autopilot' | 'settings' | 'quit'

// Click-through: main makes the window ignore the mouse outside these rects (window CSS px).
let catBox: Box | null = null // opaque cat area from PixelCat; image skins use the .pet box
let dragging = false
let hitTimer: ReturnType<typeof setTimeout> | undefined
let lastHits = ''
function sendHits(rects: Box[]): void {
  const key = JSON.stringify(rects)
  if (key !== lastHits) api.send('pet:hitRects', rects)
  lastHits = key
}
/** Throttled: reads the DOM 200 ms later, after menu/bubble pop-in animations settled. */
function reportHits(): void {
  if (hitTimer) return
  hitTimer = setTimeout(() => {
    hitTimer = undefined
    if (dragging) return // the whole window stays hit while dragging, see onMouseDown
    const rects = [...document.querySelectorAll('[data-hit]')].map((el) => {
      if (el.classList.contains('pet') && catBox) return catBox
      const r = el.getBoundingClientRect()
      return { x: Math.floor(r.left), y: Math.floor(r.top), width: Math.ceil(r.width), height: Math.ceil(r.height) }
    })
    sendHits(rects)
  }, 200)
}
const setCatBox = (b: Box | null): void => {
  catBox = b
  reportHits()
}

function Sprite({ skin, state, held }: { skin: LoadedSkin; state: PetState; held: boolean }): ReactNode {
  if (skin.manifest.renderer === 'pixel-cat') return <PixelCat state={state} held={held} onBounds={setCatBox} />
  return <ImageSprite skin={skin} state={state} />
}

function ImageSprite({ skin, state }: { skin: LoadedSkin; state: PetState }): ReactNode {
  const key = stateKey(skin.manifest, state)
  const entry = skin.manifest.states[key]
  const [seq, setSeq] = useState({ state, i: 0 })
  useEffect(() => {
    setSeq({ state, i: 0 })
    if (!Array.isArray(entry)) return
    let i = 0
    const t = setInterval(() => {
      setSeq({ state, i: ++i })
      if (i >= entry.length - 1) clearInterval(t) // hold on the last entry
    }, skin.manifest.sequenceSeconds * 1000)
    return () => clearInterval(t)
  }, [state, skin])
  if (Array.isArray(entry)) {
    // index from a previous state counts as 0, so a state change restarts the sequence on the first render
    const file = entry[Math.min(seq.state === state ? seq.i : 0, entry.length - 1)]
    return <img key={file} className="sprite" src={skin.images[file]} alt="" draggable={false} />
  }
  if (typeof entry === 'string') return <img key={key} className="sprite" src={skin.images[entry]} alt="" draggable={false} />
  // shortcut: frames assumed square, upgrade if packs need other aspect ratios
  const style = {
    backgroundImage: `url(${skin.images[entry.sheet]})`,
    backgroundSize: `${entry.frames * 200}px 200px`,
    animation: `sheet ${entry.frames / entry.fps}s steps(${entry.frames}) infinite`,
    '--sheet-end': `-${entry.frames * 200}px`
  } as CSSProperties
  return <div key={key} className="sprite sheet" style={style} />
}

const ACCESSORY_SVG: Record<string, ReactNode> = {
  hat: (
    <>
      <path d="M62 52 Q64 16 100 14 Q136 16 138 52 Z" fill="#6b4f2a" />
      <rect x="63" y="40" width="74" height="9" fill="#3b2a14" />
      <ellipse cx="100" cy="53" rx="54" ry="8" fill="#4e3a1e" />
    </>
  ),
  visor: <rect x="56" y="80" width="88" height="24" rx="12" fill="#29e0ff" fillOpacity="0.7" stroke="#0a5d73" strokeWidth="3" />,
  glasses: (
    <g fill="#ffffff" fillOpacity="0.15" stroke="#222" strokeWidth="4">
      <circle cx="75" cy="92" r="15" />
      <circle cx="125" cy="92" r="15" />
      <path d="M90 92 Q100 85 110 92" fill="none" />
    </g>
  ),
  bowtie: (
    <g fill="#d6263b" stroke="#7a1020" strokeWidth="2">
      <path d="M100 166 L78 155 L78 177 Z" />
      <path d="M100 166 L122 155 L122 177 Z" />
      <circle cx="100" cy="166" r="6" />
    </g>
  )
}

function Rich({ text }: { text: string }): ReactNode {
  return text.split(/`([^`]+)`/).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))
}

function VerdictView({ v }: { v: Verdict }): ReactNode {
  const open = (url: string) => (e: React.MouseEvent) => {
    e.preventDefault()
    api.send('openExternal', url)
  }
  const summary = v.summary.trim()
  let head: string
  if (v.verdict === 'true') head = (v.claim.trim().endsWith('?') ? "Here's what I found: " : 'Yes! This is true! ') + summary
  else if (v.verdict === 'false') {
    const src = v.sources[0]?.title ?? 'reputable sources'
    head = `No, this is misinformation. According to ${src}, ${summary.replace(/\.$/, '')}.`
    if (v.sources.length) head += ' You can find information about this topic here:'
  } else head = 'I am not sure, there are no reputable sources I can compare this to online. ' + summary
  return (
    <>
      {v.claim && <p className="claim">“{v.claim}”</p>}
      <p>{head.trim()}</p>
      {v.sources.length > 0 && (
        <ul className="sources">
          {v.sources.map((s) => (
            <li key={s.url}>
              <a href={s.url} onClick={open(s.url)}>
                {s.title || s.url}
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function Pet(): ReactNode {
  const [state, setState] = useState<PetState>('idle')
  const [settings, setSettings] = useState<Settings | null>(null)
  const [skin, setSkin] = useState<LoadedSkin | null>(null)
  const [modes, setModes] = useState<Modes>({ listening: false, autopilot: false })
  const [bubble, setBubble] = useState<Bubble | null>(null)
  const [menu, setMenu] = useState(false)
  const [moving, setMoving] = useState<'left' | 'right' | null>(null)
  const [held, setHeld] = useState(false) // being dragged: the cat dangles as if picked up
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)

  useEffect(() => {
    api.invoke<Settings>('settings:get').then(setSettings)
    api.invoke<Modes>('modes:get').then(setModes)
    const offs = [
      api.on('pet:state', setState),
      api.on('pet:bubble', setBubble),
      api.on('pet:facing', setMoving),
      api.on('modes:changed', setModes),
      api.on('settings:changed', setSettings)
    ]
    return () => offs.forEach((off) => off())
  }, [])

  const skinId = settings?.appearance.skin
  useEffect(() => {
    if (skinId !== undefined) api.invoke<LoadedSkin>('skin:get', skinId).then(setSkin)
  }, [skinId])

  // Auto-hide the bubble; tell main so it can reset state/overlay.
  useEffect(() => {
    if (!bubble) return
    const t = setTimeout(() => close(), bubble.subtle ? 10_000 : 30_000)
    return () => clearTimeout(t)
  }, [bubble])

  useEffect(reportHits, [state, menu, bubble, skin, moving, settings])

  // Drag moves the window; click-through is handled by main from the hit rects.
  useEffect(() => {
    const onMove = (e: MouseEvent): void => {
      const d = drag.current
      if (d) {
        const dx = e.screenX - d.x
        const dy = e.screenY - d.y
        if (!d.moved && Math.hypot(dx, dy) < 4) return
        if (!d.moved) setHeld(true)
        d.moved = true
        d.x = e.screenX
        d.y = e.screenY
        api.send('pet:moveBy', dx, dy) // no facing change while dragged: a held cat flipping side to side looks odd
      }
    }
    const onUp = (): void => {
      if (drag.current && !drag.current.moved) setMenu((m) => !m)
      drag.current = null
      dragging = false
      setHeld(false)
      reportHits()
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('resize', reportHits)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('resize', reportHits)
    }
  }, [])

  function close(): void {
    setBubble(null)
    api.send('pet:bubbleClosed')
  }
  function act(name: Action): void {
    setMenu(false)
    api.send('pet:action', name)
  }

  const items: [Action, string][] = [
    ['check', 'Check This'],
    ['listen', `Listen to Me: ${modes.listening ? 'on' : 'off'}`],
    ['autopilot', `Auto Pilot: ${modes.autopilot ? 'on' : 'off'}`],
    ['settings', 'Settings'],
    ['quit', 'Quit']
  ]
  const verdict = bubble?.verdict?.verdict
  const appearance = settings?.appearance
  const m = skin?.manifest
  // skins without verdict art still get the procedural reaction for verdicts
  const fallbackVerdict = m && !m.renderer && state.startsWith('verdict_') && stateKey(m, state) !== state
  const flip = m && moving && moving !== m.facing

  return (
    <>
      {bubble && (
        <div className={`bubble ${verdict ?? 'text'}`} data-hit role="status">
          <button className="close" aria-label="Close" onClick={close}>
            ×
          </button>
          {bubble.verdict ? <VerdictView v={bubble.verdict} /> : <p className="plain"><Rich text={bubble.text ?? ''} /></p>}
        </div>
      )}

      {menu && (
        <nav className="menu" aria-label="Pet menu">
          {items.map(([id, label], i) => {
            const a = Math.PI - (i * Math.PI) / (items.length - 1) // arc over the pet, left to right
            return (
              <button
                key={id}
                data-hit
                style={{ left: 180 + 118 * Math.cos(a), top: 330 - 118 * Math.sin(a) }}
                onClick={() => act(id)}
              >
                {label}
              </button>
            )
          })}
        </nav>
      )}

      <div
        className="pet"
        data-hit
        role="button"
        aria-label="Pet: click for menu, drag to move"
        tabIndex={0}
        onMouseDown={(e) => {
          if (e.button !== 0) return
          drag.current = { x: e.screenX, y: e.screenY, moved: false }
          // a fast drag can outrun the cursor polling in main: keep the whole window hit until mouseup
          dragging = true
          sendHits([{ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }])
        }}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setMenu((m) => !m)}
      >
        <div className={`body ${m?.procedural || fallbackVerdict ? `p-${state}` : ''}`}>
          <div className={`tint ${flip ? 'flip' : ''}`} style={{ filter: `hue-rotate(${appearance?.hue ?? 0}deg)` }}>
            {skin && <Sprite skin={skin} state={state} held={held} />}
          </div>
          {appearance?.accessories.map(
            (id) =>
              ACCESSORY_SVG[id] && (
                <svg key={id} className="accessory" viewBox="0 0 200 200" aria-hidden="true">
                  {ACCESSORY_SVG[id]}
                </svg>
              )
          )}
        </div>
      </div>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<Pet />)
