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

// Chibi proportions in pixels: a big round head about the size of the body, short straight legs.
export const STAND: Pose = {
  hipX: 25, hipY: 37, hipR: 4.5, shX: 35, shY: 37, shR: 4.5, arch: 0.5,
  headX: 39, headY: 28, headTilt: 0,
  earL: 0, earR: 0, eyeOpen: 1, eyeHappy: 0, gazeX: 0.4, gazeY: 0, pupil: 0.4, mouth: 0,
  fnx: 36, fny: G, ffx: 33, ffy: G, hnx: 26, hny: G, hfx: 23, hfy: G,
  tailA: 0.9, tailC: 0.22, tailW: 0.6, tailPuff: 0, tailFront: 0,
  zz: 0, q: 0, bang: 0
}

export const SIT: Pose = {
  ...STAND,
  hipX: 27, hipY: 38.5, hipR: 5.5, shX: 33, shY: 34, shR: 4.5, arch: -0.5,
  headX: 35.5, headY: 24.5,
  fnx: 35, fny: G, ffx: 33, ffy: G, hnx: 30, hny: G, hfx: 27, hfy: G,
  tailA: 0.35, tailC: 0.32, tailW: 0.3
}

export const LIE: Pose = {
  ...STAND,
  hipX: 25, hipY: 40, hipR: 4, shX: 35, shY: 40, shR: 4, arch: 0.3,
  headX: 39, headY: 31,
  fnx: 42, fny: G, ffx: 40, ffy: G, hnx: 28, hny: G, hfx: 25, hfy: G,
  tailA: 0.05, tailC: 0.04, tailW: 0.25,
  eyeOpen: 0.6
}

export const SLEEP: Pose = {
  ...LIE,
  headX: 38, headY: 33, headTilt: 0.15, earL: 0.15, earR: 0.15, eyeOpen: 0, zz: 1, tailW: 0
}

/** Play-bow stretch with a yawn: what cats do after getting up. */
export const STRETCH: Pose = {
  ...STAND,
  hipX: 24, hipY: 34, shX: 35, shY: 40, arch: -0.8, headX: 41, headY: 33, headTilt: -0.12,
  fnx: 43, fny: G, ffx: 41, ffy: G, hnx: 25, hny: G, hfx: 22, hfy: G,
  tailA: 1.3, tailC: 0.15, eyeOpen: 0, mouth: 1, earL: 0.35, earR: 0.35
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
