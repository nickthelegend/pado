import { Session } from '../src/replay.ts'
import { choices } from '../src/gates.ts'
import { featured } from '../server/drop.ts'
import { verify } from '../server/verify.ts'
import assert from 'node:assert/strict'
export function ride(
  mode,
  short = false,
  track = featured(Math.floor(Date.now() / 86400000), true, Number(short)),
) {
  const s = new Session(track, mode)
  const r = s.run,
    g = r.gates
  const events = []
  let last = 0
  while (!s.ended) {
    const p = r.wallet.pos,
      pair = g.current,
      distance = pair?.d - r.d
    const names = pair?.choices ?? choices(r, s.price)
    const wants = short
      ? 'SHORT'
      : !p
        ? 'LONG'
        : g.passes.length === 1
          ? 'PROTECT'
          : p.adds < 3
            ? 'ADD'
            : !p.riskLanded
              ? 'RISK FLOW'
              : 'CASH OUT'
    let aim = 0
    if (distance < Math.max(49, r.speed * 2.3) && names.includes(wants) && !r.wallet.trades.length)
      aim = names[0] === wants ? -3.55 : 3.55
    if (track.scoreVersion>=11 && pair && distance < Math.max(49,r.speed*2.4)) aim = short ? -3.55 : 3.55
    if (g.trial) aim = g.trial.target
    const h = r.course.hazards
      .slice(r.next)
      .find((h) => r.course.active(h) && h.r && h.d > r.d && h.d - r.d < Math.max(27, r.speed * 1.3))
    let jump = false
    if (h) {
      if (
        Math.abs(h.x - aim) < h.r + 0.74 &&
        h.d < pair?.d - 24 &&
        distance > 34 &&
        h.d - r.d > 1.2 &&
        !g.trial
      )
        aim = h.x > 0 ? -0.8 : 0.8
      if (
        Math.abs(h.x - r.x) < h.r + 1.55 &&
        h.d - r.d < r.speed * 0.42 &&
        h.high < 1.65 &&
        !r.air &&
        h.kind !== 'sand'
      )
        jump = true
    }
    const error = aim - r.x - r.vx * (r.air ? 0.285 : 0.16)
    const brake = short && g.event === -1 && r.time - g.eventStart > (track.scoreVersion>=11 ? 6 : 2.15) && !r.air
    const tick = (s.frames.length + 1) % 100
    const style = process.env.PADO_V12 || process.env.PADO_V11 || process.env.PADO_V10C
      ? 48 | (tick === 82 ? 4 : tick === 86 ? 8 : 0) | (tick >= 48 && tick <= 62 && !brake ? 1 : 0)
      : process.env.PADO_V10B
      ? 16 | (tick === 82 ? 4 : tick === 86 ? 8 : 0) | (tick >= 48 && tick <= 62 && !brake ? 1 : 0)
      : 0
    const bits = style | (jump ? 4 : 0) | (brake ? 2 : !r.air && r.gap < 28 ? 1 : 0)
    s.step(r.crash ? 0 : Math.round(Math.max(-1, Math.min(1, error * 1.1)) * 1000), bits, null)
    if (g.event !== last) {
      events.push([+r.time.toFixed(2), g.event])
      last = g.event
    }
    if (short && r.liquidated > 0 && r.time - r.liquidated > 2.1) break
  }
  const upload = { mode, track: track.id, frames: s.frames, result: s.result(), name: 'Pado QA' }
  verify(track, upload)
  return { upload, events }
}
if (process.argv[1]?.endsWith('v6-ride.mjs'))
  for (const m of ['Avalanche', 'Trail', 'Moto'])
    for (const short of [false, true]) {
      const {
        upload: { result: r },
        events,
      } = ride(m, short)
      console.log(
        m,
        events,
        r.gates.map((g) => [g.time.toFixed(1), g.kind, g.side]),
        r.trades.map((t) => [t.reason, t.held, t.marketPoints, t.ridePoints, t.net, t.riskLanded]),
        r.crashes,
      )
    }
