import { clamp, type Run, type Input } from './logic.ts'
import type { Session } from './replay.ts'

// A disposable practice account. Gates still come from real closes. Shorten
// only this lesson's holds, then discard the entire account before the ride.
export class Lesson {
  steered = false
  jumped = false
  saved = false
  constructor(r: Run) {
    r.course.hazards.length = 0
    r.gates.training = true
  }
  prompt(r: Run) {
    const t = r.time
    const hint =
      t < 5
        ? this.steered
          ? 'Nice carve · return to centre'
          : 'Steer with ← → or drag'
        : t < 10
          ? this.jumped
            ? 'Jump complete · land level'
            : 'Jump with Space or tap Jump'
          : t < 19
            ? 'Carve right through green before the rocks'
            : t < 28
              ? r.wallet.v6
                ? 'Carve left and hold your line'
                : '▼ Take red to flip · training skips the wait'
              : t < 36
                ? r.wallet.v6
                  ? 'Ride through gold and land level'
                  : 'Centre on gold to cash out · normally 60s'
                : t < 40
                  ? '◆ Insurance ready · aim for the edge'
                  : 'Insurance saved you · 30 clean seconds earn another'
    return 'Practice  ' + Math.max(0, Math.ceil(45 - t)) + 's   ·   ' + hint
  }
  update(r: Run, input: Input, s: Session) {
    const t = r.time,
      p = r.wallet.pos
    if (input.turn) this.steered = true
    if (input.jump) this.jumped = true
    if (t < 10) {
      if (t > 8 && !this.jumped) input.jump = true
    }
    if (p && ((!r.wallet.v6 && t >= 19 && p.side === 'Long') || t >= 28)) p.start = t - 61
    if (t >= 36 && !this.saved) {
      r.shard = true
      if (t >= 39.5 || Math.abs(r.x) > 5.55) {
        r.fail('Practice edge', s.price, s.now)
        this.saved = true
      }
    }
    if (!input.turn) {
      const gate = r.gates.current
      let aim = 0
      if (t >= 10 && t < 28 && gate) aim = gate.long * (t < 19 ? 1 : -1)
      if (r.wallet.v6 && t >= 28 && t < 36 && gate && p) aim = gate.long
      if (t >= 37 && !this.saved) aim = 6
      input.turn = clamp((aim - r.x - r.vx * 0.16) * 0.8, -1, 1)
    }
  }
}
