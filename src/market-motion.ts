import { clamp, type Candle } from './course.ts'
import { sigma60 } from './score.ts'
import type { Session } from './replay.ts'

export const transit = 1.24

// Presentation only. Never inspect the unread portion of a replay tape.
// Older Daily courses have minute OHLC only. Do not invent micro-closes.
export class MarketMotion {
  history: Candle[] = []
  forming?: Candle
  closedAt = -10
  momentum = 0
  wind = 0
  drift = 0
  private seen = -1
  private target = 0
  private gust = 0
  private seed = false
  observe(s: Session) {
    const last = s.tape.at(-1)
    if (!last || this.seen === last[1].t) return
    const [frame, q] = last
    this.seen = q.t
    const micro = s.microBars.at(-1)
    const completed = micro ?? (q.bar && q.t >= q.bar.t + 59999 ? q.bar : undefined)
    if (!this.seed) {
      const cut = completed?.t ?? q.t
      this.history = s.run.wallet.v14 && s.track.closed ? [] : s.track.bars.filter((k) => k.t + 60000 <= cut).slice(-10)
      this.seed = true
    }
    for (const bar of micro ? s.microBars : completed ? [completed] : []) {
      if (bar.t <= (this.history.at(-1)?.t ?? -Infinity)) continue
      this.history.push(bar)
      if (this.history.length > 12) this.history.shift()
      this.closedAt = frame / 20
    }
    this.forming = q.forming ?? (!micro && q.bar !== completed ? q.bar : undefined)
    const bar = this.history.at(-1)
    if (!bar && !this.forming) return
    const scale = sigma60(q.median ?? s.run.wallet.median) * (micro ? 1 / Math.sqrt(12) : 1)
    const change = (k?: Candle) => (k ? (k.c / k.o - 1) / scale : 0)
    const live = change(this.forming),
      close = change(bar)
    this.target = Math.tanh(close * 0.68 + live * 0.55)
    this.gust = clamp(
      (Math.abs(close) + Math.abs(live)) * 0.24 + (s.run.wallet.vol * 0.11) / sigma60(s.run.wallet.median),
      0,
      1,
    )
  }
  advance(dt: number) {
    // 95% response in four seconds of the game clock.
    const gain = 1 - Math.exp(-dt * 0.75)
    this.momentum += (this.target - this.momentum) * gain
    this.wind += (clamp(this.gust * 0.62 - this.target * 0.38, 0, 1) - this.wind) * gain
    this.drift += dt * (0.29 + this.wind * 0.86)
  }
}
