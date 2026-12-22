import test from 'node:test'
import assert from 'node:assert/strict'
import { Session, modes } from '../src/replay.ts'
import { breakdown, typical, sigma60 } from '../src/score.ts'
import { choices, racePair } from '../src/gates.ts'
import { defaultOrder } from '../src/exchange.ts'
import { runDivision, standing } from '../src/season.ts'
import { featured } from '../server/drop.ts'
import { ride } from '../tools/v6-ride.mjs'
const track = featured(20000, false, 1)
const make = () => new Session(track, 'Avalanche').run
const bar = { t: 0, o: 100, h: 100, l: 100, c: 100 }
test('σ uses completed absolute minute changes only, never below 1.5 bp', () => {
  assert.equal(sigma60(NaN), 0.00015)
  assert.equal(typical([bar], 60000), 0.00015)
  assert.ok(
    Math.abs(
      typical(
        [
          { ...bar, t: -60000, c: 200 },
          { ...bar, c: 100.02 },
          { ...bar, t: 60000, c: 99.96 },
          { ...bar, t: 86400000, c: 200 },
        ],
        86400000,
      ) - 0.0003,
    ) < 1e-12,
  )
})
test('hold fixes entry σ, caps Flow on gains only, and caps ride points', () => {
  const r = make(),
    a = r.wallet
  a.median = 0.0002
  a.open('Long', 100, 0, 0)
  const p = a.pos!
  a.median = 1
  assert.equal(p.sigma, 0.0002)
  assert.equal(breakdown(p, 100.01, 1).marketPoints, 200)
  assert.equal(breakdown(p, 100.02, 1).marketPoints, 400)
  assert.equal(breakdown(p, 101, 14).marketPoints, 600)
  assert.equal(breakdown(p, 99, 14).marketPoints, -400)
  p.riskLanded = true
  assert.equal(breakdown(p, 101, 14).marketPoints, 700)
  r.award(99999)
  assert.equal(p.bonus, 600)
})
test('a crash keeps riding, charges the stake and opening fee, and scores −400 for market', () => {
  for (const leverage of [1, 5, 10, 50]) {
    const r = make(),
      a = r.wallet
    a.open('Short', 100, 0, 0, { ...defaultOrder('Short'), leverage })
    r.award(240)
    a.flow = 7
    r.fail('Rockfall', 90, 30)
    assert.equal(a.trades[0].score, -160)
    assert.equal(a.balance, 9000 - leverage * 0.5)
  }
})
test('ride, protected points and Flow cannot fund a wallet or change a partial fill', () => {
  for (const exit of [99, 100, 101])
    for (const leverage of [1, 10, 50]) {
      const r = make(),
        a = r.wallet
      a.open('Long', 100, 0, 0, { ...defaultOrder('Long'), leverage })
      a.tick(100, 2, 2, 0.0001)
      r.award(250)
      a.decision(20, false)
      r.award(500)
      a.flow = 4
      const first = a.close(exit, 61, 61, false, 0.5)!,
        second = a.close(exit, 62, 62)!
      assert.equal(first.flowBonus + second.flowBonus, 0)
      assert.equal(first.score + second.score, 600 + (exit === 101 ? 600 : exit === 99 ? -400 : 0))
      assert.ok(
        Math.abs(
          a.balance -
            10000 -
            (first.move + second.move - first.fee - second.fee - first.funding - second.funding),
        ) < 1e-8,
      )
    }
})
test('left Short, right Long on both bends, neutral remains free even after 60s', () => {
  for (const mode of modes) {
    const r = new Session(track, mode).run
    for (let d = 0; d < 2400; d += 17) assert(racePair(r.course, bar, d, 20, 0).long > 0)
    assert.deepEqual(choices(r, 100), ['SHORT', 'LONG'])
    r.wallet.open('Short', 100, 0, 0)
    assert.deepEqual(choices(r, 99), ['PROTECT', 'ADD'])
    r.wallet.pos!.adds = 3
    assert.deepEqual(choices(r, 99), ['BANK FLOW', 'RISK FLOW'])
    assert.deepEqual(choices(r, 101), ['EARN SHARD', 'SHORTCUT'])
    r.time = 60
    assert.deepEqual(choices(r, 101), ['EXTEND', 'CASH OUT'])
    r.gates.sequence.push(racePair(r.course, bar, 0, 20, 0))
    r.d = r.gates.current.d
    r.gates.update(r, 101, 60)
    assert(r.wallet.pos)
    assert.equal(r.gates.passes.length, 0)
  }
})
test('shard and risk require a clean landing on the chosen line, bank and extend preserve Flow', () => {
  const r = make(),
    g = r.gates,
    a = r.wallet
  a.open('Short', 100, 0, 0)
  const cross = (x: number, price = 99) => {
    r.x = x
    g.decide(r, racePair(r.course, bar, 0, 20, r.time), price, 0)
  }
  cross(3)
  assert.equal(a.pos!.side, 'Short')
  assert.equal(a.pos!.adds, 1)
  cross(-3, 101)
  g.landing(r, false)
  assert(!r.shard)
  cross(-3, 101)
  g.landing(r, true)
  assert(r.shard)
  cross(3, 101)
  assert.equal(r.boost, 11)
  a.pos!.adds = 3
  g.flow = 2
  cross(-3)
  g.flow = 0
  assert.equal(g.multiplier, 1.3)
  cross(3)
  g.landing(r, false)
  assert.equal(g.cap, 1.5)
  cross(3)
  g.landing(r, true)
  assert.equal(g.cap, 1.75)
  r.time = 61
  cross(-3)
  assert(a.pos)
  assert(g.floor >= 2)
})
test('exact 40 bp triggers a fixed, telegraphed plane, earlier ticks do not move it', () => {
  for (const sign of [1, -1]) {
    const r = make(),
      g = r.gates
    g.minute(r, { ...bar, c: 100 + sign * 0.399 })
    assert.equal(g.event, 0)
    g.minute(r, { ...bar, c: 100 + sign * 0.4 })
    assert.equal(g.event, sign)
    const plane = g.eventPlane
    assert(plane >= 2 * 42)
    r.d = 20
    r.time = 1
    g.minute(r, { ...bar, c: 100 + sign })
    assert.equal(g.eventPlane, plane)
    if (sign > 0) {
      r.d = plane
      r.time = 4
      g.update(r, 101, 1)
      assert(g.launched && r.boost)
    }
  }
  const r = make()
  r.gates.minute(r, { ...bar, h: 101 })
  assert(r.gates.wickPlane > 80)
})
test('no division until run five, no place or percentile below twenty', () => {
  assert.equal(runDivision(2000, 4), 'Placement')
  assert.equal(runDivision(1000, 5), 'Diamond')
  assert.deepEqual(standing(19, 0), { total: 19 })
  assert.equal(standing(20, 1).place, 2)
})
test('featured 90s tape closes every five seconds with no future second, practice ranks only riding', () => {
  const p = featured(20000, true, 1)
  assert.notEqual(p.id, track.id)
  assert.deepEqual(p.tape, track.tape)
  assert.equal(p.limit, 1800)
  for (const [i, q] of p.tape!) {
    assert.equal(i % 20, 0)
    assert(q.micro!.t + 4999 <= q.t)
    assert(q.median! >= 0.00015)
  }
  const s = new Session(p, 'Trail')
  s.step(0, 0, null)
  s.run.wallet.score = 100000
  assert.equal(s.result().score, s.run.practicePoints)
})
for (const m of modes)
  test(m + ' · real SOL gate sequence and unprotected disaster reverify', () => {
    const clean = ride(m, false, featured(20000, false, 0)).upload.result
    assert.deepEqual(
      clean.gates.map((g) => g.kind),
      ['Open', 'PROTECT', 'Add', 'Add', 'Add', 'RISK FLOW', 'Cash-out'],
    )
    assert(clean.trades[0].riskLanded && clean.trades[0].held >= 60)
    const loss = ride(m, true, track).upload.result
    assert.equal(loss.gates[0].side, 'Short')
    assert.equal(loss.trades[0].marketPoints, -400)
    assert.equal(loss.trades[0].net, -1005)
  })

import { storyboard } from '../src/storyboard.ts'
import { verify } from '../server/verify.ts'
test('the five story beats last 12 seconds and select actual source windows', () => {
  const c = storyboard(90, 17, 20.55, 67)
  assert.deepEqual(
    c.map((x) => [x.start, x.duration]),
    [
      [0, 2],
      [2, 3],
      [5, 3],
      [8, 2],
      [10, 2],
    ],
  )
  assert(c[1].from < 19 && c[1].from + 3 > 20.5)
  assert(c[2].from < 20.55 && c[2].from + 3 > 20.55)
  assert(c[3].from < 67 && c[3].from + 2 > 67)
  for (const x of storyboard(6, -1, 0, -1)) assert(x.from >= 0 && x.from + x.duration <= 6)
})
test('a partial current minute still leaves 1440 completed minutes behind entry', () => {
  const bars = Array.from({ length: 1441 }, (_, i) => ({
    ...bar,
    t: 60000 * i,
    c: i < 720 ? 100.02 : 100.04,
  }))
  assert(Math.abs(typical(bars, 86459999) - 0.0003) < 1e-12)
})
test('the same move earns the same points across leverage and side, and flips wait 60 s', () => {
  for (const side of ['Short', 'Long'] as const)
    for (const leverage of [1, 10, 50]) {
      const r = make(),
        a = r.wallet
      a.median = 0.0002
      const preset = { ...defaultOrder(side), leverage }
      a.open(side, 100, 0, 0, preset)
      r.award(320)
      const opposite = side === 'Short' ? 'Long' : 'Short'
      const mark = side === 'Short' ? 99.99 : 100.01
      assert.equal(a.gate(opposite, mark, 59.99, 1, preset), undefined)
      assert.equal(a.gate(opposite, mark, 60, 2, preset), 'Flip')
      assert.equal(a.trades[0].score, 520)
      assert(Math.abs(a.trades[0].net - (a.trades[0].move - a.trades[0].fee)) < 1e-9)
    }
})
test('recorded drops require gates even if a client submits an order in its log', () => {
  const s = new Session(track, 'Moto')
  s.step(0, 0, defaultOrder('Long'))
  const upload = { track: track.id, mode: 'Moto' as const, frames: s.frames, result: s.result(), name: 'QA' }
  assert.throws(() => verify(track, upload), /Invalid input/)
})
test('a protected insurance save retains only locked points, without a wallet payout', () => {
  const r = make(),
    a = r.wallet
  a.open('Long', 100, 0, 0)
  r.award(75)
  r.x = -3.5
  r.gates.decide(r, racePair(r.course, bar, 0, 20, 0), 100, 0)
  r.award(100)
  r.shard = true
  r.fail('Rock', 100, 1)
  assert.equal(a.balance, 8997.5)
  assert.equal(a.pos!.banked, 75)
  assert.equal(a.pos!.bonus, 0)
  assert.equal(r.saves, 1)
})

test('the three Blender gates retain distinct supports, lights, cloth and deep LED enclosures', async () => {
  const { NodeIO } = await import('@gltf-transform/core')
  const nodes = (await new NodeIO().read('public/models/gantries.glb')).getRoot().listNodes()
  const role = (name: string) =>
    nodes
      .find((n) => n.getName() === name)!
      .getMesh()!
      .listPrimitives()[0]
      .getAttribute('POSITION')!
  for (const [world, support] of [
    ['Avalanche', 'Rubber'],
    ['Trail', 'Wood'],
    ['Moto', 'Steel'],
  ]) {
    assert(role(world + '_' + support).getCount() > 300)
    assert(role(world + '_Lamp').getCount() >= 48)
    assert(role(world + 'Board_Lamp').getCount() >= 48)
    const box = role(world + 'Board_Dark')
    const dimensions = box.getMax([]).map((x, i) => x - box.getMin([])[i])
    assert(dimensions.every((v) => v > 0.5) && Math.max(...dimensions) > 6)
  }
  for (const mode of ['Avalanche', 'Trail']) assert(role(mode + '_Accent').getCount() >= 384)
})
test('the gate freezes its action at 25 m, even when the next tick changes the sign', () => {
  const r = make(),
    a = r.wallet,
    g = r.gates
  a.open('Long', 100, 0, 0)
  r.award(70)
  g.sequence.push(racePair(r.course, bar, 0, 20, 0))
  r.d = g.current.d - 25
  r.x = -3.55
  g.mark = 101
  g.constrain(r)
  assert.deepEqual(g.current.choices, ['PROTECT', 'ADD'])
  r.d = g.current.d
  g.update(r, 99, 1)
  assert.equal(g.passes[0].kind, 'PROTECT')
  assert.equal(a.pos!.banked, 70)
  assert(!r.shard && !g.trial)
})
test('the wick boost needs the narrow line and misses near the rail wipe out', () => {
  for (const [x, boost, crash] of [
    [0, 0, 0],
    [4.8, 9, 0],
    [3.9, 0, 1],
  ]) {
    const r = make(),
      g = r.gates
    g.minute(r, { ...bar, h: 101 })
    r.x = x
    r.d = g.wickPlane
    r.time = 4
    g.update(r, 100, 0)
    assert.equal(r.boost, boost)
    assert.equal(r.crashes, crash)
  }
})
test('published outcomes separate half-sigma, flat, negative and maximum-flow trades from money', () => {
  for (const [price, flow, ride, score, wallet] of [
    [100.01, 1, 300, 500, -9],
    [100.02, 1, 300, 700, -8],
    [100.02, 1.3, 536, 1056, -8],
    [100.2, 1.5, 400, 1000, 9.99],
    [100, 1.5, 600, 600, -10],
    [99.98, 1.5, 500, 100, -12],
  ]) {
    const r = make(),
      a = r.wallet
    a.median = 0.0002
    a.open('Long', 100, 0, 0, { ...defaultOrder('Long'), leverage: 10 })
    a.flow = flow
    r.award(ride)
    const trade = a.close(price, 61, 61000)!
    assert.equal(trade.score, score)
    assert.equal(+trade.net.toFixed(2), wallet)
  }
})
