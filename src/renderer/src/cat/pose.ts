/** Cat pose: every value is a number so any two poses can be blended. Art pixels, y down, cat faces right. */
export interface Pose {
  hipX: number; hipY: number; hipR: number // haunch
  shX: number; shY: number; shR: number // chest/shoulder
  arch: number // spine bow upward (Halloween-cat arch when large)
  headX: number; headY: number; headTilt: number // tilt in radians, + = clockwise
  earL: number; earR: number // ear rotation outward (+ flattens back, - pricks forward)
  eyeOpen: number; eyeHappy: number; gazeX: number; gazeY: number; pupil: number
  mouth: number
  fnx: number; fny: number; ffx: number; ffy: number // front paws (near, far)
  hnx: number; hny: number; hfx: number; hfy: number // hind paws (near, far)
  tailA: number; tailC: number; tailW: number; tailPuff: number; tailFront: number // base angle (+ = up), curl per segment, wave, fluff, draw in front of legs
  zz: number; q: number; bang: number // floating z's / ? / !
}

export const G = 44 // ground row (paw bottoms)

export const STAND: Pose = {
  hipX: 21, hipY: 30, hipR: 6.5, shX: 37, shY: 29.5, shR: 6.5, arch: 1,
  headX: 44, headY: 19, headTilt: 0,
  earL: 0, earR: 0, eyeOpen: 1, eyeHappy: 0, gazeX: 0.4, gazeY: 0, pupil: 0.4, mouth: 0,
  fnx: 39, fny: G, ffx: 35, ffy: G, hnx: 22, hny: G, hfx: 18, hfy: G,
  tailA: 0.9, tailC: 0.1, tailW: 0.6, tailPuff: 0, tailFront: 0,
  zz: 0, q: 0, bang: 0
}

export const SIT: Pose = {
  ...STAND,
  hipX: 24, hipY: 37, hipR: 8, shX: 34, shY: 27, shR: 6.5, arch: -1,
  headX: 37, headY: 16,
  fnx: 37, fny: G, ffx: 33, ffy: G, hnx: 31, hny: G, hfx: 28, hfy: G,
  tailA: -1.0, tailC: -0.32, tailW: 0.25, tailFront: 1
}

export const LIE: Pose = {
  ...STAND,
  hipX: 22, hipY: 38, hipR: 6.5, shX: 35, shY: 37.5, shR: 6.5, arch: 0.5,
  headX: 41, headY: 28,
  fnx: 43, fny: G, ffx: 40, ffy: G, hnx: 28, hny: G, hfx: 24, hfy: G,
  tailA: -0.9, tailC: -0.3, tailW: 0.2, tailFront: 1,
  eyeOpen: 0.6
}

export const SLEEP: Pose = {
  ...LIE,
  headX: 40, headY: 32, headTilt: 0.2, earL: 0.15, earR: 0.15, eyeOpen: 0, zz: 1, tailW: 0
}

/** Play-bow stretch with a yawn: what cats do after getting up. */
export const STRETCH: Pose = {
  ...STAND,
  hipX: 20, hipY: 27, shX: 36, shY: 36, arch: -1.5, headX: 43, headY: 31, headTilt: -0.15,
  fnx: 47, fny: G, ffx: 44, ffy: G, hnx: 21, hny: G, hfx: 17, hfy: G,
  tailA: 1.1, tailC: 0.12, eyeOpen: 0, mouth: 1, earL: 0.35, earR: 0.35
}

export const lerp = (a: Pose, b: Pose, k: number): Pose => {
  const out = {} as Pose
  for (const key in a) {
    const n = key as keyof Pose
    out[n] = a[n] + (b[n] - a[n]) * k
  }
  // discrete features switch at the midpoint instead of fading
  for (const n of ['tailFront', 'zz', 'q', 'bang', 'eyeHappy'] as const) out[n] = k < 0.5 ? a[n] : b[n]
  return out
}
