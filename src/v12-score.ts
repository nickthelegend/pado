// Integer arithmetic shared with motion.rs. Round the log curve once for
// each whole leverage on the ticket, then floor only the final Read.
export const TROPHY_SCORE = 400
export function readCap(leverage: number) {
  return Math.round(120 + (180 * Math.log(Math.min(50, Math.max(1, Math.trunc(leverage))))) / Math.log(50))
}
export function runScore(
  ride: number,
  status: number,
  entry: number,
  exit: number,
  side: number,
  sigmaPpm: number,
  ticks: number,
  leverage: number,
  net: number,
) {
  let riding = Math.max(0, Math.min(700, Math.trunc(ride)))
  if (status === 4) riding = 0
  if (status === 3) riding = Math.floor(riding / 2)
  let read = 0
  if (status === 1 && net > 0 && side && entry > 0 && exit > 0) {
    const gain = Math.max(0, (exit - entry) * (side === 1 ? 1 : -1))
    const scale = 3n * BigInt(entry) * BigInt(Math.max(150, Math.trunc(sigmaPpm)))
    const move = BigInt(gain) * 2000000n
    const hold = BigInt(Math.max(0, Math.min(1200, Math.trunc(ticks))))
    read = Number((BigInt(readCap(leverage)) * (move < scale ? move : scale) * hold) / (1200n * scale))
  }
  return { riding, read, score: riding + read }
}

