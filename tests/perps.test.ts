import test from 'node:test'
import assert from 'node:assert/strict'
import { sizeOrder, decodeFill } from '../tools/perps/orders.mjs'
import { group } from '../tools/perps/feed.mjs'

const market = { leverageTiers: [{ maxLeverage: 10 }], baseLotsDecimals: 2 }
const order = (lane: number | string, lots: number, lev = 4) =>
  sizeOrder(lane, { lots, collateral: 10000000 }, market, 50, 10, lev)
test('middle holds and directional gates open, add and flip in whole lots', () => {
  assert.equal(order(0, 31), 0)
  assert.equal(order(1, 0), 40)
  assert.equal(order(1, 40), 40)
  assert.equal(order(-1, 40), -80)
  assert.equal(order(1, -30), 70)
  assert.equal(order(-1, -75), -5)
  assert.throws(() => order(1, 80), /limit/)
})
test('closing sizes from the venue position even when the exposure cap is lower', () => {
  assert.equal(order('close', -200), 200)
  assert.equal(order('close', 57), -57)
  assert.equal(order('close', 0), -0)
  assert.throws(() => order(1, 0, 11), /leverage/)
  assert.throws(() => order(1, 0, 0), /leverage/)
})
test('mark bars preserve intra-bucket extremes and skip gaps', () => {
  const sample = (t: number, c: number) => ({ t, o: c, h: c, l: c, c })
  assert.deepEqual(group([sample(100, 40), sample(2300, 50), sample(4800, 39), sample(15433, 45)], 5), [
    { t: 0, o: 40, h: 50, l: 39, c: 39 },
    sample(15000, 45),
  ])
  assert.throws(() => group([sample(2, NaN)], 5))
})
test('a signature or a quote alone cannot become a fill', () => {
  assert.throws(() => decodeFill({}, 1, 2), /succeed/)
  assert.throws(
    () => decodeFill({ meta: { err: 'rejected' }, transaction: { message: {} } }, 1, 2),
    /succeed/,
  )
})
test('maximum leverage reserves fees and IOC price movement on adds and flips', () => {
  const sol = { leverageTiers: [{ maxLeverage: 25 }], baseLotsDecimals: 2, takerFee: 0.00035 }
  const pos = { lots: 216, collateral: 9956430, unrealized: -0.0216 }
  for (const lane of [1, -1]) {
    const trade = sizeOrder(lane, pos, sol, 57.63, 10, 25)
    const final = pos.lots + trade
    assert.equal(Math.sign(final), lane)
    const initial = (Math.abs(final) * 0.5763) / 25
    const costs = Math.abs(trade) * 0.5763 * (0.01 + 1.01 * sol.takerFee)
    assert(initial + costs <= pos.collateral / 1e6 + pos.unrealized)
  }
  assert.equal(sizeOrder('close', pos, sol, 57.63, 10, 25), -216)
})
