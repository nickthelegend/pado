import type { Run } from './logic'
import type { World } from './world'
import { cuts as shots, motion } from './director'
import type { Session } from './replay'
import type { Sound } from './audio'
import { points, percent } from './score'
import { storyboard } from './storyboard'
import { price } from './ticket'

type Sample = { at: number; pose: Run; mark: number; caption: string }
export class Clip {
  canvas = document.createElement('canvas')
  freeze = document.createElement('canvas')
  g = this.canvas.getContext('2d', { alpha: false })!
  samples: Sample[] = []
  best = 0
  surge = -1
  surgeName = 'THE MOVE'
  pruned = 0
  close = -1
  peak = -1
  last = -1
  saves = 0
  trades = 0
  opening = ''
  ending = ''
  recording?: MediaRecorder
  bus?: MediaStreamAudioDestinationNode
  audio?: Promise<Blob>
  epoch = 0
  sound: Sound
  constructor(
    sound: Sound,
    private world: World,
  ) {
    this.sound = sound
    this.canvas.width = 360
    this.canvas.height = 640
    if (
      !window.MediaRecorder ||
      !sound.ctx ||
      !MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ||
      !MediaRecorder.isTypeSupported('video/webm')
    )
      return
    const bus = (this.bus = sound.ctx.createMediaStreamDestination())
    sound.master.connect(bus)
    const rec = (this.recording = new MediaRecorder(bus.stream, { mimeType: 'audio/webm;codecs=opus' }))
    const chunks: Blob[] = []
    this.audio = new Promise((resolve) => {
      rec.ondataavailable = (e) => chunks.push(e.data)
      rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType }))
    })
  }
  capture(source: HTMLCanvasElement, s: Session, victory = false) {
    if ((!victory && this.last === s.frames.length) || !s.frames.length) return
    this.last = s.frames.length
    const c = this.sound.ctx!,
      rec = this.recording
    if (rec && rec.state === 'inactive') {
      this.epoch = c.currentTime
      rec.start(500)
    }
    const at = c.currentTime - this.epoch,
      r = s.run,
      p = r.wallet.pos
    if (p && !this.opening) this.opening = (p.side === 'Long' ? 'UP' : 'DOWN') + '   ' + p.leverage + '×'
    if (r.gates.event && this.surge < 0) {
      this.surge = at
      this.surgeName = r.gates.event > 0 ? 'LAUNCH' : r.edge.toUpperCase()
    }
    if (r.saves > this.saves || r.wallet.trades.length > this.trades) {
      this.close = at
      this.ending =
        r.saves > this.saves ? 'SHARD BROKEN' : r.wallet.trades.at(-1)?.lost ? 'LIQUIDATED' : 'TRADE CLOSED'
      this.trades = r.wallet.trades.length
      this.saves = r.saves
    }
    if (victory) {
      this.close = at
      this.ending = r.wallet.trades.some((t) => !t.lost && !t.voided) ? 'CASH OUT' : 'FINISH'
    }
    const rank = r.crash
      ? 100 - Math.abs(r.crash - 1.8)
      : r.gates.event < 0 && r.time - r.gates.eventStart > 2.7 && r.time - r.gates.eventStart < 4.14
        ? 78 - r.gap - Math.abs(r.time - r.gates.eventStart - 3.27) * 9
        : r.air * 4 + Math.abs(r.lean)
    if (rank > this.peak) {
      this.peak = rank
      this.best = at
      if (!this.freeze.width || this.freeze.width !== source.width || this.freeze.height !== source.height) {
        this.freeze.width = source.width
        this.freeze.height = source.height
      }
      this.freeze.getContext('2d')!.drawImage(source, 0, 0)
    }
    if (!rec) return
    // Retain simulation samples only. Render camera cuts after play, never
    // changing the live rider's camera or issuing a second in-run render.
    const pose: Run = Object.assign(Object.create(r), r)
    pose.gates = Object.assign(Object.create(r.gates), r.gates, {
      sequence: r.gates.sequence.slice(),
      passes: r.gates.passes.slice(),
    })
    pose.wallet = Object.assign(Object.create(r.wallet), r.wallet, { pos: p && { ...p } })
    pose.coach = false
    const move = p ? (s.price / p.entry - 1) * (p.side === 'Long' ? 1 : -1) : 0
    this.samples.push({
      at,
      pose,
      mark: s.price,
      caption: price(s.price) + (p ? '    ' + percent(move) : ''),
    })
    // Bound memory on long rides. Preserve the opening, event, highlight,
    // settlement and last six seconds, including audio-clock pauses.
    if (this.last - this.pruned >= 100) {
      this.pruned = this.last
      this.samples = this.samples.filter(
        (f) =>
          f.at < 2.5 ||
          f.at > at - 6 ||
          Math.abs(f.at - this.best) < 5 ||
          Math.abs(f.at - this.surge) < 4 ||
          Math.abs(f.at - this.close) < 2.2,
      )
    }
  }
  stop() {
    if (this.recording?.state === 'recording') this.recording.stop()
    if (this.bus) {
      this.sound.master.disconnect(this.bus)
      this.bus.stream.getTracks().forEach((t) => t.stop())
      this.bus = undefined
    }
  }
  async encode(s: Session, code: string, signature?: string) {
    this.stop()
    const samples = this.samples,
      ctx = this.sound.ctx
    if (!samples.length || !ctx || !this.audio) throw Error('Recording unavailable')
    const audio = await ctx.decodeAudioData(await (await this.audio).arrayBuffer())
    const mix = ctx.createMediaStreamDestination(),
      stream = this.canvas.captureStream(20)
    stream.addTrack(mix.stream.getAudioTracks()[0])
    const cuts = storyboard(samples.at(-1)!.at, this.surge, this.best, this.close)
    const rate = (index: number) => (!motion.matches && index === 3 && this.close >= 0 ? 0.55 : 1)
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm', videoBitsPerSecond: 2600000 })
    const chunks: Blob[] = []
    const output = new Promise<Blob>((resolve, reject) => {
      recorder.ondataavailable = (e) => chunks.push(e.data)
      recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }))
      recorder.onerror = reject
    })
    const draw = async (t: number) => {
      const j = cuts.filter((k) => t >= k.start).length - 1,
        cut = cuts[j]
      const when = cut.from + (t - cut.start) * rate(j)
      const frame = samples.filter((k) => k.at <= when).at(-1) ?? samples[0]
      if (this.world.run !== r || !this.world.air) throw Error('Ride closed')
      const director = this.world.director
      director.shot = shots[j]
      director.progress = (t - cut.start) / cut.duration
      this.world.price = frame.mark
      this.world.draw(t === 0 ? 0 : 0.05, 1, false, frame.pose)
      const img = this.world.renderer.domElement
      const w = Math.min(img.width, (img.height * 9) / 16),
        h = (w * 16) / 9
      const g = this.g
      g.drawImage(img, (img.width - w) / 2, (img.height - h) / 2, w, h, 0, 0, 360, 640)
      const gradient = g.createLinearGradient(0, 0, 0, 640)
      gradient.addColorStop(0, '#050b15cb')
      gradient.addColorStop(0.35, '#050b1500')
      gradient.addColorStop(1, '#050b15ed')
      g.fillStyle = gradient
      g.fillRect(0, 0, 360, 640)
      g.textAlign = 'left'
      g.fillStyle = '#c2ff46'
      g.font = '800 25px "Barlow Semi Condensed"'
      g.fillText('PADO   /   ' + r.course.mode.toUpperCase(), 20, 41)
      g.font = 'bold 15px "Barlow Semi Condensed"'
      g.fillStyle = 'white'
      g.fillText(s.track.coin + ' / pUSD    ' + frame.caption, 20, 68, 316)
      const title = [
        this.opening || 'FREE RIDE',
        this.surgeName,
        'ON THE EDGE',
        this.ending || 'THE FINISH',
        points(s.result().score) + ' PTS',
      ][j]
      g.font = '800 61px "Barlow Semi Condensed"'
      g.fillText(title, 18, 539, 324)
      g.font = 'bold 16px "Barlow Semi Condensed"'
      g.fillStyle = '#c2ff46'
      g.fillText(
        j === 4 && code
          ? 'BEAT THIS DROP    /c/' + code
          : s.track.arena
            ? 'LOCAL pUSD   /   PLAY MONEY'
            : 'pUSD   /   ' + s.track.label.toUpperCase(),
        20,
        574,
        325,
      )
      g.fillRect(20, 598, (320 * t) / 12, 3)
      if (signature && j === 4) {
        g.font = '10px monospace'
        g.fillStyle = 'white'
        g.fillText(signature.slice(0, 44), 20, 617)
        g.fillText(signature.slice(44), 20, 631)
      }
    }
    const r = s.run
    await draw(0)
    await ctx.resume()
    recorder.start()
    const start = performance.now(),
      epoch = ctx.currentTime
    for (const [index, cut] of cuts.entries()) {
      const node = ctx.createBufferSource()
      node.buffer = audio
      node.connect(mix)
      node.playbackRate.value = rate(index)
      node.start(epoch + cut.start, cut.from, cut.duration * rate(index))
    }
    try {
      while (performance.now() - start < 12000) {
        const i = Math.floor((performance.now() - start) / 50)
        await draw(i / 20)
        await new Promise((resolve) =>
          setTimeout(resolve, Math.max(1, start + 50 * (i + 1) - performance.now())),
        )
      }
    } finally {
      if (this.world.run === r) this.world.director.shot = 'chase'
      recorder.stop()
      stream.getTracks().forEach((t) => t.stop())
    }
    return output
  }
}
