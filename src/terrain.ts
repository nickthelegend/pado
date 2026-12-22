export function grade(open: number, close: number) {
  return open > 0 ? Math.sign(close - open) * Math.min(3, 1 + Math.floor(Math.abs(close - open) * 20000 / open)) : 0
}
export function tailwind(bank: number, side: number) {
  return side === (bank > 0 ? 1 : 2) ? Math.abs(bank) : 0
}
export function terrainSigma(grades: number[]) {
  return Math.max(150, Math.trunc(grades.reduce((sum, n) => sum + Math.abs(n), 0) * 173 / Math.max(1, grades.length)))
}
// Exact gate bands and optional flip time survive ring rotation on the Ride.
// Bit zero is the existing permission flag. Directions come from reveal.
export function unpackTerrain(bytes: ArrayLike<number>) {
  const path = Array.from(bytes).reduceRight((a, n) => a * 256 + n, 0)
  const grades = Array.from({length: 12}, (_,i) => ((Math.floor(path / 2 ** (1 + i * 3)) + 4) & 7) - 4)
  return {grades, flip: Math.floor(path / 2 ** 37)}
}

// Sum absolute five-second returns before quantizing the visual grade.
// The ring rotates, so the ER retains this aggregate on the Ride.
export function movePpm(open: number, close: number) {
  return open > 0 ? Number(BigInt(Math.abs(close - open)) * 1000000n / BigInt(open)) : 0
}
export function ringSigma(sum: number, count: number) {
  return Math.max(150, Math.floor(sum * 3464 / (1000 * Math.max(1, count))))
}
