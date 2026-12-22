import test from 'node:test'
import assert from 'node:assert/strict'
import { heatFrameTarget } from '../src/heat-motion.ts'

test('a delayed grade cannot replay a held turn across the entire backlog', () => {
  let tick = 360
  const inputs: number[] = []
  for (let frame = 0; frame < 60; frame++) {
    const elapsed = 19.15 + frame / 60
    const end = heatFrameTarget(tick, elapsed, 60)
    assert(end >= tick && end - tick <= 2)
    while (tick < end) inputs.push(++tick)
  }
  assert.equal(tick, 402)
  assert.deepEqual(inputs, Array.from({ length: 42 }, (_, i) => i + 361))
  assert.equal(heatFrameTarget(1199, 62, 60), 1200)
  assert.equal(heatFrameTarget(1299, 66, 65), 1300)
})
