import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Practice, historical, recorded } from '../src/perps/practice.ts'
test('play money adds, flips, charges fees and closes without any signature', () => {
  const book = new Practice({ ...historical, fee: 0.001, exitFee: 0.001 }, 10, 4)
  book.trade(1, 10, 0)
  assert.equal(book.state(11).unrealized, 2)
  book.trade(1, 10, 1)
  assert.throws(() => book.trade(1, 10, 2), /cap/)
  book.trade(-1, 11, 3)
  assert.ok(book.state(12).lots < 0)
  assert.ok(book.state(100).liquidatable)
  book.trade(0, 10, 4)
  assert.equal(book.state(10).lots, 0)
  assert.ok(book.net > 4 && book.log.every((r) => !r.sig && r.fill!.fee > 0))
})
test('archive only reveals closed observations as the practice clock crosses bars', () => {
  assert.equal(recorded(4.99).five.length, 6)
  assert.equal(recorded(5).five.length, 7)
  assert.equal(recorded(60).five.length, 18)
})
test('quitting or restarting a flat practice ride needs no close', () => {
  const book = new Practice(historical, 10, 5)
  assert.equal(book.trade(0, 50, 50), undefined)
  assert.deepEqual(book.log, [])
})
