import { skillValue } from './run-score'
import { airtime, rhythm, skillFlow, skillPoints, styling, tricks } from './skills'
import type { Run } from './logic'

import { motion } from './director'

export function skillHud(node: HTMLElement, r: Run) {
  const t = Math.round(r.time * 20),
    phase = t % 100,
    cue = rhythm(r.skills & (1 << 26) ? r.course.seed : undefined, t, r.wallet.v13),
    air = airtime(r.skills)
  const trick = tricks[r.course.mode === 'Avalanche' ? 0 : r.course.mode === 'Trail' ? 1 : 2]
  const side = cue.side > 0 ? 'RIGHT' : 'LEFT'
  const raw = skillPoints(r.skills),
    pts = r.wallet.v12 ? skillValue(raw) : raw,
    prior = Number(node.dataset.pts ?? 0)
  if (pts > prior) {
    node.dataset.paid = String(t + 14)
    node.dataset.reward =
      (r.skills & (1 << 25)
        ? 'Near miss'
        : air
          ? 'Ollie'
          : phase === cue.carve
            ? 'Carve'
            : phase === cue.tuck
              ? 'Tuck'
              : raw - Number(node.dataset.raw ?? 0) >= 14
                ? trick
                : 'Clean') +
      ' +' +
      (pts - prior)
    if (!motion.matches)
      node.animate(
        [{ transform: 'scale(.94)' }, { transform: 'scale(1.055)', offset: 0.6 }, { transform: 'scale(1)' }],
        { duration: 210, easing: 'ease-out' },
      )
  }
  node.dataset.raw = String(raw)
  node.dataset.pts = String(pts)
  if (pts < prior) node.dataset.paid = '0'
  let tip = air
    ? styling(r.skills) || air > cue.style + 6
      ? 'RELEASE · LAND LEVEL'
      : air < cue.style
        ? 'GET READY'
        : trick.toUpperCase() + ' · T / B'
    : t < Number(node.dataset.paid)
      ? node.dataset.reward!
      : phase >= cue.lip && phase <= cue.end
        ? 'JUMP NOW'
        : phase > cue.tuck && phase < cue.lip
          ? 'LIP · ' + ((cue.lip - phase) / 20).toFixed(1) + ' s'
          : phase <= cue.carve || phase > cue.end
            ? 'STEER ' + side
            : 'TUCK · ↑'
  node.hidden = !!r.crash || !r.skills
  const value = tip + '   /   FLOW ×' + skillFlow(r.skills).toFixed(1)
  if (node.textContent !== value) node.textContent = value
  node.classList.toggle('now', (phase >= cue.lip && phase <= cue.end) || !!air)
}
