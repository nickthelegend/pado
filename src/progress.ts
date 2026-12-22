import { TROPHY_SCORE } from './run-score'
import { points } from './score'
import type { Session, Ghost } from './replay'
const storage = 'pado.garage.v3'
export const skins = ['Original', 'Glacier', 'Ember', 'Ultraviolet', 'Acid lime', 'Wild berry']
export const ranks = [0, 500, 2500, 10000]
export const garage: { earned: number; name: string; skin: number; number?: number; trophies: string[] } =
  JSON.parse(localStorage.getItem(storage) ?? 'null') ?? {
    earned: 0,
    name: 'Rider ' + crypto.getRandomValues(new Uint16Array(1))[0],
    skin: 0,
    trophies: [],
  }
export const saveGarage = () => localStorage.setItem(storage, JSON.stringify(garage))
export const rank = () => ranks.filter((v) => v <= garage.earned).length
export function promote(s: Session) {
  const { score, crashes } = s.result()
  garage.earned += Math.max(0, score)
  if (
    score >= TROPHY_SCORE &&
    !crashes &&
    s.ended &&
    s.track.kind !== 'live' &&
    s.run.wallet.trades.some((t) => !t.lost && !t.voided)
  ) {
    const bars = s.track.bars
    const day = new Date(bars[0].t).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    })
    const trophy =
      s.track.coin === '?'
        ? 'Survived the blind Drop'
        : 'Survived the ' + day + ' ' + s.track.coin + (bars.at(-1)!.c < bars[0].o ? ' dump' : ' rally')
    if (!garage.trophies.includes(trophy)) garage.trophies.push(trophy)
  }
  saveGarage()
}
export function personal(track: string, mode: string, ghost?: Ghost): Ghost | undefined {
  const key = 'pado.best.' + track + mode
  try {
    const best = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (
      ghost &&
      (!best || ghost.score > best.score || (ghost.score === best.score && ghost.survival > best.survival))
    ) {
      const keys = Object.keys(localStorage).filter((k) => k.startsWith('pado.best.'))
      if (keys.length >= 10) localStorage.removeItem(keys[0])
      localStorage.setItem(key, JSON.stringify({ ...ghost, name: 'Personal best' }))
    }
    return best
  } catch {
    return
  }
}
export function shareCard(s: Session) {
  const result = s.result()
  const grid = Array.from({ length: 10 }, (_, i) => {
    const frame = s.frames[Math.floor((i * s.frames.length) / 10)]
    return frame?.[7] === 1 ? '🟩' : frame?.[7] === -1 ? '🟥' : '⬛'
  }).join('')
  return (
    'PADO · ' +
    s.track.label +
    ' · ' +
    s.track.coin +
    ' / ' +
    s.run.course.mode +
    '\n' +
    grid +
    '\n' +
    'Run Score ' +
    points(result.score) +
    ' pts · ' +
    Math.floor(result.survival) +
    's survival · ' +
    result.crashes +
    ' crashes'
  )
}
