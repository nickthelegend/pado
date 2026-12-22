import { gateQuality } from './run-score.ts'
import { clamp, type Candle, type Course } from './course.ts'
import { defaultOrder, remaining, sign, type Side } from './exchange.ts'
import type { Run } from './logic.ts'

export const gateRadius = 1.42
export type Pair = {
  t: number
  d: number
  long: number
  direction: number
  time: number
  split?: boolean
  choices?: Choices
}
export type Pass = { time: number; side: Side | 'Cash'; kind: string; price: number; d: number }
export type Choices = readonly [string, string]
export function choices(r: Run, mark: number): Choices {
  if (r.wallet.v14) return ['SHORT', 'BUY']
  const p = r.wallet.pos
  if (r.wallet.v11) {
    if (p && mark && (mark - p.entry) * sign(p.side) < 0) return ['EARN SHARD', 'SHORTCUT']
    if (p && p.adds === 3) return ['BANK FLOW', 'RISK FLOW']
    if (p && remaining(p, r.time) <= 1e-7) return ['EXTEND', 'GLIDE']
    return ['CARVE', 'CUT IN']
  }
  if (!p) return ['SHORT', 'LONG']
  if (remaining(p, r.time) <= 1e-7) return ['EXTEND', 'CASH OUT']
  if ((mark - p.entry) * sign(p.side) < 0) return ['EARN SHARD', 'SHORTCUT']
  return p.adds === 3 ? ['BANK FLOW', 'RISK FLOW'] : ['PROTECT', 'ADD']
}
export function lane(pair: Pair, x: number, cash: boolean) {
  if (pair.split) {
    if (Math.abs(x) <= 1.1) return cash ? 'Cash' : undefined
    if (Math.abs(x) <= 5.9) return x * pair.long > 0 ? 'Long' : 'Short'
    return
  }
  if (Math.abs(x - pair.long) <= gateRadius) return 'Long'
  if (Math.abs(x + pair.long) <= gateRadius) return 'Short'
  if (cash && Math.abs(x) <= 1.04) return 'Cash'
}
export function placePair(c: Course, bar: Candle, d: number, speed: number, time: number): Pair {
  const target = d + clamp(speed, 9, 34) * 3
  let at = target
  // Find a clear plane on either side of the nominal three-second approach.
  for (let k = 0; k <= 40; k++) {
    at = target + Math.ceil(k / 2) * (k % 2 ? 1 : -1)
    if (at >= d + 15 && !c.hazards.some((h) => Math.abs(h.d - at) < (h.kind === 'fork' ? 11 : 9))) break
  }
  const right = c.center(at + 14) > c.center(at - 14)
  return {
    t: bar.t,
    d: at,
    long: (right ? 1 : -1) * (3.05 + 0.24 * Math.sin(at / 79)),
    direction: Math.sign(bar.c - bar.o),
    time,
  }
}

// Keep the no-order centre path. Low rock islands separate it from the
// two trading lines. The same taper drives steering and the painted verges.
export function splitWidth(distance: number) {
  return clamp(Math.min((25 - distance) / 9, (distance + 10) / 9), 0, 1)
}
export function racePair(
  c: Course,
  k: Candle,
  d: number,
  speed: number,
  time: number,
  previous?: Pair,
  historic = false,
): Pair {
  const first = Math.max(d + 86, d + speed * 3.5, (previous?.d ?? -100) + 49)
  let at = first
  for (; at < first + 50; at++) {
    if (!c.hazards.some((h) => h.d >= at - 25 && h.d <= at + 9)) break
  }
  // Persist the same millimetre precision as replay frames. The two JS
  // engines can otherwise disagree on the last bit of integrated travel.
  at = Math.round(at * 1000) / 1000
  return {
    t: k.t,
    d: at,
    long: !historic || c.center(at + 14) > c.center(at - 14) ? 3.55 : -3.55,
    direction: Math.sign(k.c - k.o),
    time,
    split: true,
  }
}
export class Gates {
  mark = 0
  modern = false
  cap = 1.5
  floor = 0
  trial?: { kind: string; target: number; start: number }
  // Tremors are visual warnings only. A full move always supersedes them.
  tremorStart = -20
  tremorPlane = -1000
  signal = { move: 0, seconds: 0 }
  private elevated = false
  sampleMove(r: Run, move: number, sigma: number, elapsed: number) {
    if (!this.modern || !(sigma > 0) || elapsed < 14.5 || elapsed > 15.5) return
    const hit = Math.abs(move) + 1e-12 >= 2.5 * sigma
    if (hit && !this.elevated && !this.event && r.time - this.tremorStart >= 8) {
      this.tremorStart = r.time
      this.tremorPlane = r.d + Math.max(49, r.speed * 2.5)
      this.signal = { move, seconds: elapsed }
    }
    this.elevated = hit
  }
  eventStart = -20
  eventPlane = -1000
  wickEnd = -1
  wickPlane = -1000
  wickSide = 1
  private wick = -1
  wickTaken = false
  get activeDump() {
    return this.event < 0
  }

  quality = 0
  private contact = false
  private channel?: number
  private divider?: Pair
  constrain(r: Run) {
    const next = this.current
    if (next && r.wallet.v14) next.d = r.d + Math.max(0, next.time + 3 - r.time - 1e-8) * r.speed
    if (next?.split && (r.wallet.v14 ? r.time + 1e-8 >= next.time + 2 : next.d - r.d <= 25) && this.divider !== next) {
      if (r.wallet.v6) next.choices = choices(r, this.mark)
      this.divider = next
      this.channel = undefined
      this.contact = false
    }
    if (!this.divider) return
    const distance = this.divider.d - r.d
    if (distance < -10) {
      this.divider = undefined
      return
    }
    // Read the chosen line once at the nose. The island pushes a grazing
    // rider out along its flank rather than changing their trade at the arch.
    this.channel ??= Math.abs(r.x) < 1.1 ? 0 : Math.sign(r.x)
    const inset = 0.46 * splitWidth(distance)
    const before = r.x
    r.x = this.channel
      ? this.channel * Math.max(1.1 + inset, r.x * this.channel)
      : clamp(r.x, -1.1 + inset, 1.1 - inset)
    if (before !== r.x) { r.vx = 0; this.contact = true }
  }
  training = false
  ticketSide?: Side
  preset = defaultOrder('Long')
  sequence: Pair[] = []
  recorded?: Pair[]
  passes: Pass[] = []
  next = 0
  flow = 0
  best = 0
  forecast = 0
  last = -1
  event = 0
  eventEnd = 0
  private dump = -1
  private pump = -1
  kicker = -1
  launched = false
  lastPass = -10
  lastCash = -10
  get current() {
    return this.sequence[this.next]
  }
  get multiplier() {
    return this.modern
      ? Math.min(this.cap, 1 + Math.max(this.floor, this.flow) * 0.15)
      : 1 + Math.min(this.flow, 10) * 0.15
  }
  candle(r: Run, k: Candle) {
    if (this.training && (r.time < 9 || r.time >= 34)) return
    if (this.last >= k.t) return
    if (this.recorded && this.recorded[this.sequence.length]?.t !== k.t) return
    const direction = Math.sign(k.c - k.o)
    if (this.forecast) {
      this.flow = this.last + 5000 === k.t && this.forecast === direction ? this.flow + 1 : 0
      this.best = Math.max(this.best, this.flow)
      this.forecast = 0
    }
    this.last = k.t
    r.wallet.flow = this.multiplier
    // A challenger may be ahead of the sender. Keep the same gate history
    // without filling an order for a plane that was already behind the rider.
    const pair = this.recorded
      ? this.recorded[this.sequence.length]
      : r.wallet.legacy
        ? placePair(r.course, k, r.d, r.speed, r.time)
        : racePair(r.course, k, r.d, r.speed, r.time, this.sequence.at(-1), !r.wallet.v6)
    if (!pair) return
    if (pair.d < r.course.length - 10 || this.recorded) {
      this.sequence.push(r.wallet.v6 ? { ...pair, choices: undefined } : pair)
      if (this.recorded && pair.d <= r.d) this.next = this.sequence.length
    }
  }
  minute(r: Run, k: Candle, now = k.t + 59999) {
    const move = k.c / k.o - 1
    if (r.wallet.v6) {
      const upper = k.h - Math.max(k.o, k.c),
        lower = Math.min(k.o, k.c) - k.l
      if (Math.abs(move) + 1e-12 < 0.004) {
        if (
          this.wick !== k.t &&
          !this.event &&
          Math.max(upper, lower) >= Math.max(0.002 * k.o, 2 * Math.abs(k.c - k.o))
        ) {
          this.wick = k.t
          this.wickSide = upper > lower ? 1 : -1
          this.wickPlane = r.d + Math.max(85, r.speed * 3.3)
          this.wickEnd = r.time + 8
          this.wickTaken = false
          r.note('Wick · narrow line|' + (this.wickSide > 0 ? 'Right' : 'Left') + ' edge · boost', 2)
        }
        return
      }
      if (r.time < this.eventEnd) return
    } else if (Math.abs(move) <= 0.003 + 1e-12) return
    if ((move < 0 ? this.dump : this.pump) === k.t) return
    this.tremorStart = -20
    this.signal = { move, seconds: clamp((now + 1 - k.t) / 1000, 0, 60) }
    this.eventStart = r.time
    this.eventPlane = Math.round((r.d + Math.max(88, r.speed * 3.5)) * 1000) / 1000
    this.wickEnd = -1
    if (move < 0) {
      this.dump = k.t
      this.event = -1
      if (!r.wallet.v6) r.gap = Math.min(r.gap, 22)
      r.note(
        r.wallet.v6
          ? r.edge + ' · 2s|' + (move * 100).toFixed(2) + '% · Tuck to escape'
          : 'Market Event|' + r.edge + ' surge · accelerate',
        2,
      )
    } else {
      this.pump = k.t
      this.event = 1
      this.kicker = r.wallet.v6 ? this.eventPlane : r.d + Math.max(45, r.speed * 3.2)
      this.launched = false
      r.note(
        r.wallet.v6
          ? 'Launch · 2s|Air shortcut · hit the gold rings'
          : 'Market Event|Mega-kicker · hit the gold rings',
        2.7,
      )
    }
    this.eventEnd = r.time + 8
  }
  cash(r: Run) {
    return !!r.wallet.pos && remaining(r.wallet.pos, r.time) <= 1e-7
  }
  update(r: Run, price: number, now: number) {
    this.mark = price
    if (r.wallet.v6) {
      if (this.event < 0 && r.time - this.eventStart >= 2 && r.time - this.eventStart < 2.01)
        r.gap = Math.min(r.gap, r.wallet.v13 ? 36 : 19)
      if (this.wickEnd > r.time && !this.wickTaken && r.d >= this.wickPlane) {
        this.wickTaken = true
        const miss = Math.abs(r.x - this.wickSide * 4.8)
        if (miss < 0.66) {
          r.boost = 9
          r.award(18)
          r.note('Wick line · +18 pts')
        } else if (miss < 1.3) r.fail('Wick edge', price, now)
      }
    }
    if (this.event && r.time >= this.eventEnd) this.event = 0
    if (this.event > 0 && !this.launched && r.d >= this.kicker) {
      this.launched = true
      if (Math.abs(r.x) < 2.2) {
        r.vy = 13 + r.course.slope(r.d) * r.speed
        r.air = 1 / 120
        r.boost = 12
        r.note('Mega-kicker|+12 m/s')
        r.award(20)
      }
    }
    while (this.current && (r.wallet.v14 ? r.time + 1e-8 >= this.current.time + 3 : this.current.d <= r.d)) {
      const pair = this.current
      this.next++
      if (r.wallet.v6) {
        if (Math.abs(r.x) > 1.1 && Math.abs(r.x) <= 5.9) this.decide(r, pair, price, now)
        continue
      }
      const side = lane(pair, r.x, this.cash(r))
      if (!side) continue
      const a = r.wallet,
        p = a.pos
      const kind = a.gate(side, price, r.time, now, this.preset)
      if (!kind) {
        if (p && side !== p.side && !this.cash(r))
          r.note('Locked|' + Math.ceil(remaining(p, r.time)) + 's until exit')
        else if (p && side === p.side && p.adds >= 3) r.note('Full position|3 adds')
        else
          r.note(
            !p && this.preset.product === 'Spot' && side === 'Short'
              ? 'Spot · no holdings'
              : 'Gate missed|Check available margin',
          )
        continue
      }
      this.lastPass = r.time
      this.passes.push({ time: r.time, side, kind, price, d: pair.d })
      if (kind === 'Cash-out') {
        this.lastCash = r.time
        const net = a.trades.at(-1)!.net
        r.note((net >= 0 ? '+' : '') + net.toFixed(2) + ' pUSD|CASH-OUT · banked', 2)
      } else if (side !== 'Cash') {
        this.forecast = sign(side)
        r.note(
          (side === 'Long' ? '▲ ' : '▼ ') +
            kind +
            ' ' +
            side +
            '|' +
            (kind === 'Add' ? a.pos!.adds + '/3 adds · ' : '') +
            a.pos!.leverage +
            '×',
        )
      }
    }
  }
  decide(r: Run, pair: Pair, price: number, now: number) {
    const a = r.wallet,
      p = a.pos
    const right = r.x > 0
    const action = (pair.choices ?? choices(r, price))[right ? 1 : 0]
    if (a.v11) {
      const before = this.quality
      if (a.v12) {
        const world = ['Avalanche','Trail','Moto'].indexOf(r.course.mode)
        this.quality += gateQuality(Math.round(r.x*1000), Math.round(r.speed*1000), this.contact, world).points
      }
      if (a.v14) {
        const side = right ? 'Long' : 'Short'
        const result = a.gate(side, price, r.time, now, this.preset)
        if (!result) return r.note('Trade unavailable · check margin')
        this.lastPass = r.time
        this.passes.push({ time: r.time, side, kind: action, price, d: r.d })
        r.note(action + ' · $' + price.toFixed(2) + '|+' + (Math.min(204,this.quality)-Math.min(204,before)) + ' Ride')
        return
      }
      this.lastPass = r.time
      this.best = Math.max(this.best, ++this.flow)
      this.passes.push({
        time: r.time,
        side: p?.side ?? (right ? 'Long' : 'Short'),
        kind: action,
        price,
        d: pair.d,
      })
      if (action === 'BANK FLOW' || action === 'EXTEND') this.floor = Math.max(this.flow, this.floor)
      if (action === 'SHORTCUT' || action === 'EARN SHARD' || action === 'RISK FLOW') {
        this.trial = { kind: action, target: right ? 3.55 : -3.55, start: r.time }
        r.vy = (action === 'SHORTCUT' ? 7 : 10.6) + r.course.slope(r.d, r.x) * r.speed
        r.air = 1 / 120
        if (action === 'SHORTCUT') r.boost = 11
      }
      r.note(action + ' · +' + (a.v12 ? Math.min(204,this.quality)-Math.min(204,before) : 20) + ' Ride', 1)
      return
    }
    // A stop or a manual close inside the divider cannot turn ADD into a fresh order.
    if (!p !== (action === 'SHORT' || action === 'LONG')) return
    let side: Pass['side'] = p?.side ?? (right ? 'Long' : 'Short')
    if (!p && this.ticketSide && side !== this.ticketSide) {
      r.note('Ticket · ' + this.ticketSide + ' gate only')
      return
    }
    let kind = action
    if (!p || action === 'ADD' || action === 'CASH OUT') {
      if (action === 'CASH OUT') side = 'Cash'
      const filled = a.gate(side, price, r.time, now, this.preset)
      if (!filled) {
        r.note('Gate unavailable|Check margin or Spot holdings')
        return
      }
      kind = filled
      if (side === 'Cash') {
        this.lastCash = r.time
        this.resetFlow()
        a.flow = 1
      }
    } else if (action === 'PROTECT') {
      p.banked += p.bonus
      p.bonus = 0
    } else if (action === 'BANK FLOW') {
      this.floor = Math.max(this.floor, this.flow)
    } else if (action === 'EXTEND') {
      this.flow++
      this.floor = Math.max(this.floor, this.flow)
    } else {
      const shortcut = action === 'SHORTCUT'
      // Leave the divider on a narrow landing deck. A bad pitch, impact
      // or missed deck cancels the reward even if the rider has insurance.
      this.trial = { kind: action, target: right ? 3.55 : -3.55, start: r.time }
      r.vy = (shortcut ? 7 : 10.6) + r.course.slope(r.d, r.x) * r.speed
      r.air = 1 / 120
      if (shortcut) r.boost = 11
    }
    if (side !== 'Cash') {
      this.forecast = sign(side)
      this.best = Math.max(this.best, this.flow)
      a.flow = this.multiplier
      r.note(kind === 'Open' ? (right ? '▲ LONG' : '▼ SHORT') : action, 1)
    }
    this.lastPass = r.time
    this.passes.push({ time: r.time, side, kind, price, d: pair.d })
  }
  landing(r: Run, clean: boolean) {
    const trial = this.trial,
      p = r.wallet.pos
    if (!trial) return
    this.trial = undefined
    if (!p || !clean || Math.abs(r.x - trial.target) > 1.05) {
      this.flow = 0
      r.wallet.flow = this.multiplier
      r.slow = r.time + 1.6
      r.note('Missed line · lost speed')
      return
    }
    if (trial.kind === 'RISK FLOW') {
      this.cap = 1.75
      p.riskLanded = true
      this.flow++
      this.best = Math.max(this.flow, this.best)
      r.wallet.flow = this.multiplier
      if (r.wallet.v11) r.award(15)
      r.note(r.wallet.v12 ? 'Clean landing · Flow cap ×1.75' : r.wallet.v11 ? 'Clean landing · +15 Ride' : 'Clean · Flow cap ×1.75')
    } else if (trial.kind === 'EARN SHARD') {
      r.shard = true
      r.note('Insurance shard earned')
    } else r.note('Shortcut · clear')
  }
  resetFlow() {
    this.trial = undefined
    this.floor = 0
    this.cap = 1.5
    this.forecast = this.flow = 0
  }
}

const signalColors: Record<string, number> = {
  CARVE: 0xe7edf3,
  'CUT IN': 0x68dfff,
  GLIDE: 0xffbc23,
  SHORT: 0xff2147,
  BUY: 0x03ef96,
  LONG: 0x03ef96,
  EXTEND: 0x18e4ff,
  PROTECT: 0xe7edf3,
  ADD: 0x68dfff,
  'BANK FLOW': 0xc389ff,
  'RISK FLOW': 0xb182ff,
  'CASH OUT': 0xffbc23,
  'EARN SHARD': 0x458fff,
  SHORTCUT: 0x74dcff,
}
export const gateTone = (caption: string) => signalColors[caption] ?? 0xe7edf3
