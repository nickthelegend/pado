import { ease } from './courses/lines.ts'
import { clamp, hash, type Course } from './logic.ts'

export function candleEnvelope(d: number, length: number) {
  return Math.sin((Math.PI * (d % length)) / length) ** 2
}

// The consensus pose gives longitudinal distance, lateral position and
// clearance above the road. Contour that road in world space, including
// the tyre contact patch. Nothing here feeds the motion integrator.
export function candleSection(c: Course, x: number, d: number) {
  const grade = c.bandAt(d)
  if (!grade) return 0
  const length = c.bandLength(d)
  const swell = candleEnvelope(d, length)
  const shoulder = 1 - ease((Math.abs(x) - 0.65 - 0.65 * swell) / 3.25)
  const relief = (length === 12 ? 0.32 : 0.56) + 0.18 * Math.abs(grade)
  return Math.sign(grade) * swell * shoulder * (relief + 0.092 * x)
}

// Sample the same cross section for the contact patch, props and every LOD.
// Fade the rough biome into the groomed corridor, including the outer berm.
export function bank(c: Course, x: number, d: number) {
  const snow = c.mode === 'Avalanche',
    trail = c.mode === 'Trail'
  const a = Math.abs(x),
    margin = Math.max(a - 4.6, 0),
    side = Math.sign(x)
  const wall = trail ? -side * 0.52 : snow ? -0.047 : 0.28
  const undulate =
    0.21 * Math.sin(d * 0.04 + x * 0.08) +
    0.19 * Math.sin(0.164 * d + 0.29 * x) +
    0.054 * Math.sin(d * 0.36 - x * 0.63)
  const rut = Math.abs(Math.abs(x + 0.24 * Math.sin(d * 0.19) + 0.12 * Math.sin(d * 0.51)) - 0.34)
  const blend = ease((a - 5.8) / 6)
  const camber = (c.route ? c.route.bank.at(d) : 0) + c.camber(d)
  const scuff = snow ? 0 : -0.038 * Math.exp(-rut * rut * 52) - 0.047 * Math.exp(-((rut - 0.74) ** 2) * 51)
  const lip = trail
    ? 0.23 *
      Math.exp(-((a - 3.1 - 0.34 * Math.sin(d * 0.14)) ** 2) * 2.5) *
      (0.72 + 0.28 * Math.cos(d * 0.42))
    : 0
  // Build up the outside of the turn beyond the packed lines. Join the
  // chart at zero displacement and share this height with the drawn ropes.
  const berm = snow
    ? 0
    : ease((a - 2.15) / 2.9) *
      ((trail ? 0.29 : 0.16) * (0.56 + 0.44 * Math.sin(0.134 * d + x)) +
        Math.max(0, side * camber) * (trail ? 2.41 : 1.58))
  const groomed =
    scuff +
    lip +
    berm +
    candleSection(c, x, d) +
    x * camber +
    (0.025 + Math.abs(camber) * 0.33) * Math.max(a - 1.2, 0) ** 2
  if (!blend) return groomed
  return (
    groomed * (1 - blend) +
    blend *
      ((snow ? 0.022 : 0.081) * Math.max(0, a - 1.63) ** 2 * clamp((8 - a) / 3, 0, 1) +
        margin * wall +
        Math.min(19, margin) * undulate * (snow ? 0.29 : 1) +
        Math.min(1, margin * 0.18) * Math.sin(0.78 * x - 0.21 * d) * 0.51 +
        (snow ? 0.037 : 0.017) * Math.sin(x * 2.61 + d * 0.33) +
        0.008 * Math.sin(x * 6.7 + d * 0.76) * Math.cos(x * 2 - d * 2.57) -
        (snow ? 0.011 : 0.029) * Math.exp(-rut * rut * 56) +
        hash(x * 473 + d * 571) * (0.009 + clamp((a - 2) * 0.069, 0, 0.16)))
  )
}
export function chunks(d: number, low: boolean) {
  const base = Math.floor(d / 24)
  return Array.from({ length: low ? 12 : 18 }, (_, i) => ({
    id: base - 3 + i,
    step: (i < 2 ? 2 : i < 5 ? 0.25 : i < 7 ? 0.5 : i < 10 ? 1 : 3) * (low ? 2 : 1),
  }))
}

export const avalanchePower = (gap: number, t: number) =>
  clamp(1 - gap / 49, 0, 1) ** 1.6 * (0.78 + 0.13 * Math.sin(t * 5.7) + 0.09 * Math.sin(t * 13.4))
