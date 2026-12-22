import * as P from './phoenix.mjs'
import * as J from './jupiter.mjs'

const cache = new Map()
function timed(key, ttl, load) {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < ttl) return hit.promise
  const entry = {
    at: Date.now(),
    promise: load().catch((e) => {
      if (cache.get(key) === entry) cache.delete(key)
      throw e
    }),
  }
  cache.set(key, entry)
  return entry.promise
}
const samples = new Map(P.symbols.map((s) => [s, new Map()]))
export const latest = () =>
  timed('marks', 850, async () => {
    const marks = await P.stats()
    for (const s of marks) {
      const rows = samples.get(s.symbol)
      rows.set(Number(s.timestamp_ms), s.mark_price)
      if (rows.size > 1200) rows.delete(rows.keys().next().value)
    }
    return marks
  })
// The single stats response contains every instrument. Keep a buffer of
// timestamped marks while the player browses so the first 5s bars have wicks.
let samplingUntil = 0,
  sampling = false
export function sampleWhileActive() {
  samplingUntil = Date.now() + 90000
  if (sampling) return
  sampling = true
  const tick = async () => {
    if (Date.now() > samplingUntil) {
      sampling = false
      return
    }
    try {
      await latest()
    } catch (e) {
      console.warn('Phoenix mark sample unavailable')
    }
    setTimeout(tick, 1000).unref()
  }
  void tick()
}
export function group(rows, seconds) {
  const bins = new Map()
  for (const r of rows) {
    const t = Math.floor(r.t / (1000 * seconds)) * seconds * 1000
    if (!Number.isFinite(t) || ![r.o, r.h, r.l, r.c].every((n) => n > 0))
      throw Error('Invalid venue observation')
    const prev = bins.get(t)
    bins.set(t, {
      t,
      o: prev?.o ?? r.o,
      h: Math.max(prev?.h ?? r.h, r.h),
      l: Math.min(prev?.l ?? r.l, r.l),
      c: r.c,
    })
  }
  return [...bins.values()]
}
async function binance(symbol, interval, limit) {
  const r = await P.json(
    'https://data-api.binance.vision/api/v3/klines?symbol=' +
      symbol +
      'USDT&interval=' +
      interval +
      '&limit=' +
      limit,
  )
  return r.map(([t, o, h, l, c]) => ({ t, o: +o, h: +h, l: +l, c: +c }))
}
const history = new Map()
export async function tape(symbol, venue) {
  if (!P.symbols.includes(symbol)) throw Error('Unknown market')
  if (venue === 'Jupiter') {
    const [s, m] = await Promise.all([
      timed(symbol + 'bin', 1200, () => binance(symbol, '1s', 480)),
      timed(symbol + 'minute', 5000, () => binance(symbol, '1m', 90)),
    ])
    return { five: group(s, 5), minute: m, source: 'Binance spot' }
  }
  // Phoenix's native 5s candle endpoint can return an empty series. Bucket
  // actual Phoenix mark observations only, leaving gaps in sparse history.
  sampleWhileActive()
  const [, minute] = await Promise.all([
    latest(),
    timed(symbol + '1m', 7000, () => P.candles(symbol, '1m', 90 * 60000)),
  ])
  if (!history.has(symbol)) {
    const start_time = new Date(Date.now() - 3600000).toISOString()
    const { stats } = await P.json(
      'https://perp-api.phoenix.trade/v1/market/' +
        symbol +
        '/stats?timeframe=1s&limit=1000&start_time=' +
        start_time,
    )
    history.set(symbol, new Map(stats.map((s) => [Date.parse(s.timestamp), s.mark_price])))
  }
  const rows = history.get(symbol)
  for (const [time, price] of samples.get(symbol)) rows.set(time, price)
  while (rows.size > 1400) rows.delete(rows.keys().next().value)
  const bars = [...rows].sort((a, b) => a[0] - b[0]).map(([t, c]) => ({ t, o: c, h: c, l: c, c }))
  return { five: group(bars, 5).slice(-110), minute, source: 'Phoenix mark' }
}
export async function markets(main) {
  const [snap, marks, jup] = await Promise.all([
    timed('snapshot', 60000, P.snapshot),
    latest(),
    timed('jup', 7000, () => J.markets(main)).catch((e) => ({ error: e.message })),
  ])
  const rows = await Promise.all(
    snap.markets.map(async (m) => {
      const s = marks.find((a) => a.symbol === m.symbol)
      const spark = await timed(m.symbol + 'spark', 60000, async () =>
        (await P.candles(m.symbol, '1h', 24 * 3600000)).map((b) => b.c),
      )
      if (!s?.prev_day_mark_price || !spark.length || m.marketStatus !== 'active')
        throw Error(m.symbol + ' unavailable')
      return {
        symbol: m.symbol,
        venue: 'Phoenix',
        mark: s.mark_price,
        change: 100 * (s.mark_price / s.prev_day_mark_price - 1),
        max: Math.max(...m.leverageTiers.map((t) => t.maxLeverage)),
        fee: m.takerFee,
        exitFee: m.takerFee,
        spark,
        decimals: m.baseLotsDecimals,
      }
    }),
  )
  return { rows, jup }
}
