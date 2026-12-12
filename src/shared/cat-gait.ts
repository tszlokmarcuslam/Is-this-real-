/** Shared by main (window movement speed) and the pixel cat renderer (leg cycles), so paws don't slide. */
export const PIXEL_SCALE = 4 // on-screen px per art pixel

export const GAITS = {
  walking: { stride: 6, period: 0.6, stance: 0.6 }, // 4-beat lateral-sequence walk
  running: { stride: 8, period: 0.4, stance: 0.45 } // 2-beat diagonal trot ("jog")
} as const
export type Gait = keyof typeof GAITS

/** Screen px/s at which a planted paw stays still relative to the desktop. */
export function gaitSpeed(g: Gait): number {
  const { stride, period, stance } = GAITS[g]
  return (stride / (stance * period)) * PIXEL_SCALE
}
