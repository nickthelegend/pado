import test from 'node:test'
import assert from 'node:assert/strict'
import { fresh } from '../tools/perps/stream.mjs'

test('Phoenix freshness requires the oracle and all three local source accounts', () => {
  const now = 1800000000000
  const tick = { time: now, observed: now - 20, received: [now - 30, now - 40, now - 50] }
  assert.equal(fresh(tick, now), true)
  assert.equal(fresh({ ...tick, observed: now - 15001 }, now), false)
  assert.equal(fresh({ ...tick, received: [now, now, now - 15001] }, now), false)
  assert.equal(fresh({ ...tick, time: now + 2001 }, now), false)
  assert.equal(fresh({ ...tick, received: [] }, now), false)
  assert.equal(fresh({ ...tick, observed: NaN }, now), false)
  assert.equal(fresh(undefined, now), false)
  assert.equal(fresh({ ...tick, observed: now - 15000 }, now), true)
})
