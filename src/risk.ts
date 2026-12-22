import { difficulty, type Candle } from './course.ts'

// One non-overlapping 60 s log return per completed Binance minute. The first
// observation uses that minute's open. Never bridge a hole or include a live bar.
export function median60(bars: Candle[], end: number) {
  const values: number[] = []
  for (const k of bars) {
    if (k.t < end - 86400000 || k.t + 60000 > end || !(k.o > 0 && k.c > 0)) continue
    const move = Math.abs(Math.log(k.c / k.o))
    if (Number.isFinite(move)) values.push(move)
  }
  if (!values.length) return 0
  values.sort((a, b) => a - b)
  return (values[(values.length - 1) >> 1] + values[values.length >> 1]) / 2
}

export function riskVol(realised: number, daily: number) {
  return Math.max(0.0002, Number.isFinite(realised) ? realised : 0, Number.isFinite(daily) ? daily : 0)
}
export const liquidationR = (leverage: number) => -Math.max(1, difficulty(leverage))
export function tradeR(net: number, stake: number, realised: number, daily: number, lossLeverage?: number) {
  if (lossLeverage !== undefined) return liquidationR(lossLeverage)
  return stake > 0 && Number.isFinite(net) ? net / (stake * riskVol(realised, daily)) : 0
}
export function formatR(value: number) {
  const n = Number.isFinite(value) ? Math.min(99.9, Math.max(-99.9, value)) : 0
  return (n < 0 ? '−' : '+') + Math.abs(n).toFixed(1)
}
