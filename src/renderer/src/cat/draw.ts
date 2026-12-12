/**
 * Pixel-art monocle cat, drawn procedurally from a Pose into a 64x48 RGBA buffer.
 * Side-view body facing right, head turned 3/4 toward the viewer. Pure (no DOM) so it can be previewed in Node.
 */
import type { Pose } from './pose.ts'

export const W = 64
export const H = 48
export const GROUND = 44

// palette index -> [r, g, b, a]
const PAL: [number, number, number, number][] = [
  [0, 0, 0, 0], // 0 transparent
  [61, 58, 82, 255], // 1 outline
  [251, 250, 246, 255], // 2 fur
  [214, 217, 231, 255], // 3 fur shade
  [196, 200, 218, 255], // 4 far-limb fur
  [168, 173, 196, 255], // 5 far-limb shade
  [245, 169, 188, 255], // 6 pink (inner ear, pads)
  [226, 122, 150, 255], // 7 nose
  [92, 176, 255, 255], // 8 eye blue
  [40, 108, 214, 255], // 9 eye deep blue
  [26, 31, 58, 255], // 10 pupil
  [255, 255, 255, 255], // 11 highlight
  [244, 200, 74, 255], // 12 gold
  [184, 134, 47, 255], // 13 gold shade
  [150, 156, 184, 255], // 14 whisker
  [0, 0, 0, 46], // 15 ground shadow
  [255, 208, 220, 255] // 16 blush
]
const OUT = 1, FUR = 2, SHADE = 3, FAR = 4, FARSH = 5, PINK = 6, NOSE = 7, EYE = 8, EYED = 9, PUPIL = 10
const HI = 11, GOLD = 12, GOLDD = 13, WHISK = 14, SHADOW = 15, BLUSH = 16

type Mask = Uint8Array

const newMask = (): Mask => new Uint8Array(W * H)

function fillWhere(m: Mask, c: number, x0: number, y0: number, x1: number, y1: number, inside: (px: number, py: number) => boolean): void {
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(H - 1, Math.ceil(y1)); y++)
    for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(W - 1, Math.ceil(x1)); x++)
      if (inside(x + 0.5, y + 0.5)) m[y * W + x] = c
}

function ellipse(m: Mask, cx: number, cy: number, rx: number, ry: number, c: number, rot = 0): void {
  const r = Math.max(rx, ry)
  const cs = Math.cos(rot), sn = Math.sin(rot)
  fillWhere(m, c, cx - r, cy - r, cx + r, cy + r, (x, y) => {
    const dx = x - cx, dy = y - cy
    const u = dx * cs + dy * sn, v = -dx * sn + dy * cs
    return (u * u) / (rx * rx) + (v * v) / (ry * ry) <= 1
  })
}

function capsule(m: Mask, x1: number, y1: number, r1: number, x2: number, y2: number, r2: number, c: number): void {
  const r = Math.max(r1, r2)
  const vx = x2 - x1, vy = y2 - y1, len2 = vx * vx + vy * vy || 1e-6
  fillWhere(m, c, Math.min(x1, x2) - r, Math.min(y1, y2) - r, Math.max(x1, x2) + r, Math.max(y1, y2) + r, (x, y) => {
    const t = Math.max(0, Math.min(1, ((x - x1) * vx + (y - y1) * vy) / len2))
    const dx = x - (x1 + vx * t), dy = y - (y1 + vy * t)
    const rr = r1 + (r2 - r1) * t
    return dx * dx + dy * dy <= rr * rr
  })
}

function triangle(m: Mask, a: number[], b: number[], c: number[], col: number): void {
  const side = (p: number[], q: number[], x: number, y: number): number => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])
  fillWhere(m, col, Math.min(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1]), Math.max(a[0], b[0], c[0]), Math.max(a[1], b[1], c[1]), (x, y) => {
    const d1 = side(a, b, x, y), d2 = side(b, c, x, y), d3 = side(c, a, x, y)
    return (d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0)
  })
}

/** Composite a part: its border becomes outline, fur gets a shade rim along the bottom edge. */
function stamp(buf: Uint8Array, m: Mask, shadeOf: number, base: number): void {
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= W || y >= H ? 0 : m[y * W + x])
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const c = m[y * W + x]
      if (!c) continue
      if (!at(x - 1, y) || !at(x + 1, y) || !at(x, y - 1) || !at(x, y + 1)) buf[y * W + x] = OUT
      else if (c === base && (!at(x, y + 2) || !at(x - 2, y + 1))) buf[y * W + x] = shadeOf
      else buf[y * W + x] = c
    }
}

function px(buf: Uint8Array, x: number, y: number, c: number): void {
  x = Math.round(x)
  y = Math.round(y)
  if (x >= 0 && y >= 0 && x < W && y < H) buf[y * W + x] = c
}

/** Two-bone IK: joint position for a limb from root to foot; the joint bends backward (toward -x). */
function joint(rx: number, ry: number, fx: number, fy: number, l1: number, l2: number): [number, number] {
  const d = Math.min(Math.hypot(fx - rx, fy - ry), l1 + l2 - 0.01) || 0.01
  const a = Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))))
  const base = Math.atan2(fy - ry, fx - rx)
  return [rx + Math.cos(base + a) * l1, ry + Math.sin(base + a) * l1]
}

const GLYPHS: Record<string, string[]> = {
  z: ['###', '.#.', '#..', '###'],
  Z: ['####', '..#.', '.#..', '####'],
  '?': ['###', '..#', '.##', '...', '.#.'],
  '!': ['#', '#', '#', '.', '#']
}
function glyph(buf: Uint8Array, g: string, x: number, y: number, c: number): void {
  GLYPHS[g].forEach((row, j) => [...row].forEach((ch, i) => ch === '#' && px(buf, x + i, y + j, c)))
}

function tailPoints(p: Pose, t: number): [number, number][] {
  const pts: [number, number][] = [[p.hipX - p.hipR * 0.75, p.hipY - p.hipR * 0.35]]
  let a = p.tailA
  for (let i = 0; i < 9; i++) {
    a += p.tailC + p.tailW * Math.sin(t * 3 - i * 0.7) * 0.25
    const [x, y] = pts[pts.length - 1]
    pts.push([x - Math.cos(a) * 2.1, y - Math.sin(a) * 2.1])
  }
  return pts
}

function drawTail(buf: Uint8Array, p: Pose, t: number): void {
  const m = newMask()
  const pts = tailPoints(p, t)
  for (let i = 0; i < pts.length - 1; i++) {
    const r = 2.1 - (i / pts.length) * 0.8 + p.tailPuff
    capsule(m, pts[i][0], pts[i][1], r, pts[i + 1][0], pts[i + 1][1], r - 0.09, FUR)
  }
  stamp(buf, m, SHADE, FUR)
}

export function drawCat(p: Pose, t: number): Uint8ClampedArray {
  const buf = new Uint8Array(W * H)

  // ground shadow
  const sh = newMask()
  ellipse(sh, (p.hipX + p.shX) / 2 + 1, GROUND + 0.5, 15, 1.8, SHADOW)
  for (let i = 0; i < sh.length; i++) if (sh[i]) buf[i] = SHADOW

  if (p.tailFront < 0.5) drawTail(buf, p, t)

  const frontRoot = (side: number): [number, number] => [p.shX + side * 1.2, p.shY + 2]
  const hindRoot = (side: number): [number, number] => [p.hipX + side * 1.2 + 1, p.hipY + 1]

  // far legs (lower parts), darker so they read as behind
  const far = newMask()
  for (const [root, fx, fy, l1, l2] of [
    [frontRoot(-1), p.ffx, p.ffy, 7, 8],
    [hindRoot(-1), p.hfx, p.hfy, 8, 8]
  ] as [[number, number], number, number, number, number][]) {
    const [jx, jy] = joint(root[0], root[1], fx, fy, l1, l2)
    capsule(far, root[0], root[1], 2.4, jx, jy, 1.9, FAR)
    capsule(far, jx, jy, 1.8, fx, fy - 1, 1.5, FAR)
    ellipse(far, fx + 0.8, fy - 1.2, 2.2, 1.4, FAR)
  }
  stamp(buf, far, FARSH, FAR)

  // body: torso (arched), haunch, chest and neck in one silhouette
  const body = newMask()
  const midX = (p.hipX + p.shX) / 2, midY = (p.hipY + p.shY) / 2 - p.arch
  const N = 8
  let prev: [number, number] = [p.hipX, p.hipY]
  for (let i = 1; i <= N; i++) {
    const u = i / N
    const x = (1 - u) ** 2 * p.hipX + 2 * (1 - u) * u * midX + u * u * p.shX
    const y = (1 - u) ** 2 * p.hipY + 2 * (1 - u) * u * midY + u * u * p.shY
    const r0 = p.hipR + (p.shR - p.hipR) * ((i - 1) / N) - Math.sin(((i - 1) / N) * Math.PI) * 0.6
    const r1 = p.hipR + (p.shR - p.hipR) * u - Math.sin(u * Math.PI) * 0.6
    capsule(body, prev[0], prev[1], r0, x, y, r1, FUR)
    prev = [x, y]
  }
  ellipse(body, p.hipX, p.hipY + 0.5, p.hipR + 0.6, p.hipR + 0.3, FUR) // haunch
  capsule(body, p.shX, p.shY, p.shR * 0.85, p.headX - 1.5, p.headY + 5, 4.2, FUR) // neck
  // upper legs belong to the body silhouette so joints don't get stray outlines
  const [fjx, fjy] = joint(...frontRoot(1), p.fnx, p.fny, 7, 8)
  capsule(body, ...frontRoot(1), 2.6, fjx, fjy, 2.1, FUR)
  const [hjx, hjy] = joint(...hindRoot(1), p.hnx, p.hny, 8, 8)
  capsule(body, ...hindRoot(1), 3.4, hjx, hjy, 2.0, FUR)
  stamp(buf, body, SHADE, FUR)

  // near lower legs + paws
  const legs = newMask()
  capsule(legs, fjx, fjy, 2.0, p.fnx, p.fny - 1, 1.6, FUR)
  ellipse(legs, p.fnx + 0.8, p.fny - 1.2, 2.3, 1.5, FUR)
  capsule(legs, hjx, hjy, 1.9, p.hnx, p.hny - 1, 1.6, FUR)
  ellipse(legs, p.hnx + 0.8, p.hny - 1.2, 2.3, 1.5, FUR)
  stamp(buf, legs, SHADE, FUR)

  if (p.tailFront >= 0.5) drawTail(buf, p, t)

  // head + ears
  const hx = p.headX, hy = p.headY
  const cs = Math.cos(p.headTilt), sn = Math.sin(p.headTilt)
  const at = (dx: number, dy: number): [number, number] => [hx + dx * cs - dy * sn, hy + dx * sn + dy * cs]
  const head = newMask()
  ellipse(head, hx, hy, 9.6, 8, FUR, p.headTilt)
  ellipse(head, ...at(0, 3.6), 8.4, 4.6, FUR, p.headTilt) // cheeks
  const ears: [number[], number[], number[]][] = []
  for (const s of [-1, 1]) {
    const rot = s * (s < 0 ? p.earL : p.earR)
    const [bx, by] = at(s * 5.2, -5.2)
    const ang = p.headTilt + rot
    const tip = [bx + Math.sin(ang + s * 0.25) * 6.8, by - Math.cos(ang + s * 0.25) * 6.8]
    const ox = Math.cos(ang) * 4, oy = Math.sin(ang) * 4
    const b1 = [bx - ox, by - oy], b2 = [bx + ox, by + oy]
    triangle(head, b1, b2, tip, FUR)
    ears.push([b1, b2, tip])
  }
  stamp(buf, head, SHADE, FUR)
  for (const [b1, b2, tip] of ears) {
    const cx = (b1[0] + b2[0] + tip[0]) / 3, cy = (b1[1] + b2[1] + tip[1]) / 3 + 0.6
    const k = (q: number[]): number[] => [cx + (q[0] - cx) * 0.5, cy + (q[1] - cy) * 0.5]
    const inner = newMask()
    triangle(inner, k(b1), k(b2), k(tip), PINK)
    for (let i = 0; i < inner.length; i++) if (inner[i] && buf[i] !== OUT) buf[i] = PINK
  }

  // face (features shifted toward facing for the 3/4 turn)
  const turn = 0.6
  const eyes: [number, number][] = [at(-4.2 + turn, 0.8), at(3.4 + turn, 0.8)]
  eyes.forEach(([ex, ey], i) => drawEye(buf, Math.round(ex) - 1, Math.round(ey) - 1, p, i === 1))
  const [nx, ny] = at(turn, 3.4)
  px(buf, nx, ny, NOSE)
  px(buf, nx + 1, ny, NOSE)
  if (p.mouth > 0.5) {
    px(buf, nx, ny + 1, OUT); px(buf, nx + 1, ny + 1, OUT)
    px(buf, nx, ny + 2, PINK); px(buf, nx + 1, ny + 2, PINK)
    px(buf, nx - 1, ny + 2, OUT); px(buf, nx + 2, ny + 2, OUT); px(buf, nx, ny + 3, OUT); px(buf, nx + 1, ny + 3, OUT)
  } else {
    px(buf, nx - 1, ny + 1, OUT); px(buf, nx + 2, ny + 1, OUT); px(buf, nx, ny + 2, OUT); px(buf, nx + 1, ny + 2, OUT)
  }
  px(buf, eyes[0][0] - 2, eyes[0][1] + 2.4, BLUSH)
  px(buf, eyes[1][0] + 2, eyes[1][1] + 2.4, BLUSH)
  // whiskers
  for (const [s, dy] of [[-1, 3], [1, 2.2], [1, 3.8]]) {
    const [wx, wy] = at(s * 8 + turn, dy + 0.6)
    for (let i = 0; i < (s < 0 ? 2 : 4); i++) px(buf, wx + s * i, wy + (dy > 3 ? i * 0.35 : -i * 0.2), WHISK)
  }

  // monocle on the right eye + chain down to the chest
  const [mx, my] = eyes[1]
  const mcx = Math.round(mx) + 0.5, mcy = Math.round(my) + 0.5
  for (let y = -4; y <= 4; y++)
    for (let x = -4; x <= 4; x++) {
      const d = Math.hypot(x, y)
      if (d >= 2.6 && d < 3.7) px(buf, mcx - 0.5 + x, mcy - 0.5 + y, x + y > 1 ? GOLDD : GOLD)
    }
  px(buf, mcx - 2.5, mcy - 2.5, HI)
  const c0 = [mcx + 1.5, mcy + 3], c1 = [p.shX + 3, p.shY - p.shR * 0.4]
  for (let i = 0; i <= 14; i++) {
    const u = i / 14
    const x = c0[0] + (c1[0] - c0[0]) * u
    const y = c0[1] + (c1[1] - c0[1]) * u + Math.sin(u * Math.PI) * 2.5
    if (i % 2 === 0) px(buf, x, y, i % 4 === 0 ? GOLD : GOLDD)
  }

  // floating symbols
  if (p.zz > 0.5) {
    const k = (t * 0.6) % 1
    glyph(buf, 'z', hx + 7 + k * 4, hy - 9 - k * 7, OUT)
    const k2 = (t * 0.6 + 0.5) % 1
    glyph(buf, k2 > 0.5 ? 'Z' : 'z', hx + 9 + k2 * 4, hy - 9 - k2 * 7, OUT)
  }
  if (p.q > 0.5) glyph(buf, '?', hx + 8, hy - 15, OUT)
  if (p.bang > 0.5) glyph(buf, '!', hx + 9, hy - 15, OUT)

  const rgba = new Uint8ClampedArray(W * H * 4)
  for (let i = 0; i < buf.length; i++) rgba.set(PAL[buf[i]], i * 4)
  return rgba
}

function drawEye(buf: Uint8Array, x: number, y: number, p: Pose, right: boolean): void {
  if (p.eyeHappy > 0.5) {
    px(buf, x, y + 2, OUT); px(buf, x + 1, y + 1, OUT); px(buf, x + 2, y + 2, OUT)
    return
  }
  if (p.eyeOpen < 0.25) {
    px(buf, x, y + 1, OUT); px(buf, x + 1, y + 2, OUT); px(buf, x + 2, y + 1, OUT)
    return
  }
  const half = p.eyeOpen < 0.7
  for (let j = half ? 1 : 0; j < 3; j++) for (let i = 0; i < 3; i++) px(buf, x + i, y + j, j === 0 || (half && j === 1) ? EYED : EYE)
  if (half) for (let i = 0; i < 3; i++) px(buf, x + i, y, OUT) // heavy lid
  const pxl = x + 1 + Math.round(Math.max(-1, Math.min(1, p.gazeX)))
  const top = y + (half ? 1 : 1) + (p.gazeY < -0.5 ? -1 : 0)
  px(buf, pxl, top, PUPIL)
  px(buf, pxl, top + 1, PUPIL)
  if (p.pupil > 0.7) px(buf, pxl + (pxl > x + 1 ? -1 : 1), top + 1, PUPIL)
  if (!half) px(buf, right ? x : x, y, HI)
}
