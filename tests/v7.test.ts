import test from 'node:test'
import assert from 'node:assert/strict'
import { featured } from '../server/drop.ts'
import { Session } from '../src/replay.ts'
test('Tremor requires an observed 15-second window, rearms on a fresh crossing and yields to a full candle', () => {
  const s = new Session(featured(20000, false, 1), 'Avalanche'),
    g = s.run.gates
  for (let i = 0; i < 300; i++) s.step(0, 0, null)
  assert.equal(g.tremorStart, -20)
  s.step(0, 0, null)
  assert(Math.abs(g.tremorStart - 15) < 0.001)
  assert.equal(g.signal.seconds, 15)
  assert.equal(g.signal.move, s.tape[15][1].spot / s.tape[0][1].spot - 1)
  assert(!g.event)
  while (s.frames.length <= 340) s.step(0, 0, null)
  assert.equal(g.event, -1)
  assert.equal(g.signal.seconds, 12)
  assert.equal(g.tremorStart, -20)
  assert(Math.abs(g.signal.move) >= 0.004)
})
test('sparse or stale quotes never invent a Tremor', () => {
  const r = new Session(featured(20000), 'Trail').run,
    g = r.gates
  for (const seconds of [0, 12, 17, 60]) g.sampleMove(r, 0.003, 0.001, seconds)
  g.sampleMove(r, 0.002499, 0.001, 15)
  assert.equal(g.tremorStart, -20)
  g.sampleMove(r, -0.0025, 0.001, 15)
  assert.equal(g.tremorStart, 0)
  r.time = 12
  g.sampleMove(r, -0.0026, 0.001, 15)
  assert.equal(g.tremorStart, 0)
  g.sampleMove(r, 0, 0.001, 15)
  g.sampleMove(r, 0.0025, 0.001, 15)
  assert.equal(g.tremorStart, 12)
})
import { blind, reveal } from '../server/drop.ts'
import { scoreLines } from '../src/score.ts'
import { gateTone } from '../src/gates.ts'
import { ghostAt, split } from '../src/rival.ts'
import { ride } from '../tools/v6-ride.mjs'
import { verify } from '../server/verify.ts'
import { NodeIO } from '@gltf-transform/core'
import { readFileSync } from 'node:fs'

test('blind track removes calendar and ticker while preserving minute phases and the authoritative price tape', () => {
  for (const day of [20805, 20806, 20807]) {
    const source = featured(day),
      ranked = blind(day)
    assert.equal(ranked.id, 'blind-' + day)
    assert.equal(ranked.coin, '?')
    assert.equal(reveal(day).label, source.label)
    assert.doesNotMatch(JSON.stringify(ranked), /SOL|2025-10-10|Cascade|First Light|Rebound/)
    assert(ranked.bars.every((k) => k.t < 2 * 86400000))
    for (const [i, [, q]] of ranked.tape!.entries()) {
      const a = source.tape![i][1]
      assert.deepEqual([q.spot, q.mark, q.median, q.t % 60000], [a.spot, a.mark, a.median, a.t % 60000])
      for (const k of [q.bar, q.forming, q.micro]) if (k) assert(k.t < 2 * 86400000)
    }
    const fresh = ride('Avalanche', false, ranked).upload
    const s = verify(blind(day), fresh)
    assert.equal(s.result().score, scoreLines(s.run.wallet.trades).total)
    assert.equal(s.result().score, ride('Avalanche', false, source).upload.result.score)
  }
})
test('ledger reconciles partial positions, fractional Flow rounding, losses and a refund without converting fees to points', () => {
  const r = new Session(featured(20000), 'Moto').run,
    a = r.wallet
  a.median = 0.00072
  a.open('Long', 100, 0, 0)
  a.flow = 1.45
  r.award(337)
  a.close(100.0341, 62, 62, false, 0.333)
  a.close(100.01, 65, 65)
  const both = scoreLines(a.trades)
  assert.equal(both.total, a.score)
  assert.equal(
    both.market,
    a.trades.reduce((n, t) => n + t.basePoints!, 0),
  )
  assert(both.flow > 0)
  a.open('Short', 100, 70, 70)
  a.close(99, 71, 71, false, 1, 'Refund')
  assert.equal(scoreLines(a.trades).total, both.total)
  a.open('Long', 100, 72, 72)
  r.award(21)
  a.close(99, 75, 75, true)
  const lines = scoreLines(a.trades)
  assert.equal(lines.total, a.score)
  assert.equal(lines.deductions, -400)
  assert.match(lines.cause, /Crash/)
  assert.match(lines.cause, /refunded/)
  assert.equal(scoreLines(a.trades, 301).total, 301)
})
test('distance splits change sign on a recorded overtake, use first arrival and stop at the finish', () => {
  const { upload } = ride('Avalanche', false, featured(20806, true, 0))
  const g = { ...upload, id: 'test', ...upload.result },
    f = g.frames[41]
  assert(split(g, f[4] / 1000, 2)! < 0)
  assert(split(g, f[4] / 1000, 2.25)! > 0)
  assert.equal(split(g, g.frames.at(-1)[4] / 1000 + 1, 100), undefined)
  assert(Math.abs(ghostAt(g, 2.125)[4] - (f[4] + g.frames[42][4]) / 2) < 1e-5)
  const paused = { ...g, frames: [...g.frames.slice(0, 42), f, f] }
  assert(Math.abs(split(paused, f[4] / 1000, 2.1)!) < 1e-6)
})
test('verified crash station matches the recorded tumble on every world', () => {
  for (const mode of ['Avalanche', 'Trail', 'Moto'] as const) {
    const track = featured(20806, true, 1)
    const { upload } = ride(mode, true, track)
    const s = verify(track, upload)
    assert(s.firstCrash)
    const point = upload.frames[Math.round(s.firstCrash.time * 20) - 1]
    assert.equal(Math.round(s.firstCrash.d * 1000), point[4])
    assert.equal(Math.round(s.firstCrash.x * 1000) + 0, point[5])
    assert.equal(scoreLines(upload.result.trades).deductions, -400)
  }
})
test('all management lamps stay outside the red and green directional palette', () => {
  const names = ['EXTEND', 'PROTECT', 'BANK FLOW', 'RISK FLOW', 'CASH OUT', 'EARN SHARD', 'ADD', 'SHORTCUT']
  for (const name of names) assert(![gateTone('SHORT'), gateTone('LONG')].includes(gateTone(name)))
  assert.deepEqual(
    names.slice(0, 6).map(gateTone),
    [0x18e4ff, 0xe7edf3, 0xc389ff, 0xb182ff, 0xffbc23, 0x458fff],
  )
})
test('eight sculpted rocks and four buried slabs retain UVs, fractured surfaces and the normal atlas', async () => {
  const root = (await new NodeIO().read('public/models/fractures.glb')).getRoot()
  for (const [kind, count] of [
    ['Rock', 8],
    ['Slab', 4],
  ] as const) {
    for (let i = 0; i < count; i++) {
      const part = root
        .listNodes()
        .find((n) => n.getName() === kind + i)!
        .getMesh()!
        .listPrimitives()[0]
      for (const key of ['POSITION', 'NORMAL', 'TEXCOORD_0', 'COLOR_0']) assert(part.getAttribute(key), key)
      assert(part.getAttribute('POSITION')!.getCount() > 200)
    }
  }
  const atlas = readFileSync('public/maps/fracture-nr.png')
  assert.equal(atlas.readUInt32BE(16), 2048)
})
test('v6 trade receipts still verify while altered prediction components fail replay', () => {
  const t = featured(20806, true, 0)
  const { upload } = ride('Avalanche', false, t)
  const archived = structuredClone(upload)
  delete archived.result.trades[0].basePoints
  const checked = verify(t, archived)
  assert.equal(checked.result().trades[0].basePoints, 400)
  upload.result.trades[0].basePoints++
  assert.throws(() => verify(t, upload), /Result mismatch in trades/)
  archived.result.trades[0].score++
  assert.throws(() => verify(t, archived), /Result mismatch in trades/)
})
