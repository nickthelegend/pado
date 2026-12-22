import { ridePoints as archivedRide } from './v11-score.ts'
import { grade, movePpm, ringSigma } from './terrain.ts'
import { ridePoints } from './run-score.ts'
import { scorePosition } from './score.ts'
import { RHYTHM, SKILLS, skillPoints, skillStep } from './skills.ts'
import type { Pair } from './gates.ts'
import { Course, Run, pnl, volatility, type Candle, type Mode, type Order } from './logic.ts'
export const coins = ['BTC', 'SOL', 'ETH', 'DOGE', 'PEPE']
export const modes: Mode[] = ['Avalanche', 'Trail', 'Moto']
export type Quote = {
  t: number
  spot: number
  mark: number
  rate?: number
  funding?: number
  bar?: Candle
  micro?: Candle
  forming?: Candle
  tradeTime?: number
  median?: number
}
export type Track = {
  rules?: 5 | 6
  scoreVersion?: 11 | 12 | 13 | 14
  closed?: Candle[]
  featured?: 'ranked' | 'practice' | 'duel'
  day?: number
  baselines?: number[]
  median?: number
  id: string
  coin: string
  seed: number
  bars: Candle[]
  label: string
  kind: 'live' | 'daily' | 'event' | 'challenge'
  line?: number
  arena?: { gateEntry?: boolean; run?: string; entry: number; balance: number; shard: boolean }
  preset?: Order
  gates?: Pair[]
  limit?: number
  tape?: [number, Quote][]
}
export type Action = Order | 'add' | 'bank' | 'ride' | number
// 20 Hz event log. Bits 0–2 are throttle, brake and jump. Bits 3–5 are trick, skills and seeded rhythm. Coordinates are millimetres.
// JSON represents −0 as 0. Canonicalise the sample before caching it locally.
const mm = (value: number) => Math.round(value * 1000) + 0
export type Frame = [
  turn: number,
  buttons: number,
  quote: number,
  action: Action | null,
  d: number,
  x: number,
  y: number,
  side: number,
]
export type Ghost = {
  look?: import('./catalog.ts').Look
  distance?: number
  stamp?: number
  x?: number
  signature?: string
  id: string
  name: string
  frames: Frame[]
  score: number
  survival: number
}
export type Result = ReturnType<Session['result']>
export type Upload = {
  kit?: string
  rider?: string
  attempt?: string
  preset?: Order
  track: string
  mode: Mode
  frames: Frame[]
  result: Result
  name: string
}
export function historic(track: Track, index: number): Quote {
  const k = track.bars[Math.min(Math.floor(index / 50), track.bars.length - 1)]
  return { t: k.t + 59999, spot: k.c, mark: k.c, bar: k, median: track.baselines?.[Math.floor(index / 50)] }
}
export class Session {
  run: Run
  track: Track
  frames: Frame[] = []
  tape: [number, Quote][] = []
  private tremorIndex = 0
  private priceStart = 0
  private priceWindow: number[] = []
  private latest?: Quote
  private source = 0
  equity: number[] = [0]
  microBars: Candle[] = []
  forming?: Candle
  price = 0
  now = 0
  best = 0
  highlight = 0
  firstCrash?: { d: number; x: number; time: number }
  finished = false
  private input = { turn: 0, up: false, down: false, jump: false }
  constructor(track: Track, mode: Mode, preset = track.preset) {
    this.track = track
    this.run = new Run(new Course(track.bars, mode, track.seed, track.line))
    // Unversioned saved challenge logs must still reproduce their original scores and frames.
    this.run.wallet.legacy = !track.rules && track.id.startsWith('drop-')
    this.run.gates.modern = this.run.wallet.v6 = track.rules === 6
    this.run.wallet.v11 = !!track.scoreVersion
    this.run.wallet.v14 = track.scoreVersion === 14 && !track.arena
    this.run.wallet.v13 = (track.scoreVersion ?? 0) >= 13
    this.run.wallet.v12 = this.run.wallet.v13 || track.scoreVersion === 12
    if (this.run.wallet.v12) this.run.course.primeChart(this.run.wallet.v14 && track.closed?.length ? track.closed : track.bars)
    if (this.run.wallet.v14 && track.closed) this.microBars = track.closed.slice(-12)
    this.run.wallet.median = track.median ?? 0
    if (preset) this.run.gates.preset = preset
    else if (track.rules) this.run.gates.preset.leverage = 10
    this.run.gates.ticketSide = track.arena?.gateEntry ? preset?.side : undefined
    this.run.wallet.onChain = !!track.arena?.run
    this.run.gates.recorded = track.arena && !track.arena.run ? [] : track.gates
    if (track.arena) {
      this.run.shard = track.arena.shard
      this.run.wallet.balance = track.arena.balance
    }
  }
  get ended() {
    const r = this.run
    return (
      (r.wallet.v14 && (this.frames.length >= 1200 || (!r.wallet.pos && r.wallet.trades.length > 0))) ||
      (r.wallet.v11 && (r.crashes > 0 || r.liquidated >= 0)) ||
      r.d >= r.course.length ||
      (!r.wallet.pos && r.wallet.balance < 1.001 && !r.crash) ||
      this.frames.length >= (this.track.limit ?? 12000)
    )
  }
  quote(live?: Quote) {
    const track = this.track
    if (track.tape) {
      return track.tape[Math.max(0, this.source - 1)][1]
    }
    if (!track.arena && track.kind !== 'live' && track.kind !== 'event')
      return historic(track, this.frames.length)
    if (!live) throw Error('Missing market tick')
    return live
  }
  // A feed tick can arrive while the ride clock is paused. Record every mark
  // at its frame boundary so a temporary liquidation cannot be skipped.
  observe(q: Quote) {
    // Arena positions track the Binance spot index, including on Daily terrain.
    // Keep the authored course fixed and the original funding boundaries.
    if (this.track.arena?.run) q = { ...q, mark: q.spot, rate: undefined, funding: undefined }
    else if (this.track.arena)
      q = { t: q.t, spot: q.spot, mark: q.spot, rate: q.rate, funding: q.funding, median: q.median }
    const r = this.run,
      a = r.wallet,
      c = r.course,
      i = this.frames.length,
      prev = this.latest
    if (this.finished || (prev && prev.t >= q.t)) return
    if (!prev || q.t !== prev.t) {
      this.tape.push([i, q])
      if (q.micro && this.microBars.at(-1)?.t !== q.micro.t) {
        if (a.v11) {
          r.grade = grade(Math.round(q.micro.o * 1e8), Math.round(q.micro.c * 1e8))
          if (a.v12) {
            a.moveSum += movePpm(Math.round(q.micro.o * 1e8), Math.round(q.micro.c * 1e8))
            a.sigma = ringSigma(a.moveSum, ++a.samples) / 1e6
          }
          c.stamp(r.d + 32, r.grade)
        }
        this.microBars.push(q.micro)
        if (this.microBars.length > 24) this.microBars.shift()
      }
      this.forming = q.forming
      if (q.bar && q.bar.t > c.candles.at(-1)!.t && (c.route || c.length - r.d > Math.max(55, r.speed * 4))) {
        c.append({ ...q.bar, flip: !!(prev?.rate && q.rate && prev.rate * q.rate < 0) })
      }
      if (c.route && q.bar && q.bar.t === c.candles.at(-1)!.t) c.candles[c.candles.length - 1] = q.bar
      while (
        this.priceStart + 1 < this.tape.length &&
        (a.legacy
          ? this.tape[this.priceStart + 1][0] <= i - 1200
          : this.tape[this.priceStart + 1][1].t <= q.t - 60000)
      )
        this.priceStart++
      const key = (a.pos?.product ?? r.gates.preset.product) === 'Spot' ? 'spot' : 'mark'
      // Reuse the window and keep one sample at or just before the boundary.
      const window = this.priceWindow
      window.length = this.tape.length - this.priceStart
      for (let j = 0; j < window.length; j++) window[j] = this.tape[this.priceStart + j][1][key]
      a.vol = volatility(window)
      if (q.median !== undefined) a.median = q.median
      const due = prev?.funding && prev.t < prev.funding && q.t >= prev.funding
      if (a.pos && !a.onChain) r.risk(q[key], q.t, due ? prev.rate : undefined)
      if (q.bar && q.median && (!this.track.arena || a.onChain)) {
        const target = q.t - 15000
        while (this.tremorIndex + 1 < this.tape.length && this.tape[this.tremorIndex + 1][1].t <= target)
          this.tremorIndex++
        let past = this.tape[this.tremorIndex][1]
        const next = this.tape[this.tremorIndex + 1]?.[1]
        if (next && Math.abs(next.t - target) < Math.abs(past.t - target)) past = next
        r.gates.sampleMove(r, q.spot / past.spot - 1, q.median, (q.t - past.t) / 1000)
      }
      this.latest = q
    }
    this.now = q.t
    this.price = (a.pos?.product ?? r.gates.preset.product) === 'Spot' ? q.spot : q.mark
  }
  step(turn: number, bits: number, action: Action | null, live?: Quote) {
    if (this.ended || this.finished) throw Error('Run ended')
    const r = this.run,
      a = r.wallet,
      i = this.frames.length
    const tape = this.track.tape
    if (tape) while (tape[this.source]?.[0] <= i) this.observe(tape[this.source++][1])
    const raw = this.quote(live)
    const q: Quote = a.onChain
      ? { ...raw, mark: raw.spot, rate: undefined, funding: undefined }
      : this.track.arena
        ? {
            t: raw.t,
            spot: raw.spot,
            mark: raw.spot,
            rate: raw.rate,
            funding: raw.funding,
            median: raw.median,
          }
        : raw
    this.observe(q)
    if (a.v14) {
      // Launch at t=0, then a pair every five seconds. Gate timing is
      // independent of the rider's speed and incoming quote cadence.
      if (i % 100 === 0) {
        const bar = this.microBars.at(-1)
        r.gates.sequence.push({
          t: bar?.t ?? q.t, d: r.d + 3 * r.speed, time: i / 20, long: 3.55,
          direction: bar ? Math.sign(bar.c - bar.o) : 0, split: true, choices: ['SHORT','BUY'],
        })
      }
    } else if (q.micro && r.course.route) {
      // A subscribe snapshot can carry a close from before the start. Retire
      // it so a new close on the next tick cannot stack two gates at launch.
      if (!i && !r.gates.recorded && q.t - q.micro.t > 6000) r.gates.last = q.micro.t
      else r.gates.candle(r, q.micro)
    }
    if (q.bar) r.gates.minute(r, q.bar, q.t)
    const product =
      a.pos?.product ?? (action && typeof action === 'object' ? action.product : r.gates.preset.product)
    this.price = product === 'Spot' ? q.spot : q.mark
    if (a.v6 && !a.pos) {
      r.gates.resetFlow()
      a.flow = 1
    }
    if (a.v11 && !i && this.track.featured && this.track.preset && !action)
      a.open(this.track.preset.side, this.price, 0, q.t, this.track.preset)
    if (a.v14 && action !== null && action !== 1 && (i !== 0 || typeof action !== 'object' || this.track.featured))
      throw Error('Use BUY or SHORT gates after the ticket')
    if (action === 'add') {
      if (!a.v11 || !a.pos || !a.gate(a.pos.side, this.price, r.time, q.t, r.gates.preset))
        r.note('Cannot add · check balance and limit')
      else r.gates.passes.push({ time: r.time, side: a.pos.side, kind: 'Add', price: this.price, d: r.d })
    } else if (action !== null && !(a.v14 && action === 1)) {
      const ok =
        action === 'bank' || action === 'ride'
          ? a.decision(r.time, action === 'ride')
          : typeof action === 'number'
            ? a.close(this.price, r.time, q.t, false, action)
            : !r.crash && a.open(action.side, this.track.arena?.entry || this.price, r.time, q.t, action)
      if (!ok) r.note('Order unavailable|Check size, direction and 60s hold')
      else if (action === 'bank' || action === 'ride')
        r.note(
          a.v6 ? 'Ride protected' : action === 'bank' ? 'Bonus banked' : 'Let it ride ×' + a.pos!.multiplier,
        )
      else if (
        typeof action === 'number' ||
        action.reduce ||
        (action.product === 'Spot' && action.side === 'Short')
      )
        r.note('Filled|' + a.trades.at(-1)!.net.toFixed(2) + ' pUSD')
    }
    const input = this.input
    input.turn = turn / 1000
    const wasAir = !!r.air,
      cleanBefore = r.clean,
      missesBefore = r.misses
    input.up = !!(bits & 1)
    input.down = !!(bits & 2)
    input.jump = !!(bits & 4)
    this.price = (a.pos?.product ?? r.gates.preset.product) === 'Spot' ? q.spot : q.mark
    for (let j = 0; j < 6; j++) {
      if (a.v11 && (r.crashes || r.liquidated >= 0)) break
      r.update(1 / 120, input, this.price, q.t)
      input.jump = false
    }
    // Match the ER ordering. A gate crossed on the cash-out tick
    // executes first. A crash or liquidation on that tick wins.
    if (a.v14 && action === 1 && a.pos) a.close(this.price,r.time,q.t,false,1)
    if (bits & SKILLS) {
      const before = r.skills
      r.skills = skillStep(
        before,
        i + 1,
        bits,
        turn,
        mm(r.x),
        mm(r.speed),
        wasAir,
        !!r.air,
        !!r.crash,
        r.clean > cleanBefore,
        bits & RHYTHM ? r.course.seed : undefined,
        !!(bits & RHYTHM) && r.misses > missesBefore,
        a.v13,
      )
      const earned = skillPoints(r.skills) - skillPoints(before)
      // Classic already awards six at each near miss. Only add the combo premium.
      const extra = earned - (bits & RHYTHM && r.misses > missesBefore ? 6 : 0)
      if (extra > 0) r.award(extra)
    }
    if (a.v11) {
      a.rideEarned = a.v12 ? ridePoints(i + 1, r.gates.quality, skillPoints(r.skills)) : archivedRide(
        i + 1,
        r.gates.passes.filter((g) => g.kind !== 'Add').length,
        r.practicePoints,
      )
      a.score = this.points().score
    }
    if (r.crash && !this.firstCrash) this.firstCrash = { d: r.d, x: r.x, time: r.time }
    const frame: Frame = [
      turn + 0,
      bits,
      q.t,
      action,
      mm(r.d),
      mm(r.x),
      mm(r.y),
      a.pos ? (a.pos.side === 'Long' ? 1 : -1) : 0,
    ]
    this.frames.push(frame)
    if (i % 10 === 0) {
      const p = a.pos
      this.equity.push(
        a.balance -
          (this.track.arena?.balance ?? 10000) +
          (p ? p.stake + pnl(p, this.price) + (a.v6 ? 0 : p.bonus + p.banked) - p.funding : 0),
      )
    }
    const rank =
      r.message.startsWith('LIQUIDATED') && r.time - r.lastHit < 0.1 ? 100 : r.gap < 8 ? 20 - r.gap : r.air
    if (rank > this.best) {
      this.best = rank
      this.highlight = i
    }
    return frame
  }
  points() {
    const r = this.run,
      a = r.wallet,
      last = a.trades.at(-1),
      p = a.pos ?? last
    const status =
      last?.lost && last.reason === 'Price' ? 2 : r.crashes || last?.lost ? 3 : !a.pos && last?.voided ? 0 : 1
    return scorePosition(
      a.rideEarned,
      p,
      a.pos ? this.price : (last?.exit ?? this.price),
      Math.round((a.pos ? r.time - a.pos.start : (last?.held ?? 0)) * 20),
      status,
      a.pos ? a.projectedNet(this.price) : a.trades.reduce((sum, t) => sum + t.net, 0),
      a.v12,
      a.sigma,
      a.v13,
    )
  }
  result() {
    const r = this.run,
      a = r.wallet
    // Quotes received on the final pause have no subsequent control sample.
    // Consume that boundary only when this recording actually ends here.
    const tape = this.track.tape
    if (
      !this.finished &&
      tape &&
      tape.at(-1)?.[0] === this.frames.length &&
      (this.track.limit === this.frames.length || this.track.kind === 'live')
    ) {
      while (this.source < tape.length) this.observe(tape[this.source++][1])
    }
    if (!this.finished && a.pos) {
      if (a.v14 || a.onChain || r.time - a.pos.start >= 60 - 1e-7) a.close(this.price, r.time, this.now)
      else if (r.d >= r.course.length || this.frames.length >= 12000 || (this.track.featured && this.ended))
        a.refundAtFinish(this.price, r.time, this.now)
      else a.close(this.price, r.time, this.now, true, 1, 'Forfeit')
    }
    if (!this.finished && a.v11) {
      const points = this.points()
      a.score = points.score
      const last = a.trades.at(-1)
      if (last) Object.assign(last, points)
    }
    this.finished = true
    return {
      endTick: this.now,
      balance: a.balance,
      d: r.d,
      score: a.v11 ? a.score : this.track.featured === 'practice' ? r.practicePoints : a.score,
      survival: Math.max(r.survival, r.streak),
      crashes: r.crashes,
      saves: r.saves,
      highlight: this.highlight,
      trades: a.trades,
      gates: r.gates.passes,
      bestFlow: r.gates.best,
    }
  }
}
