import type { Fill } from './wallet'

// One interval per confirmed execution. A reversal's quantity also covers
// the old position, so only the residual belongs to the new side.
export function positionLevels(fills: Fill[]) {
  let quantity = 0
  let entry = 0
  return fills.map(({ side, size, price }) => {
    const order = side === 'BUY' ? size : -size
    const next = quantity + order
    const flat = Math.abs(next) <= 1e-10
    const flip = next * quantity < 0
    const action = flat
      ? 'EXIT'
      : !quantity || flip
        ? next > 0
          ? 'LONG'
          : 'SHORT'
        : quantity * order > 0
          ? 'ADD'
          : 'REDUCE'
    if (flat) entry = 0
    else if (!quantity || flip) entry = price
    else if (quantity * order > 0) entry = (entry * quantity + price * order) / next
    quantity = flat ? 0 : next
    return { action, quantity, entry }
  })
}
