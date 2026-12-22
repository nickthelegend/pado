import { clamp, type Course, type Mode } from './course.ts'
import { SKILLS, TRICK } from './skills.ts'

export const moves = {
  Avalanche: ['360 spin', 'Backflip', 'Method grab'],
  Trail: ['Whip', 'Tabletop', 'No-hander'],
  Moto: ['Whip', 'Superman', 'Backflip'],
} as const
export type Move = (typeof moves)[Mode][number]
export type Controls = { turn: number; tuck: boolean; brake: boolean; jump: boolean; trick: boolean }

// Schedule an ordinary, replayable jump input as the front contact reaches a lip.
// Closed candles alone affect the road. The sim still owns velocity and contact.
export function kicker(course: Course, d: number, speed: number) {
  const line = course.route?.design
  if (!line || speed < 12) return false
  const ahead = d + speed * 0.2
  const crossing = (lip: number) => ahead >= lip && ahead - speed / 20 < lip
  if (line.jumps.some((j) => crossing(j - 4)) || line.rollers.some((j) => crossing(j - 2))) return true
  const band = course.bandAt(ahead)
  const length = course.bandLength(ahead)
  return (
    Math.abs(band) >= 2 && crossing(Math.floor(ahead / length) * length + (band > 0 ? 0.43 : 0.94) * length)
  )
}
export class Action {
  state = 'ride'
  load = 0
  tuck = 0
  brake = 0
  manual = 0
  air = 0
  impact = 0
  wobble = 0
  phase = 0
  move?: Move
  landed?: { name: Move; points: number }
  style = 0
  private windup = 0
  private buffered = false
  private serial = 0
  private until = 0
  private launch = 0
  private trickAt = 0
  private landing = -100
  private rough = false
  private previous = false
  private held = false
  private world: Mode
  constructor(mode: Mode) {
    this.world = mode
  }

  input(c: Controls, s: number[], course: Course) {
    const tap = c.trick && !this.previous
    const hop = c.jump && !this.held
    this.previous = c.trick
    this.held = c.jump
    if (tap && (!this.air || this.phase < 0.5)) this.buffered = true
    if (
      !this.air &&
      !this.windup &&
      (hop || tap || (s[7] - this.landing > 15 && kicker(course, s[0] / 1000, s[2] / 1000)))
    )
      this.windup = 4
    const jump = this.windup > 0 && --this.windup === 0
    this.load = this.windup ? (4 - this.windup) / 3 : 0
    return (
      SKILLS |
      Number(c.tuck) |
      (Number(c.brake) << 1) |
      (jump ? 4 : 0) |
      (c.trick || (this.move && this.air >= 0.15 && this.air < 0.25) ? TRICK : 0)
    )
  }

  // Observe the 20 Hz tape after advance(). No writes to motion or wallet.
  observe(s: number[], turn: number, bits: number) {
    const tick = s[7],
      speed = s[2] / 1000
    const throttle = Number(!!(bits & 1)),
      brake = Number(!!(bits & 2))
    this.tuck += (throttle - this.tuck) * 0.36
    this.brake += (brake - this.brake) * 0.46
    this.manual +=
      ((this.world === 'Trail' && throttle && !brake && speed > 14 && !s[4] ? 0.52 : 0) - this.manual) * 0.28
    this.landed = undefined
    if (s[8]) {
      this.state = 'crash'
      return
    }
    if (s[4]) {
      if (!this.air) {
        this.launch = tick - 1
        this.windup = this.load = 0
        this.move = undefined
      }
      this.air = (tick - this.launch) / 20
      // Positive root of h + n*v/20 - 1150*n*(n+1)/40 = 0 in mm.
      const b = s[5] - 575
      this.until = tick + (b + Math.sqrt(b * b + 46000 * s[4])) / 1150
      if (!this.move && (this.buffered || bits & TRICK) && this.until - tick >= 6) {
        this.move = moves[this.world][this.serial++ % 3]
        this.trickAt = tick - 1
      }
      this.buffered = false
      const from = this.move ? this.trickAt : this.launch
      this.phase = clamp((tick - from) / (this.until - from), 0, 1)
      this.state = this.air <= 0.1 ? 'pop' : (this.move ?? 'air')
    } else {
      const touchdown = this.air > 0
      if (touchdown) {
        this.landing = tick
        this.rough = Math.abs(turn) > 0.65 || !!(bits & TRICK)
        if (this.move) {
          const points = this.rough ? 0 : Math.round(100 * this.air) + (this.move === 'Backflip' ? 60 : 30)
          this.landed = { name: this.move, points }
          this.style += points
        }
      }
      const age = tick - this.landing
      this.impact = 0.155 * Math.exp(-age * 0.34)
      this.wobble = this.rough ? Math.sin(age * 1.35) * Math.exp(-age * 0.19) : 0
      this.air = 0
      this.phase = touchdown ? 1 : 0
      if (!touchdown) this.move = undefined
      this.state = this.windup
        ? 'crouch'
        : age < 8
          ? this.rough
            ? 'wobble'
            : 'land'
          : brake
            ? 'brake'
            : Math.abs(turn) > 0.12
              ? 'carve'
              : throttle
                ? this.world === 'Moto'
                  ? 'throttle'
                  : this.world === 'Trail' && speed > 14
                    ? 'manual'
                    : 'tuck'
                : 'ride'
    }
  }
}

// Copy only visual properties. A render, highlight or pause cannot change s.
export function applyAction(r: import('./logic.ts').Run, a: Action) {
  r.air = a.air
  r.load = a.load
  r.phase = a.phase
  r.wobble = a.wobble
  r.impact = a.impact
  r.move = a.move
  r.throttle = a.tuck
  r.brake = a.brake
  r.wheelie = a.manual
}
