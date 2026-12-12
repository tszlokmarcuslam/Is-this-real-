/**
 * Pixel-art monocle cat, drawn procedurally from a Pose into a 128x96 RGBA buffer.
 * Pose geometry is in "art units" (64x48 space); shapes are rasterised at S pixels per unit, so the
 * animation rig is resolution-independent while faces and fur get real detail.
 * Side-view body facing right, head turned 3/4 toward the viewer. Pure (no DOM) so it can be previewed in Node.
 */
import type { Pose } from './pose.ts'

export const S = 2 // pixels per art unit
export const W = 64 * S
export const H = 48 * S
const GROUND = 44

// palette index -> [r, g, b, a]
const PAL: [number, number, number, number][] = [
  [0, 0, 0, 0], // 0 transparent
  [98, 92, 120, 255], // 1 outline (soft violet-grey)
  [253, 252, 248, 255], // 2 fur
  [228, 229, 239, 255], // 3 fur shade
  [196, 198, 216, 255], // 4 fur deep shade
  [214, 216, 230, 255], // 5 far-limb fur
  [180, 183, 204, 255], // 6 far-limb shade
  [248, 182, 197, 255], // 7 pink (inner ear)
  [231, 141, 162, 255], // 8 pink deep / nose
  [112, 186, 245, 255], // 9 iris
  [44, 104, 190, 255], // 10 iris top
  [28, 34, 62, 255], // 11 pupil
  [255, 255, 255, 255], // 12 highlight
  [232, 188, 76, 255], // 13 gold
  [158, 112, 38, 255], // 14 gold shade
  [252, 230, 150, 255], // 15 gold light
  [160, 163, 186, 255], // 16 whisker
  [0, 0, 0, 46], // 17 ground shadow
  [230, 243, 255, 255] // 18 lens glint
]
const OUT = 1, FUR = 2, SHADE = 3, DEEP = 4, FAR = 5, FARSH = 6, PINK = 7, PINKD = 8, IRIS = 9, IRISD = 10
const PUPIL = 11, HI = 12, GOLD = 13, GOLDD = 14, GOLDL = 15, WHISK = 16, SHADOW = 17, GLINT = 18

type Mask = Uint8Array
const newMask = (): Mask => new Uint8Array(W * H)

/** Fill pixels whose centre (in art units) passes `inside`. Bounds are in art units. */
function fillWhere(m: Mask, c: number, x0: number, y0: number, x1: number, y1: number, inside: (x: number, y: number) => boolean): void {
  for (let y = Math.max(0, Math.floor(y0 * S)); y <= Math.min(H - 1, Math.ceil(y1 * S)); y++)
    for (let x = Math.max(0, Math.floor(x0 * S)); x <= Math.min(W - 1, Math.ceil(x1 * S)); x++)
      if (inside((x + 0.5) / S, (y + 0.5) / S)) m[y * W + x] = c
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

/** Composite a part: 1px outline on its border, two-tone soft shading along the lower/back edge. */
function stamp(buf: Uint8Array, m: Mask, shade: number, deep: number, base: number): void {
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= W || y >= H ? 0 : m[y * W + x])
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const c = m[y * W + x]
      if (!c) continue
      let out = c
      if (!at(x - 1, y) || !at(x + 1, y) || !at(x, y - 1) || !at(x, y + 1)) out = OUT
      else if (c === base && (!at(x, y + 2) || !at(x - 2, y + 1))) out = deep
      else if (c === base && (!at(x, y + 5) || !at(x - 4, y + 3))) out = shade
      buf[y * W + x] = out
    }
}

function px(buf: Uint8Array, x: number, y: number, c: number): void {
  x = Math.round(x)
  y = Math.round(y)
  if (x >= 0 && y >= 0 && x < W && y < H) buf[y * W + x] = c
}
const get = (buf: Uint8Array, x: number, y: number): number => {
  x = Math.round(x)
  y = Math.round(y)
  return x >= 0 && y >= 0 && x < W && y < H ? buf[y * W + x] : 0
}
/** 1px line in pixel coords; with onlyOver it only paints over those colours. */
function line(buf: Uint8Array, x0: number, y0: number, x1: number, y1: number, c: number, onlyOver?: number[]): void {
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))))
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n, y = y0 + ((y1 - y0) * i) / n
    if (!onlyOver || onlyOver.includes(get(buf, x, y))) px(buf, x, y, c)
  }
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
/** Glyphs are positioned in art units; each glyph pixel is S x S. */
function glyph(buf: Uint8Array, g: string, x: number, y: number, c: number): void {
  GLYPHS[g].forEach((row, j) =>
    [...row].forEach((ch, i) => {
      if (ch !== '#') return
      for (let a = 0; a < S; a++) for (let b = 0; b < S; b++) px(buf, Math.round(x + i) * S + a, Math.round(y + j) * S + b, c)
    })
  )
}

function drawTail(buf: Uint8Array, p: Pose, t: number): void {
  const pts: [number, number][] = [[p.hipX - p.hipR * 0.75, p.hipY - p.hipR * 0.35]]
  let a = p.tailA
  for (let i = 0; i < 9; i++) {
    a += p.tailC + p.tailW * Math.sin(t * 3 - i * 0.7) * 0.25
    const [x, y] = pts[pts.length - 1]
    pts.push([x - Math.cos(a) * 2.1, y - Math.sin(a) * 2.1])
  }
  const m = newMask()
  for (let i = 0; i < pts.length - 1; i++) {
    const r = 2.2 - (i / pts.length) * 0.7 + p.tailPuff
    capsule(m, pts[i][0], pts[i][1], r, pts[i + 1][0], pts[i + 1][1], r - 0.08, FUR)
  }
  stamp(buf, m, SHADE, DEEP, FUR)
}

export function drawCat(p: Pose, t: number): Uint8ClampedArray {
  const buf = new Uint8Array(W * H)

  const sh = newMask()
  ellipse(sh, (p.hipX + p.shX) / 2 + 1, GROUND + 0.4, 15, 1.7, SHADOW)
  for (let i = 0; i < sh.length; i++) if (sh[i]) buf[i] = SHADOW

  if (p.tailFront < 0.5) drawTail(buf, p, t)

  const frontRoot = (side: number): [number, number] => [p.shX + side * 1.2, p.shY + 2]
  const hindRoot = (side: number): [number, number] => [p.hipX + side * 1.2 + 1, p.hipY + 1]

  // far legs, cooler and darker so they sit behind
  const far = newMask()
  for (const [root, fx, fy, l1, l2] of [
    [frontRoot(-1), p.ffx, p.ffy, 7, 8],
    [hindRoot(-1), p.hfx, p.hfy, 8, 8]
  ] as [[number, number], number, number, number, number][]) {
    const [jx, jy] = joint(root[0], root[1], fx, fy, l1, l2)
    capsule(far, root[0], root[1], 2.4, jx, jy, 1.9, FAR)
    capsule(far, jx, jy, 1.8, fx, fy - 1, 1.5, FAR)
    ellipse(far, fx + 0.8, fy - 1.3, 2.3, 1.4, FAR)
  }
  stamp(buf, far, FARSH, FARSH, FAR)

  // body: arched torso, haunch, chest, neck, upper legs and chest ruff in one silhouette
  const body = newMask()
  const midX = (p.hipX + p.shX) / 2, midY = (p.hipY + p.shY) / 2 - p.arch
  const N = 10
  const rad = (v: number): number => p.hipR + (p.shR - p.hipR) * v - Math.sin(v * Math.PI) * 0.6
  let prev: [number, number] = [p.hipX, p.hipY]
  for (let i = 1; i <= N; i++) {
    const u = i / N
    const x = (1 - u) ** 2 * p.hipX + 2 * (1 - u) * u * midX + u * u * p.shX
    const y = (1 - u) ** 2 * p.hipY + 2 * (1 - u) * u * midY + u * u * p.shY
    capsule(body, prev[0], prev[1], rad((i - 1) / N), x, y, rad(u), FUR)
    prev = [x, y]
  }
  ellipse(body, p.hipX, p.hipY + 0.5, p.hipR + 0.6, p.hipR + 0.3, FUR)
  capsule(body, p.shX, p.shY, p.shR * 0.85, p.headX - 1.5, p.headY + 5, 4.4, FUR)
  // fluffy chest ruff: little tufts poking forward/down from the chest
  const cx0 = p.shX + p.shR * 0.75, cy0 = p.shY - 1
  for (let i = 0; i < 3; i++) {
    const y = cy0 + i * 1.6
    triangle(body, [cx0 - 1, y - 0.9], [cx0 - 1, y + 0.9], [cx0 + 1.3 - i * 0.3, y + 1.4], FUR)
  }
  const [fjx, fjy] = joint(...frontRoot(1), p.fnx, p.fny, 7, 8)
  capsule(body, ...frontRoot(1), 2.7, fjx, fjy, 2.1, FUR)
  const [hjx, hjy] = joint(...hindRoot(1), p.hnx, p.hny, 8, 8)
  capsule(body, ...hindRoot(1), 3.5, hjx, hjy, 2.0, FUR)
  stamp(buf, body, SHADE, DEEP, FUR)
  // a few fur strokes on the chest
  for (let i = 0; i < 3; i++) {
    const x = (p.shX + 1.5 - i * 0.6) * S, y = (p.shY + 0.5 + i * 1.8) * S
    line(buf, x - 2, y - 2, x, y, SHADE, [FUR])
    line(buf, x, y, x + 1, y - 2, SHADE, [FUR])
  }

  // near lower legs + paws with toe lines
  const legs = newMask()
  capsule(legs, fjx, fjy, 2.0, p.fnx, p.fny - 1, 1.6, FUR)
  ellipse(legs, p.fnx + 0.8, p.fny - 1.3, 2.4, 1.5, FUR)
  capsule(legs, hjx, hjy, 1.9, p.hnx, p.hny - 1, 1.6, FUR)
  ellipse(legs, p.hnx + 0.8, p.hny - 1.3, 2.4, 1.5, FUR)
  stamp(buf, legs, SHADE, DEEP, FUR)
  for (const [fx, fy] of [[p.fnx, p.fny], [p.hnx, p.hny]]) {
    const x = (fx + 0.8) * S, y = (fy - 1.3) * S
    for (const dx of [1, 3]) line(buf, x + dx, y + 1, x + dx, y + 2, OUT, [FUR, SHADE, DEEP])
  }

  if (p.tailFront >= 0.5) drawTail(buf, p, t)

  drawHead(buf, p)

  if (p.zz > 0.5) {
    const k = (t * 0.6) % 1
    glyph(buf, 'z', p.headX + 7 + k * 4, p.headY - 11 - k * 7, OUT)
    const k2 = (t * 0.6 + 0.5) % 1
    glyph(buf, k2 > 0.5 ? 'Z' : 'z', p.headX + 9 + k2 * 4, p.headY - 11 - k2 * 7, OUT)
  }
  if (p.q > 0.5) glyph(buf, '?', p.headX + 8, p.headY - 17, OUT)
  if (p.bang > 0.5) glyph(buf, '!', p.headX + 9, p.headY - 17, OUT)

  const rgba = new Uint8ClampedArray(W * H * 4)
  for (let i = 0; i < buf.length; i++) rgba.set(PAL[buf[i]], i * 4)
  return rgba
}

function drawHead(buf: Uint8Array, p: Pose): void {
  const hx = p.headX, hy = p.headY
  const cs = Math.cos(p.headTilt), sn = Math.sin(p.headTilt)
  const at = (dx: number, dy: number): [number, number] => [hx + dx * cs - dy * sn, hy + dx * sn + dy * cs]
  const P = (dx: number, dy: number): [number, number] => {
    const [x, y] = at(dx, dy)
    return [x * S, y * S]
  }

  const head = newMask()
  ellipse(head, hx, hy, 9.8, 8.2, FUR, p.headTilt)
  ellipse(head, ...at(0.8, 3.6), 8.8, 4.8, FUR, p.headTilt) // cheeks
  ellipse(head, ...at(6.4, 2.6), 3.6, 3, FUR, p.headTilt) // muzzle bulge on the facing side
  // fluffy cheek tufts at the back of the face
  triangle(head, at(-8.6, 0.5), at(-8, 4.5), at(-11.2, 3.8), FUR)
  triangle(head, at(-7.6, 3.6), at(-5.8, 6.8), at(-9.6, 7), FUR)
  const ears: number[][][] = []
  for (const s of [-1, 1]) {
    const rot = s * (s < 0 ? p.earL : p.earR)
    const [bx, by] = at(s * 5 - 0.5, -5.4)
    const ang = p.headTilt + rot
    const len = 8
    const tip = [bx + Math.sin(ang + s * 0.22) * len, by - Math.cos(ang + s * 0.22) * len]
    const ox = Math.cos(ang) * 4.3, oy = Math.sin(ang) * 4.3
    const b1 = [bx - ox, by - oy], b2 = [bx + ox, by + oy]
    triangle(head, b1, b2, tip, FUR)
    ears.push([b1, b2, tip])
  }
  stamp(buf, head, SHADE, DEEP, FUR)
  for (const [b1, b2, tip] of ears) {
    const cx = (b1[0] + b2[0] + tip[0]) / 3, cy = (b1[1] + b2[1] + tip[1]) / 3 + 0.8
    const k = (q: number[], f: number): number[] => [cx + (q[0] - cx) * f, cy + (q[1] - cy) * f]
    const inner = newMask()
    triangle(inner, k(b1, 0.62), k(b2, 0.62), k(tip, 0.62), PINK)
    for (let i = 0; i < inner.length; i++) {
      if (!inner[i] || buf[i] === OUT) continue
      buf[i] = Math.floor(i / W) / S > cy + 0.6 ? PINKD : PINK // deeper pink toward the base
    }
  }

  // eyes: near eye (with monocle) is bigger; far eye sits near the facing edge
  const near = P(-2.6, 0.6), farEye = P(4.6, 0.4)
  drawEye(buf, farEye[0], farEye[1], 2.6, 3.8, p)
  drawEye(buf, near[0], near[1], 3.6, 4.2, p)

  // nose + mouth on the muzzle
  const [nx, ny] = P(7.2, 2.8)
  for (const [dx, dy] of [[-1, 0], [0, 0], [1, 0], [0, 1]]) px(buf, nx + dx, ny + dy, PINKD)
  if (p.mouth > 0.5) {
    const m = newMask()
    ellipse(m, (nx - 0.5) / S, (ny + 4.5) / S, 1.5, 1.4, PINKD)
    stamp(buf, m, PINKD, PINKD, PINKD)
  } else {
    line(buf, nx, ny + 2, nx, ny + 3, OUT)
    line(buf, nx, ny + 3, nx - 2, ny + 4, OUT)
    line(buf, nx - 2, ny + 4, nx - 3, ny + 3, OUT)
    line(buf, nx, ny + 3, nx + 2, ny + 4, OUT)
  }

  // whiskers: long on the facing side, short stubs on the back cheek
  for (const [dy, ey] of [[0, -2], [2, 1], [4, 4]]) line(buf, nx + 4, ny + dy, nx + 18, ny + dy + ey, WHISK, [0, FUR, SHADE, DEEP, SHADOW])
  const [wx, wy] = P(-8.8, 2.4)
  for (const [dy, ey] of [[2, 0], [4, 3]]) line(buf, wx, wy + dy, wx - 8, wy + dy + ey, WHISK, [0, SHADOW])

  // monocle around the near eye, chain looping down to the chest and back up behind the neck
  const [mx, my] = near
  for (let y = -8; y <= 8; y++)
    for (let x = -8; x <= 8; x++) {
      const d = Math.hypot(x + 0.5, y + 0.5)
      if (d < 5.2 || d >= 7.6) continue
      const edge = d < 5.9 || d >= 6.9
      px(buf, mx + x, my + y, edge ? GOLDD : x + y < -4 ? GOLDL : x + y > 3 ? GOLDD : GOLD)
    }
  px(buf, mx + 2, my - 3, GLINT)
  px(buf, mx + 3, my - 2, GLINT)
  const start = [mx - 3, my + 7]
  const chest = [(p.shX + p.shR * 0.6) * S, (p.shY + 1) * S]
  const neck = [(p.shX - p.shR * 0.4) * S, (p.shY - p.shR * 0.8) * S]
  const chain = (a: number[], b: number[], sag: number, steps: number): void => {
    for (let i = 0; i <= steps; i++) {
      const u = i / steps
      const x = a[0] + (b[0] - a[0]) * u, y = a[1] + (b[1] - a[1]) * u + Math.sin(u * Math.PI) * sag
      px(buf, x, y, i % 3 === 2 ? GOLDD : GOLD)
    }
  }
  chain(start, chest, 4, 24)
  chain(chest, neck, 3, 16)
}

/** Half-lidded anime eye; the upper lid always covers a little (the cat is a bit smug). */
function drawEye(buf: Uint8Array, cx: number, cy: number, rx: number, ry: number, p: Pose): void {
  if (p.eyeHappy > 0.5) {
    for (let i = -rx; i <= rx; i++) px(buf, cx + i, cy + 1 - (rx - Math.abs(i)) * 0.8, OUT)
    return
  }
  if (p.eyeOpen < 0.25) {
    for (let i = -rx; i <= rx; i++) px(buf, cx + i, cy + 1 + Math.sqrt(Math.max(0, 1 - (i / rx) ** 2)) * 1.6, OUT)
    return
  }
  const lid = 0.22 + (1 - p.eyeOpen) * 0.6
  const top = cy - ry
  const pcx = cx + p.gazeX * rx * 0.35, pcy = cy + 0.8 + p.gazeY * 1.2
  const prx = 0.9 + p.pupil * 1.1, pry = ry * 0.62
  let lidRow = Infinity
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry
      if (dx * dx + dy * dy > 1) continue
      const v = (y + 0.5 - top) / (2 * ry)
      if (v < lid) continue // covered by the lid: stays fur
      lidRow = Math.min(lidRow, y)
      const inPupil = ((x + 0.5 - pcx) / prx) ** 2 + ((y + 0.5 - pcy) / pry) ** 2 <= 1
      const rim = dx * dx + dy * dy > 0.8
      px(buf, x, y, inPupil ? PUPIL : rim || v < lid + 0.2 ? IRISD : IRIS)
    }
  // heavy upper lid line with a flick at the outer corner, plus highlights
  for (let x = Math.floor(cx - rx) - 1; x <= Math.ceil(cx + rx); x++) px(buf, x, lidRow - 1, OUT)
  px(buf, cx + rx + 1, lidRow - 2, OUT)
  px(buf, cx - rx * 0.4, lidRow + 1, HI)
  px(buf, cx - rx * 0.4 + 1, lidRow + 1, HI)
  px(buf, cx + rx * 0.4, cy + ry * 0.55, HI)
}
