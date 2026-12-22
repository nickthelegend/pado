import assert from 'node:assert/strict'
import test from 'node:test'
import { Account, volatility } from '../src/exchange.ts'
import { median60, formatR, riskVol, tradeR } from '../src/risk.ts'
import { depthURL, readDepth } from '../src/depth.ts'
import { gateOpen } from '../src/clearance.ts'
test('flat, tiny and invalid vol use 2 bp or the higher prior 24 hour median', () => {
  assert.equal(tradeR(1, 1000, 0, 0), 5)
  assert.equal(tradeR(1, 1000, 1e-12, 0.001), 1)
  assert.equal(riskVol(NaN, 0), 0.0002)
  assert.equal(riskVol(0.003, 0.002), 0.003)
  const bars = [99, 1, 3, 2, 88].map((n, i) => ({
    t: [-60000, 0, 120000, 180000, 86400000][i],
    o: 1,
    c: Math.exp(n),
    h: 1,
    l: 1,
  }))
  assert.equal(median60(bars, 86400000), 2)
})
test('gaps use actual log moves, display saturates without altering the ledger', () => {
  assert.equal(volatility([100, 150]), Math.log(1.5))
  assert.equal(formatR(tradeR(-430, 1000, 0, 0)), '−99.9')
  assert.equal(formatR(20000), '+99.9')
})
test('crash and gap through liquidation cost one R per leverage tier even with banked bonus', () => {
  for (const [leverage, tier] of [
    [5, 1],
    [10, 2],
    [20, 3],
    [50, 3],
  ])
    for (const crash of [false, true]) {
      const a = new Account()
      a.open('Long', 100, 0, 0, { side: 'Long', product: 'Isolated', leverage, stake: 1000 })
      a.pos!.banked = 123
      const t = crash ? a.close(120, 2, 2, true) : a.tick(1, 2, 2)
      assert.equal(t?.score, -tier)
      assert.equal(a.score, -tier)
    }
})
test('Binance spot snapshot, futures partial book, symbol units and failures', () => {
  assert.match(depthURL('PEPE', true), /:443\/ws\/pepeusdt@depth10@100ms$/)
  assert.notEqual(depthURL('BTC', true), depthURL('BTC', true, 1))
  assert.match(depthURL('PEPE', false), /1000pepeusdt/)
  const bids = [['50', '2']],
    asks = [['51', '1']]
  assert.deepEqual(readDepth(JSON.stringify({ lastUpdateId: 42, bids, asks })), {
    id: 42,
    bids: [[50, 2]],
    asks: [[51, 1]],
  })
  assert.deepEqual(readDepth(JSON.stringify({ data: { a: asks, b: bids, u: 9 } }), 1000).asks, [
    [0.051, 1000],
  ])
  assert.throws(() => readDepth('{"code":-1,"msg":"Bad stream"}'), /Bad stream/)
  assert.throws(() => readDepth('{}'), /Empty/)
})
test('camera clearance covers cockpit, chase and reverse even after crossing', () => {
  for (const z of [-130, -110, -100, -94, -93.25]) assert.equal(gateOpen(100, z), 0)
  assert.equal(gateOpen(100, -91.25), 0.5)
  assert.equal(gateOpen(100, -80), 1)
})
test('perf evidence rejects a nominal 4× CPU run with unchanged work time or different checksum', async () => {
  const { checkCalibration } = await import('../tools/calibrate.mjs')
  const sample = { native: { sum: 100 }, throttled: { sum: 100 }, ratio: 1 }
  assert.equal(checkCalibration(sample, 4), false)
  sample.ratio = 3.7
  assert.equal(checkCalibration(sample, 4), true)
  sample.throttled.sum = 0
  assert.equal(checkCalibration(sample, 4), false)
})
import { Course, Run, pnl } from '../src/logic.ts'
import { racePair, splitWidth, lane } from '../src/gates.ts'
test('physical lanes have 80m sight distance, commit at 25m, preserve bypass, and merge', () => {
  const bar = { o: 100, c: 101, h: 101, l: 100, t: 0 }
  const r = new Run(new Course([bar, bar], 'Trail', 23, 0))
  const g = r.gates,
    p = racePair(r.course, bar, 0, 16, 0)
  assert(p.d >= 86)
  g.sequence.push(p)
  assert.equal(lane(p, 0, false), undefined)
  assert.equal(lane(p, 0, true), 'Cash')
  assert.equal(lane(p, 5.8 * Math.sign(p.long), false), 'Long')
  r.d = p.d - 25
  r.x = -2
  g.constrain(r)
  r.d = p.d - 12
  r.x = 2
  g.constrain(r)
  assert(r.x < -1.4)
  assert.equal(splitWidth(-10), 0)
  r.d = p.d + 11
  r.x = 2
  g.constrain(r)
  assert.equal(r.x, 2)
})
test('Flow credits a distinct play bonus only on positive settled market moves, including reductions', () => {
  for (const exit of [99, 100, 101]) {
    const a = new Account()
    a.flow = 1.6
    a.open('Long', 100, 0, 0, { side: 'Long', product: 'Isolated', leverage: 10, stake: 1000 })
    const move = pnl(a.pos!, exit)
    const t = a.close(exit, 61, 61, false, 0.5)!
    assert.equal(t.move, move / 2)
    assert.ok(Math.abs(t.flowBonus - Math.max(0, move) * 0.3) < 1e-8)
    assert.ok(Math.abs(t.net - t.move - t.flowBonus + t.fee) < 1e-8)
    const loss = a.close(exit, 62, 62, true)!
    assert.equal(loss.flowBonus, 0)
  }
})

test('Blender supporter atlas has a consistent index buffer and animated poses', async () => {
  const { readFileSync } = await import('node:fs')
  const bytes = readFileSync('public/models/cheer.vat')
  const count = bytes.readUInt32LE(),
    poses = bytes.readUInt32LE(4),
    indices = bytes.readUInt32LE(8)
  assert.equal(poses, 24)
  for (let i = 0; i < indices; i++) assert(bytes.readUInt16LE(12 + 2 * i) < count)
  const offset = 12 + indices * 2 + count
  assert.equal(bytes.length, offset + count * 8 * poses)
  assert.notDeepEqual(
    bytes.subarray(offset, offset + count * 8),
    bytes.subarray(offset + count * 8, offset + count * 16),
  )
})
test('forming candle snapshots survive later trade updates without lookahead', async () => {
  const { MicroBuilder } = await import('../src/micro.ts')
  const b = new MicroBuilder()
  b.push({ a: 1, T: 5000, p: '90', q: '1' })
  const first = b.forming
  b.push({ a: 2, T: 5100, p: '99', q: '1' })
  assert.equal(first?.c, 90)
  assert.equal(b.forming?.c, 99)
  assert.equal(b.closed, undefined)
})

test('gate distances replay identically across sub-millimetre integration drift', () => {
  const k = { o: 10, h: 11, l: 9, c: 11, t: 0 }
  const c = new Course([k, k], 'Moto', 31, 0)
  const d = 40.58776328237192
  const gate = racePair(c, k, d, 19, 5)
  assert.deepEqual(gate, racePair(c, k, d + 1e-12, 19, 5))
  assert.equal(gate.d, Math.round(gate.d * 1000) / 1000)
})

import { Lesson } from '../src/lesson.ts'
import { Session, type Track } from '../src/replay.ts'
import { readFileSync } from 'node:fs'
test('new rider practice uses the full split and completes Long, Flip and Cash with different start phases', () => {
  const { track } = JSON.parse(readFileSync('qa/v5/avalanche-tape.json', 'utf8')) as { track: Track }
  const { gates, tape, limit, ...base } = track
  for (let offset = 0; offset < 100; offset += 10) {
    const s = new Session({ ...base, kind: 'live' }, 'Avalanche')
    const r = s.run,
      lesson = new Lesson(r)
    let tick = 0
    for (let i = 0; i < 900; i++) {
      const input = { turn: 0, up: false, down: false, jump: false }
      lesson.update(r, input, s)
      while (tape![tick + 1]?.[0] <= i + offset) tick++
      s.step(Math.round(input.turn * 1000), input.jump ? 4 : 0, null, tape![tick][1])
    }
    assert(r.gates.sequence.every((g) => g.split))
    assert.equal(r.gates.passes[0]?.side, 'Long')
    assert(
      r.gates.passes.some((p) => p.kind === 'Flip' && p.side === 'Short'),
      'flip at offset ' + offset,
    )
    assert(
      r.gates.passes.some((p) => p.kind === 'Cash-out'),
      'cash at offset ' + offset,
    )
    assert.equal(r.saves, 1)
  }
})

test('v5 sessions without a ticket use 1000 at 10× and preserve explicit recorded presets', () => {
  const { track } = JSON.parse(readFileSync('qa/v5/moto-tape.json', 'utf8')) as { track: Track }
  const s = new Session({ ...track, preset: undefined }, 'Moto')
  assert.deepEqual(s.run.gates.preset, { side: 'Long', product: 'Isolated', stake: 1000, leverage: 10 })
  const preset = { ...s.run.gates.preset, leverage: 3, stake: 200 }
  assert.deepEqual(new Session({ ...track, preset }, 'Moto').run.gates.preset, preset)
})
