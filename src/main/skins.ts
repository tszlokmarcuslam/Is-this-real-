import { app, dialog } from 'electron'
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs'
import { basename, extname, isAbsolute, join, relative, resolve } from 'path'
import { SkinManifestSchema, type LoadedSkin, type SkinManifest } from '../shared/types'

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg'
}
const PNGTUBER = ['idle', 'talking', 'happy', 'alert']

const builtinDir = () => join(app.getAppPath(), 'resources/pets')
const userDir = () => join(app.getPath('userData'), 'skins')

function skinDir(id: string): string {
  const name = id.startsWith('user:') ? id.slice(5) : id
  if (!name || basename(name) !== name || name.startsWith('.')) throw new Error(`Invalid skin id: ${id}`)
  return join(id.startsWith('user:') ? userDir() : builtinDir(), name)
}

/** Validates skin.json and every file it references; files must stay inside the folder. */
function readSkin(dir: string): { manifest: SkinManifest; images: Record<string, string> } {
  const manifest = SkinManifestSchema.parse(JSON.parse(readFileSync(join(dir, 'skin.json'), 'utf8')))
  const images: Record<string, string> = {}
  const files = Object.values(manifest.states).flatMap((s) => (typeof s === 'string' ? [s] : Array.isArray(s) ? s : [s.sheet]))
  for (const p of files) {
    const full = resolve(dir, p)
    const rel = relative(dir, full)
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`Skin file escapes its folder: ${p}`)
    const mime = MIME[extname(full).toLowerCase()]
    if (!mime) throw new Error(`Unsupported skin file type: ${p}`)
    images[p] = `data:${mime};base64,${readFileSync(full).toString('base64')}`
  }
  return { manifest, images }
}

function listIn(root: string, prefix: string): { id: string; name: string }[] {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true }).flatMap((d) => {
    try {
      const m = JSON.parse(readFileSync(join(root, d.name, 'skin.json'), 'utf8'))
      return [{ id: prefix + d.name, name: String(m.name ?? d.name) }]
    } catch {
      return []
    }
  })
}

export function listSkins(): { id: string; name: string }[] {
  return [...listIn(builtinDir(), ''), ...listIn(userDir(), 'user:')]
}

export function loadSkin(id: string): LoadedSkin {
  try {
    return { id, ...readSkin(skinDir(id)) }
  } catch (e) {
    if (id === 'default') throw e
    return loadSkin('default')
  }
}

function newUserFolder(name: string): { id: string; dir: string } {
  const folder = `${name.replace(/[^\w-]+/g, '_').slice(0, 40) || 'skin'}-${Date.now().toString(36)}`
  return { id: `user:${folder}`, dir: join(userDir(), folder) }
}

export async function importFolder(): Promise<{ id: string } | null> {
  const r = await dialog.showOpenDialog({ title: 'Choose a skin folder (with skin.json)', properties: ['openDirectory'] })
  if (r.canceled || !r.filePaths[0]) return null
  const src = r.filePaths[0]
  readSkin(src) // throws with a readable message if invalid
  const { id, dir } = newUserFolder(basename(src))
  cpSync(src, dir, { recursive: true })
  return { id }
}

export async function importPngs(): Promise<{ id: string } | null> {
  const r = await dialog.showOpenDialog({
    title: 'Choose idle / talking / happy / alert PNGs',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'PNG images', extensions: ['png'] }]
  })
  if (r.canceled || !r.filePaths.length) return null
  const states: Record<string, string> = {}
  const files: [string, string][] = []
  for (const key of PNGTUBER) {
    const f = r.filePaths.find((p) => basename(p).toLowerCase().includes(key))
    if (f) {
      states[key] = `${key}.png`
      files.push([f, `${key}.png`])
    }
  }
  if (!states.idle) throw new Error('One of the PNGs must have "idle" in its file name.')
  const { id, dir } = newUserFolder('pngtuber')
  mkdirSync(dir, { recursive: true })
  for (const [from, to] of files) copyFileSync(from, join(dir, to))
  writeFileSync(join(dir, 'skin.json'), JSON.stringify({ name: 'My PNG pet', procedural: true, states }, null, 2))
  return { id }
}
