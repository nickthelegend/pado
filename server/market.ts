import { typical } from '../src/score.ts'
import { MicroBuilder } from '../src/micro.ts'
import WebSocket from 'ws'
import { coins, type Quote, type Track } from '../src/replay.ts'
import type { Candle } from '../src/logic.ts'
const futures = 'https://fapi.binance.com/fapi/v1/'
const symbol = (coin: string) => (coin === 'PEPE' ? '1000' : '') + coin + 'USDT'
const spot = ['https://api.binance.com/api/v3/', 'https://data-api.binance.vision/api/v3/']
async function get(url: string) {
  const r = await fetch(url, { signal: AbortSignal.timeout(6500) })
  if (!r.ok) throw Error('Binance ' + r.status)
  return r.json()
}
async function klines(coin: string, n: number, range: string) {
  for (const host of spot) {
    try {
      const rows = await get(host + 'klines?symbol=' + coin + 'USDT&interval=1m&limit=' + n + range)
      if (rows.length !== n) continue
      return rows.map(([t, o, h, l, c, v]: string[]): Candle => ({
        t: +t,
        o: +o,
        h: +h,
        l: +l,
        c: +c,
        v: +v,
      })) as Candle[]
    } catch {}
  }
  throw Error('Binance history unavailable')
}
export async function priorDay(coin: string, now: number) {
  const end = Math.floor(now / 60000) * 60000
  const [a, b] = await Promise.all([
    klines(coin, 1000, '&endTime=' + (end - 1)),
    klines(coin, 440, '&endTime=' + (end - 60000001)),
  ])
  const bars = [...b, ...a]
  if (bars.some((k, i) => k.t !== end - (1440 - i) * 60000)) throw Error('Incomplete daily window')
  return bars
}
export async function baseline(coin: string, now: number) {
  return typical(await priorDay(coin, now), now)
}
const legends = ['2024-08-05T01', '2024-03-05T19', '2025-10-10T21', '2025-10-10T20']
export function dailyTime(utc: number) {
  return Date.parse(legends[Math.floor(utc / 86400000) % legends.length] + ':00:00Z')
}
export async function history(coin: string, kind: Track['kind'], count: number, now: number) {
  const daily = kind === 'daily',
    start = daily ? dailyTime(now) : Math.floor(now / 60000) * 60000 - count * 60000
  const first = await klines(coin, Math.min(1000, count), '&startTime=' + start)
  const bars =
    count > 1000 ? first.concat(await klines(coin, count - 1000, '&startTime=' + (start + 60000000))) : first
  if (bars.some((k, i) => !(k.c > 0 && k.v! >= 0 && k.h >= k.l && k.t === start + i * 60000)))
    throw Error('Invalid Binance history')
  try {
    const rates = await get(
      futures +
        'fundingRate?symbol=' +
        symbol(coin) +
        '&startTime=' +
        (start - 86400000) +
        '&endTime=' +
        (start + count * 60000 - 1),
    )
    for (let i = 1; i < rates.length; i++) {
      const j = Math.floor((rates[i].fundingTime - start) / 60000)
      if (bars[j] && +rates[i].fundingRate * +rates[i - 1].fundingRate < 0) bars[j].flip = true
    }
  } catch {
    /* No funding data means no gates. */
  }
  return bars
}
export function blackSwan(old: number, current: number) {
  return old > 0 && Math.abs(current / old - 1) > 0.015 + 1e-12
}
export function markets(onQuote: (coin: string, q: Quote) => void, onAlert: (coin: string) => void) {
  const medians = new Map<string, number>()
  const refresh = () => {
    for (const coin of coins)
      void baseline(coin, Date.now())
        .then((value) => medians.set(coin, value))
        .catch(() => {})
  }
  refresh()
  setInterval(refresh, 60000)
  const builders = new Map(coins.map((c) => [c, new MicroBuilder()]))
  const latest = new Map<string, { mark: number; rate: number; funding: number; time: number }>()
  const history15 = new Map<string, Map<number, number>>()
  const seen = new Map<string, number>()
  const spotBars = new Map<string, Candle>()
  for (const coin of coins) {
    const m = new Map<number, number>()
    history15.set(coin, m)
    void klines(coin, 17, '')
      .then((bars) => {
        for (const k of bars) if (k.t + 60000 <= Date.now()) m.set(k.t + 59999, k.c)
      })
      .catch(() => {})
  }
  const connect = (
    host: string,
    stream: (coin: string) => string,
    read: (coin: string, data: any) => void,
  ) => {
    const ws = new WebSocket(host + coins.map(stream).join('/'), { handshakeTimeout: 9000 })
    ws.on('error', () => ws.terminate())
    ws.on('close', () => setTimeout(() => connect(host, stream, read), 3500))
    ws.on('message', (msg) => {
      const { data } = JSON.parse(msg.toString())
      const coin = coins.find((c) => symbol(c) === data?.s || c + 'USDT' === data?.s)
      if (coin && Math.abs(Date.now() - data.E) < 12000) read(coin, data)
    })
  }
  const mark = (coin: string, p: number, r: number, t: number, time: number) => {
    if (!(p > 0) || (latest.get(coin)?.time ?? 0) >= time) return
    latest.set(coin, { mark: p / (coin === 'PEPE' ? 1000 : 1), rate: r, funding: t, time })
    const bar = spotBars.get(coin)
    if (bar && Math.abs(time - (lastSpot.get(coin) ?? 0)) < 5500) publish(coin, bar, time, false)
  }
  connect(
    'wss://fstream.binance.com/market/stream?streams=',
    (c) => symbol(c).toLowerCase() + '@markPrice@1s',
    (coin, k) => mark(coin, +k.p, +k.r, k.T, k.E),
  )
  const lastSpot = new Map<string, number>()
  function publish(coin: string, bar: Candle, t: number, spotTick = true) {
    if (spotTick) {
      spotBars.set(coin, bar)
      lastSpot.set(coin, t)
    }
    if (t <= (seen.get(coin) ?? 0) || !(bar.c > 0)) return
    seen.set(coin, t)
    const m = history15.get(coin)!
    m.set(t, bar.c)
    let baseline = 0
    for (const key of m.keys()) {
      if (key < t - 960000) m.delete(key)
      else if (key <= t - 900000 && key > baseline) baseline = key
    }
    const p = latest.get(coin)
    const micro = builders.get(coin)!
    const q: Quote = {
      t,
      bar,
      spot: bar.c,
      mark: bar.c,
      micro: micro.closed,
      forming: micro.forming,
      tradeTime: micro.time,
      median: medians.get(coin),
    }
    if (p && Math.abs(t - p.time) < 12000)
      Object.assign(q, { mark: p.mark, rate: p.rate, funding: p.funding })
    onQuote(coin, q)
    if (blackSwan(m.get(baseline) ?? 0, bar.c)) onAlert(coin)
  }
  connect(
    'wss://stream.binance.com:9443/stream?streams=',
    (c) => c.toLowerCase() + 'usdt@kline_1m',
    (coin, { k, E }) => publish(coin, { t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v }, E),
  )
  connect(
    'wss://stream.binance.com:443/stream?streams=',
    (c) => c.toLowerCase() + 'usdt@aggTrade',
    (coin, trade) => {
      const b = builders.get(coin)!
      if (!b.push(trade)) return
      const bar = spotBars.get(coin)
      if (bar && trade.E - (lastSpot.get(coin) ?? 0) < 5500 && trade.T >= bar.t && trade.T < bar.t + 60000) {
        const c = +trade.p
        publish(coin, { ...bar, c, h: Math.max(bar.h, c), l: Math.min(bar.l, c) }, trade.E, false)
      }
    },
  )
  const poll = () => {
    for (const coin of coins) {
      if (Date.now() - (latest.get(coin)?.time ?? 0) > 6000)
        void get(futures + 'premiumIndex?symbol=' + symbol(coin))
          .then((p) => mark(coin, +p.markPrice, +p.lastFundingRate, +p.nextFundingTime, +p.time))
          .catch(() => {})
      if (Date.now() - (lastSpot.get(coin) ?? 0) > 5500)
        void klines(coin, 1, '')
          .then(([k]) => {
            if (Math.abs(k.t - Date.now()) < 80000) publish(coin, k, Date.now())
          })
          .catch(() => {})
    }
  }
  poll()
  setInterval(poll, 3500)
}
