import test from 'node:test'
import assert from 'node:assert/strict'
import { positionLevels } from '../src/perps/position-levels.ts'

const trade = (size: number, price: number) => ({
  side: size > 0 ? 'BUY' : 'SHORT',
  price,
  size: Math.abs(size),
  fee: 0,
})

test('additions reweight the basis and a partial exit leaves it unchanged', () => {
  assert.deepEqual(positionLevels([trade(-2, 60), trade(-1, 57), trade(2, 56)]), [
    { action: 'SHORT', quantity: -2, entry: 60 },
    { action: 'ADD', quantity: -3, entry: 59 },
    { action: 'REDUCE', quantity: -1, entry: 59 },
  ])
})

test('a reversal sets a new basis at the fill and only the residual changes sides', () => {
  assert.deepEqual(positionLevels([trade(1, 57.74), trade(-3, 57.73), trade(3, 57.74), trade(-1, 58)]), [
    { action: 'LONG', quantity: 1, entry: 57.74 },
    { action: 'SHORT', quantity: -2, entry: 57.73 },
    { action: 'LONG', quantity: 1, entry: 57.74 },
    { action: 'EXIT', quantity: 0, entry: 0 },
  ])
})

test('decimal sizes can flatten without a phantom short or long', () => {
  const rows = positionLevels([trade(0.1, 1), trade(0.2, 2), trade(-0.3, 3), trade(-0.1, 4)])
  assert.deepEqual(rows.slice(2), [
    { action: 'EXIT', quantity: 0, entry: 0 },
    { action: 'SHORT', quantity: -0.1, entry: 4 },
  ])
})
