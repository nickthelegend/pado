import { typical } from './score'
import { MicroBuilder } from './micro'
import type { Candle } from './logic'
export const periods = { '15m': 15, '1h': 60, '4h': 240, '24h': 1440 }
export type Period = keyof typeof periods
const hosts = ['https://api.binance.com', 'https://data-api.binance.vision']
async function get(path: string) {
  for (const host of hosts) {
    try {
      const res = await fetch(host + '/api/v3/' + path, {
        signal: AbortSignal.timeout(5500),
        cache: 'no-store',
      })
      if (res.ok) return await res.json()
    } catch {
      /* next host */
    }
  }
  throw Error('Binance market data unavailable')
}
function parse(rows: string[][]): Candle[] {
  if (!Array.isArray(rows) || !rows.length) throw Error('Empty history')
  return rows.map(([t, o, h, l, c, v]) => ({ t: +t, o: +o, h: +h, l: +l, c: +c, v: +v }))
}
export class Feed {
  symbol = 'SOL'
  period: Period = '1h'
  candles: Candle[] = []
  updated = 0
  high = 0
  low = 0
  dayOpen = 0
  median = 0
  state: 'loading' | 'ok' | 'error' = 'loading'
  socket?: WebSocket
  micro = new MicroBuilder()
  epoch = 0
  timer = 0
  streaming = false
  get price() {
    return this.candles.at(-1)?.c
  }
  get change() {
    return (this.price! / this.dayOpen - 1) * 100
  }
  get fresh() {
    return this.state === 'ok' && Date.now() - this.updated < 16000
  }
  constructor(public changed: () => void) {}
  async connect(symbol: string, period: Period) {
    const token = ++this.epoch
    this.socket?.close()
    this.micro = new MicroBuilder()
    clearInterval(this.timer)
    this.streaming = false
    this.symbol = symbol
    this.period = period
    this.state = 'loading'
    this.changed()
    const pair = symbol + 'USDT',
      q = 'klines?symbol=' + pair + '&interval=1m&limit='
    try {
      const [last, ticker] = await Promise.all([
        get(q + Math.min(1000, periods[period])),
        get('ticker/24hr?symbol=' + pair),
      ])
      let bars = parse(last)
      if (periods[period] > 1000) bars = [...parse(await get(q + '440&endTime=' + (bars[0].t - 1))), ...bars]
      if (token !== this.epoch) return
      if (
        !(ticker.openPrice > 0) ||
        bars.length !== periods[period] ||
        bars.some((k, i) => !(k.c > 0) || (i && k.t - bars[i - 1].t !== 60000)) ||
        Math.abs(Date.now() - bars.at(-1)!.t) > 90000
      )
        throw Error('Invalid or stale prices')
      this.high = +ticker.highPrice
      this.low = +ticker.lowPrice
      this.dayOpen = +ticker.openPrice
      this.candles = bars
      this.updated = Date.now()
      this.state = 'ok'
      this.changed()
    } catch {
      if (token === this.epoch) {
        this.state = 'error'
        this.changed()
      }
      return
    }
    const baseline = async () => {
      const end = Math.floor(Date.now() / 60000) * 60000
      try {
        const [a, b] = await Promise.all([
          get(q + '1000&endTime=' + (end - 1)),
          get(q + '440&endTime=' + (end - 60000001)),
        ])
        const bars = [...parse(b), ...parse(a)]
        if (
          token === this.epoch &&
          bars.length === 1440 &&
          bars.every((k, i) => k.t === end - (1440 - i) * 60000)
        ) {
          this.median = typical(bars, end)
          this.changed()
        }
      } catch {
        /* retain last complete window during a REST outage */
      }
    }
    this.median = 0
    void baseline()
    const update = (k: Candle, time: number) => {
      if (token !== this.epoch || !(k.c > 0) || time < this.updated - 1000) return
      const prev = this.candles.at(-1)!
      if (k.t === prev.t) this.candles[this.candles.length - 1] = k
      else if (k.t === prev.t + 60000) this.candles.push(k)
      else if (k.t > prev.t) {
        this.state = 'error'
        this.changed()
        return
      } else return
      this.updated = time
      this.state = 'ok'
      this.changed()
    }
    const listen = () => {
      try {
        const ws = (this.socket = new WebSocket(
          'wss://stream.binance.com:443/stream?streams=' +
            pair.toLowerCase() +
            '@kline_1m/' +
            pair.toLowerCase() +
            '@aggTrade',
        ))
        ws.onmessage = (e) => {
          if (token !== this.epoch) return
          const { data } = JSON.parse(e.data)
          const { k, E } = data
          if (data.e === 'aggTrade' && this.micro.push(data)) {
            const current = this.candles.at(-1)!
            if (E > this.updated && data.T >= current.t && data.T < current.t + 60000) {
              const c = +data.p
              update({ ...current, c, h: Math.max(current.h, c), l: Math.min(current.l, c) }, E)
            }
          }
          if (k) {
            this.streaming = true
            update({ t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v }, E)
          }
        }
        ws.onclose = () => {
          if (token === this.epoch) this.streaming = false
        }
      } catch {
        this.streaming = false
      }
    }
    listen()
    let busy = false,
      n = 0
    this.timer = window.setInterval(async () => {
      n++
      if (n % 20 === 0) void baseline()
      if (n % 10 === 0) {
        if (!this.socket || this.socket.readyState === 3) listen()
        get('ticker/24hr?symbol=' + pair)
          .then((t) => {
            if (token === this.epoch && t.openPrice > 0) {
              this.dayOpen = +t.openPrice
              this.high = +t.highPrice
              this.low = +t.lowPrice
            }
          })
          .catch(() => {})
      }
      if (!this.fresh) {
        this.state = 'error'
        this.changed()
      }
      if (busy || (this.streaming && Date.now() - this.updated < 5300)) return
      busy = true
      try {
        const bars = parse(await get(q + '2'))
        for (const k of bars)
          if (k.t >= this.candles.at(-1)!.t && Date.now() - k.t < 90000) update(k, Date.now())
      } catch {
        /* stale guard freezes play */
      } finally {
        busy = false
      }
    }, 3000)
  }
}
