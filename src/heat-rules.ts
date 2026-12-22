import { readCap } from './run-score.ts'
import { validExit } from './ranking.ts'

export const capLabel = (leverage: number) => `Ride 700 + Read up to ${readCap(leverage)} at ${leverage}×`
export function rankedEligible(lastDay: unknown, today: number) {
  const raw = Number(lastDay)
  const first = raw > 0xffffffff ? Math.floor(raw / 2 ** 32) : raw
  return Number.isSafeInteger(raw) && first >= 0 && first < today
}
export function validSnapshot(p: any) {
  if (p.status === 3 || p.status === 4) return true
  const age = Number(p.closed) - Number(p.published)
  return (p.status === 1 || p.status === 2) && Number(p.exitQuote) > 0 &&
    age >= -5 && age <= Math.min(60, p.settings.maxAge) &&
    validExit(Number(p.exit), Number(p.exitQuote), Number(p.entry), Number(p.liquidation))
}
