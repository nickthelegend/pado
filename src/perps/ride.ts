import { garage } from '../progress'
import { Input, prefs } from './controls'
import { Action, applyAction, type Controls } from '../action'
import { World, poseKeys } from '../world'
import { Course, Run, type Mode } from '../logic'
import { advance, initialMotion, packInput } from '../heat-motion'
import { grade, terrainSigma } from '../terrain'
import { ridingPoints } from '../skills'
import { difficulty, runScore } from '../run-score'
import { Sound } from '../audio'
import type { Tape, Position } from './wallet'
export const modes: Mode[] = ['Avalanche', 'Trail', 'Moto']
export class Descent {
  world: World
  run: Run
  pose = initialMotion()
  grades: number[] = []
  readonly history: Tape['five']
  readonly inputs: Controls[] = []
  readonly frames: number[] = []
  readonly capture = new URLSearchParams(location.search).has('capture18')
  input = new Input()
  action: Action
  private pausedAt = 0
  private slowAt = -100
  private best = 0
  private recent: Run[] = []
  highlight: Run[] = []
  bestName = ''
  onTrick = (name: string, points: number) => {}
  onTick = () => {}
  onPicture?: () => void
  get paused() {
    return this.input.paused
  }
  pause(on: boolean) {
    if (this.paused === on || this.closed) return
    this.input.paused = on
    this.audio.pause(on)
    this.input.clear()
    if (on) {
      this.pausedAt = performance.now()
    } else {
      this.last = performance.now()
      this.begin += this.last - this.pausedAt
    }
  }
  last = 0
  begin = 0
  closed = false
  audio = new Sound()
  onGate = (lane: number) => {}
  onEnd = (reason: string) => {}
  index: number
  lev: number
  constructor(
    index: number,
    lev: number,
    tape: Tape,
    symbol: string,
    margin: number,
    shared?: World,
    audio?: Sound,
  ) {
    this.index = index
    this.lev = lev
    this.action = new Action(modes[index])
    if (audio) this.audio = audio
    const world = (this.world = shared ?? new World(document.getElementById('world') as HTMLCanvasElement))
    const history = this.history = tape.five.filter((b) => b.t + 5000 <= Date.now())
    if (history.length < 2) throw Error('Waiting for closed candles')
    const course = new Course(history, modes[index], 240, 0)
    course.primeChart(history)
    const r = (this.run = new Run(course))
    r.wallet.v14 = r.wallet.v13 = r.wallet.v12 = r.wallet.onChain = r.wallet.v6 = r.gates.modern = true
    r.gates.preset = { product: 'Isolated', leverage: lev, stake: margin, side: 'Long' }
    world.symbol = symbol
    for (let i = 0; i < 12; i++)
      r.gates.sequence.push({
        t: Date.now() + i * 5000,
        time: i * 5,
        d: 0,
        long: 3.55,
        direction: 0,
        split: true,
        choices: ['SHORT', 'BUY'],
      })
  }
  async load() {
    this.world.skin = garage.skin
    this.world.number = garage.number ?? 27
    await this.world.load(this.run, prefs.quality)
    this.world.first = !!this.index && prefs.camera === 'Helmet'
  }
  update(tape: Tape, p: Position) {
    const w = this.world
    w.price = tape.marks?.at(-1)?.price ?? tape.five.at(-1)!.c
    w.market.signal.history = tape.five.filter((b) => b.t + 5000 <= Date.now())
    w.chart!.venueEntry = p.entry
    w.chart!.threshold = p.liquidation
    this.run.gates.mark = w.price
  }
  step(c: Controls, recordedGrade?: number) {
    if (this.capture) this.inputs.push({...c})
    const s = this.pose,
      r = this.run,
      w = this.world
    const bits = this.action.input(c, s, r.course)
    w.sample()
    advance(
      s,
      this.index,
      difficulty(this.lev),
      r.course.seed,
      packInput(c.turn, bits),
      14,
      this.grades.at(-1) ?? 0,
    )
    this.action.observe(s, c.turn, bits)
    applyAction(r, this.action)
    r.d = s[0] / 1000
    r.x = s[1] / 1000
    r.speed = s[2] / 1000
    r.vx = s[3] / 1000
    r.y = r.course.height(r.d, r.x) + s[4] / 1000
    r.vy = s[5] / 1000
    r.skills = s[15]
    r.time = s[7] / 20
    r.lean = r.vx / 8
    r.gap = s[6] / 1000
    r.course.commit(r.d, r.speed, difficulty(this.lev), 0)
    if (s[13] !== r.gates.next) {
      const bar = w.market.signal.history.at(-1)!
      const band = recordedGrade ?? grade(bar.o, bar.c)
      this.grades.push(band)
      r.course.stamp(r.d + 8, band)
      r.gates.next = s[13]
      r.gates.lastPass = r.time
      this.audio.chime('pass')
      this.onGate(s[12])
    }
    if (r.gates.current) r.gates.current.d = r.d + Math.max(0, r.gates.current.time + 3 - r.time) * r.speed
    if (s[8]) {
      r.y = r.course.height(r.d, r.x)
      r.crash = 2.15
      return
    }
    const snap: Run = Object.create(r)
    for (const key of poseKeys) snap[key] = r[key]
    snap.move = r.move
    snap.crash = 0
    snap.skills = r.skills
    snap.gates = Object.assign(Object.create(r.gates), { next: r.gates.next, lastPass: r.gates.lastPass })
    this.recent.push(snap)
    if (this.recent.length > 30) this.recent.shift()
    const landed = this.action.landed
    if (r.impact > 0.15) this.audio.landing()
    if (landed) {
      this.onTrick(landed.name, landed.points)
      if (landed.points) {
        this.slowAt = r.time
        if (landed.points > this.best) {
          this.best = landed.points
          this.bestName = landed.name
          this.highlight = this.recent.slice()
        }
      }
    }
    this.onTick()
  }
  private interpolate(rows: Run[], i: number) {
    const a = Math.max(0, Math.min(rows.length - 1, i)),
      left = rows[Math.floor(a)],
      right = rows[Math.ceil(a)]
    const out: Run = Object.create(right)
    for (const key of poseKeys) out[key] = left[key] + (right[key] - left[key]) * (a % 1)
    if (right.phase < left.phase) out.phase = right.phase
    return out
  }
  async replay() {
    const rows = this.highlight
    if (!rows.length || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const w = this.world
    w.first = false
    w.director.shot = 'orbit'
    w.director.radius = 3.75
    w.director.azimuth = 1.08
    w.director.elevation = -0.62
    const start = performance.now()
    let last = start
    await new Promise<void>((resolve) => {
      const draw = (now: number) => {
        const u = Math.min(1, (now - start) / 2700)
        w.director.progress = u * 0.67 + 0.15
        w.draw((now - last) / 1000, 1, false, this.interpolate(rows, u * (rows.length - 1)))
        last = now
        if (u < 1) requestAnimationFrame(draw)
        else resolve()
      }
      requestAnimationFrame(draw)
    })
  }
  present(elapsed: number, dt: number) {
        const s = this.pose, w = this.world, r = this.run
        const alpha = (elapsed % 50) / 50
        // Stretch only the presented frames, recovering the delay before the next gate.
        const since = r.time - this.slowAt + alpha * 0.05
        const delay = Math.min(since * 0.65, (0.63 - since) * 0.59)
        const slow = delay > 0 && !s[8] && !matchMedia('(prefers-reduced-motion: reduce)').matches
        w.draw(
          dt,
          alpha,
          false,
          slow ? this.interpolate(this.recent, this.recent.length - 2 + alpha - delay * 20) : undefined,
        )
  }
  start() {
    this.begin = this.last = performance.now()
    this.input.bind()
    const draw = (ts: number) => {
      const s = this.pose,
        r = this.run,
        w = this.world
      const dt = Math.max(0, Math.min(0.1, (ts - this.last) / 1000))
      if(this.capture && !this.paused && !this.closed) this.frames.push(ts-this.begin)
      this.last = ts
      if (this.closed) {
        this.input.stop()
        if (r.crash > 0.001) {
          r.crash = Math.max(0.001, r.crash - dt)
          w.draw(dt)
          requestAnimationFrame(draw)
        }
        return
      }
      const pad = this.input.poll()
      if (!this.paused && !this.closed) {
        const elapsed = Math.max(0, ts - this.begin)
        while (s[7] < Math.min(1200, Math.floor(elapsed / 50)) && !s[8] && !this.closed)
          this.step(this.input.take(pad))
        this.present(elapsed,dt)
        this.onPicture?.()
        this.audio.tick(r, w.surge.waterSound, w.surge.contact, w.market.signal.wind)
        if (s[8] || s[7] >= 1200) this.onEnd(s[8] ? 'Crash' : 'Finish')
      }
      requestAnimationFrame(draw)
    }
    requestAnimationFrame(draw)
  }
  score(status: number, net: number, p: Position, exit: number) {
    return runScore(
      ridingPoints(this.pose),
      status,
      Math.round((p.entry ?? 0) * 1e6),
      Math.round(exit * 1e6),
      p.lots > 0 ? 1 : 2,
      terrainSigma(this.grades),
      this.pose[7],
      this.lev,
      net,
    )
  }
}
