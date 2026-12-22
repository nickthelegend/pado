import test from 'node:test'
import assert from 'node:assert/strict'
import { Course } from '../src/course.ts'
import { bank, candleSection } from '../src/relief.ts'
import { featured } from '../server/drop.ts'

test('candle contours follow the signed grade and meet the road at both ends without a step', () => {
  const bars = featured(20100, true).bars
  for (const mode of ['Avalanche', 'Trail', 'Moto'] as const) {
    for (const grade of [-3, -2, -1, 0, 1, 2, 3]) {
      const c = new Course(bars, mode, 1, 0)
      c.stamp(48, grade)
      assert.equal(Math.sign(candleSection(c, 0, 72)), Math.sign(grade))
      assert.equal(Math.abs(candleSection(c, 5, 72)), 0)
      assert.equal(Math.sign(candleSection(c, 1, 72) - candleSection(c, -1, 72)), Math.sign(grade))
      for (const d of [48, 96, 144]) {
        assert.equal(Math.abs(candleSection(c, 0, d)), 0)
        assert(Math.abs(candleSection(c, 0, d - 0.01)) < 1e-6)
        assert(Math.abs(candleSection(c, 0, d + 0.01)) < 1e-6)
      }
      const ground = c.height(72, 1)
      const cross = bank(c, 1, 72)
      c.stamp(48, -grade)
      assert.equal(bank(c, 1, 72), cross)
      assert.equal(c.height(72, 1), ground)
      c.primeChart(bars)
      for (let d = 0; d <= 96; d += 12) assert.equal(Math.abs(candleSection(c, 1, d)), 0)
    }
  }
})
