export const TROPHY_SCORE = 400
export const V14 = 1 << 20
export function gateSide(current: number, lane: number) {
  return lane === -1 ? 2 : lane === 1 ? 1 : current
}
export const V13 = 1 << 19
export function difficulty(l: number) {
  return l >= 50 ? 7 : l >= 40 ? 6 : l >= 30 ? 5 : l >= 25 ? 4 : l >= 20 ? 3 : l >= 10 ? 2 : l >= 1 ? 1 : 0
}
export const chasePenalty = [0, 0, 850, 1450, 1580, 1710, 1840, 1970]
export function readCap(leverage: number) {
  const l = Math.min(50, Math.max(1, Math.trunc(leverage)))
  return l < 10 ? 130 + 2 * (l - 1) : l < 20 ? 226 + (l - 10) : 270 + l - 20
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
  if (status >= 2 && status <= 4) riding = Math.floor(riding / 2)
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

// Millimetres and mm/s. The centre of either coloured lane is 3.55 m.
// A divider contact or clipping the outside post spoils the clean bonus.
export function gateQuality(x: number, speed: number, contact: boolean, world: number) {
  const error = Math.abs(Math.abs(x) - 3550)
  const scraped = contact || error > 1850
  const line = Math.max(0, 10 - Math.floor(error / 185))
  const pace = Math.max(0, Math.min(4, Math.floor((speed - [16000, 14000, 20000][world]) / 2000)))
  return { points: scraped ? Math.floor((line + pace) / 2) : line + pace + 3, scraped }
}
export function skillValue(skills: number) {
  const raw = Math.max(0, Math.min(570, Math.trunc(skills)))
  return raw - Math.floor((raw * raw * 144) / (570 * 570))
}
export function ridePoints(ticks: number, quality: number, skills: number) {
  const skill = skillValue(skills)
  return Math.max(
    Number(ticks > 0),
    Math.min(70, Math.floor((ticks * 70) / 1200)) + Math.max(0, Math.min(204, quality)) + skill,
  )
}
export const V12 = 1 << 18,
  CONTACT = 1 << 17
export const passes = (word: number) => word & 15
export const qualityPoints = (word: number) => (word >>> 4) & 511
export const scrapes = (word: number) => (word >>> 13) & 15
