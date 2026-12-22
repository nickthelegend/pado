import { grade as candleGrade } from './terrain.ts'
import { Route, ease, swell } from './courses/lines.ts'
export type Mode = 'Avalanche' | 'Trail' | 'Moto'
export type Candle = { t: number; o: number; h: number; l: number; c: number; v?: number; flip?: boolean }
export const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n))
export const hash = (i: number) => {
  const x = Math.sin(i * 154.124 + 42.1) * 43758.5453
  return x - Math.floor(x)
}
export const features = {
  Avalanche: ['pine', 'boulder', 'fallen log', 'crevasse', 'ice', 'cornice', 'snow fence', 'snowcat'],
  Trail: ['tree', 'rock garden', 'roots', 'fallen trunk', 'gap', 'mud', 'log ride', 'tape'],
  Moto: ['boulder', 'cactus', 'cattle grid', 'washout', 'sand', 'barrel', 'truck'],
} as const
export const moving = {
  Avalanche: ['rolling boulder', 'slab fracture'],
  Trail: ['rockfall', 'falling tree'],
  Moto: ['flash flood', 'rockslide'],
} as const
export type Kind =
  (typeof features)[Mode][number] | (typeof moving)[Mode][number] | 'liq wall' | 'fork' | 'funding flip'
export type Obstacle = {
  d: number
  x: number
  r: number
  kind: Kind
  high: number
  tier: number
  dynamic: boolean
  tree: boolean
}
export function difficulty(lev: number) {
  return lev >= 20 ? 3 : lev >= 10 ? 2 : lev >= 1 ? 1 : 0
}
export const lines = ['Forgiving', 'Standard', 'Fast', 'Extreme', 'Expert', 'Elite', 'Pro', 'Maximum']
export function hole(k: Kind) {
  return ['gap', 'washout', 'crevasse', 'cattle grid'].includes(k)
}
export class Course {
  step: number
  candles: Candle[] = []
  elevations = [0]
  scale: number
  volume: number
  hazards: Obstacle[] = []
  private next = 62
  private section = 0
  mode: Mode
  seed: number
  // Write-once sections of the line. Only future meshes are invalidated.
  relief = new Map<number, number>()
  tiers = new Map<number, number>()
  revision = 0
  // A closed bar is stamped ahead of the rider once. C1 continuous edges
  // keep the approach and landing joined to the underlying world.
  chart = new Map<number, number>()
  // Only completed history is knowable at launch. Lay those bars out in
  // chronological order, then extend the road with each newly closed bar.
  private launch: number[] = []
  primeChart(bars: Candle[]) {
    const recent = bars.slice(-11).map(bar => candleGrade(Math.round(bar.o*1e8),Math.round(bar.c*1e8)))
    this.launch = recent.slice(0,8)
    // The first 96 m compresses history to make the chart legible at the
    // start. Full size candles take over as the live ring advances.
    for (const [i,band] of recent.slice(8).entries()) this.setBand(i+2,band)
    this.revision++
  }
  bandAt(d: number) {
    return this.launch[Math.floor(d / 12)] ?? this.chart.get(Math.floor(d / 48)) ?? 0
  }
  bandLength(d: number) {
    return d >= 0 && d < this.launch.length * 12 ? 12 : 48
  }
  private setBand(i: number, band: number) {
    if (this.chart.has(i)) return
    this.chart.set(i,band)
    // Landscape LOD tiles are 24 m, two per 48 m candle.
    this.relief.set(i*2,band)
    this.relief.set(i*2+1,band)
    this.revision++
  }
  stamp(d: number, grade: number) {
    const first = Math.ceil(d / 48)
    for (let i = first; i < first + 2; i++) this.setBand(i,grade)
  }
  chartHeight(d: number) {
    const band = this.bandAt(d)
    if (!band) return 0
    const length = this.bandLength(d)
    const u = (d % length) / length
    const wave = 4 * u * (1 - u)
    return (length === 12 ? 0.115 : 1) * Math.sign(band) * (2.4 + Math.abs(band) * 1.12) * wave * wave * (0.65 + 0.7 * u)
  }
  camber(d: number) {
    const grade = this.bandAt(d), length = this.bandLength(d)
    return grade ? grade * (length === 12 ? 0.018 : 0.065) * Math.sin((Math.PI * (d % length)) / length) ** 2 : 0
  }
  route?: Route
  private profile = new Float64Array(0)
  private building = true
  private forks: number[] = []
  constructor(c: Candle[], mode: Mode, seed = 1, line?: number) {
    this.mode = mode
    this.seed = seed
    if (c.length < 2) throw Error('Missing history')
    this.step = 3000 / c.length
    this.scale = Math.max(c.reduce((a, k) => a + Math.abs(k.c - k.o), 0) / c.length, c[0].c * 0.00003)
    this.volume = c.reduce((a, k) => a + (k.v ?? 0), 0) / c.length
    if (line !== undefined) {
      this.route = new Route(mode, line)
      this.candles = c.slice()
      this.step = this.length / c.length
      this.buildLine()
    } else {
      for (const bar of c) this.append(bar)
      this.filterChart()
      this.forks = this.hazards.filter((h) => h.kind === 'fork').map((h) => h.d)
    }
    this.building = false
  }
  private buildLine() {
    const design = this.route!.design
    this.forks = design.forks
    for (const d of this.forks) this.add('fork', d, 0, 0, 0)
    // Deliberately leave the landing decks and both fork approaches clear.
    const pool = features[this.mode]
    for (let i = 0, d = 103; i < 100 && d < this.length - 90; i++, d += 67 + ((i * 17) % 25)) {
      if (this.forks.some((f) => Math.abs(d - f) < 35) || design.jumps.some((j) => d > j - 25 && d < j + 50))
        continue
      const side = this.route!.bank.at(d) > 0 ? 1 : -1
      if (i % 5 === 2) {
        const kind = moving[this.mode][Math.floor(i / 5) % 2]
        this.add(
          kind,
          d,
          side * 2.75,
          kind === 'falling tree' ? 2.1 : 1.46,
          kind === 'falling tree' ? 0.79 : 1.35,
          0,
          true,
        )
      } else {
        const k = pool[i % pool.length]
        const tall = k === 'pine' || k === 'tree',
          wide = k === 'snowcat' || k === 'truck'
        this.add(
          k,
          d,
          side * (3.15 + (i % 3) * 0.36),
          tall ? 0.47 : wide ? 1.54 : k === 'boulder' || k === 'cactus' ? 0.78 : 1.32,
          tall
            ? 7
            : wide || k === 'cactus'
              ? 2.6
              : hole(k)
                ? 0.16
                : k === 'fallen trunk' || k === 'fallen log'
                  ? 0.48
                  : 1.1,
        )
        if (i % 3 !== 0) this.add('boulder', d + 19, -side * 1.88, 0.68, 0.95, i % 2 ? 2 : 3)
      }
    }
    this.hazards.sort((a, b) => a.d - b.d)
  }
  // One-metre resampling, symmetric triangular low pass and explicit grade slew limit.
  private filterChart() {
    const n = Math.ceil(this.length),
      raw = new Float64Array(n + 1)
    for (let d = 0; d <= n; d++) {
      const i = clamp(Math.floor(d / this.step), 0, this.candles.length - 1),
        k = this.candles[i]
      const wick = Math.max(0, k.h - k.l - Math.abs(k.o - k.c)) / this.scale
      raw[d] =
        this.base(d) + Math.min(1.4, wick * 0.5, this.step * 0.032) * swell(2 * (d / this.step - i) - 1)
    }
    const heights = (this.profile = new Float64Array(n + 1))
    let grade = 0
    for (let d = 1; d <= n; d++) {
      let next = 0
      for (let j = -23; j <= 23; j++) {
        const a = clamp(d + j, 1, n)
        next += ((raw[a] - raw[a - 1]) * (24 - Math.abs(j))) / 576
      }
      grade = d === 1 ? next : clamp(next, grade - 0.012, grade + 0.012)
      heights[d] = heights[d - 1] + grade
    }
  }
  get length() {
    return this.route?.length ?? this.candles.length * this.step
  }
  private add(kind: Kind, d: number, x: number, r: number, high: number, tier = 0, dynamic = false) {
    this.hazards.push({ d, x, r, kind, high, tier, dynamic, tree: kind === 'pine' || kind === 'tree' })
  }
  append(k: Candle) {
    const i = this.candles.length,
      prev = this.candles[i - 1]
    if (prev && prev.t >= k.t) return
    this.candles.push(k)
    if (this.route) return
    const delta = (k.c - (prev?.c ?? k.o)) / this.scale
    this.elevations.push(this.elevations[i] + this.step * (-0.225 + clamp(delta * 0.105, -0.34, 0.17)))
    if (k.flip && i * this.step >= 48) this.add('funding flip', i * this.step, 0, 0, 0)
    while (this.next <= this.length) {
      const d = this.next,
        n = this.section++,
        rand = (j: number) => hash(this.seed * 17 + n * 53 + j)
      const side = rand(0) < 0.5 ? -1 : 1,
        x = side * (2.1 + rand(1) * 1.8)
      const from = Math.max(0, Math.floor((d - 42) / this.step))
      const sample = this.candles.slice(from)
      const dense = sample.some((b) => (b.v ?? 0) > this.volume * 1.85)
      const cascade = sample.some(
        (b) => (b.v ?? 0) > this.volume * 2.4 && Math.abs(b.o - b.c) > this.scale * 2.2,
      )
      if (cascade && d > 130 && !this.hazards.slice(-6).some((h) => h.kind === 'liq wall' && d - h.d < 95)) {
        const gap = side * 1.8
        for (const s of [-1, 1]) {
          const edge = gap + s * 1.65
          this.add('liq wall', d, (s * 6 + edge) / 2, Math.abs(s * 6 - edge) / 2, 5)
        }
      } else if (n % 7 === 3) {
        this.add('fork', d, 0, 0, 0)
      } else if (n % 4 === 2) {
        const kind = moving[this.mode][Math.floor(n / 4) % 2]
        this.add(
          kind,
          d,
          side * 1.75,
          kind === 'falling tree' ? 2.35 : kind === 'flash flood' ? 2.05 : 1.17,
          kind === 'falling tree' ? 0.79 : 1.35,
          0,
          true,
        )
      } else {
        const pool = features[this.mode],
          kind = pool[(n + Math.floor(rand(6) * pool.length)) % pool.length]
        const wide =
          [
            'snowcat',
            'truck',
            'snow fence',
            'tape',
            'fallen log',
            'fallen trunk',
            'roots',
            'mud',
            'sand',
            'ice',
            'rock garden',
          ].includes(kind) || hole(kind)
        const high =
          kind === 'tree' || kind === 'pine'
            ? 7
            : kind === 'truck' || kind === 'snowcat' || kind === 'cactus'
              ? 2.55
              : ['fallen log', 'fallen trunk', 'roots'].includes(kind)
                ? 0.48
                : hole(kind)
                  ? 0.16
                  : 1.12
        this.add(kind, d, x, wide ? 1.48 : kind === 'log ride' ? 0.57 : high > 2 ? 0.38 : 0.74, high)
        if (k.c < k.o || sample.some((b) => b.c < b.o)) this.add('boulder', d + 3, side * 4.85, 0.69, 1.03)
        if (dense) this.add('boulder', d + 9, -side * 3.3, 0.84, 1.12)
        if (n > 2) this.add('boulder', d + 15, rand(2) * 2 - 1, 0.59, 0.81, n % 3 === 0 ? 1 : n % 2 ? 2 : 3)
      }
      this.next += Math.round(49 + rand(5) * 23 - (dense ? 9 : 0))
    }
    this.hazards.sort((a, b) => a.d - b.d)
    if (!this.building) {
      this.filterChart()
      this.forks = this.hazards.filter((h) => h.kind === 'fork').map((h) => h.d)
    }
    this.revision++
  }
  commit(d: number, speed: number, level: number, force: number) {
    const far = Math.floor((d + Math.max(54, speed * 4)) / 24)
    for (let i = Math.floor(d / 24); i <= far; i++)
      if (!this.tiers.has(i)) {
        this.tiers.set(i, level)
        if (!this.route && i * 24 - d >= 40 && force) this.relief.set(i, force)
        this.revision++
      }
  }
  active(h: Obstacle) {
    return h.tier <= (this.tiers.get(Math.floor(h.d / 24)) ?? 0)
  }
  center(d: number) {
    if (this.route) return this.route.x.at(d)
    return 6 * Math.sin(d * 0.026) + 2.6 * Math.sin(d * 0.048) + 14 * Math.sin(d * 0.009)
  }
  base(d: number) {
    if (this.route) return this.route.height(d)
    const u = d / this.step,
      i = clamp(Math.floor(u), 0, this.candles.length - 1)
    return this.elevations[i] + (this.elevations[i + 1] - this.elevations[i]) * (u - i)
  }
  fork(d: number, x: number) {
    if (!x || Math.abs(x) > 8) return 0
    for (const fork of this.forks) {
      if (d < fork - 10) break
      if (d < fork + 34)
        return -Math.tanh(x / 2) * 1.44 * swell((d - fork - 12) / 22) * ease((8 - Math.abs(x)) / 2)
    }
    return 0
  }
  height(d: number, x = 0) {
    if (this.route) return this.route.height(d) + this.fork(d, x) + this.chartHeight(d)
    const p = this.profile,
      i = clamp(Math.floor(d), 0, p.length - 2)
    const response = this.chart.size
      ? this.chartHeight(d)
      : (this.relief.get(Math.floor(d / 24)) ?? 0) * 0.82 * swell(((d % 24) - 12) / 12)
    return p[i] + (p[i + 1] - p[i]) * (d - i) + this.fork(d, x) + response
  }
  slope(d: number, x = 0) {
    return (this.height(d + 1, x) - this.height(d - 1, x)) / 2
  }
}
