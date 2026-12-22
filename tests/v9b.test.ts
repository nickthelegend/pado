import test from 'node:test'
import assert from 'node:assert/strict'
import { featured } from '../server/drop.ts'
import { Session } from '../src/replay.ts'
import { MarketMotion } from '../src/market-motion.ts'

test('ridge advances once per observed close, never from future Daily Drop samples', () => {
  const track = featured(20806, true, 0)
  const s = new Session(track, 'Trail')
  const motion = new MarketMotion()
  motion.observe(s)
  assert.deepEqual(motion.history, [])
  for (let i = 0; i <= 301; i++) {
    s.step(0, 0, null)
    motion.observe(s)
    motion.observe(s)
    const expected = track.tape![Math.floor(i / 20)][1]
    assert.deepEqual(motion.history.at(-1), expected.micro)
    assert.deepEqual(motion.forming, expected.forming)
    assert.equal(motion.closedAt, Math.floor(i / 100) * 5)
    assert(motion.history.every((bar) => bar.t + 4999 <= s.now))
    assert.equal(new Set(motion.history.map((k) => k.t)).size, motion.history.length)
  }
})

test('First Light produces a cold fall and warm recovery at both refresh rates without affecting replay', () => {
  const track = featured(20806, true, 0)
  const runs = [1, 3, 6].map((substeps) => {
    const s = new Session(track, 'Moto')
    const motion = new MarketMotion()
    const samples: number[] = []
    for (let i = 0; i < 320; i++) {
      s.step(0, 0, null)
      if (substeps > 1) {
        motion.observe(s)
        for (let j = 0; j < substeps; j++) motion.advance(0.05 / substeps)
        if (i === 123 || i === 299) samples.push(motion.momentum)
      }
    }
    return { result: s.result(), samples }
  })
  for (const run of runs.slice(1)) {
    assert(run.samples[0] < -0.55 && run.samples[1] > 0.55)
    assert.deepEqual(run.result, runs[0].result)
    run.samples.forEach((v, i) => assert(Math.abs(v - runs[1].samples[i]) < 1e-10))
  }
})

test('minute-only replays use completed historical bars and never fabricate five-second data', () => {
  const source = featured(20806, true, 0)
  const s = new Session({ ...source, tape: undefined, featured: undefined }, 'Avalanche')
  const motion = new MarketMotion()
  for (let i = 0; i <= 150; i++) {
    s.step(0, 0, null)
    motion.observe(s)
    assert.deepEqual(motion.history, source.bars.slice(0, 1 + Math.floor(i / 50)))
    assert.equal(s.microBars.length, 0)
    assert.equal(motion.forming, undefined)
  }
})
