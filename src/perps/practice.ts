import archive from './practice.json' with { type: 'json' }
import type { Market, Position, Receipt, Tape } from './wallet'

// These are the actual 5 s SOL marks from qa/v15/finish/SOL.json. Keep their
// original UTC timestamps, reveal one bar at a time, and never present as live.
export function recorded(seconds = 0): Tape {
  const five = archive.slice(0, 6 + Math.floor(seconds / 5)),
    minute: Tape['minute'] = []
  for (const bar of five) {
    const t = Math.floor(bar.t / 60000) * 60000,
      prev = minute.at(-1)
    if (!prev || prev.t !== t) minute.push({ ...bar, t })
    else {
      prev.c = bar.c
      prev.h = Math.max(prev.h, bar.h)
      prev.l = Math.min(prev.l, bar.l)
    }
  }
  return { five, minute, source: 'Recorded SOL · Phoenix' }
}
export const historical: Market = {
  symbol: 'SOL',
  venue: 'Phoenix',
  decimals: 3,
  mark: recorded().five.at(-1)!.c,
  change: 0,
  spark: [],
  fee: 0,
  exitFee: 0,
  max: 50,
}

// A separate play-money ledger. No signing capability, simulated signatures,
// fabricated balances on the venue, or network requests for order submission.
export class Practice {
  log: Receipt[] = []
  net = 0
  private size = 0
  private entry = 0
  private margin: number
  private leverage: number
  private market: Market
  constructor(m: Market, margin: number, leverage: number) {
    this.market = m
    this.margin = margin
    this.leverage = leverage
  }
  state(mark: number): Position {
    const lots = Math.round(this.size * 10 ** this.market.decimals)
    const equity = this.margin + this.net,
      unrealized = this.size * (mark - this.entry)
    return {
      lots,
      collateral: Math.round(equity * 1e6),
      mark,
      unrealized,
      entry: lots ? this.entry : undefined,
      margin: Math.abs(this.size * this.entry) / this.leverage,
      notional: Math.abs(this.size * mark),
      liquidation: lots ? this.entry - equity / this.size : undefined,
      liquidatable: !!lots && equity + unrealized <= 0,
    }
  }
  trade(side: number, price: number, time: number) {
    if (!side && !this.size) return
    const before = this.size,
      scale = 10 ** this.market.decimals,
      add = side === Math.sign(before)
    const cap = Math.max(0, this.margin + this.net) * this.leverage
    const target = (side * Math.floor((scale * (add ? cap : cap / 2)) / price)) / scale
    if (add && Math.abs(target) <= Math.abs(before)) throw Error('Already at the practice exposure cap')
    if (!target && side) throw Error('Practice margin is below one lot')
    const delta = target - before
    if (!delta) return
    if (!add) this.net += before * (price - this.entry)
    this.entry = add ? (before * this.entry + delta * price) / target : price
    this.size = target
    const fee = Math.abs(delta * price) * (side ? this.market.fee : this.market.exitFee)
    this.net -= fee
    const row: Receipt = {
      op: side ? 'order' : 'close',
      time,
      slot: 0,
      ms: 0,
      sig: '',
      fee: 0,
      cu: 0,
      fill: { side: delta > 0 ? 'BUY' : 'SHORT', size: Math.abs(delta), price, fee },
    }
    this.log.push(row)
    return row
  }
}
