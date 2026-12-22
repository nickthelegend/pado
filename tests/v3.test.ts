import test from 'node:test'
import assert from 'node:assert/strict'
import {
  Account,
  Run,
  Course,
  preview,
  liquidation,
  skill,
  volatility,
  fundingCost,
  pnl,
  type Order,
} from '../src/logic.ts'
import { Session, type Track } from '../src/replay.ts'
import { verify } from '../server/verify.ts'
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + ' != ' + b)
const track: Track = {
  id: 'test',
  kind: 'daily',
  coin: 'BTC',
  label: 'test',
  seed: 92,
  bars: Array.from({ length: 60 }, (_, i) => ({
    o: 100,
    c: i === 10 ? 90 : 100 + i * 0.01,
    h: 102,
    l: 90,
    t: i * 60000,
    v: i === 10 ? 100 : 5,
  })),
}
for (const side of ['Long', 'Short'] as const)
  for (const product of ['Cross', 'Isolated'] as const)
    for (const leverage of [1, 5, 20, 50]) {
      test([side, product, leverage + 'x'].join(' '), () => {
        const order: Order = { side, product, leverage, stake: 1000 }
        const { p, liq } = preview(order, 100, 10000)
        const s = side === 'Long' ? 1 : -1
        const a = new Account()
        assert.ok(a.open(side, 100, 0, 0, order))
        close(a.balance, 9000 - leverage * 0.5)
        close(p.qty, leverage * 10)
        close(p.fee, leverage * 0.5)
        close(pnl(p, 102), 20 * s * leverage)
        close(fundingCost(side, p.qty * 100, 0.0001), s * leverage * 0.1)
        if (liq > 0) close(p.stake + (product === 'Cross' ? a.balance : 0) + pnl(p, liq), 0.005 * p.qty * liq)
        else assert.ok(s === 1 && (leverage === 1 || product === 'Cross'))
        a.tick(100, 1, 1, 0.0001)
        const trade = a.close(102, 60, 60)!
        close(trade.net, leverage * (s * 20 - 1.01 - s * 0.1))
        close(a.balance, 10000 + trade.net)
        if (liq > 0) {
          const b = new Account()
          b.open(side, 100, 0, 0, order)
          assert.equal(b.tick(liq + s * 0.001, 20, 0), undefined)
          assert.equal(b.tick(liquidation(b.pos!, b.balance), 20, 1)?.reason, 'Price')
          assert.equal(b.pos, undefined)
        }
      })
    }
test('spot average, fees, no shorts or overselling, partial then full exit', () => {
  const a = new Account(),
    buy: Order = { product: 'Spot', side: 'Long', stake: 100, leverage: 1 }
  a.open('Long', 100, 0, 0, buy)
  a.open('Long', 50, 2, 0, buy)
  close(a.pos!.entry, 200 / 3)
  close(a.balance, 9799.8)
  assert.equal(a.close(90, 61, 0), undefined)
  assert.equal(a.open('Short', 90, 62, 0, { ...buy, stake: 271 }), false)
  a.close(90, 62, 0, false, 0.5)
  close(a.pos!.qty, 1.5)
  a.close(90, 63, 0)
  close(a.balance, 10069.53)
  assert.equal(a.open('Short', 90, 70, 0, buy), false)
})
test('checkpoints, bank survives crash, shard only saves once', () => {
  const r = new Run(new Course(track.bars, 'Trail'))
  r.course.hazards = []
  const a = r.wallet
  a.open('Long', 100, 0, 0)
  assert.equal(a.decision(19.999, true), false)
  for (let i = 0; i < 4801; i++) {
    r.update(1 / 120, { turn: 0, up: false, down: false, jump: false }, 100, i)
    if (i === 2400) assert.ok(a.decision(r.time, false))
  }
  assert.ok(a.decision(r.time, true))
  const saved = a.pos!.banked
  assert.ok(saved > 0 && r.shard && a.pos?.multiplier === 2)
  r.fail('pine', 100, 1)
  assert.ok(!r.shard && a.pos && a.pos.bonus === 0)
  r.invincible = 0
  r.fail('pine', 100, 2)
  close(a.balance, 8997.5 + saved)
})
test('realised log returns and zero-vol guard', () => {
  close(volatility([100, 101, 100]), Math.sqrt(2) * Math.log(1.01))
  close(skill(40, 1000, 0.02), 2)
  assert.equal(skill(10, 100, 0), 0)
})
test('volume cascade creates one traversable gap and seeded placement', () => {
  const a = new Course(track.bars, 'Moto', 9)
  const walls = a.hazards.filter((h) => h.kind === 'liq wall')
  assert.equal(walls.length, 2)
  assert.equal(walls[0].d, walls[1].d)
  close(walls[1].x - walls[1].r - walls[0].x - walls[0].r, 3.3)
  assert.deepEqual(a.hazards, new Course(track.bars, 'Moto', 9).hazards)
  assert.notDeepEqual(a.hazards, new Course(track.bars, 'Moto', 10).hazards)
})
test('bit-for-bit replay and server acceptance / rejection', () => {
  const drive = () => {
    const s = new Session(track, 'Avalanche')
    for (let i = 0; i < 1500; i++)
      s.step(
        i % 2 ? 100 : -100,
        i % 75 === 0 ? 4 : 0,
        i === 0 ? { product: 'Isolated', side: 'Long', stake: 100, leverage: 20 } : null,
      )
    return { frames: s.frames, result: s.result(), mode: s.run.course.mode, track: track.id, name: 'rider' }
  }
  const upload = drive()
  assert.equal(JSON.stringify(upload), JSON.stringify(drive()))
  verify(track, JSON.parse(JSON.stringify(upload)))
  upload.frames[101][4]++
  assert.throws(() => verify(track, upload), /Replay mismatch/)
  upload.frames[101][4]--
  upload.result.score++
  assert.throws(() => verify(track, upload), /Result mismatch/)
})

test('replay consumes every signed funding boundary and intervening price during a pause', () => {
  const live: Track = { ...track, kind: 'live' }
  const s = new Session(live, 'Trail')
  const open: Order = { stake: 1000, product: 'Isolated', leverage: 50, side: 'Long' }
  const first = { t: 1000, spot: 100, mark: 100, rate: 0.0001, funding: 2000 }
  const dip = { t: 2000, spot: 100, mark: 97 }
  const last = { t: 3000, spot: 100, mark: 101 }
  s.step(0, 0, open, first)
  s.observe(dip)
  s.step(0, 0, null, last)
  const result = s.result()
  assert.equal(result.trades[0].reason, 'Price')
  close(result.trades[0].funding, 4.85)
  const ticks = new Map([first, dip, last].map((q) => [q.t, q]))
  const upload = { track: live.id, mode: s.run.course.mode, name: 'Test', frames: s.frames, result }
  verify(live, upload, ticks)
  const replay = new Session({ ...live, tape: s.tape }, 'Trail')
  for (const [turn, bits, , action] of s.frames) replay.step(turn, bits, action)
  assert.deepEqual(replay.result(), result)
  ticks.delete(3000)
  assert.throws(() => verify(live, upload, ticks), /Missing market tick/)
})
test('TP, SL and reduce-only respect the hold and never reverse a position', () => {
  for (const side of ['Long', 'Short'] as const)
    for (const tp of [true, false]) {
      const a = new Account(),
        other = side === 'Long' ? 'Short' : 'Long',
        level = (side === 'Long') === tp ? 101 : 99
      const order: Order = { side, leverage: 5, stake: 1000, product: 'Isolated', [tp ? 'tp' : 'sl']: level }
      assert.ok(a.open(side, 100, 0, 0, order))
      assert.equal(a.tick(level, 59.99, 0), undefined)
      assert.equal(a.open(other, 100, 59.99, 0, { ...order, reduce: true }), false)
      assert.ok(a.open(other, 100, 60, 0, { ...order, reduce: true, stake: 500 }))
      close(a.pos!.stake, 500)
      assert.equal(a.tick(level, 60, 0)?.reason, tp ? 'Take profit' : 'Stop loss')
      assert.equal(a.open(other, 100, 61, 0, { ...order, reduce: true }), false)
    }
})
test('higher tiers only activate ahead, new quotes cannot rewrite a ridden tile', () => {
  const c = new Course(track.bars, 'Avalanche')
  c.commit(0, 20, 0, 0)
  const locked = c.height(63)
  c.commit(35, 21, 3, 1)
  close(c.height(63), locked)
  assert.ok(c.relief.size)
  for (const id of c.relief.keys()) assert.ok(id * 24 - 35 > 40)
  const high = new Course(track.bars, 'Avalanche')
  for (let d = 0; d < 3000; d += 10) {
    high.commit(d, 21, 3, 0)
    c.commit(d, 21, 0, 0)
  }
  assert.ok(high.hazards.filter((h) => high.active(h)).length > c.hazards.filter((h) => c.active(h)).length)
})
test('spot stumble is one hit and insurance cannot prevent a price liquidation', () => {
  const r = new Run(new Course(track.bars, 'Trail'))
  const a = r.wallet
  a.open('Long', 100, 0, 0, { side: 'Long', stake: 1000, product: 'Spot', leverage: 1 })
  r.fail('tree', 100, 1)
  assert.ok(a.pos && !a.pos.stumble)
  r.invincible = 0
  r.fail('tree', 100, 2)
  assert.equal(a.pos, undefined)
  a.open('Short', 100, 0, 0, { side: 'Short', stake: 1000, product: 'Isolated', leverage: 20 })
  r.shard = true
  r.risk(107, 2)
  assert.equal(a.trades.at(-1)?.reason, 'Price')
  assert.equal(r.shard, true)
})

test('real funding sign flips put a gate on the affected candle', () => {
  const bars = track.bars.map((k, i) => ({ ...k, flip: i === 4 }))
  const course = new Course(bars, 'Trail')
  const gate = course.hazards.find((h) => h.kind === 'funding flip')
  assert.equal(gate?.d, 4 * course.step)
})
test('market lift and pursuit work across all three modes', () => {
  for (const mode of ['Avalanche', 'Trail', 'Moto'] as const) {
    const ride = (side: 'Long' | 'Short', mark: number) => {
      const s = new Run(new Course(track.bars, mode))
      s.wallet.open(side, 100, 0, 0)
      s.gap = 6
      for (let i = 0; i < 40; i++)
        s.update(1 / 120, { turn: 0, up: false, down: false, jump: i === 0 }, mark, i)
      return s
    }
    const flat = ride('Short', 100),
      lift = ride('Long', 101),
      drop = ride('Short', 99)
    assert.ok(lift.force > 0 && drop.force < 0 && lift.charge > 0 && drop.charge > 0)
    assert.ok(drop.gap < flat.gap)
    assert.ok(lift.course.height(62) > flat.course.height(62))
    assert.ok(drop.course.height(62) < flat.course.height(62))
  }
})
test('black swan threshold is strict in both directions and daily changes at UTC midnight', async () => {
  const { blackSwan, dailyTime } = await import('../server/market.ts')
  for (const sign of [1, -1]) {
    assert.equal(blackSwan(100, 100 + sign * 1.5), false)
    assert.equal(blackSwan(100, 100 + sign * 1.501), true)
  }
  const start = Date.UTC(2026, 11, 19)
  assert.equal(dailyTime(start), dailyTime(start + 86399999))
  assert.notEqual(dailyTime(start), dailyTime(start + 86400000))
})

test('coin-sized spot sell still closes exactly the requested quantity when the tick changes', () => {
  const a = new Account()
  const buy: Order = { product: 'Spot', leverage: 1, stake: 100, quantity: 1, side: 'Long' }
  assert.ok(a.open('Long', 101, 0, 0, buy))
  close(a.pos!.qty, 1)
  close(a.pos!.stake, 101)
  assert.ok(a.open('Short', 93, 60, 1, { ...buy, side: 'Short' }))
  assert.equal(a.pos, undefined)
  close(a.balance, 9991.806)
})

test('millimetre samples survive JSON storage including a negative sub-millimetre offset', () => {
  const s = new Session(track, 'Trail')
  s.run.x = -0.0001
  const frame = s.step(-0, 0, null)
  assert.equal(frame[5], 0)
  assert.deepEqual(frame, JSON.parse(JSON.stringify(frame)))
})
