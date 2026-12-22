import test from 'node:test'
import assert from 'node:assert/strict'
import { MicroBuilder } from '../src/micro.ts'
import { lane, placePair } from '../src/gates.ts'
import { Account, Course, Run, defaultOrder, pnl } from '../src/logic.ts'
import { Session, type Track } from '../src/replay.ts'
import { verify } from '../server/verify.ts'

const bar = { t: 0, o: 100, h: 101, l: 99, c: 101 }
const bars = [bar, { ...bar, t: 60000 }]
const make = () => new Run(new Course(bars, 'Avalanche', 23, 0))
test('aggTrade buckets by trade time, ignores duplicates, drops partial/gapped intervals, no invented empties', () => {
  const b = new MicroBuilder()
  const push = (a: number, T: number, p: string) => b.push({ a, T, p, q: '0.5' })
  push(10, 4585, '22')
  assert.equal(push(11, 5000, '24'), undefined)
  push(11, 5000, '2')
  push(12, 5001, '15')
  push(13, 9999, '19')
  assert.deepEqual(push(14, 10000, '23'), { t: 5000, o: 24, h: 24, l: 15, c: 19, v: 1.5 })
  push(16, 11000, '215')
  assert.equal(push(17, 15000, '23'), undefined)
  assert.equal(push(18, 30000, '23')?.t, 15000)
  assert.equal(push(19, 35000, '23')?.t, 30000)
})
test('gate geometry is clear, centre bypasses both, lock checks before touching cash', () => {
  const r = make()
  for (let d = 0; d < 3000; d += 12) {
    const p = placePair(r.course, bar, d, 20, 0)
    assert.ok(Math.abs(p.d - d - 60) <= 20)
    assert.equal(lane(p, 0, false), undefined)
    assert.equal(lane(p, p.long, true), 'Long')
    assert.equal(lane(p, -p.long, true), 'Short')
    assert.equal(lane(p, 0, true), 'Cash')
    assert.equal(lane(p, 5.6, false), undefined)
  }
})
test('gates weight entry, cap three adds, keep original hold, flip atomically and cash out', () => {
  const a = new Account(),
    order = defaultOrder('Short')
  assert.equal(a.gate('Long', 100, 1, 1, order), 'Open')
  for (let t = 2; t <= 4; t++) assert.equal(a.gate('Long', 125, t, t, order), 'Add')
  assert.equal(a.gate('Long', 120, 5, 5, order), undefined)
  assert.equal(a.pos!.qty, 170)
  assert.equal(a.pos!.entry, 20000 / 170)
  assert.equal(a.pos!.fee, 10)
  for (const side of ['Short', 'Cash'] as const) assert.equal(a.gate(side, 120, 60.999, 60, order), undefined)
  assert.equal(a.gate('Short', 120, 61, 61, { ...order, stake: 18000 }), undefined)
  assert.equal(a.gate('Short', 120, 61, 61, order), 'Flip')
  assert.equal(a.trades[0].reason, 'Flip')
  assert.equal(a.pos!.side, 'Short')
  assert.equal(a.gate('Cash', 110, 120, 120, order), undefined)
  assert.equal(a.gate('Cash', 110, 121, 121, order), 'Cash-out')
  assert.equal(a.pos, undefined)
  assert.equal(a.trades.length, 2)
})
test('spot gates cannot short or oversell', () => {
  const a = new Account(),
    order = { ...defaultOrder('Long'), product: 'Spot' as const, leverage: 1 }
  assert.equal(a.gate('Short', 100, 0, 0, order), undefined)
  assert.equal(a.gate('Long', 100, 1, 1, order), 'Open')
  assert.equal(a.gate('Short', 103, 55, 55, order), undefined)
  assert.equal(a.gate('Short', 103, 61, 61, order), 'Cash-out')
  assert.equal(a.pos, undefined)
})
test('Flow resolves only on the following candle and multiplies riding alone', () => {
  const r = make(),
    g = r.gates
  g.candle(r, bar)
  r.d = g.current.d
  r.x = g.current.long
  g.update(r, 100, 0)
  g.candle(r, bar)
  assert.equal(g.flow, 0)
  g.candle(r, { ...bar, t: 5000 })
  assert.equal(g.flow, 1)
  r.award(100)
  assert.ok(Math.abs(r.wallet.pos!.bonus - 115) < 1e-8)
  assert.equal(pnl(r.wallet.pos!, 101), 50)
  r.d = g.current.d
  r.x = -g.current.long
  g.update(r, 100, 1)
  assert.equal(g.passes.length, 1)
  g.forecast = -1
  g.candle(r, { ...bar, t: 10000 })
  assert.equal(g.flow, 0)
})
test('minute thresholds are strict, one activation per direction per minute', () => {
  const r = make(),
    g = r.gates
  g.minute(r, { ...bar, c: 99.7 })
  assert.equal(g.event, 0)
  g.minute(r, { ...bar, c: 99.69 })
  assert.equal(g.event, -1)
  r.time = 10
  g.update(r, 101, 10)
  g.minute(r, { ...bar, c: 98 })
  assert.equal(g.event, 0)
  g.minute(r, bar)
  assert.equal(g.event, 1)
  r.d = g.kicker
  g.update(r, 101, 10)
  assert.ok(r.air && r.boost)
})
test('verified frames reproduce gate times, decisions, Flow and prices in a duel', () => {
  const track: Track = { kind: 'live', id: 'l', line: 0, label: 'Test', bars, coin: 'BTC', seed: 12 }
  const s = new Session(track, 'Trail')
  const ticks = new Map()
  for (let i = 0; i < 440; i++) {
    const micro = { ...bar, t: Math.floor(i / 100) * 5000 }
    const q = { t: micro.t + 5001, spot: 100, mark: 101, micro }
    ticks.set(q.t, q)
    const r = s.run,
      p = r.gates.current
    const turn = Math.round(Math.max(-1, Math.min(1, (p?.long ?? 0) - r.x - r.vx * 0.16)) * 1000)
    s.step(turn, 0, null, q)
  }
  assert.ok(s.run.gates.passes.length >= 2)
  const actual = s.result(),
    upload = { track: track.id, frames: s.frames, mode: s.run.course.mode, name: 'Test', result: actual }
  const v = verify(track, upload, ticks)
  const duel = new Session({ ...track, tape: v.tape, gates: v.run.gates.sequence }, upload.mode)
  for (const [turn, bits, , action] of s.frames) duel.step(turn, bits, action)
  assert.deepEqual(duel.result(), actual)
  assert.deepEqual(duel.run.gates.sequence, s.run.gates.sequence)
  assert.deepEqual(duel.frames, s.frames)
})

for (const name of ['duel', 'trail', 'moto'])
  test(name + ' BTC tape reconstructs every price, gate choice and millimetre sample', async () => {
    const { readFileSync } = await import('node:fs')
    const { track, mode, ghost } = JSON.parse(
      readFileSync(new URL('../qa/v3b/' + name + '-tape.json', import.meta.url), 'utf8'),
    )
    const s = new Session(track, mode)
    for (const [turn, bits, , action] of ghost.frames) s.step(turn, bits, action)
    assert.deepEqual(s.frames, ghost.frames)
    assert.deepEqual(s.run.gates.sequence, track.gates)
    const closed = new Map(track.tape.filter(([, q]) => q.micro).map(([, q]) => [q.micro.t, q.micro]))
    for (const p of track.gates) {
      const bar = closed.get(p.t)
      assert.equal(Math.sign(bar.c - bar.o), p.direction)
      assert.equal(p.t % 5000, 0)
    }
    const result = s.result()
    assert.equal(result.score, ghost.score)
    assert.equal(result.endTick, track.tape.at(-1)[1].t)
    // Rebuild the same course as a live upload with no recorded gate positions.
    // Only the server-side quotes, seed and rider's input log are available.
    const { tape, gates, limit, ...live } = track
    live.kind = 'live'
    const upload = { track: live.id, mode, frames: ghost.frames, name: ghost.name, result }
    const ticks = new Map<number, import('../src/replay.ts').Quote>()
    for (const [, q] of tape) ticks.set(q.t, q)
    const accepted = verify(live, upload, ticks)
    assert.deepEqual(accepted.run.gates.sequence, gates)
    assert.deepEqual(accepted.run.gates.passes, result.gates)
    assert.equal(accepted.frames.length, limit)
    const edited = structuredClone(upload)
    edited.result.gates[0].price += 0.01
    assert.throws(() => verify(live, edited, ticks), /Result mismatch in gates/)
    assert.ok(result.gates.length >= 6)
    assert.equal(result.saves, 1)
    assert.deepEqual(
      result.trades.map((t) => t.reason),
      ['Cash-out', 'Flip', name === 'trail' ? 'Pine forest' : 'Cliff edge'],
    )
    assert.ok(result.trades.slice(0, 2).every((t) => t.held >= 60))
  })

test('a stale subscription close cannot stack with the first live pair or shift duel timing', () => {
  const track: Track = { kind: 'live', id: 'l', line: 0, label: 'Test', bars, coin: 'BTC', seed: 12 }
  const s = new Session(track, 'Trail')
  for (const t of [9800, 9900, 10001])
    s.step(0, 0, null, { t, spot: 100, mark: 101, micro: { ...bar, t: t < 10000 ? 0 : 5000 } })
  assert.deepEqual(
    s.run.gates.sequence.map((g) => g.t),
    [5000],
  )
  const duel = new Session({ ...track, tape: s.tape, gates: s.run.gates.sequence }, 'Trail')
  for (let i = 0; i < 3; i++) duel.step(0, 0, null)
  assert.deepEqual(duel.run.gates.sequence, s.run.gates.sequence)
  const fast = make(),
    g = fast.gates
  g.recorded = [{ ...s.run.gates.current, d: 5 }]
  fast.x = g.recorded[0].long
  fast.d = 10
  g.candle(fast, { ...bar, t: 5000 })
  g.update(fast, 100, 10001)
  assert.equal(fast.wallet.pos, undefined)
})

test('duel end replays final paused marks and cannot refund a quit before the finish', () => {
  const track: Track = { kind: 'live', id: 'l', line: 0, label: 'Test', bars, coin: 'BTC', seed: 12 }
  for (const price of [100, 95]) {
    const s = new Session(track, 'Moto')
    const order = { ...defaultOrder('Long'), leverage: 50 }
    s.step(0, 0, order, { t: 100, spot: 100, mark: 100 })
    s.observe({ t: 500, spot: price, mark: price })
    s.observe({ t: 600, spot: 100, mark: 100 })
    const duel = new Session({ ...track, kind: 'challenge', limit: 1, tape: s.tape }, 'Moto')
    duel.step(0, 0, order)
    const expected = s.result()
    assert.equal(expected.trades[0].reason, price === 95 ? 'Price' : 'Forfeit')
    assert.deepEqual(duel.result(), expected)
    assert.deepEqual(duel.result(), expected)
  }
})
