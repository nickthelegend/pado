import test from 'node:test'
import assert from 'node:assert/strict'
import { Account, Course, remaining, pnl, Run } from '../src/logic.ts'
const candles = [100, 101, 99, 100].map((c, i, a) => ({ o: a[i - 1] ?? 100, h: c + 2, l: c - 2, c, t: i }))
test('time, downhill baseline, pump, dump and live extension', () => {
  const c = new Course(candles, 'Trail'),
    h = c.elevations
  assert.equal(c.length, 3000)
  assert.ok(h[0] > h[1] && h[1] > h[2] && h[2] > h[3])
  assert.ok(h[1] - h[2] < h[0] - h[1] && h[2] - h[3] > h[0] - h[1])
  c.append({ ...candles[0], t: 4 })
  c.append(candles[2])
  assert.equal(c.length, 3750)
  assert.equal(c.base(750), h[1])
})
test('one position, signed leverage and active time gate', () => {
  const a = new Account()
  a.open('Long', 100, 2, 0)
  assert.equal(a.balance, 8997.5)
  assert.equal(a.open('Short', 100, 3, 10), false)
  assert.equal(pnl(a.pos!, 101), 50)
  a.pos!.bonus = 15
  assert.equal(remaining(a.pos!, 52), 10)
  assert.equal(a.close(101, 61.99, 5), undefined)
  assert.equal(a.close(101, 62, 10)?.net, 59.975)
  assert.equal(a.balance, 10059.975)
  a.open('Short', 100, 63, 11)
  assert.equal(a.close(99, 123, 12)?.net, 45.025)
})
test('liquidation forfeits only stake even in profit, exactly once', () => {
  const r = new Run(new Course(candles, 'Moto'))
  r.wallet.open('Short', 100, 0, 0)
  r.fail('Rock', 97, 2000)
  r.fail('Rock', 96, 2010)
  assert.equal(r.wallet.trades.length, 1)
  assert.equal(r.wallet.trades[0].exit, 97)
  assert.equal(r.wallet.balance, 8997.5)
  assert.equal(r.wallet.pos, undefined)
})
test('each market window retains its scale and a descending base as bars arrive', () => {
  for (const n of [15, 60, 240, 1440]) {
    const tape = Array.from({ length: n + 1 }, (_, t) => ({ ...candles[t % 4], t }))
    const course = new Course(tape.slice(0, n), 'Avalanche')
    const old = course.height(543)
    course.append(tape[n])
    assert.equal(course.height(543), old)
    assert.ok(Math.abs(course.length - 3000 - 3000 / n) < 1e-8)
    for (let i = 1; i < course.elevations.length; i++)
      assert.ok(course.elevations[i] < course.elevations[i - 1])
  }
})
test('larger wicks lift the terrain and red candles cluster obstacles', () => {
  const k = { o: 100, h: 100, l: 100, c: 100, t: 0 },
    end = { ...k, t: 1 }
  const base = new Course([k, end], 'Trail'),
    wick = new Course([{ ...k, h: 104 }, end], 'Trail')
  assert.ok(wick.height(750) > base.height(750))
  const red = new Course([{ ...k, l: 97, c: 97 }, end], 'Trail')
  assert.ok(red.hazards.length > base.hazards.length)
})
test('a long is still at risk just before expiry, and can reopen after loss', () => {
  const account = new Account()
  account.open('Long', 400, 0, 1000)
  assert.equal(account.close(410, 59.999, 60999, true)?.net, -1002.5)
  assert.ok(account.open('Short', 410, 62, 63000))
  assert.equal(account.close(410, 122, 123000)?.net, -5)
  assert.equal(account.balance, 8992.5)
})
test('a 60s hold with fixed time steps unlocks close once and adds the earned bonus', () => {
  const r = new Run(new Course(candles, 'Trail'))
  r.course.hazards = []
  r.wallet.open('Long', 100, 0, 0)
  const neutral = { turn: 0, up: false, down: false, jump: false }
  for (let i = 0; i < 7199; i++) r.update(1 / 120, neutral, 101, (i * 1000) / 120)
  assert.equal(r.wallet.trades.length, 0)
  r.update(1 / 120, neutral, 101, 60000)
  assert.ok(r.wallet.pos)
  const trade = r.wallet.close(101, r.time, 60000)!
  assert.equal(trade.lost, false)
  assert.equal(trade.move, 50)
  assert.ok(trade.bonus > 0)
  assert.ok(Math.abs(r.wallet.balance - 10044.975 - trade.bonus) < 1e-8)
  assert.equal(r.wallet.pos, undefined)
})
test('the avalanche catches a rider who brakes and then resets the pursuit', () => {
  const r = new Run(new Course(candles, 'Avalanche'))
  r.course.hazards = []
  const input = { turn: 0, up: false, down: true, jump: false }
  r.wallet.open('Short', 100, 0, 0)
  for (let i = 0; i < 1200 && !r.crash; i++) r.update(1 / 120, input, 99, (i * 1000) / 120)
  assert.match(r.message, /Avalanche/)
  assert.equal(r.wallet.balance, 8997.5)
  for (let i = 0; i < 270; i++) r.update(1 / 120, input, 99, 11000)
  assert.ok(!r.crash && r.gap > 20)
})
test('the live edge refunds an incomplete hold without a bonus or a second payout', () => {
  const a = new Account()
  a.open('Long', 102, 40, 40000)
  a.pos!.bonus = 9
  assert.equal(a.refundAtFinish(104, 49, 49000)?.net, 0)
  assert.equal(a.balance, 10000)
  assert.equal(a.trades[0].voided, true)
  assert.equal(a.close(108, 105, 105000), undefined)
})
