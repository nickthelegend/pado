import { difficulty as currentDifficulty, chasePenalty as currentChase } from './run-score.ts'
import { tailwind } from './terrain.ts'
import { Course, clamp, difficulty, type Obstacle } from './course.ts'
import { Gates } from './gates.ts'
import { Account, sign } from './exchange.ts'
export * from './exchange.ts'
export * from './course.ts'
export type Input = { turn: number; up: boolean; down: boolean; jump: boolean }
const chasePenalty = [0, 0, 0.85, 1.45]
const edges = { Avalanche: 'Avalanche', Trail: 'Rockfall', Moto: 'Flash flood' }
export class Run {
  wallet = new Account()
  gates = new Gates()
  private buffer = -1
  private grounded = 0
  private jumped = false
  private steering = 0
  private jumpIndex = 0
  liquidated = -10
  d = 0
  x = 0
  vx = 0
  y = 0
  vy = 0
  // Render channels only. Never packed in the motion tape.
  throttle = 0
  brake = 0
  load = 0
  phase = 0
  wobble = 0
  move?: import('./action.ts').Move
  angle = 0
  spin = 0
  air = 0
  boost = 0
  speed = 12
  time = 0
  gap = 32
  closingSpeed = 0
  peak = 0
  flight = 0
  clean = 0
  misses = 0
  crashes = 0
  crash = 0
  invincible = 0
  recovery = 2
  next = 0
  message = ''
  until = 0
  impact = 0
  wheelie = 0
  lean = 0
  course: Course
  constructor(course: Course) {
    this.course = course
    this.y = course.height(0)
  }
  note(s: string, duration = 1.3) {
    if (
      this.time < this.until &&
      /^(LIQUIDATED|CRASH|Insurance save|Spot stumble)/.test(this.message) &&
      !/^(LIQUIDATED|CRASH)/.test(s)
    )
      return
    this.message = s
    this.until = this.time + duration
  }
  streak = 0
  survival = 0
  cleanTime = 0
  shard = false
  saves = 0
  charge = 0
  force = 0
  grade = 0
  slow = 0
  slide = 0
  match = 0
  warning?: Obstacle
  warned = new Map<number, number>()
  lastHit = -10
  get level() {
    const p = this.wallet.pos
    return (this.wallet.v13 ? currentDifficulty : difficulty)(p?.product === 'Spot' ? 0 : (p?.leverage ?? 5))
  }
  get edge() {
    return edges[this.course.mode]
  }
  get margin() {
    return this.level === 0 ? -0.1 : 0.22
  }
  get checkpoint() {
    const p = this.wallet.pos
    return p && p.checkpoint < 2 && this.time - p.start + 1e-7 >= 20 * (p.checkpoint + 1)
      ? p.checkpoint + 1
      : 0
  }
  skills = 0
  coach = false
  private rideTotal = 0
  get practicePoints() {
    return Math.round(this.rideTotal)
  }
  award(amount: number) {
    const p = this.wallet.pos
    if (this.wallet.v6) {
      this.rideTotal += amount
      if (p)
        p.bonus = Math.min(
          600 * this.wallet.scoreFraction - p.banked,
          p.bonus + amount * this.wallet.scoreFraction,
        )
      return
    }
    if (p)
      p.bonus +=
        ((amount * p.stake) / 1000) *
        p.multiplier *
        this.gates.multiplier *
        (this.gates.cash(this) ? 1.5 : 1) *
        (this.match > this.time ? 1.5 : 1)
  }
  fail(cause: string, price: number, now: number) {
    if (this.invincible > 0 || this.crash > 0) return
    const p = this.wallet.pos
    this.gates.resetFlow()
    this.wallet.flow = 1
    this.cleanTime = 0
    this.charge = 0
    this.lastHit = this.time
    if (!this.wallet.v14 && (p?.stumble || this.shard)) {
      const free = p?.stumble
      if (free) p.stumble = false
      else {
        this.shard = false
        this.saves++
      }
      if (p) {
        p.bonus = 0
        p.multiplier = 1
      }
      this.invincible = this.level >= 3 ? 0.85 : 1.75
      this.speed *= 0.72
      this.gap = 26
      this.x = clamp(this.x, -3, 3)
      this.vx = this.angle = this.spin = 0
      this.impact = 0.27
      this.note(
        (free ? 'Spot stumble' : 'Insurance save') +
          '|' +
          cause +
          (this.wallet.v11
            ? ' · Ride points kept'
            : this.wallet.v6
              ? ' · unprotected points lost'
              : ' · unbanked bonus lost'),
        2,
      )
      return
    }
    const trade = this.wallet.close(price, this.time, now, true, 1, cause)
    this.survival = Math.max(this.survival, this.streak)
    this.streak = 0
    this.recovery = (trade?.leverage ?? 1) >= 20 ? 0.8 : 2
    if (trade) this.liquidated = this.time
    this.crashes++
    this.crash = 2.15
    this.note(
      trade && this.wallet.onChain
        ? 'CRASH|Checking liquidation · pUSD'
        : trade
          ? 'LIQUIDATED|By ' +
            cause +
            ' · ' +
            (trade.product === 'Spot' ? 'Spot' : trade.leverage + '×') +
            ' · −' +
            trade.stake.toFixed(0) +
            ' pUSD'
          : 'CRASH|' + cause,
      2.15,
    )
  }
  risk(price: number, now: number, rate?: number) {
    const trade = this.wallet.tick(price, this.time, now, rate)
    if (trade) {
      if (trade.lost) {
        this.liquidated = this.time
        this.recovery = trade.leverage >= 20 ? 0.8 : 2
        this.crash = 2.15
        this.gates.resetFlow()
        this.wallet.flow = 1
        this.survival = Math.max(this.survival, this.streak)
        this.streak = 0
        this.lastHit = this.time
        this.note(
          'LIQUIDATED|By price at ' +
            price.toLocaleString('en-US', { maximumSignificantDigits: 9 }) +
            ' · ' +
            trade.leverage +
            '×',
          2.5,
        )
      } else this.note(trade.reason + '|' + trade.net.toFixed(2) + ' pUSD', 2.5)
    }
  }
  update(dt: number, input: Input, price: number, now: number) {
    const c = this.course,
      m = c.mode
    this.time += dt
    this.throttle += (Number(input.up)-this.throttle) * Math.min(1,dt*9)
    this.brake += (Number(input.down)-this.brake) * Math.min(1,dt*12)
    if (!this.wallet.onChain) this.risk(price, now)
    const pos = this.wallet.pos,
      level = this.level
    const move = pos ? (price / pos.entry - 1) * sign(pos.side) : 0
    this.force = pos && move > 0 ? sign(pos.side) * clamp(move * 1600, 0.18, 1) : 0
    c.commit(this.d, this.speed, level, this.force)
    if (this.crash > 0) {
      this.crash = Math.max(0, this.crash - dt)
      if (!this.crash) {
        this.x = this.vx = this.angle = this.spin = this.air = this.vy = this.wheelie = this.lean = 0
        this.y = c.height(this.d)
        this.speed = 14
        this.gap = 32
        this.invincible = this.recovery
      }
      return
    }
    this.streak += dt
    this.invincible = Math.max(0, this.invincible - dt)
    if (input.jump) this.buffer = this.time + 0.12
    this.steering += (input.turn - this.steering) * (1 - Math.exp(-dt * 25))
    const a = this.air > 0,
      slope = c.slope(this.d, this.x)
    const lift = this.wallet.v13 ? Math.floor(Math.abs(this.grade) / 2) : tailwind(this.grade, pos ? (pos.side === 'Long' ? 1 : 2) : 0)
    const target =
      (this.wallet.v13 ? Math.abs(this.grade) * 0.45 : lift * 1.4 -
      (this.wallet.v12 ? Math.abs(this.grade) : this.grade) * 0.35) +
      (m === 'Moto' ? 24 : m === 'Trail' ? 18 : 20) +
      (input.up ? 5 : 0) -
      (input.down ? 10 : 0) -
      Math.abs(this.steering) * 1.7 +
      this.boost -
      (this.time < this.slow ? 7 : 0)
    // Candle pitch is already priced into the speed target.
    const pitch = this.wallet.v12 ? slope - (c.chartHeight(this.d + 1) - c.chartHeight(this.d - 1)) / 2 : slope
    this.speed += dt * ((target - this.speed) * 1.4 + (-pitch - 0.22) * 10)
    this.speed = clamp(this.speed, 4, 42)
    this.peak = Math.max(this.peak, this.speed)
    this.boost = Math.max(0, this.boost - dt * 2)
    this.lean += (this.steering - this.lean) * dt * 7
    this.vx += (this.steering * 8 - this.vx) * dt * (a ? 3.1 : this.time < this.slide ? 1.4 : 8)
    this.x += this.vx * dt
    this.d += this.speed * dt
    if (this.wallet.v6) this.gates.mark = price
    this.gates.constrain(this)
    const ground = c.height(this.d, this.x)
    this.wheelie += ((input.up && m === 'Moto' && !a ? 0.44 : 0) - this.wheelie) * dt * 4
    this.impact *= 1 - dt * 9
    const lip = c.route?.design.jumps[this.jumpIndex]
    if (lip !== undefined && this.d >= lip - 5) {
      this.jumpIndex++
      if (!a) {
        this.vy = this.speed * 0.27 + 2.8
        this.air = dt
      }
    }
    if (this.buffer >= this.time && !this.jumped && (!a || this.time - this.grounded <= 0.100001)) {
      this.jumped = true
      this.buffer = -1
      this.vy = this.speed * clamp(slope, -0.35, 0.36) + 8.8 + lift * 0.76
      this.air = dt
    }
    this.vy -= dt * 23
    this.y += this.vy * dt
    if (this.y > ground + 0.012 || (this.air && this.y > ground)) {
      this.air += dt
      this.flight += dt
      this.spin += (Number(input.up) - Number(input.down)) * dt * (m === 'Moto' ? 12 : 3)
      this.spin *= 1 - dt * (m === 'Moto' ? 1.4 : 4)
      this.angle += this.spin * dt
    } else {
      this.jumped = false
      this.grounded = this.time
      if (this.air > 0.24) {
        const bad = Math.abs(Math.atan2(Math.sin(this.angle), Math.cos(this.angle)))
        this.impact = Math.min(0.13, this.air * 0.12)
        const cone = 0.94 - level * 0.11
        if (bad > cone + 0.65 || this.vy - slope * this.speed < -36) this.fail('Edge catch', price, now)
        else if (bad > cone) {
          this.gates.landing(this, false)
          this.note('Sketchy landing')
          this.speed *= 0.81
        } else {
          this.vx *= 0.58
          this.x *= 0.965
          this.clean++
          this.award(Math.min(12, this.air * 6))
          this.note(Math.abs(this.angle) > 5 ? 'Flip  + boost' : 'Clean  + boost')
          this.boost = Math.max(4, this.boost)
          this.gates.landing(this, true)
        }
      }
      this.angle = this.spin = this.air = 0
      this.vy = clamp((ground - c.height(this.d - 0.24, this.x)) / 0.24, -0.65, 0.41) * this.speed
      this.y = ground
    }
    if (Math.abs(this.x) > 5.9) this.fail(m === 'Trail' ? 'Pine forest' : 'Cliff edge', price, now)
    this.warning = undefined
    for (let i = this.next; i < c.hazards.length; i++) {
      const h = c.hazards[i]
      if (h.d - this.d > this.speed * 1.55) break
      if (h.dynamic) {
        if (!this.warned.has(h.d)) this.warned.set(h.d, this.time)
        this.warning = h
        break
      }
    }
    while (c.hazards[this.next]?.d <= this.d) {
      const h = c.hazards[this.next++]
      if (!c.active(h)) continue
      const gap = Math.abs(h.x - this.x) - h.r - this.margin
      if (h.kind === 'fork') {
        if (pos && this.x * sign(pos.side) * (this.wallet.v6 ? -1 : 1) < -1) {
          this.match = this.time + 9
          if (this.wallet.v6) {
            this.award(8)
            this.note('Matched line · +8 pts')
          } else this.note('Matched line ×1.5|' + pos.side + ' · 9 seconds')
        }
      } else if (h.kind === 'funding flip') this.note('Funding flip')
      else if (gap < 0 && this.y - ground < h.high) {
        if (h.kind === 'ice') {
          this.slide = this.time + 1.6
          this.note('Ice · low grip')
        } else if (['mud', 'sand', 'roots'].includes(h.kind)) {
          this.slow = this.time + 1.5
          this.note(h.kind + ' · slow')
        } else if (h.kind === 'log ride' || h.kind === 'cornice') {
          this.vy += 6
          this.air = dt
          this.award(8)
          this.note(h.kind + ' + boost')
          this.boost = 5
        } else this.fail(h.kind, price, now)
      } else if (gap < 0.55 && !this.crash) {
        this.misses++
        this.award(6)
        this.note('Near miss')
      }
    }
    if (this.crash) return
    this.gates.update(this, price, now)
    const chase =
      (m === 'Avalanche' ? 18 : m === 'Trail' ? 15.5 : 21.5) +
      (this.wallet.v13 ? currentChase[level]/1000 : chasePenalty[level]) +
      Math.max(0, -slope - 0.25) * 9 +
      Math.max(0, -this.force) * 5.3 +
      (this.gates.event < 0 ? (this.wallet.v6 ? (this.time - this.gates.eventStart >= 2 ? 5.7 : 0) : 4.8) : 0)
    this.closingSpeed = chase - this.speed
    this.gap = clamp(this.gap + dt * (this.speed - chase), 0, 45)
    if (this.gap <= 0) this.fail(this.edge, price, now)
    if (this.crash) return
    if (!this.wallet.v14 && !this.shard && this.time - this.lastHit > 0.01) {
      this.cleanTime += dt
      if (this.cleanTime >= 30 - 1e-7) {
        this.shard = true
        this.note('Insurance ready|One crash protected')
      }
    }
    if (this.wallet.v6 && !this.wallet.v11)
      this.award(dt * (4.45 + Math.min(1.75, this.gap / 22) + (this.air ? 3 : 0)))
    if (pos && this.wallet.pos === pos) {
      if (!this.wallet.v6 && this.checkpoint && this.time - pos.start > 20 * this.checkpoint + 5)
        this.wallet.decision(this.time, false)
      if ((this.force < 0 && this.gap <= 8) || (this.force > 0 && this.air > 0.12)) {
        this.charge += dt * (this.force < 0 ? 0.85 : 0.64)
        if (this.charge >= 1) {
          this.boost = 10
          this.charge = 0
          this.award(18)
          this.note(this.force < 0 ? 'Escape Boost' : 'Send It')
        }
      }
      if (!this.wallet.v6)
        this.award(dt * (this.speed * 0.036 + (this.air ? 1.25 : 0) + (this.gap <= 8 ? 2 : 0)))
    } else this.charge = 0
  }
}
