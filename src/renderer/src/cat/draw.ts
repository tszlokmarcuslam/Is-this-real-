/**
 * Low-pixel chibi monocle cat, drawn procedurally from a Pose into a 64x48 RGBA buffer (shown at 4x).
 * Flat colours, no inner lines: body, head, ears and near legs are one silhouette with one soft outline, so
 * nothing can come apart. Far legs are a shade darker so they read as behind. Pure (no DOM) for Node previews.
 */
import type { Pose } from './pose.ts'

export const W = 64
export const H = 48
const GROUND = 44

// palette index -> [r, g, b, a]
const PAL: [number, number, number, number][] = [
  [0, 0, 0, 0], // 0 transparent
  [150, 146, 170, 255], // 1 outline (soft lavender grey: keeps a white cat visible on white windows)
  [255, 255, 255, 255], // 2 fur
  [226, 225, 236, 255], // 3 far legs
  [246, 168, 186, 255], // 4 pink (inner ear, nose, blush, open mouth)
  [86, 168, 240, 255], // 5 eye blue
  [40, 62, 120, 255], // 6 eye dark / lids
  [242, 190, 64, 255], // 7 gold
  [196, 140, 40, 255], // 8 gold dark
  [74, 62, 70, 255], // 9 glyph brown
  [0, 0, 0, 34] // 10 ground shadow
]
const OUT = 1, FUR = 2, FAR = 3, PINK = 4, BLUE = 5, DARK = 6, GOLD = 7, GOLDD = 8, INK = 9, SHADOW = 10

type Mask = Uint8Array
const newMask = (): Mask => new Uint8Array(W * H)

function fillWhere(m: Mask, x0: number, y0: number, x1: number, y1: number, inside: (x: number, y: number) => boolean): void {
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(H - 1, Math.ceil(y1)); y++)
    for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(W - 1, Math.ceil(x1)); x++) if (inside(x + 0.5, y + 0.5)) m[y * W + x] = 1
}

function ellipse(m: Mask, cx: number, cy: number, rx: number, ry: number): void {
  fillWhere(m, cx - rx, cy - ry, cx + rx, cy + ry, (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1)
}

/** Soft rounded head (superellipse, nearly an ellipse), rotated by `rot`. */
function blob(m: Mask, cx: number, cy: number, rx: number, ry: number, rot: number): void {
  const cs = Math.cos(rot), sn = Math.sin(rot), r = Math.max(rx, ry) + 1
  fillWhere(m, cx - r, cy - r, cx + r, cy + r, (x, y) => {
    const dx = x - cx, dy = y - cy
    const u = dx * cs + dy * sn, v = -dx * sn + dy * cs
    return Math.abs(u / rx) ** 2.2 + Math.abs(v / ry) ** 2.2 <= 1
  })
}

function capsule(m: Mask, x1: number, y1: number, r1: number, x2: number, y2: number, r2: number): void {
  const r = Math.max(r1, r2)
  const vx = x2 - x1, vy = y2 - y1, len2 = vx * vx + vy * vy || 1e-6
  fillWhere(m, Math.min(x1, x2) - r, Math.min(y1, y2) - r, Math.max(x1, x2) + r, Math.max(y1, y2) + r, (x, y) => {
    const t = Math.max(0, Math.min(1, ((x - x1) * vx + (y - y1) * vy) / len2))
    const dx = x - (x1 + vx * t), dy = y - (y1 + vy * t), rr = r1 + (r2 - r1) * t
    return dx * dx + dy * dy <= rr * rr
  })
}

function triangle(m: Mask, a: number[], b: number[], c: number[]): void {
  const side = (p: number[], q: number[], x: number, y: number): number => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])
  fillWhere(m, Math.min(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1]), Math.max(a[0], b[0], c[0]), Math.max(a[1], b[1], c[1]), (x, y) => {
    const d1 = side(a, b, x, y), d2 = side(b, c, x, y), d3 = side(c, a, x, y)
    return (d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0)
  })
}

/** Paint a silhouette: fill colour inside, outline on its border. */
function stamp(buf: Uint8Array, m: Mask, fill: number): void {
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= W || y >= H ? 0 : m[y * W + x])
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (m[y * W + x]) buf[y * W + x] = !at(x - 1, y) || !at(x + 1, y) || !at(x, y - 1) || !at(x, y + 1) ? OUT : fill
}

function px(buf: Uint8Array, x: number, y: number, c: number): void {
  x = Math.round(x)
  y = Math.round(y)
  if (x >= 0 && y >= 0 && x < W && y < H) buf[y * W + x] = c
}

const GLYPHS: Record<string, string[]> = {
  z: ['###', '.#.', '#..', '###'],
  Z: ['####', '..#.', '.#..', '####'],
  '?': ['###', '..#', '.##', '...', '.#.'],
  '!': ['#', '#', '#', '.', '#'],
  '<3': ['##.##', '#####', '.###.', '..#..']
}
function glyph(buf: Uint8Array, g: string, x: number, y: number, c: number): void {
  GLYPHS[g].forEach((row, j) => [...row].forEach((ch, i) => ch === '#' && px(buf, x + i, y + j, c)))
}

function tail(m: Mask, p: Pose, t: number): void {
  let [x, y] = [p.hipX - p.hipR * 0.8, p.hipY - p.hipR * 0.3]
  let a = p.tailA
  for (let i = 0; i < 7; i++) {
    a += p.tailC + p.tailW * Math.sin(t * 3 - i * 0.7) * 0.3
    const nx = x - Math.cos(a) * 1.5, ny = y - Math.sin(a) * 1.5
    const r = 1.4 - i * 0.05 + p.tailPuff
    capsule(m, x, y, r, nx, ny, r)
    ;[x, y] = [nx, ny]
  }
}

/** Short straight cartoon leg: a rounded column from the body to a little round paw. */
function leg(m: Mask, rx: number, ry: number, fx: number, fy: number): void {
  capsule(m, rx, ry, 1.7, fx, fy - 1.2, 1.5)
  ellipse(m, fx + 0.4, fy - 1, 1.9, 1.1)
}

export function drawCat(p: Pose, t: number): Uint8ClampedArray {
  const buf = new Uint8Array(W * H)

  const sh = newMask()
  ellipse(sh, (p.hipX + p.shX) / 2, GROUND + 0.3, 12, 1.2)
  for (let i = 0; i < sh.length; i++) if (sh[i]) buf[i] = SHADOW

  // tail and far legs sit behind the body
  const back = newMask()
  tail(back, p, t)
  stamp(buf, back, FUR)
  // a front paw lifted off the ground (thinking, being held) is drawn as its own outlined limb in front of the body
  const raised = (y: number): boolean => y < GROUND - 3
  const far = newMask()
  if (!raised(p.ffy)) leg(far, p.shX - 1.5, p.shY + 2, p.ffx, p.ffy)
  leg(far, p.hipX - 1, p.hipY + 2, p.hfx, p.hfy)
  stamp(buf, far, FAR)

  // one silhouette: body, near legs, head and ears
  const s = newMask()
  const midX = (p.hipX + p.shX) / 2, midY = (p.hipY + p.shY) / 2 - p.arch
  let prev = [p.hipX, p.hipY]
  for (let i = 1; i <= 8; i++) {
    const u = i / 8
    const x = (1 - u) ** 2 * p.hipX + 2 * (1 - u) * u * midX + u * u * p.shX
    const y = (1 - u) ** 2 * p.hipY + 2 * (1 - u) * u * midY + u * u * p.shY
    capsule(s, prev[0], prev[1], p.hipR + (p.shR - p.hipR) * ((i - 1) / 8), x, y, p.hipR + (p.shR - p.hipR) * u)
    prev = [x, y]
  }
  if (!raised(p.fny)) leg(s, p.shX, p.shY + 2, p.fnx, p.fny)
  leg(s, p.hipX + 1, p.hipY + 2, p.hnx, p.hny)

  const hx = p.headX, hy = p.headY
  const cs = Math.cos(p.headTilt), sn = Math.sin(p.headTilt)
  const at = (dx: number, dy: number): number[] => [hx + dx * cs - dy * sn, hy + dx * sn + dy * cs]
  blob(s, hx, hy, 8.4, 6.8, p.headTilt)
  // ears: bases sunk well into the head so they always stay attached
  const ears: number[][][] = []
  for (const side of [-1, 1]) {
    const rot = side * (side < 0 ? p.earL : p.earR) + p.headTilt
    const [bx, by] = at(side * 4.6, -4.6)
    const tip = [bx + Math.sin(rot + side * 0.3) * 5.4, by - Math.cos(rot + side * 0.3) * 5.4]
    const ox = Math.cos(rot) * 3.6, oy = Math.sin(rot) * 3.6
    const e = [[bx - ox, by - oy], [bx + ox, by + oy], tip]
    triangle(s, e[0], e[1], e[2])
    ears.push(e)
  }
  stamp(buf, s, FUR)
  const front = newMask()
  if (raised(p.ffy)) leg(front, p.shX - 1.5, p.shY + 2, p.ffx, p.ffy)
  if (raised(p.fny)) leg(front, p.shX, p.shY + 2, p.fnx, p.fny)
  stamp(buf, front, FUR)

  // pink inner ears, shrunk toward each ear's centre
  for (const [a, b, c] of ears) {
    const cx = (a[0] + b[0] + c[0]) / 3, cy = (a[1] + b[1] + c[1]) / 3 + 0.4
    const k = (q: number[]): number[] => [cx + (q[0] - cx) * 0.55, cy + (q[1] - cy) * 0.55]
    const inner = newMask()
    triangle(inner, k(a), k(b), k(c))
    for (let i = 0; i < inner.length; i++) if (inner[i] && buf[i] === FUR) buf[i] = PINK
  }

  drawFace(buf, p, at)

  if (p.zz > 0.5) {
    const k = (t * 0.6) % 1, k2 = (t * 0.6 + 0.5) % 1
    glyph(buf, 'z', hx + 6 + k * 3, hy - 10 - k * 6, INK)
    glyph(buf, k2 > 0.5 ? 'Z' : 'z', hx + 8 + k2 * 3, hy - 10 - k2 * 6, INK)
  }
  if (p.q > 0.5) glyph(buf, '?', hx + 7, hy - 15, INK)
  if (p.bang > 0.5) glyph(buf, '!', hx + 8, hy - 15, INK)
  if (p.eyeHappy > 0.5) glyph(buf, '<3', hx - 15, hy - 8 - Math.round(Math.abs(Math.sin(t * 4))), INK)

  const rgba = new Uint8ClampedArray(W * H * 4)
  for (let i = 0; i < buf.length; i++) rgba.set(PAL[buf[i]], i * 4)
  return rgba
}

/**
 * Face in a slight 3/4 view: the centre line sits a little toward the facing side, eye bottoms on the head's
 * horizontal centre line, nose two rows below between the eyes. Eyes are 1x2 pixels, the chibi standard.
 */
function drawFace(buf: Uint8Array, p: Pose, at: (dx: number, dy: number) => number[]): void {
  const CX = 1
  const gx = Math.abs(p.gazeX) > 0.6 ? Math.sign(p.gazeX) : 0
  const gy = p.gazeY < -0.5 ? -1 : 0
  const eyes = [at(CX - 3, 0), at(CX + 3, 0)].map(([x, y]) => [Math.round(x + gx), Math.round(y + gy)])
  for (const [ex, ey] of eyes) {
    if (p.eyeHappy > 0.5) {
      px(buf, ex - 1, ey, DARK); px(buf, ex, ey - 1, DARK); px(buf, ex + 1, ey, DARK) // ^
    } else if (p.eyeOpen < 0.25) {
      px(buf, ex - 1, ey, DARK); px(buf, ex, ey, DARK); px(buf, ex + 1, ey, DARK) // closed
    } else if (p.eyeOpen < 0.75) {
      px(buf, ex, ey, BLUE); px(buf, ex - 1, ey - 1, DARK); px(buf, ex, ey - 1, DARK) // sleepy
    } else if (p.pupil < 0.15) {
      px(buf, ex, ey, DARK) // pinpoint (alarmed)
    } else {
      px(buf, ex, ey - 1, DARK); px(buf, ex, ey, BLUE)
      if (p.pupil > 0.7) { px(buf, ex + 1, ey - 1, DARK); px(buf, ex + 1, ey, BLUE) } // wide (staring)
    }
  }

  const [nx, ny] = at(CX, 2).map(Math.round)
  px(buf, nx, ny, PINK)
  if (p.mouth > 0.5) { px(buf, nx, ny + 1, PINK); px(buf, nx, ny + 2, PINK) }
  if (p.eyeHappy > 0.5) for (const [ex, ey] of eyes) px(buf, ex + (ex < nx ? -1 : 1), ey + 2, PINK)

  // monocle: a 5x6 gold ring (corners clipped) around the near (left) eye, short chain hanging off it
  const [mx, my] = eyes[0]
  for (let dy = -3; dy <= 2; dy++)
    for (let dx = -2; dx <= 2; dx++) {
      const edge = Math.abs(dx) === 2 || dy === -3 || dy === 2
      const corner = Math.abs(dx) === 2 && (dy === -3 || dy === 2)
      if (edge && !corner) px(buf, mx + dx, my + dy, dx < 0 || dy === -3 ? GOLD : GOLDD)
    }
  px(buf, mx + 1, my + 3, GOLD)
  px(buf, mx + 1, my + 5, GOLD)
}
