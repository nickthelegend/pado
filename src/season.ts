const day = 86400000
export const week = (utc: number) => Math.floor((utc + 3 * day) / (7 * day))
export function runDivision(score: number, runs = 0) {
  if (runs < 5) return 'Placement'
  return score >= 1000
    ? 'Diamond'
    : score >= 800
      ? 'Platinum'
      : score >= 600
        ? 'Gold'
        : score >= 350
          ? 'Silver'
          : 'Bronze'
}
export function standing(total: number, ahead: number) {
  return total < 20
    ? { total }
    : { total, place: ahead + 1, percentile: Math.round((100 * (total - ahead)) / total) }
}
export type Weekly = {
  runs: number
  place?: number
  before?: number
  best: number
  previous: string
  division: string
}

// Historic R thresholds for archived seasons.
export function division(score: number) {
  return score >= 100
    ? 'Diamond'
    : score >= 40
      ? 'Platinum'
      : score >= 15
        ? 'Gold'
        : score >= 5
          ? 'Silver'
          : 'Bronze'
}
