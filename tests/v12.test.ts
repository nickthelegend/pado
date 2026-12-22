import test from 'node:test'
import assert from 'node:assert/strict'
import { PublicKey } from '@solana/web3.js'
import { advance, initialMotion, packInput } from '../src/heat-motion.ts'
import { readCap, runScore } from '../src/v12-score.ts'
import { ridePoints, gateQuality } from '../src/run-score.ts'
import { compareRank, standings, tieReason, unpackRank, validExit } from '../src/ranking.ts'
import { grade, movePpm, ringSigma } from '../src/terrain.ts'
import { Session } from '../src/replay.ts'
import { featured } from '../server/drop.ts'
import { verify } from '../server/verify.ts'

test('Ride separates line, pace, contact and diminishing skills, with 70 for time', () => {
  assert.equal(ridePoints(1300, 0, 0), 70)
  assert.equal(ridePoints(600, 0, 0), 35)
  for (const world of [0, 1, 2]) {
    for (const side of [-1, 1]) {
      const pass = (x: number, v = 30000, scrape = false) => gateQuality(side * x, v, scrape, world)
      assert.deepEqual(pass(3550), { points: 17, scraped: false })
      assert(pass(3550, 14000).points < pass(3550).points)
      assert(pass(3100).points < pass(3550).points)
      assert.deepEqual(pass(3550, 30000, true), { points: 7, scraped: true })
      assert(pass(5500).scraped)
    }
  }
  const pts = (n: number) => ridePoints(1200, 204, n)
  assert(pts(100) - pts(0) > pts(570) - pts(470))
  assert.equal(pts(570), 700)
  assert.equal(pts(999), 700)
  assert(ridePoints(1300, 203, 600) < 700)
})
test('Read uses net after fees, uncapped candle moves, leverage, hold and direction', () => {
  assert.deepEqual([1, 10, 50].map(readCap), [120, 226, 300])
  for (let l = 2; l <= 50; l++) assert(readCap(l) > readCap(l - 1))
  assert.equal(grade(1e6, 1001000), grade(1e6, 1010000))
  assert.equal(ringSigma(movePpm(1e6, 1010000), 1), 34640)
  assert.equal(ringSigma(0, 0), 150)
  for (const side of [1, 2]) {
    const read = (delta: number, net = 1, lev = 50, hold = 1200, status = 1) =>
      runScore(543, status, 1e6, 1e6 + (side === 1 ? delta : -delta), side, 2000, hold, lev, net).read
    assert.equal(read(3000, -1), 0)
    assert.equal(read(3000, 0), 0)
    assert.equal(read(-1000), 0)
    assert.equal(read(3000, 1, 50, 1200, 2), 0)
    assert.equal(read(3000, 1, 50, 1200, 3), 0)
    assert.equal(read(3000, 1, 50, 600), 150)
    assert.equal(read(1500, 1, 10, 600), 56)
    assert.equal(read(2999), 299)
    assert.equal(read(3000), 300)
    assert.equal(read(5000, 1, 1, 1300), 120)
  }
})
test('mirroring candle sign and side preserves motion including lift in every world', () => {
  for (const world of [0, 1, 2])
    for (const bank of [-3, -2, -1, 1, 2, 3]) {
      const a = initialMotion(),
        b = initialMotion()
      for (let i = 0; i < 80; i++) {
        const input = packInput(i < 10 ? 0.2 : 0, i === 34 ? 21 : 17)
        advance(a, world, 2, 122, input, 12, bank, 1)
        advance(b, world, 2, 122, input, 12, -bank, 2)
        assert.deepEqual(a, b)
      }
    }
})
test('four tied riders rank by Ride, tick, faults, then raw Ride PDA bytes, in every join order', () => {
  const program = new PublicKey('H381eRdi3eDgzZMCaUfCwahswDPw8FZ1LG3rMpRz4ye6')
  const key = (owner: number) =>
    PublicKey.findProgramAddressSync(
      [Buffer.from('ride'), Buffer.alloc(32, 7), Buffer.alloc(32, owner)],
      program,
    )[0].toBytes()
  const rank = (ride = 452, tick = 1250, faults = 1) =>
    (ride + (tick << 10) + (faults << 21) + 50 * 2 ** 26) >>> 0
  assert.deepEqual(unpackRank(rank()), { riding: 452, finish: 1250, faults: 1, leverage: 50 })
  const rows = [1, 2, 3, 4].map((owner) => ({ owner, score: 523, rank: rank() }))
  const expected = rows.map((r) => r.owner).sort((a, b) => Buffer.compare(key(a), key(b)))
  function check(order: typeof rows, pending: typeof rows) {
    if (!pending.length)
      assert.deepEqual(
        standings(order, key).map((r) => r.owner),
        expected,
      )
    for (const row of pending)
      check(
        [...order, row],
        pending.filter((x) => x !== row),
      )
  }
  check([], rows)
  const list = standings(rows, key),
    low = list[0],
    high = list[3]
  assert.equal(tieReason(low, high), 'Lower Ride account key')
  for (const [word, reason] of [
    [rank(453, 1300, 5), 'Higher Ride'],
    [rank(452, 1249, 5), 'Earlier finish'],
    [rank(452, 1250, 0), 'Fewer crashes or scrapes'],
  ] as const) {
    const first = { ...high, rank: word }
    assert(compareRank(first, low) < 0)
    assert.equal(tieReason(first, low), reason)
    assert(compareRank(first, { ...low, score: 524 }) > 0)
  }
})
test('1×, 10× and 50× exit checks admit exactly the inclusive limit on either side', () => {
  for (const lev of [1, 10, 50])
    for (const side of [-1, 1]) {
      const entry = 1e6,
        liq =
          side < 0
            ? Math.floor((entry * (lev - 1) * 10000) / (lev * 9950))
            : Math.ceil((entry * (lev + 1) * 10000) / (lev * 10050))
      const limit = Math.min(10000, Math.floor(Math.abs(entry - liq) / 10))
      for (const sign of [-1, 1]) {
        assert(validExit(entry + sign * limit, entry, entry, liq))
        assert(!validExit(entry + sign * (limit + 1), entry, entry, liq))
      }
    }
})
test('v12 replay recomputes the ride and rejects a forged finish', () => {
  const track = { ...featured(20100, true), scoreVersion: 12 as const }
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
test('launch terrain covers the current and upcoming bars before gate one', () => {
  const track = { ...featured(20100, true), scoreVersion: 12 as const }
  for (const mode of ['Avalanche', 'Trail', 'Moto'] as const) {
    const course = new Session(track, mode).run.course
    for (const [i, bar] of track.bars.slice(-11).entries()) {
      const d = i < 8 ? 6 + 12 * i : 120 + 48 * (i - 8)
      const band = grade(Math.round(bar.o * 1e8), Math.round(bar.c * 1e8))
      assert.equal(course.bandAt(d), band)
      assert.equal(Math.sign(course.chartHeight(d)), Math.sign(band))
    }
  }
})
