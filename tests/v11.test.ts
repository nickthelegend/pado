import test from 'node:test'
import assert from 'node:assert/strict'
import { runScore, ridePoints, TROPHY_SCORE } from '../src/v11-score.ts'
import { grade, terrainSigma, tailwind, unpackTerrain } from '../src/terrain.ts'
import { marketStatus } from '../chain/readiness.ts'
import { Session } from '../src/replay.ts'
import { featured } from '../server/drop.ts'
import { verify } from '../server/verify.ts'
import { advance, initialMotion, packInput } from '../src/heat-motion.ts'

test('Ride survives an incorrect call and exceeds the maximum directional bonus', () => {
  assert.equal(ridePoints(1, 0, 0), 1)
  assert.equal(ridePoints(1200, 12, 220), 700)
  assert.equal(ridePoints(1500, 14, 9999), 700)
  assert.equal(runScore(700, 1, 100, 1, 1, 300, 1200).score, 700)
  assert.equal(runScore(100, 1, 100, 110, 1, 300, 1200).score, TROPHY_SCORE)
  assert.equal(runScore(700, 1, 100, 90, 2, 300, 1200).score, 1000)
})
test('Read scales with held time and the favourable move in sigma units', () => {
  for (const direction of [1, 2]) {
    const mark = 100000 + (direction === 1 ? 1 : -1) * 20
    const points = (time: number, sigma: number) =>
      runScore(461, 1, 100000, mark, direction, sigma, time).read
    assert.equal(points(0, 400), 0)
    assert.equal(points(600, 400), 75)
    assert.equal(points(1200, 400), 150)
    assert.equal(points(1200, 200), 300)
    assert.equal(points(2400, 200), 300)
    assert.equal(runScore(461, 1, 100000, mark, 3 - direction, 100, 1200).read, 0)
  }
})
test('Liquidations disable Read and only a crash halves Ride, rounding down', () => {
  const score = (status: number) => runScore(577, status, 100, 200, 1, 150, 1200)
  assert.deepEqual(score(2), { riding: 577, read: 0, score: 577 })
  assert.deepEqual(score(3), { riding: 288, read: 0, score: 288 })
  assert.equal(score(4).score, 0)
})
test('A confirmed candle changes pitch, bank and speed reproducibly in both directions', () => {
  assert.deepEqual(
    [grade(1e6, 1e6), grade(1e6, 1000001), grade(1e6, 999950), grade(1e6, 1000100)],
    [0, 1, -2, 3],
  )
  for (const band of [3, -3]) {
    const path = (side: number) => {
      const state = initialMotion()
      for (let i = 0; i < 18; i++) advance(state, 0, 1, 457, packInput(0, 17), 11, band, side)
      return state
    }
    const good = band > 0 ? 1 : 2
    assert.equal(tailwind(band, good), 3)
    assert.deepEqual(path(good), path(good))
    assert(path(good)[2] > path(3 - good)[2])
    assert.equal(Math.sign(path(good)[1]), Math.sign(band))
    const run = new Session({ ...featured(20100, true), scoreVersion: 11 }, 'Avalanche').run
    run.course.stamp(48, band)
    assert.equal(Math.sign(run.course.chartHeight(72)), Math.sign(band))
    assert.equal(Math.sign(run.course.camber(72)), Math.sign(band))
  }
  assert.deepEqual(unpackTerrain([1, 0, 0, 0, 0, 0]).grades, Array(12).fill(0))
  assert.equal(terrainSigma([]), 150)
})
test('Readiness needs all three signals and a running program', () => {
  for (const i of [0, 1, 2])
    for (let bits = 0; bits < 16; bits++) {
      const health = marketStatus(i, bits & 1 ? 1 << i : 0, !!(bits & 8), !!(bits & 2), !!(bits & 4))
      assert.equal(health.enabled, bits === 7)
      assert.equal(health.base, health.enabled)
      assert.equal(health.reason === null, health.enabled)
    }
  assert.match(marketStatus(2, 3, false, false, true).reason!, /Pyth API key/)
})
test('v11 replay recomputes the ride and rejects a forged finish', () => {
  const track = { ...featured(20100, true), scoreVersion: 11 as const }
  const s = new Session(track, 'Avalanche')
  while (!s.ended && s.frames.length < 100) s.step(0, 49, null)
  const upload = {
    mode: 'Avalanche' as const,
    track: track.id,
    frames: s.frames,
    result: s.result(),
    name: 'Test',
  }
  assert(upload.result.score > 0 && upload.result.score <= 1000)
  assert.equal(verify(track, upload).result().score, upload.result.score)
  upload.result.score++
  assert.throws(() => verify(track, upload), /mismatch in score/)
})
