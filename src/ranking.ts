// ResultRow.rank is a u32. Never compare base58 text or use seat indices.
export function unpackRank(word: number) {
  return {
    riding: word & 1023,
    finish: (word >>> 10) & 2047,
    faults: (word >>> 21) & 31,
    leverage: word >>> 26,
  }
}
type Ranked = { score: number; rank: number; rideKey: Uint8Array }
export function compareRank(a: Ranked, b: Ranked) {
  const x = unpackRank(a.rank),
    y = unpackRank(b.rank)
  const diff = b.score - a.score || y.riding - x.riding || x.finish - y.finish || x.faults - y.faults
  if (diff) return diff
  for (let i = 0; i < 32; i++) if (a.rideKey[i] !== b.rideKey[i]) return a.rideKey[i] - b.rideKey[i]
  return 0
}
export function tieReason(a: Ranked, b?: Ranked) {
  if (!b || a.score !== b.score) return ''
  const x = unpackRank(a.rank),
    y = unpackRank(b.rank)
  if (x.riding !== y.riding) return 'Higher Ride'
  if (x.finish !== y.finish) return 'Earlier finish'
  if (x.faults !== y.faults) return 'Fewer crashes or scrapes'
  return 'Lower Ride account key'
}
export function standings<T extends { owner: any; score: number; rank: number }>(
  rows: T[],
  key: (owner: T['owner']) => Uint8Array,
) {
  return rows.map((r) => ({ ...r, rideKey: key(r.owner) })).sort(compareRank)
}
export function validExit(exit: number, quote: number, entry: number, liquidation: number) {
  const diff = BigInt(Math.abs(exit - quote))
  return diff * 100n <= BigInt(quote) && (!entry || diff * 10n <= BigInt(Math.abs(entry - liquidation)))
}
