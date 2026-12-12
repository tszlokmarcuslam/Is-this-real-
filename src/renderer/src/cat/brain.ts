/**
 * Decides what the cat does for each PetState and produces a smoothly blended Pose every frame.
 * Posture changes go through natural in-between postures (stand -> sit -> lie, lie -> stretch -> stand).
 */
import { GAITS, type Gait } from '../../../shared/cat-gait.ts'
import type { PetState } from '../../../shared/types.ts'
import { G, LIE, SIT, SLEEP, STAND, STRETCH, lerp, type Pose } from './pose.ts'

type Posture = 'stand' | 'sit' | 'lie' | 'sleep' | 'stretch'
interface Activity {
  name: string
  posture: Posture
  hold: number // seconds before the next queued activity (Infinity = until the state changes)
  pose: (t: number) => Pose // t = seconds since the activity started
}

const RANK: Record<Posture, number> = { stand: 0, stretch: 0, sit: 1, lie: 2, sleep: 3 }
const BASE: Record<Posture, Pose> = { stand: STAND, sit: SIT, lie: LIE, sleep: SLEEP, stretch: STRETCH }

/** Deterministic wobble so idle motion looks alive without randomness in tests. */
const wob = (t: number, f: number, ph = 0): number => Math.sin(t * f + ph)

/** Glance around every couple of seconds, with an occasional ear twitch. */
function lookAround(p: Pose, t: number): Pose {
  const step = Math.floor(t / 1.8)
  const gaze = [0.4, 1, 0.2, -1, 0.6, 0][step % 6]
  const twitch = t % 4.3 < 0.18 ? 0.35 : 0
  return { ...p, gazeX: gaze, earR: p.earR + twitch }
}

function shiftY(p: Pose, dy: number): Pose {
  return { ...p, hipY: p.hipY + dy, shY: p.shY + dy, headY: p.headY + dy, fny: p.fny + dy, ffy: p.ffy + dy, hny: p.hny + dy, hfy: p.hfy + dy }
}

export function gaitPose(g: Gait, t: number): Pose {
  const { stride, period, stance } = GAITS[g]
  const run = g === 'running'
  const ph = (t / period) % 1
  const lift = run ? 2.5 : 1.5
  const foot = (x: number, offset: number): [number, number] => {
    const q = (ph + offset) % 1
    if (q < stance) return [x + stride * (0.5 - q / stance), G] // planted: slides back as the body moves forward
    const u = (q - stance) / (1 - stance)
    return [x + stride * (-0.5 + u * u * (3 - 2 * u)), G - lift * Math.sin(Math.PI * u)]
  }
  // walk: lateral sequence (hind, front same side, then the other side); trot: diagonal pairs together
  const o = run ? { hn: 0, ff: 0, hf: 0.5, fn: 0.5 } : { hn: 0, fn: 0.25, hf: 0.5, ff: 0.75 }
  const [fnx, fny] = foot(STAND.fnx + (run ? 1 : 0), o.fn)
  const [ffx, ffy] = foot(STAND.ffx + (run ? 1 : 0), o.ff)
  const [hnx, hny] = foot(STAND.hnx - (run ? 1 : 0), o.hn)
  const [hfx, hfy] = foot(STAND.hfx - (run ? 1 : 0), o.hf)
  const bob = (run ? 1 : 0.5) * Math.sin(ph * Math.PI * 4)
  const shY = STAND.shY + (run ? 0.5 : 0), headY = STAND.headY + (run ? 1.5 : 0)
  return {
    ...STAND,
    ...(run ? { headX: STAND.headX + 1, earL: 0.2, earR: 0.2, tailA: 0.4, tailC: 0.08 } : {}),
    fnx, fny, ffx, ffy, hnx, hny, hfx, hfy,
    hipY: STAND.hipY + bob,
    shY: shY + bob * 0.8,
    headY: headY + bob * 0.5,
    gazeX: 1,
    tailW: run ? 0.3 : 0.9
  }
}

const A = (name: string, posture: Posture, hold: number, pose: (t: number) => Pose): Activity => ({ name, posture, hold, pose })
const still = (posture: Posture, hold: number): Activity => A(posture, posture, hold, () => BASE[posture])

const ACT = {
  stand: (hold: number) => A('stand', 'stand', hold, (t) => lookAround(STAND, t)),
  sit: (hold: number) => A('sit', 'sit', hold, (t) => lookAround(SIT, t)),
  // fixed gaze, big pupils, slow blink every ~5 s, tail tip flicking
  stare: (hold: number) =>
    A('stare', 'sit', hold, (t) => ({ ...SIT, gazeX: 0, pupil: 0.9, earL: -0.12, earR: -0.12, tailW: 1.2, eyeOpen: t % 5 > 4.2 ? 0.1 : 1 })),
  lie: (hold: number) => A('lie', 'lie', hold, (t) => ({ ...LIE, eyeOpen: t % 6 > 5 ? 0.1 : 0.6, gazeX: wob(t, 0.4) })),
  sleep: () => A('sleep', 'sleep', Infinity, (t) => ({ ...SLEEP, hipR: SLEEP.hipR + 0.3 * wob(t, 1.6), shR: SLEEP.shR + 0.25 * wob(t, 1.6), headY: SLEEP.headY + 0.3 * wob(t, 1.6, 1) })),
  walk: (g: Gait) => A(g, 'stand', Infinity, (t) => gaitPose(g, t)),
  // ears swivel independently toward sounds, head tilts
  listen: () =>
    A('listen', 'sit', Infinity, (t) => ({ ...SIT, earL: 0.4 * wob(t, 1.3), earR: 0.4 * wob(t, 1.3, 2.2), headTilt: 0.12 * wob(t, 0.8), pupil: 0.7, gazeX: wob(t, 0.5) })),
  // reading through the monocle: eyes sweep left-to-right, line by line
  read: () => A('read', 'sit', Infinity, (t) => ({ ...SIT, headY: SIT.headY + 1, headTilt: 0.06, gazeX: -1 + 2 * ((t * 0.7) % 1), gazeY: 0.3, earL: -0.1, earR: -0.1 })),
  // paw to chin, eyes up, tail tapping
  think: () => A('think', 'sit', Infinity, () => ({ ...SIT, headTilt: -0.18, gazeX: 0.6, gazeY: -1, fnx: 37, fny: 32, tailW: 1.4 })),
  // friendly question-mark tail, happy eyes, two little hops
  happy: () =>
    A('happy', 'stand', Infinity, (t) =>
      shiftY({ ...STAND, tailA: 1.5, tailC: 0.22, eyeHappy: 1, mouth: 1, earL: -0.15, earR: -0.15 }, t < 1.6 ? -2 * Math.max(0, Math.sin(t * Math.PI * 2.5)) : 0)
    ),
  // Halloween-cat: arched back, puffed tail up, ears flat, tiny pupils
  alert: () =>
    A('alert', 'stand', Infinity, () => ({
      ...STAND, arch: 4, hipY: 34, shY: 34.5, headY: 26, fnx: 35, ffx: 32, hnx: 27, hfx: 24,
      tailA: 1.5, tailC: 0, tailPuff: 1.1, earL: 0.8, earR: 0.8, pupil: 0, gazeX: 0, mouth: 1, bang: 1
    })),
  confused: () => A('confused', 'sit', Infinity, () => ({ ...SIT, headTilt: 0.35, earL: -0.25, earR: 0.55, gazeX: 0.8, gazeY: -1, q: 1 })),
  // held by the scruff: head on top, body hanging straight down, front paws dangling against the belly,
  // hind legs and tail hanging, ears a little back, calm face; only a slight pendulum sway
  held: () =>
    A('held', 'stand', Infinity, (t) => {
      const sway = Math.sin(t * 2.2) * 0.6
      return {
        // chubby pear-shaped body, lifted off the ground (feet at 40, shadow stays at 44)
        ...STAND, hipX: 32 + sway, hipY: 30, hipR: 7.5, shX: 32, shY: 21, shR: 5.5, arch: 0,
        headX: 32, headY: 10, headTilt: -sway * 0.03, earL: 0.3, earR: 0.3, gazeX: 0, gazeY: 0, pupil: 0.4,
        fnx: 36, fny: 29, ffx: 28, ffy: 29, hnx: 34 + sway * 1.4, hny: 40, hfx: 29 + sway * 1.4, hfy: 40,
        tailA: -1.5, tailC: 0.03, tailW: 0.25
      }
    })
}

/** Idle routine: stand and look around, sit, stare, lie down, then fall asleep. */
const PLANS: Record<PetState, () => Activity[]> = {
  idle: () => [ACT.stand(5), ACT.sit(7), ACT.stare(6), ACT.lie(10), ACT.sleep()],
  walking: () => [ACT.walk('walking')],
  running: () => [ACT.walk('running')],
  listening: () => [ACT.listen()],
  scanning: () => [ACT.read()],
  thinking: () => [ACT.think()],
  verdict_true: () => [ACT.happy()],
  verdict_false: () => [ACT.alert()],
  verdict_unsure: () => [ACT.confused()]
}

/** In-between postures for a posture change (excluding both ends). */
export function route(from: Posture, to: Posture, hurry: boolean): Posture[] {
  const a = RANK[from], b = RANK[to]
  if (a === b) return []
  if (b > a) return (['sit', 'lie'] as Posture[]).filter((p) => RANK[p] > a && RANK[p] < b) // settle down step by step
  const up = (['lie', 'sit'] as Posture[]).filter((p) => RANK[p] < a && RANK[p] > b)
  // getting up from lying down: stretch first (skipped when it has to walk off right away)
  if (b === 0 && a >= 2) return hurry ? up.filter((p) => p !== 'sit') : [...up.filter((p) => p !== 'sit'), 'stretch']
  return up
}

const ease = (k: number): number => k * k * (3 - 2 * k)

export class CatBrain {
  private queue: Activity[] = []
  private act: Activity = ACT.stand(0)
  private t = 0
  private from: Pose = STAND
  private blend = 0.3
  private shown: Pose = STAND
  private state: PetState = 'idle'
  private holding = false
  time = 0

  constructor(state: PetState = 'idle') {
    this.set(state)
  }

  get asleep(): boolean {
    return this.act.name === 'sleep'
  }

  set(state: PetState): void {
    this.state = state
    if (this.holding) return // picked up: resume this state when put down
    const plan = PLANS[state]()
    const hurry = state === 'walking' || state === 'running'
    const steps = route(this.act.posture, plan[0].posture, hurry).map((p) => still(p, p === 'stretch' ? 1.3 : hurry ? 0.1 : 0.35))
    this.queue = [...steps, ...plan]
    this.next()
  }

  /** Picked up / put down by the user. Putting it down lands it on its feet, then it carries on with its state. */
  hold(on: boolean): void {
    if (on === this.holding) return
    this.holding = on
    if (!on) return this.set(this.state)
    this.queue = [ACT.held()]
    this.next()
    this.blend = 0.2
  }

  private next(): void {
    const prev = this.act.posture
    this.act = this.queue.shift()!
    this.from = this.shown
    this.blend = RANK[prev] !== RANK[this.act.posture] || prev === 'stretch' || this.act.posture === 'stretch' ? 0.6 : 0.3
    this.t = 0
  }

  update(dt: number): Pose {
    this.time += dt
    this.t += dt
    if (this.t >= this.act.hold + this.blend && this.queue.length) this.next()
    const k = ease(Math.min(1, this.t / this.blend))
    this.shown = lerp(this.from, this.act.pose(this.t), k)
    // quick blink every ~4 s while the eyes are open
    if (this.shown.eyeOpen > 0.7 && this.time % 4.1 < 0.12) return { ...this.shown, eyeOpen: 0 }
    return this.shown
  }
}
