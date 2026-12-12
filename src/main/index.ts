import { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, screen, session, shell, type NativeImage } from 'electron'
import { join } from 'path'
import { gaitSpeed, type Gait } from '../shared/cat-gait'
import type { Box, Bubble, Modes, Persona, PetState, Settings, Verdict } from '../shared/types'
import { startAutopilot } from './autopilot'
import { captureScreen } from './capture'
import { checkClaim, claimsFromImage, previewPersona, triage } from './factcheck'
import { ollamaStatus, transcribe } from './llm'
import { getSettings, hasKeys, saveSettings, setKey } from './settings'
import { importFolder, importPngs, listSkins, loadSkin } from './skins'

const PET_W = 360
const PET_H = 440
const webPreferences = { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, sandbox: true }

let pet: BrowserWindow | null = null
let snip: BrowserWindow | null = null
let overlay: BrowserWindow | null = null
let settingsWin: BrowserWindow | null = null
let listenWin: BrowserWindow | null = null

const modes: Modes = { listening: false, autopilot: false }
let checking = false
let stopAutopilot: (() => void) | null = null
let restTimer: NodeJS.Timeout | undefined
let overlayTimer: NodeJS.Timeout | undefined
let snipImage = ''
let resolveSnip: ((rect: Box | null) => void) | null = null
let listenQueue = Promise.resolve()

function load(win: BrowserWindow, page: string): Promise<void> {
  const dev = process.env.ELECTRON_RENDERER_URL
  return dev ? win.loadURL(`${dev}/${page}.html`) : win.loadFile(join(__dirname, `../renderer/${page}.html`))
}

function broadcast(channel: string, ...args: unknown[]): void {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(channel, ...args)
}

// ---------- pet ----------

function setPetState(state: PetState): void {
  pet?.webContents.send('pet:state', state)
}

function showBubble(b: Bubble | null): void {
  bubbleOpen = !!b
  pet?.webContents.send('pet:bubble', b)
}

const restState = (): PetState => (modes.listening ? 'listening' : modes.autopilot ? 'scanning' : 'idle')

function scheduleRest(ms = 12000): void {
  clearTimeout(restTimer)
  restTimer = setTimeout(() => setPetState(restState()), ms)
}

function showVerdict(v: Verdict, subtle = false): void {
  setPetState(`verdict_${v.verdict}`)
  showBubble({ verdict: v, subtle })
  scheduleRest()
}

function fail(e: unknown, subtle = false): void {
  clearTimeout(restTimer)
  setPetState(restState())
  showBubble({ text: e instanceof Error ? e.message : String(e), subtle })
}

/** Keep the pet window fully inside the work area of the display it is heading to. */
function clamp(x: number, y: number): [number, number] {
  const wa = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).workArea
  return [
    Math.round(Math.min(Math.max(x, wa.x), wa.x + wa.width - PET_W)),
    Math.round(Math.min(Math.max(y, wa.y), wa.y + wa.height - PET_H))
  ]
}

let walking = false
let bubbleOpen = false
let lastUserMove = 0

let resting = false // renderer reports when the cat is asleep

function walkPetTo(x: number, y: number, gait: Gait = 'running'): Promise<void> {
  return new Promise((done) => {
    if (!pet) return done()
    const win = pet
    const [fromX, fromY] = win.getPosition()
    const [toX, toY] = clamp(x, y)
    const ms = Math.max(300, (Math.hypot(toX - fromX, toY - fromY) / gaitSpeed(gait)) * 1000)
    const start = Date.now()
    if (toX !== fromX) win.webContents.send('pet:facing', toX < fromX ? 'left' : 'right')
    walking = true
    setPetState(gait)
    const timer = setInterval(() => {
      const t = Math.min((Date.now() - start) / ms, 1) // constant speed so planted paws don't slide
      if (!win.isDestroyed()) win.setPosition(Math.round(fromX + (toX - fromX) * t), Math.round(fromY + (toY - fromY) * t))
      if (t === 1) {
        clearInterval(timer)
        walking = false
        done()
      }
    }, 16)
  })
}

/** Idle roaming: every so often stroll to a random spot along the current "floor" height. */
function wander(): void {
  setTimeout(async () => {
    const idle = pet && !walking && !checking && !bubbleOpen && !modes.listening && !modes.autopilot
    // a sleeping cat mostly stays asleep
    if (idle && Date.now() - lastUserMove > 30000 && Math.random() < (resting ? 0.15 : 0.6)) {
      const [x, y] = pet!.getPosition()
      const dist = (150 + Math.random() * 300) * (Math.random() < 0.5 ? -1 : 1)
      await walkPetTo(x + dist, y, 'walking')
      setPetState(restState())
    }
    wander()
  }, 20000 + Math.random() * 25000)
}

function createPet(): void {
  const wa = screen.getPrimaryDisplay().workArea
  pet = new BrowserWindow({
    width: PET_W,
    height: PET_H,
    x: wa.x + wa.width - PET_W,
    y: wa.y + wa.height - PET_H,
    show: false,
    transparent: true,
    frame: false,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    webPreferences
  })
  pet.setAlwaysOnTop(true, 'screen-saver')
  pet.setIgnoreMouseEvents(true, { forward: true })
  pet.once('ready-to-show', () => pet?.showInactive())
  pet.on('closed', () => (pet = null))
  load(pet, 'pet')
}

// ---------- Check This (snip) ----------

function pickRegion(bounds: Electron.Rectangle): Promise<Box | null> {
  return new Promise((resolve) => {
    resolveSnip = (rect) => {
      resolveSnip = null
      snipImage = ''
      resolve(rect)
      if (snip && !snip.isDestroyed()) snip.close()
    }
    snip = new BrowserWindow({
      ...bounds,
      frame: false,
      resizable: false,
      movable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      enableLargerThanScreen: true,
      webPreferences
    })
    snip.setAlwaysOnTop(true, 'screen-saver')
    snip.on('closed', () => {
      snip = null
      resolveSnip?.(null)
    })
    load(snip, 'snip')
  })
}

function validRect(r: unknown): Box | null {
  if (!r || typeof r !== 'object') return null
  const { x, y, width, height } = r as Box
  if (![x, y, width, height].every(Number.isFinite) || width < 4 || height < 4) return null
  return { x, y, width, height }
}

async function check(): Promise<void> {
  if (checking || !pet) return
  checking = true
  try {
    const display = screen.getPrimaryDisplay()
    pet.hide()
    let shot: NativeImage
    try {
      await new Promise((r) => setTimeout(r, 150)) // let the compositor drop the pet before capturing
      shot = await captureScreen(display)
    } finally {
      pet?.showInactive()
    }
    snipImage = shot.toDataURL()
    const rect = await pickRegion(display.bounds)
    if (!rect) return
    setPetState('scanning')
    const size = shot.getSize()
    const scale = size.width / display.bounds.width // == scaleFactor at full resolution
    const x = Math.max(0, Math.round(rect.x * scale))
    const y = Math.max(0, Math.round(rect.y * scale))
    const crop = shot.crop({
      x,
      y,
      width: Math.min(size.width - x, Math.round(rect.width * scale)),
      height: Math.min(size.height - y, Math.round(rect.height * scale))
    })
    const claims = await claimsFromImage(crop.toDataURL())
    if (!claims.length) {
      setPetState('verdict_unsure')
      showBubble({ text: "I couldn't find anything checkable there." })
      scheduleRest()
      return
    }
    setPetState('thinking')
    showVerdict(await checkClaim(claims[0]))
  } catch (e) {
    fail(e)
  } finally {
    checking = false
  }
}

// ---------- overlay ----------

async function showBoxes(boxes: Box[]): Promise<void> {
  if (!overlay) {
    overlay = new BrowserWindow({
      ...screen.getPrimaryDisplay().bounds,
      transparent: true,
      frame: false,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      show: false,
      enableLargerThanScreen: true,
      webPreferences
    })
    overlay.setAlwaysOnTop(true, 'screen-saver')
    overlay.setIgnoreMouseEvents(true)
    overlay.on('closed', () => (overlay = null))
    await load(overlay, 'overlay')
    overlay.showInactive()
    pet?.moveTop() // keep the pet above the highlight
  }
  overlay.webContents.send('overlay:boxes', boxes)
}

// ---------- settings window ----------

function openSettings(): void {
  if (settingsWin) return settingsWin.focus()
  settingsWin = new BrowserWindow({ width: 900, height: 680, title: 'Settings', autoHideMenuBar: true, webPreferences })
  settingsWin.on('closed', () => (settingsWin = null))
  load(settingsWin, 'settings')
}

// ---------- modes ----------

function modesChanged(): void {
  broadcast('modes:changed', { ...modes })
  if (!checking) setPetState(restState())
}

async function toggleListen(): Promise<void> {
  modes.listening = !modes.listening
  modesChanged()
  if (!modes.listening) return listenWin?.webContents.send('listen:stop')
  if (!listenWin) {
    listenWin = new BrowserWindow({ show: false, webPreferences })
    listenWin.on('closed', () => (listenWin = null))
    await load(listenWin, 'listen')
  }
  const { listen, routes } = getSettings()
  listenWin.webContents.send('listen:start', {
    mic: listen.mic,
    system: listen.system,
    local: routes.stt.provider === 'local',
    model: routes.stt.model
  })
}

function onListenText(text: string): void {
  // shortcut: the queue is unbounded; if speech outpaces the LLM, drop stale chunks instead.
  listenQueue = listenQueue.then(async () => {
    try {
      for (const claim of (await triage(text, 'triage')).slice(0, 2)) {
        const v = await checkClaim(claim)
        if (modes.listening && !checking && v.verdict !== 'unsure') showVerdict(v, true)
      }
    } catch (e) {
      fail(e, true)
    }
  })
}

function toggleAutopilot(): void {
  modes.autopilot = !modes.autopilot
  modesChanged()
  if (!modes.autopilot) {
    stopAutopilot?.()
    stopAutopilot = null
    if (overlay) showBoxes([])
    return
  }
  stopAutopilot = startAutopilot({
    intervalMs: getSettings().autopilotSeconds * 1000,
    petBounds: () => pet?.getBounds() ?? { x: 0, y: 0, width: 0, height: 0 },
    onMisinfo: async (box, verdict) => {
      if (checking) return
      const d = screen.getPrimaryDisplay().bounds
      const right = d.x + box.x + box.width + 8
      // Sit to the right of the text if there's room, else to its left.
      const x = right + PET_W <= d.x + d.width ? right : d.x + box.x - PET_W - 8
      await walkPetTo(x, d.y + box.y + box.height / 2 - PET_H / 2)
      await showBoxes([box])
      showVerdict(verdict, true)
      clearTimeout(overlayTimer)
      overlayTimer = setTimeout(() => overlay && showBoxes([]), 15000)
    }
  })
}

function action(name: string): void {
  if (name === 'check') check()
  else if (name === 'listen') toggleListen().catch((e) => fail(e))
  else if (name === 'autopilot') {
    try {
      toggleAutopilot()
    } catch (e) {
      fail(e)
    }
  } else if (name === 'settings') openSettings()
  else if (name === 'quit') app.quit()
}

// ---------- IPC ----------

function registerIpc(): void {
  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:save', (_e, patch: Partial<Settings>) => {
    const s = saveSettings(patch)
    broadcast('settings:changed', s)
    return s
  })
  ipcMain.handle('settings:setKey', (_e, id: string, key: string) => {
    const s = setKey(id, key)
    broadcast('settings:changed', s)
    return s
  })
  ipcMain.handle('settings:hasKeys', () => hasKeys())
  ipcMain.handle('ollama:status', () => ollamaStatus())
  ipcMain.handle('skin:list', () => listSkins())
  ipcMain.handle('skin:get', (_e, id?: string) => loadSkin(id || getSettings().appearance.skin))
  ipcMain.handle('skin:importFolder', () => importFolder())
  ipcMain.handle('skin:importPngs', () => importPngs())
  ipcMain.handle('persona:preview', (_e, p: Persona) => previewPersona(p))
  ipcMain.handle('listen:audio', (_e, wav: ArrayBuffer) => transcribe(wav))
  ipcMain.handle('snip:image', () => snipImage)
  ipcMain.handle('modes:get', () => ({ ...modes }))

  ipcMain.on('pet:action', (_e, name: string) => action(name))
  ipcMain.on('pet:ignoreMouse', (_e, ignore: boolean) => pet?.setIgnoreMouseEvents(!!ignore, { forward: true }))
  ipcMain.on('pet:resting', (_e, r: boolean) => (resting = !!r))
  ipcMain.on('pet:moveBy', (_e, dx: number, dy: number) => {
    if (!pet || !Number.isFinite(dx) || !Number.isFinite(dy)) return
    const [x, y] = pet.getPosition()
    pet.setPosition(...clamp(x + dx, y + dy))
    lastUserMove = Date.now()
  })
  ipcMain.on('pet:bubbleClosed', () => {
    bubbleOpen = false
    clearTimeout(restTimer)
    setPetState(restState())
  })
  ipcMain.on('openExternal', (_e, url: string) => {
    try {
      if (['http:', 'https:'].includes(new URL(url).protocol)) shell.openExternal(url)
    } catch {
      // not a URL: ignore
    }
  })
  ipcMain.on('snip:done', (_e, rect: unknown) => resolveSnip?.(validRect(rect)))
  ipcMain.on('listen:text', (_e, text: string) => {
    if (typeof text === 'string' && text.trim()) onListenText(text)
  })
  ipcMain.on('listen:status', (_e, msg: string) => {
    if (typeof msg === 'string' && msg.startsWith('Error')) showBubble({ text: msg, subtle: true })
  })
}

app.whenReady().then(() => {
  // Lets getDisplayMedia in the listen window capture system audio (WASAPI loopback on Windows).
  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => {
    desktopCapturer.getSources({ types: ['screen'] }).then((s) => cb({ video: s[0], audio: 'loopback' }))
  })
  registerIpc()
  createPet()
  wander()
  globalShortcut.register('Alt+Shift+C', () => check())
})

app.on('will-quit', () => globalShortcut.unregisterAll())
