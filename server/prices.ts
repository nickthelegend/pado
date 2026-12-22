import { liquidation, type Position } from '../src/exchange.ts'
const hosts = ['https://api.binance.com', 'https://data-api.binance.vision']
export const markets = ['BTC', 'SOL', 'ETH']
type Second = { time: number; low: number; high: number; price: number }
export function parseSeconds(rows: unknown[][], first: number, count: number): Second[] {
  if (!Array.isArray(rows) || rows.length !== count) throw Error('Missing Binance seconds')
  return rows.map((row, i) => {
    const time = first + i,
      low = Number(row[3]),
      high = Number(row[2]),
      price = Number(row[4])
    if (
      row[0] !== time * 1000 ||
      row[6] !== time * 1000 + 999 ||
      !(low > 0 && low <= price && price <= high && Number.isFinite(high))
    )
      throw Error('Invalid Binance second')
    return { time, low, high, price }
  })
}
async function seconds(coin: string, first: number, count: number) {
  if (!markets.includes(coin)) throw Error('Select BTC, SOL or ETH')
  const path =
    '/api/v3/klines?symbol=' + coin + 'USDT&interval=1s&startTime=' + first * 1000 + '&limit=' + count
  for (const host of hosts)
    try {
      const r = await fetch(host + path, { signal: AbortSignal.timeout(4500) })
      if (r.ok) return parseSeconds(await r.json(), first, count)
    } catch {}
  throw Error('Incomplete Binance 1s history. Retry settlement.')
}
const latest = () => Math.floor(Date.now() / 1000) - 2
export async function entry(coin: string) {
  return (await seconds(coin, latest(), 1))[0]
}
export function breached(p: Position, row: Second) {
  if (p.product === 'Spot') return false
  const limit = liquidation(p, 0)
  return p.side === 'Long' ? row.low <= limit : row.high >= limit
}
export async function closePrice(coin: string, opened: number, p: Position, fundingAt?: number) {
  // Include every completed second after the attested close, even during a pause.
  const end = Math.max(opened, latest())
  let hit = false,
    last: Second | undefined
  for (let first = opened; first <= end; first += 1000) {
    const rows = await seconds(coin, first, Math.min(1000, end - first + 1))
    for (const row of rows) {
      const position = fundingAt && row.time * 1000 < fundingAt ? { ...p, funding: 0 } : p
      if (row.time > opened && breached(position, row)) hit = true
      last = row
    }
  }
  return { ...last!, hit }
}
