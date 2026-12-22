import { breakdown, sigma60, scorePosition } from './score.ts'
import { tradeR } from './risk.ts'
export type Side = 'Long' | 'Short'
export type Product = 'Spot' | 'Isolated' | 'Cross'
export type Order = {
  side: Side
  product: Product
  leverage: number
  stake: number
  quantity?: number
  tp?: number
  sl?: number
  reduce?: boolean
}
export type Position = Order & {
  entry: number
  qty: number
  start: number
  at: number
  bonus: number
  banked: number
  multiplier: number
  checkpoint: number
  fee: number
  funding: number
  adds: number
  sigma?: number
  riskLanded?: boolean
  stumble: boolean
}
export type Trade = Position & {
  exit: number
  end: number
  held: number
  net: number
  move: number
  lost: boolean
  reason: string
  voided?: boolean
  change?: number
  basePoints?: number
  marketPoints?: number
  ridePoints?: number
  flow?: number
  flowBonus: number
  score: number
}
export const remaining = (p: Position, t: number) => Math.max(0, 60 - (t - p.start))
export const sign = (side: Side) => (side === 'Long' ? 1 : -1)
export const pnl = (p: Position, price: number) => (price - p.entry) * p.qty * sign(p.side)
export const fee = (product: Product, notional: number) => notional * (product === 'Spot' ? 0.001 : 0.0005)
export const fundingCost = (side: Side, notional: number, rate: number) => sign(side) * notional * rate
// Solve collateral + signedQty * (mark - entry) = maintenance * qty * mark.
export function liquidation(p: Position, available: number) {
  if (p.product === 'Spot') return 0
  const s = sign(p.side)
  const collateral = p.stake - p.funding + (p.product === 'Cross' ? available : 0)
  return Math.max(0, (s * p.entry - collateral / p.qty) / (s - 0.005))
}
export const skill = (net: number, stake: number, vol: number) =>
  vol > 0 && stake > 0 ? net / (stake * vol) : 0
export function volatility(prices: number[]) {
  let variance = 0
  for (let i = 1; i < prices.length; i++) variance += Math.log(prices[i] / prices[i - 1]) ** 2
  return Math.sqrt(variance)
}
export function preview(order: Order, price: number, balance: number) {
  const { stake, product, leverage } = order
  const notional = stake * leverage
  const p: Position = {
    ...order,
    entry: price,
    at: 0,
    start: 0,
    qty: notional / price,
    fee: fee(product, notional),
    funding: 0,
    bonus: 0,
    banked: 0,
    multiplier: 1,
    checkpoint: 0,
    adds: 0,
    stumble: product === 'Spot',
  }
  return { p, liq: liquidation(p, balance - stake - p.fee), notional }
}
export const defaultOrder = (side: Side): Order => ({ side, product: 'Isolated', leverage: 5, stake: 1000 })
export const playBonus = (move: number, flow: number) => Math.max(0, move) * Math.max(0, flow - 1)
export class Account {
  // Rules 3–5 remain readable for saved replays. All new courses specify 6.
  v6 = false
  v11 = false
  v12 = false
  v13 = false
  v14 = false
  sigma?: number
  moveSum = 0
  samples = 0
  projectedNet(mark: number) {
    const p = this.pos
    const prior = this.trades.reduce((sum, t) => sum + t.net, 0)
    return prior + (p ? pnl(p,mark) - p.fee - fee(p.product,p.qty*mark) - p.funding : 0)
  }
  rideEarned = 0
  onChain = false
  flow = 1
  balance = 10000
  trades: Trade[] = []
  orders: { side: string; price: number; qty: number; at: number }[] = []
  pos?: Position
  legacy = false
  median = 0
  vol = 0
  score = 0
  open(side: Side, price: number, t: number, at: number, order: Order = defaultOrder(side)) {
    // Coin-denominated spot orders keep the requested quantity across a tick change.
    if (order.quantity !== undefined) {
      if (order.product !== 'Spot' || !Number.isFinite(order.quantity) || order.quantity <= 0) return false
      order = { ...order, stake: order.quantity * price }
      delete order.quantity
    }
    const { stake, product, leverage, tp, sl } = order
    const old = this.pos
    if (
      !(price > 0 && Number.isFinite(price) && Number.isFinite(stake) && stake > 0) ||
      !['Long', 'Short'].includes(side) ||
      !['Spot', 'Isolated', 'Cross'].includes(product) ||
      !Number.isInteger(leverage) ||
      leverage < 1 ||
      leverage > 50 ||
      (product === 'Spot' && leverage !== 1)
    )
      return false
    if (order.reduce || (product === 'Spot' && side === 'Short')) {
      if (!old || product !== old.product || side === old.side) return false
      const fraction = (stake * leverage) / (price * old.qty)
      return fraction <= 1 + 1e-8 && !!this.close(price, t, at, false, Math.min(1, fraction), 'Reduce')
    }
    if (stake < 1) return false
    if (old && (product !== 'Spot' || old.product !== 'Spot')) return false
    if (
      (tp !== undefined && !(Number.isFinite(tp) && tp > 0 && (tp - price) * sign(side) > 0)) ||
      (sl !== undefined && !(Number.isFinite(sl) && sl > 0 && (sl - price) * sign(side) < 0))
    )
      return false
    const { p } = preview({ ...order, side }, price, this.balance)
    if (stake + p.fee > this.balance + 1e-8) return false
    this.balance = Math.max(0, this.balance - stake - p.fee)
    this.orders.push({ side: product === 'Spot' ? 'Buy' : side, price, qty: p.qty, at })
    if (old) {
      old.stake += stake
      old.qty += p.qty
      old.fee += p.fee
      old.entry = old.stake / old.qty
      old.start = t
      old.checkpoint = 0
      old.multiplier = 1
    } else {
      this.pos = { ...p, start: t, at }
      if (this.v6) this.pos.sigma = sigma60(this.median)
    }
    return true
  }
  // Gate adds are one pyramid. The first fill starts the position clock,
  // unlike a separate discretionary spot purchase from the order ticket.
  gate(side: Side | 'Cash', price: number, t: number, at: number, preset: Order) {
    const p = this.pos
    if (side === 'Cash') return this.close(price, t, at, false, 1, 'Cash-out') ? 'Cash-out' : undefined
    const product = p?.product ?? preset.product,
      leverage = p?.leverage ?? preset.leverage
    const stake = product === 'Spot' && preset.quantity !== undefined ? preset.quantity * price : preset.stake
    const order = { product, stake, leverage, side }
    if (!Number.isFinite(stake) || stake < 1 || !Number.isFinite(price) || price <= 0) return
    if (!p) return this.open(side, price, t, at, order) ? 'Open' : undefined
    if (side !== p.side) {
      if (!this.v14 && remaining(p, t) > 1e-7) return
      if (product === 'Spot') return this.close(price, t, at, false, 1, 'Sell') ? 'Cash-out' : undefined
      const proceeds =
        p.stake +
        pnl(p, price) -
        fee(product, p.qty * price) -
        p.funding +
        (this.v6 ? 0 : p.banked + p.bonus + (this.legacy ? 0 : playBonus(pnl(p, price), this.flow)))
      if (stake + fee(product, stake * leverage) > this.balance + proceeds + 1e-8) return
      if (!this.close(price, t, at, false, 1, 'Flip')) return
      return this.open(side, price, t, at, order) ? 'Flip' : undefined
    }
    if (this.v14) return 'Hold'
    if (p.adds >= 3) return
    const cost = fee(product, stake * leverage),
      qty = (stake * leverage) / price
    if (stake + cost > this.balance + 1e-8) return
    this.balance = Math.max(0, this.balance - stake - cost)
    p.entry = (p.entry * p.qty + price * qty) / (p.qty + qty)
    p.qty += qty
    p.stake += stake
    p.fee += cost
    p.adds++
    this.orders.push({ side: product === 'Spot' ? 'Buy' : side, price, qty, at })
    return 'Add'
  }
  decision(t: number, ride: boolean) {
    const p = this.pos
    if (!p || p.checkpoint >= 2 || t - p.start + 1e-7 < (p.checkpoint + 1) * 20) return false
    p.checkpoint++
    if (this.v6 && ride) return true
    if (ride) {
      const next = p.checkpoint === 1 ? 1.5 : 2
      p.bonus *= next / p.multiplier
      p.multiplier = next
    } else {
      p.banked += p.bonus
      p.bonus = 0
      p.multiplier = 1
    }
    return true
  }
  // Funding transfers only on a real funding boundary. No prorated carry.
  tick(price: number, t: number, now: number, rate?: number) {
    const p = this.pos
    if (!p) return
    if (p.product !== 'Spot') {
      if (rate !== undefined) p.funding += fundingCost(p.side, price * p.qty, rate)
      if ((price - liquidation(p, this.balance)) * sign(p.side) <= 0)
        return this.close(price, t, now, true, 1, 'Price')
    }
    if (p.tp && (price - p.tp) * sign(p.side) >= 0) return this.close(price, t, now, false, 1, 'Take profit')
    if (p.sl && (price - p.sl) * sign(p.side) <= 0) return this.close(price, t, now, false, 1, 'Stop loss')
  }
  refundAtFinish(price: number, t: number, now: number) {
    return this.close(price, t, now, false, 1, 'Refund')
  }
  close(
    price: number,
    t: number,
    now: number,
    lost = false,
    fraction = 1,
    reason = lost ? 'Crash' : 'Close',
  ) {
    const p = this.pos,
      voided = reason === 'Refund'
    if (
      !p ||
      !(price > 0) ||
      !(fraction > 0 && fraction <= 1) ||
      (!this.v14 && !this.onChain && !lost && !voided && remaining(p, t) > 1e-7)
    )
      return
    if (fraction > 0.99999999) fraction = 1
    const part = { ...p }
    for (const key of ['qty', 'stake', 'bonus', 'banked', 'fee', 'funding'] as const) {
      part[key] *= fraction
      p[key] -= part[key]
    }
    if (fraction === 1) this.pos = undefined
    const move = pnl(part, price)
    const flowBonus = this.v6 || lost || voided || this.legacy ? 0 : playBonus(move, this.flow)
    const exitFee = lost || voided ? 0 : fee(part.product, part.qty * price)
    const bonus = this.v6 ? 0 : (lost || voided ? 0 : part.bonus) + part.banked
    const risk = part.stake + (!this.v6 && reason === 'Price' && part.product === 'Cross' ? this.balance : 0)
    const net =
      flowBonus + bonus + (voided ? 0 : lost ? -risk - part.fee : move - part.fee - exitFee - part.funding)
    this.balance = Math.max(0, this.balance + part.stake + part.fee + net)
    const earned = this.v11
      ? scorePosition(
          this.rideEarned,
          part,
          price,
          Math.round((t - part.start) * 20),
          voided ? 0 : lost ? (reason === 'Price' ? 2 : 3) : 1,
          net + this.trades.reduce((sum, t) => sum + t.net, 0), this.v12, this.sigma, this.v13,
        )
      : this.v6
        ? breakdown(part, price, this.flow, lost, this.scoreWeight * fraction)
        : undefined
    if (earned && voided && !this.v11)
      earned.basePoints = earned.marketPoints = earned.ridePoints = earned.score = 0
    const score = earned
      ? earned.score
      : this.legacy
        ? skill(net, part.stake, this.vol) * fraction * this.scoreWeight
        : lost
          ? tradeR(net, part.stake, this.vol, this.median, part.leverage)
          : tradeR(net, part.stake, this.vol, this.median) * fraction * this.scoreWeight
    this.scoreWeight *= 1 - fraction
    if (!this.pos) this.scoreWeight = 1
    if (this.v11) this.score = score
    else this.score += score
    const trade: Trade = {
      ...part,
      ...earned,
      bonus,
      fee: part.fee + exitFee,
      exit: price,
      end: now,
      held: t - part.start,
      net,
      move,
      flowBonus,
      lost,
      reason,
      voided,
      score,
    }
    this.trades.push(trade)
    this.orders.push({
      side: part.product === 'Spot' && !lost && !voided ? 'Sell' : reason,
      price,
      qty: part.qty,
      at: now,
    })
    return trade
  }
  get scoreFraction() {
    return this.scoreWeight
  }
  private scoreWeight = 1
}
