import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Course } from '../src/course.ts'
import { modes } from '../src/replay.ts'
const bars = Array.from({ length: 1440 }, (_, t) => ({ t, o: 100, c: t % 2 ? 130 : 60, h: 140, l: 30 }))
for (const mode of modes)
  for (const line of [0, 1]) {
    test(mode + ' ' + line + ' has C2 joins, bounded grade changes and no chart dependence', () => {
      const c = new Course(bars, mode, 1, line),
        other = new Course(bars.slice(0, 15), mode, 100, line)
      assert.ok(c.length >= 2500 && c.length <= 4000)
      const route = c.route!,
        design = route.design
      for (const fn of [
        (d: number) => c.height(d),
        (d: number) => c.center(d),
        (d: number) => route.bank.at(d),
      ]) {
        const h = 0.005,
          curvature = (d: number) => (fn(d - h) - 2 * fn(d) + fn(d + h)) / (h * h)
        for (const d of [
          ...design.stations.map((k) => k[0]),
          ...design.jumps.flatMap((d) => [d - 19, d + 19]),
          ...design.drops.flatMap((d) => [d - 12, d + 12]),
        ]) {
          assert.ok(Math.abs(curvature(d + h) - curvature(d - h)) < 0.0006, 'curvature jump at ' + d)
        }
      }
      for (let d = 0; d < c.length; d += 0.5) {
        assert.equal(c.height(d), other.height(d))
        assert.ok(Math.abs(c.slope(d + 1) - c.slope(d)) < 0.073, 'grade at ' + d)
      }
      assert.deepEqual(c.hazards, other.hazards)
    })
  }
test('Chart Run filters alternating extremes for every history size', () => {
  for (const n of [15, 60, 240, 1440]) {
    const c = new Course(bars.slice(0, n), 'Moto')
    for (let d = 1; d < 2999; d++) assert.ok(Math.abs(c.slope(d + 1) - c.slope(d)) <= 0.012001)
  }
})
