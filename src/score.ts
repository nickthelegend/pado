import { runScore as archive } from './v11-score.ts'
import { runScore as v12Score } from './v12-score.ts'
import { runScore } from './run-score.ts'
import type { Candle } from './course.ts'
import type { Position } from './exchange.ts'

export const sigmaFloor = 0.00015
export const sigma60 = (n: number) => (Number.isFinite(n) ? Math.max(sigmaFloor, n) : sigmaFloor)
// A typical minute is the median absolute simple return of completed minutes.
// Use the same units as the signed change on the position card.
export function typical(bars: Candle[], end: number) {
  end = Math.floor(end / 60000) * 60000
  const values = bars
    .filter((k) => k.t >= end - 86400000 && k.t + 60000 <= end && k.o > 0 && k.c > 0)
    .map((k) => Math.abs(k.c / k.o - 1))
    .sort((a, b) => a - b)
  return values.length
    ? sigma60((values[(values.length - 1) >> 1] + values[values.length >> 1]) / 2)
    : sigmaFloor
}
export const points = (n: number) => (n < 0 ? '−' : '+') + Math.abs(Math.round(n)).toLocaleString('en-US')
export const percent = (n: number) => (n < 0 ? '−' : '+') + (Math.abs(n) * 100).toFixed(3) + '%'
// v11 uses one score for the whole run, irrespective of how many fills
// the ledger contains. A previous trade cannot add another 300 points.
export function scorePosition(
  ride: number,
  p: Position | undefined,
  mark: number,
  ticks: number,
  status: number,
  net: number,
  v12 = true,
  ring?: number,
  v13 = true,
) {
  const entry = p?.entry ?? 0
  const scale = 1e8
  const change = p && entry ? (mark / entry - 1) * (p.side === 'Long' ? 1 : -1) : 0
  const sigma = sigma60(ring ?? p?.sigma ?? 0)
  const result = (v12 ? (v13 ? runScore : v12Score) : archive)(
    ride,
    status,
    Math.round(entry * scale),
    Math.round(mark * scale),
    p ? (p.side === 'Long' ? 1 : 2) : 0,
    Math.round(sigma * 1e6),
    ticks,
    p?.leverage ?? 1,
    net,
  )
  return {
    change,
    ratio: change / sigma,
    basePoints: result.read,
    marketPoints: result.read,
    ridePoints: result.riding,
    score: result.score,
    flow: 1,
  }
}
// Archived v6–v10 receipts only.
export function breakdown(p: Position, mark: number, multiplier: number, lost = false, weight = 1) {
  const change = (mark / p.entry - 1) * (p.side === 'Long' ? 1 : -1)
  const sigma = sigma60(p.sigma ?? 0)
  const ratio = change / sigma
  const flow = Math.max(1, Math.min(p.riskLanded ? 1.75 : 1.5, multiplier))
  const raw = lost ? -400 : 400 * Math.min(1, Math.max(-1, ratio))
  const marketPoints = Math.round(raw * (raw > 0 ? flow : 1) * weight)
  const ridePoints = Math.round(Math.min(600 * weight, Math.max(0, p.banked + p.bonus)))
  return {
    change,
    ratio,
    basePoints: Math.round(raw * weight),
    marketPoints,
    ridePoints,
    flow,
    score: marketPoints + ridePoints,
  }
}

// Flow is applied before rounding. Use the exact stored base when available,
// and assign the rounding remainder to Flow for pre-v7 receipts.
export function scoreLines(trades: import('./exchange.ts').Trade[], practice?: number) {
  let riding = 0,
    market = 0,
    flow = 0,
    deductions = 0
  const causes = new Set<string>()
  if (practice !== undefined)
    return { riding: practice, market, flow, deductions, cause: 'Riding only', total: practice }
  for (const t of trades) {
    if (t.voided) {
      causes.add('Hold under 60s · refunded')
      continue
    }
    riding += t.ridePoints ?? 0
    const pts = t.marketPoints ?? t.score
    if (t.lost) {
      deductions += pts
      causes.add(/price/i.test(t.reason) ? 'Liquidation' : t.reason === 'Forfeit' ? 'Forfeit' : 'Crash')
    } else {
      const base = t.basePoints ?? (pts > 0 ? Math.round(pts / (t.flow ?? 1)) : pts)
      market += base
      flow += pts - base
    }
  }
  return {
    riding,
    market,
    flow,
    deductions,
    cause: [...causes].join(' · '),
    total: riding + market + flow + deductions,
  }
}
