import type { Candle } from './logic'
export function plot(
  el: HTMLCanvasElement,
  bars: Candle[],
  color: string,
  progress?: number,
  entry?: number,
  micro?: { gates: { t: number; direction: number }[]; forming?: Candle; recent: Candle[] },
) {
  const mini = progress === undefined
  const w = el.clientWidth,
    h = el.clientHeight
  if (!w || !h || !bars.length) return
  const scale = Math.min(2, devicePixelRatio)
  el.width = w * scale
  el.height = h * scale
  const g = el.getContext('2d')!
  g.scale(scale, scale)
  if (micro) {
    // Context on the left and individually timestamped five-second bars on
    // the right. No OHLC interpolated between actual aggregate trade buckets.
    const recent = micro.recent.slice(-12)
    const minute = bars.slice(-14, -1)
    const latest = micro.forming
    const five = latest ? [...recent, latest] : recent
    const split = Math.round(w * 0.46)
    function draw(data: Candle[], start: number, end: number, seconds = false) {
      if (!data.length) return
      const lo = Math.min(...data.map((k) => k.l)),
        hi = Math.max(...data.map((k) => k.h))
      const y = (v: number) => 5 + (h - 21) * (hi === lo ? 0.5 : (hi - v) / (hi - lo))
      const dx = (end - start) / (seconds ? 13 : data.length)
      data.forEach((k, i) => {
        const x = Math.floor(end - (data.length - i - 0.5) * dx)
        const forming = seconds && k === latest
        if (forming) {
          g.fillStyle = '#c2ff4629'
          g.fillRect(x - dx * 0.5, 0, dx, h)
        }
        g.fillStyle = k.c >= k.o ? '#56efaf' : '#ff6476'
        g.fillRect(x, y(k.h), 1, Math.max(1, y(k.l) - y(k.h)))
        g.fillRect(x - dx * 0.31, y(Math.max(k.c, k.o)), dx * 0.62, Math.max(2, Math.abs(y(k.c) - y(k.o))))
        if (seconds && micro!.gates.some((pair) => pair.t === k.t)) {
          g.fillStyle = '#ceff6e'
          g.beginPath()
          g.moveTo(x, h - 11)
          g.lineTo(x + 3.6, h - 7)
          g.lineTo(x, h - 3)
          g.lineTo(x - 3.6, h - 7)
          g.fill()
        }
      })
    }
    draw(minute, 0, split - 4)
    g.fillStyle = '#ffffff44'
    g.fillRect(split, 0, 1, h - 4)
    draw(five, split + 4, w, true)
    return
  }
  const step = Math.ceil(bars.length / (mini ? w / 3 : w / 4))
  const data: Candle[] = []
  for (let i = 0; i < bars.length; i += step) {
    const a = bars.slice(i, i + step)
    data.push({
      ...a[0],
      c: a.at(-1)!.c,
      h: Math.max(...a.map((k) => k.h)),
      l: Math.min(...a.map((k) => k.l)),
    })
  }
  const min = Math.min(entry ?? Infinity, ...data.map((k) => (mini ? k.c : k.l))),
    max = Math.max(entry ?? 0, ...data.map((k) => (mini ? k.c : k.h)))
  const y = (v: number) => 5 + ((h - 10) * (max - v)) / (max - min || 1),
    dx = (w - 10) / (data.length - 1)
  if (mini) {
    g.beginPath()
    data.forEach((k, i) => g.lineTo(3 + i * dx, y(k.c)))
    g.lineJoin = 'round'
    g.strokeStyle = color
    g.lineWidth = 1.55
    g.stroke()
    const fill = g.createLinearGradient(0, 0, 0, h)
    fill.addColorStop(0, color + '51')
    fill.addColorStop(1, color + '00')
    g.lineTo(w, h)
    g.lineTo(0, h)
    g.fillStyle = fill
    g.fill()
    g.fillStyle = color
    g.beginPath()
    g.arc(w - 7, y(data.at(-1)!.c), 3, 0, 7)
    g.fill()
    return
  }
  g.fillStyle = '#ffffff22'
  for (let i = 1; i < 4; i++) g.fillRect(0, (i * h) / 4, w, 1)
  data.forEach((k, i) => {
    const x = 4 + i * dx
    g.fillStyle = k.c >= k.o ? '#51edaa' : '#ff626c'
    g.fillRect(x, y(k.h), 1, Math.max(1, y(k.l) - y(k.h)))
    g.fillRect(x - dx * 0.32, y(Math.max(k.o, k.c)), dx * 0.7, Math.max(1, Math.abs(y(k.o) - y(k.c))))
  })
  if (entry) {
    g.strokeStyle = '#ffc855'
    g.setLineDash([4, 3])
    g.beginPath()
    g.moveTo(0, y(entry))
    g.lineTo(w, y(entry))
    g.stroke()
  }
  const x = 4 + progress * (w - 10)
  g.fillStyle = color
  g.fillRect(x, 0, 1, h)
  g.beginPath()
  g.arc(x, y(bars[Math.min(bars.length - 1, Math.floor(progress * bars.length))].c), 3.5, 0, 7)
  g.fill()
}
