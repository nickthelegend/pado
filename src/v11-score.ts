// Archived receipt math for v11 sessions and before/after comparisons only.
export function runScore(ride: number, status: number, entry: number, exit: number,
  side: number, sigmaPpm: number, ticks: number) {
  let riding = Math.max(0, Math.min(700, Math.trunc(ride)))
  if (status === 4) riding = 0
  if (status === 3) riding = Math.floor(riding / 2)
  let read = 0
  if (status === 1 && side && entry > 0 && exit > 0) {
    const gain = Math.max(0, (exit - entry) * (side === 1 ? 1 : -1))
    const scale = BigInt(entry) * BigInt(Math.max(150, Math.trunc(sigmaPpm)))
    const move = BigInt(gain) * 1000000n
    read = Number(((move < scale ? move : scale) * BigInt(Math.max(0, Math.min(1200, Math.trunc(ticks))))) / (4n * scale))
  }
  return { riding, read, score: riding + read }
}
export function ridePoints(ticks: number, passes: number, skills: number) {
  return Math.max(Number(ticks > 0), Math.min(700, Math.trunc(ticks / 5) + passes * 20 + Math.trunc(skills)))
}
export const TROPHY_SCORE = 400
