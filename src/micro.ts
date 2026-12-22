import type { Candle } from './course.ts'

export type AggTrade = { a: number; T: number; p: string; q: string }
export const bucket = (t: number) => Math.floor(t / 5000) * 5000

// Binance aggregate IDs are monotonically increasing per symbol. Discard the
// first partial bucket on subscription and after gaps. Never fill an empty bar.
export class MicroBuilder {
  private id = -1
  private bar?: Candle
  private partial = true
  time = 0
  closed?: Candle
  get forming() {
    return this.bar ? { ...this.bar } : undefined
  }
  push(trade: AggTrade) {
    const { a, T } = trade,
      price = +trade.p,
      volume = +trade.q
    if (
      !Number.isSafeInteger(a) ||
      a <= this.id ||
      !Number.isSafeInteger(T) ||
      T < this.time ||
      !(price > 0 && volume > 0 && Number.isFinite(price + volume))
    )
      return
    const t = bucket(T),
      b = this.bar,
      gap = a !== this.id + 1
    this.id = a
    this.time = T
    if (!b || b.t !== t || gap) {
      const result = !gap && !this.partial ? b : undefined
      this.partial = gap || !b
      this.bar = { t, o: price, h: price, l: price, c: price, v: volume }
      if (result) this.closed = result
      return result
    }
    b.h = Math.max(b.h, price)
    b.l = Math.min(b.l, price)
    b.c = price
    b.v! += volume
  }
}
