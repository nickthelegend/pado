import { transit } from './market-motion'
import { Run, remaining, hash } from './logic'
import { avalanchePower } from './relief'
export class Sound {
  private silent = localStorage.getItem('pado.mute') === '1'
  private gain = Number(localStorage.getItem('pado.volume') ?? '0.55')
  get muted() {
    return this.silent
  }
  set muted(on: boolean) {
    this.silent = on
    localStorage.setItem('pado.mute', on ? '1' : '0')
    this.levels()
  }
  get volume() {
    return this.gain
  }
  set volume(level: number) {
    this.gain = Math.max(0, Math.min(1, level))
    localStorage.setItem('pado.volume', String(this.gain))
    this.levels()
  }
  unlock() {
    if (!this.ctx) this.start()
    if (this.ctx?.state === 'suspended') void this.ctx.resume()
  }
  click() {
    this.unlock()
    if (!this.muted && this.volume) this.pulse(780, 0.088, 0.055, 0, 340 / 780)
  }
  landing() {
    this.pulse(145, 0.45, 0.31, 0, 0.28)
  }
  cashOut() {
    for (const [i, hz] of [554, 659, 831, 1109, 1318, 1661].entries())
      this.pulse(hz, 0.19, 0.52, i * 0.062, 1)
  }
  countUp() {
    for (let i = 0; i <= 12; i++)
      this.pulse(330 * 2 ** (i / 12), i === 12 ? 0.16 : 0.085, i === 12 ? 0.42 : 0.069, i * 0.078, 1)
  }
  chime(event: 'bank' | 'pass' | 'overtake') {
    if (this.muted) return
    const notes = event === 'bank' ? [440, 554, 659, 880] : event === 'pass' ? [370, 554] : [330, 660, 988]
    notes.forEach((hz, i) => this.pulse(hz, 0.29, 0.32, i * 0.055, 1.07))
  }
  ctx?: AudioContext
  master!: GainNode
  private ambient!: GainNode
  private effects!: GainNode
  private duck!: GainNode
  private rotor!: GainNode
  private chain!: GainNode
  private carving!: GainNode
  private riding = false
  private quiet = false
  private levels() {
    if (!this.ctx) return
    const t = this.ctx.currentTime
    this.effects.gain.setTargetAtTime(this.muted ? 0 : 5.4 * this.volume, t, 0.015)
    this.scoreBus.gain.setTargetAtTime(this.muted ? 0 : this.music * (this.riding ? 6 : 7), t, 0.06)
    this.master.gain.setTargetAtTime(this.riding ? 0.66 : 0.86, t, 0.045)
    this.duck.gain.setTargetAtTime(this.quiet ? 0.18 : 1, t, 0.04)
  }
  pause(on: boolean) {
    this.quiet = on
    this.levels()
  }
  rumble!: GainNode
  wind!: GainNode
  grit!: GainNode
  engine!: GainNode
  motor!: OscillatorNode
  bell = -1
  lastBeat = -1
  lastHit = false
  warning = -1
  music = 0.55
  private scoreBus!: GainNode
  private lastChain = 0
  private step = 0
  private nextNote = 0
  private pass = -10
  private whoosh!: GainNode
  private torrent!: GainNode
  private spray!: GainNode
  private splash!: GainNode
  private wet = false
  private arrival = -1
  start() {
    this.quiet = this.riding = this.lastHit = false
    this.step = this.nextNote = 0
    this.pass = -10
    this.wet = false
    this.arrival = -1
    if (this.ctx) {
      this.ambient.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04)
      this.levels()
      void this.ctx.resume()
      return
    }
    const c = (this.ctx = new AudioContext())
    // One output tap for speakers and recordings. A soft knee keeps simultaneous
    // transients bounded without automatic gain changes between quiet cues.
    this.master = c.createGain()
    const limiter = c.createWaveShaper()
    limiter.curve = Float32Array.from({ length: 4097 }, (_, i) => 0.92 * Math.tanh((i - 2048) / 1840))
    this.duck = c.createGain()
    this.duck.connect(limiter).connect(this.master).connect(c.destination)
    const bus = (parent: AudioNode, level = 0) => {
      const b = c.createGain()
      b.gain.value = level
      b.connect(parent)
      return b
    }
    this.scoreBus = bus(this.duck)
    this.effects = bus(this.duck)
    this.ambient = bus(this.effects)
    this.chain = bus(this.ambient, 1)
    this.levels()
    const noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate),
      samples = noise.getChannelData(0)
    for (let i = 0; i < samples.length; i++) samples[i] = hash(i) * 2 - 1
    const layer = (freq: number) => {
      const src = c.createBufferSource(),
        filter = c.createBiquadFilter(),
        b = bus(this.ambient)
      src.buffer = noise
      src.loop = true
      filter.type = 'bandpass'
      filter.frequency.value = freq
      filter.Q.value = 0.64
      src.connect(filter).connect(b)
      src.start()
      return b
    }
    this.torrent = layer(245)
    this.spray = layer(1630)
    this.splash = layer(4180)
    this.whoosh = layer(1450)
    this.wind = layer(380)
    this.grit = layer(2400)
    this.rumble = layer(61)
    this.carving = layer(3100)
    const rotor = (this.rotor = layer(95)),
      mod = c.createOscillator(),
      depth = c.createGain()
    rotor.gain.value = 0.23
    mod.frequency.value = 13
    depth.gain.value = 0.19
    mod.connect(depth).connect(rotor.gain)
    mod.start()
    this.engine = bus(this.ambient)
    this.motor = c.createOscillator()
    this.motor.type = 'sawtooth'
    const filter = c.createBiquadFilter()
    filter.frequency.value = 410
    this.motor.connect(filter).connect(this.engine)
    this.motor.start()
  }
  mute() {
    this.riding = false
    if (this.ctx) {
      this.ambient.gain.setTargetAtTime(0, this.ctx.currentTime, 0.035)
      this.scoreBus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.035)
    }
  }
  pulse(hz: number, volume: number, length: number, delay = 0, end = 0.55, bus = this.effects) {
    if (!this.ctx || this.muted) return
    const c = this.ctx,
      t = c.currentTime + delay,
      o = c.createOscillator(),
      g = c.createGain()
    o.frequency.setValueAtTime(hz, t)
    o.frequency.exponentialRampToValueAtTime(hz * end, t + length)
    g.gain.setValueAtTime(volume, t)
    g.gain.exponentialRampToValueAtTime(0.0001, t + length)
    o.connect(g).connect(bus)
    o.start(t)
    o.stop(t + length)
  }
  private note(hz: number, level: number, duration: number, delay: number, end: number) {
    this.pulse(hz, level, duration, delay, end, this.scoreBus)
  }
  menu(report = false) {
    if (!this.ctx || this.muted) return
    const t = this.ctx.currentTime
    if (this.riding) {
      this.riding = false
      this.step = this.nextNote = 0
    }
    this.ambient.gain.setTargetAtTime(0, t, 0.08)
    this.levels()
    if (this.nextNote < t) this.nextNote = t + 0.015
    while (this.nextNote < t + 0.15) {
      const beat = this.step++ % 32,
        delay = this.nextNote - t
      const bass = (report ? [65.406, 49, 55, 43.654] : [55, 41.203, 65.406, 49])[beat >> 3]
      if (!(beat % 4)) this.note(bass, 0.11, 1.1, delay, 1)
      if (beat % 2 === 0)
        this.note(
          bass * 4 * 2 ** ([0, 7, 14, 15, 10, 7, 3, 12][(beat / 2) % 8] / 12),
          0.062,
          0.86,
          delay,
          1.003,
        )
      if (beat % 8 === 6) this.note(122, 0.09, 0.28, delay, 0.42)
      this.nextNote += 0.182
    }
  }
  // An original eight-bar loop. Schedule on the audio clock, with the
  // offbeat octave, counterline and double-time drum entering independently.
  private score(r: Run, t: number) {
    if (this.nextNote < t) this.nextNote = t + 0.016
    const flow = r.gates.flow,
      event = r.gates.event
    while (this.nextNote < t + 0.13) {
      const i = this.step++ % 128,
        delay = this.nextNote - t
      const bass = [55, 55, 41.203, 49, 55, 65.406, 41.203, 49][i >> 4]
      if (i % 4 === 0) {
        this.note(bass, 0.093, 0.47, delay, 1)
        this.note(event < 0 ? 132 : 108, 0.11, 0.21, delay, 0.31)
      }
      if (i % 8 === 6 || (flow >= 2 && i % 4 === 2)) this.note(bass * 2, 0.046, 0.16, delay, 1)
      if (i % 8 === 2 || (flow > 0 && i % 4 === 1) || (event > 0 && i % 2 === 1)) {
        const step = [0, 7, 15, 12, 19, 10, 7, 3][(i >> 1) % 8]
        this.note(bass * 4 * 2 ** (step / 12), 0.035 + Math.min(flow, 4) * 0.006, 0.39, delay, 1.002)
      }
      if ((flow >= 3 || event !== 0) && i % 2 === 1)
        this.note(event < 0 ? 88 : 660, 0.036, 0.088, delay, 0.47)
      this.nextNote += event ? 0.106 : 0.125
    }
    if (r.gates.lastPass !== this.pass) {
      this.pass = r.gates.lastPass
      const pass = r.gates.passes.at(-1)
      if (!pass) return
      this.whoosh.gain.setValueAtTime(0.01, t)
      this.whoosh.gain.linearRampToValueAtTime(0.66, t + 0.045)
      this.whoosh.gain.exponentialRampToValueAtTime(0.0001, t + 0.34)
      if (pass.kind === 'Cash-out') {
        this.pulse(154, 0.39, 0.44, 0, 0.32)
        for (const [i, freq] of [554, 659, 831, 1109, 1318, 1661].entries()) {
          this.pulse(freq, 0.22, 0.67, i * 0.062, 1)
          this.pulse(freq * 2.007, 0.074, 0.48, i * 0.062 + 0.012, 1)
        }
      } else if (pass.side === 'Long') this.pulse(370, 0.26, 0.32, 0, 2.4)
      else this.pulse(888, 0.26, 0.32, 0, 1 / 2.4)
    }
  }
  tick(r: Run, water = 0, contact = false, wind = 0) {
    if (!this.ctx) return
    const t = this.ctx.currentTime
    if (!this.riding) {
      this.riding = true
      this.step = this.nextNote = 0
      // The sustained throttle adds energy throughout a Moto run.
      this.ambient.gain.setTargetAtTime(r.course.mode === 'Moto' ? 0.6 : 1, t, 0.05)
    }
    this.levels()
    if (!this.muted) this.score(r, t)
    if (r.course.mode === 'Trail' && !r.air && !r.crash && r.speed > 2 && t > this.lastChain) {
      this.lastChain = t + 1 / Math.max(8, r.speed * 1.8)
      this.pulse(1150 + 90 * Math.sin(r.d), 0.087, 0.037, 0, 0.38, this.chain)
    }
    this.torrent.gain.setTargetAtTime(water * (0.88 + 0.14 * Math.sin(r.time * 5)), t, 0.095)
    this.spray.gain.setTargetAtTime(water ** 2 * (0.32 + 0.08 * Math.sin(r.time * 11)), t, 0.065)
    if (contact && !this.wet) {
      this.splash.gain.cancelScheduledValues(t)
      this.splash.gain.setValueAtTime(0.02, t)
      this.splash.gain.linearRampToValueAtTime(0.78, t + 0.032)
      this.splash.gain.exponentialRampToValueAtTime(0.0001, t + 0.84)
      this.pulse(138, 0.34, 0.47, 0, 0.29)
    }
    this.wet = contact
    const gate = r.gates.sequence.at(-1)
    if (gate && gate.t !== this.arrival && r.time >= gate.time + transit) {
      this.arrival = gate.t
      if (gate.direction && r.time < gate.time + transit + 0.21) {
        this.pulse(104, 0.38, 0.51, 0, 0.37)
        this.pulse(gate.direction > 0 ? 294 : 415, 0.13, 0.36, 0.015, gate.direction > 0 ? 2 : 0.5)
      }
    }
    if ((r.d < 37 || r.course.length - r.d < 48) && t > this.bell && !this.muted) {
      this.bell = t + 0.19 + hash(Math.floor(r.d)) * 0.22
      for (const f of [547, 841, 1267]) this.pulse(f, 0.047, 0.31, 0, 0.99)
    }
    this.wind.gain.setTargetAtTime(
      0.04 + wind * 0.13 + r.speed * 0.009 + (r.course.mode === 'Avalanche' ? 1 / (3 + r.gap) : 0),
      t,
      0.1,
    )
    this.rumble.gain.setTargetAtTime(avalanchePower(r.gap, r.time) * 3.3 + Math.abs(r.force) * 0.62, t, 0.043)
    this.grit.gain.setTargetAtTime(
      r.air || r.crash ? 0 : r.course.mode === 'Avalanche' ? 0.043 : 0.073,
      t,
      0.05,
    )
    this.carving.gain.setTargetAtTime(r.air || r.crash ? 0 : Math.abs(r.lean) * 0.1, t, 0.05)
    this.engine.gain.setTargetAtTime(
      r.course.mode === 'Moto' && !r.crash ? 0.063 + 0.072 * r.throttle : 0,
      t,
      0.03,
    )
    this.motor.frequency.setTargetAtTime(
      43 + 88 * r.throttle - 19 * r.brake + r.speed * 2.86 + 9 * r.wheelie + Math.sin(r.time * 31) * 2,
      t,
      0.06,
    )
    const danger =
      r.warning?.d ?? (r.gap < Math.max(8, 1.55 * r.closingSpeed) && r.closingSpeed > 0 && !r.crash ? -2 : -1)
    if (danger !== -1 && this.warning !== danger) {
      this.pulse(960, 0.45, 0.21)
      this.pulse(680, 0.4, 0.26, 0.18)
    }
    this.warning = danger
    if (r.crash && !this.lastHit) this.pulse(155, 0.7, 0.73)
    this.lastHit = !!r.crash
    if (r.wallet.pos && remaining(r.wallet.pos, r.time) <= 10 && t - this.lastBeat > 0.73) {
      this.pulse(81, 0.5, 0.16)
      this.pulse(71, 0.35, 0.18, 0.17)
      this.lastBeat = t
    }
  }
}
