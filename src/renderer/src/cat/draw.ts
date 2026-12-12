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

// palette index -> [r, g, b, a]. Soft style: warm light outline, flat white fill, almost no shading.
const PAL: [number, number, number, number][] = [
  [0, 0, 0, 0], // 0 transparent
  [178, 164, 156, 255], // 1 outline (warm light grey)
  [255, 255, 255, 255], // 2 fur
  [243, 239, 235, 255], // 3 faint shade
  [218, 208, 201, 255], // 4 interior line (where parts overlap)
  [250, 248, 246, 255], // 5 far-limb fur
  [104, 80, 74, 255], // 6 dark brown (lids, glyphs)
  [246, 196, 200, 255], // 7 pink (inner ear)
  [226, 146, 158, 255], // 8 pink deep / nose
  [124, 186, 238, 255], // 9 iris
  [66, 124, 198, 255], // 10 iris dark
  [40, 48, 78, 255], // 11 pupil
  [255, 255, 255, 255], // 12 highlight
  [228, 186, 88, 255], // 13 gold
  [178, 136, 62, 255], // 14 gold shade
  [250, 226, 150, 255], // 15 gold light
  [206, 196, 190, 255], // 16 whisker
  [0, 0, 0, 26], // 17 ground shadow
  [230, 243, 255, 255] // 18 lens glint
]
const OUT = 1, FUR = 2, SHADE = 3, LINE = 4, FAR = 5, DARK = 6, PINK = 7, PINKD = 8, IRIS = 9, IRISD = 10
const PUPIL = 11, HI = 12, GOLD = 13, GOLDD = 14, GOLDL = 15, WHISK = 16, SHADOW = 17, GLINT = 18

/** Cheap deterministic per-pixel noise, for a hand-drawn broken line. */
const hash = (x: number, y: number): number => ((x * 73856093) ^ (y * 19349663)) >>> 0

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

/** Composite a part: outline where it meets empty space, a faint broken line where it overlaps another part,
 *  and one faint shade row along its underside. */
function stamp(buf: Uint8Array, m: Mask, base: number): void {
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= W || y >= H ? 0 : m[y * W + x])
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const c = m[y * W + x]
      if (!c) continue
      const i = y * W + x
      let out = c
      if (!at(x - 1, y) || !at(x + 1, y) || !at(x, y - 1) || !at(x, y + 1)) {
        const under = buf[i]
        if (under && under !== SHADOW) out = hash(x, y) % 4 === 0 ? c : LINE // interior contour, sketchy
        else out = hash(x, y) % 9 === 0 ? LINE : OUT
      } else if (c === base && !at(x, y + 2)) out = base === FUR ? SHADE : c
      buf[i] = out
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
  '!': ['#', '#', '#', '.', '#'],
  '<3': ['##.##', '#####', '#####', '.###.', '..#..']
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
  stamp(buf, m, FUR)
}

export function drawCat(p: Pose, t: number): Uint8ClampedArray {
  const buf = new Uint8Array(W * H)

  const sh = newMask()
  ellipse(sh, (p.hipX + p.shX) / 2 + 1, GROUND + 0.4, 14, 1.3, SHADOW)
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
  stamp(buf, far, FAR)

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
  stamp(buf, body, FUR)
  // a few fur strokes on the chest
  for (let i = 0; i < 3; i++) {
    const x = (p.shX + 1.5 - i * 0.6) * S, y = (p.shY + 0.5 + i * 1.8) * S
    line(buf, x - 2, y - 2, x, y, LINE, [FUR, SHADE])
    line(buf, x, y, x + 1, y - 2, LINE, [FUR, SHADE])
  }

  // near lower legs + paws with toe lines
  const legs = newMask()
  capsule(legs, fjx, fjy, 2.0, p.fnx, p.fny - 1, 1.6, FUR)
  ellipse(legs, p.fnx + 0.8, p.fny - 1.3, 2.4, 1.5, FUR)
  capsule(legs, hjx, hjy, 1.9, p.hnx, p.hny - 1, 1.6, FUR)
  ellipse(legs, p.hnx + 0.8, p.hny - 1.3, 2.4, 1.5, FUR)
  stamp(buf, legs, FUR)
  for (const [fx, fy] of [[p.fnx, p.fny], [p.hnx, p.hny]]) {
    const x = (fx + 0.8) * S, y = (fy - 1.3) * S
    for (const dx of [1, 3]) line(buf, x + dx, y + 1, x + dx, y + 2, LINE, [FUR, SHADE])
  }

  if (p.tailFront >= 0.5) drawTail(buf, p, t)

  drawHead(buf, p)

  if (p.zz > 0.5) {
    const k = (t * 0.6) % 1
    glyph(buf, 'z', p.headX + 7 + k * 4, p.headY - 11 - k * 7, DARK)
    const k2 = (t * 0.6 + 0.5) % 1
    glyph(buf, k2 > 0.5 ? 'Z' : 'z', p.headX + 9 + k2 * 4, p.headY - 11 - k2 * 7, DARK)
  }
  if (p.q > 0.5) glyph(buf, '?', p.headX + 8, p.headY - 17, DARK)
  if (p.bang > 0.5) glyph(buf, '!', p.headX + 9, p.headY - 17, DARK)
  if (p.eyeHappy > 0.5) glyph(buf, '<3', p.headX - 14, p.headY - 8 - Math.abs(Math.sin(t * 4)), DARK)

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
  stamp(buf, head, FUR)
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

  // Face on a 3/4 view: the vertical centre line is shifted toward the facing side (dx = CX); eye bottoms sit on
  // the head's horizontal centre line; the far eye is narrower and closer to the bridge of the nose.
  const CX = 2.4
  const near = P(CX - 4.6, -0.6), farEye = P(CX + 3.4, -0.6)
  drawEye(buf, farEye[0], farEye[1], 2, 2.4, p)
  drawEye(buf, near[0], near[1], 2.8, 2.6, p)

  // nose on the centre line, mouth just below
  const [nx, ny] = P(CX + 0.2, 2.6)
  for (const [dx, dy] of [[-1, 0], [0, 0], [1, 0], [0, 1]]) px(buf, nx + dx, ny + dy, PINKD)
  if (p.mouth > 0.5) {
    const m = newMask()
    ellipse(m, nx / S, (ny + 3.5) / S, 1.2, 1.1, PINKD)
    for (let i = 0; i < m.length; i++) if (m[i]) buf[i] = PINKD
  } else {
    px(buf, nx, ny + 2, OUT)
    line(buf, nx, ny + 2, nx - 2, ny + 3, OUT)
    line(buf, nx, ny + 2, nx + 2, ny + 3, OUT)
  }

  // whiskers from both sides of the muzzle; the far side is foreshortened
  for (const [dy, ey] of [[0, -2], [2, 1]]) {
    line(buf, nx + 5, ny + dy + 1, nx + 13, ny + dy + 1 + ey, WHISK, [0, FUR, SHADE, SHADOW])
    line(buf, nx - 6, ny + dy + 1, nx - 16, ny + dy + 1 + ey, WHISK, [0, FUR, SHADE, SHADOW])
  }

  // monocle around the near eye, chain looping down to the chest and back up behind the neck
  const [mx, my] = near
  for (let y = -7; y <= 7; y++)
    for (let x = -7; x <= 7; x++) {
      const d = Math.hypot(x + 0.5, y + 0.5)
      if (d < 4.4 || d >= 6.2) continue
      const edge = d >= 5.5
      px(buf, mx + x, my + y, edge ? GOLDD : x + y < -3 ? GOLDL : GOLD)
    }
  px(buf, mx + 2, my - 2, GLINT)
  const start = [mx - 2, my + 6]
  const chest = [(p.shX + p.shR * 0.6) * S, (p.shY + 1) * S]
  const neck = [(p.shX - p.shR * 0.4) * S, (p.shY - p.shR * 0.8) * S]
  const chain = (a: number[], b: number[], sag: number, steps: number): void => {
    for (let i = 0; i <= steps; i++) {
      if (i % 2) continue // dotted, like beads
      const u = i / steps
      const x = a[0] + (b[0] - a[0]) * u, y = a[1] + (b[1] - a[1]) * u + Math.sin(u * Math.PI) * sag
      px(buf, x, y, i % 4 === 0 ? GOLD : GOLDD)
    }
  }
  chain(start, chest, 4, 24)
  chain(chest, neck, 3, 16)
}

/** Small soft eye: blue oval under a dark-brown upper lid, one highlight. Lid sits a little low (calm, smug). */
function drawEye(buf: Uint8Array, cx: number, cy: number, rx: number, ry: number, p: Pose): void {
  if (p.eyeHappy > 0.5) {
    for (let i = -rx; i <= rx; i++) px(buf, cx + i, cy + 1 - (rx - Math.abs(i)) * 0.7, DARK)
    return
  }
  if (p.eyeOpen < 0.25) {
    for (let i = -rx; i <= rx; i++) px(buf, cx + i, cy + Math.sqrt(Math.max(0, 1 - (i / rx) ** 2)) * 1.2, DARK)
    return
  }
  const lid = 0.18 + (1 - p.eyeOpen) * 0.6
  const top = cy - ry
  const pcx = cx + p.gazeX * rx * 0.4, pcy = cy + 0.5 + p.gazeY
  const prx = 0.5 + p.pupil * 0.9, pry = ry * 0.7
  let lidRow = Infinity
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry
      if (dx * dx + dy * dy > 1) continue
      const v = (y + 0.5 - top) / (2 * ry)
      if (v < lid) continue
      lidRow = Math.min(lidRow, y)
      const inPupil = ((x + 0.5 - pcx) / prx) ** 2 + ((y + 0.5 - pcy) / pry) ** 2 <= 1
      px(buf, x, y, inPupil ? PUPIL : v < lid + 0.25 ? IRISD : IRIS)
    }
  for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) px(buf, x, lidRow - 1, DARK)
  px(buf, cx - 1, lidRow + 1, HI)
}
