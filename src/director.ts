import type { PerspectiveCamera } from 'three/webgpu'
import type { Run } from './logic'
export const motion = matchMedia('(prefers-reduced-motion: reduce)')
export type Shot = 'chase' | 'track' | 'drone' | 'helmet' | 'reverse' | 'bank' | 'orbit'
export const cuts: Shot[] = ['chase', 'drone', 'track', 'bank', 'orbit']
export class Director {
  shot: Shot = 'chase'
  replay = false
  progress = 0
  azimuth = 0
  elevation = 0
  radius = 5
  private side = 1
  private previous: Shot = 'chase'
  select(r: Run, first: boolean): Shot {
    if (this.shot === 'helmet' || this.shot === 'reverse') return this.shot
    if (motion.matches) return first ? 'helmet' : 'chase'
    if (this.shot !== 'chase') return this.shot
    if (first) return r.course.mode === 'Avalanche' ? 'reverse' : 'helmet'
    if (!this.replay || r.crash || r.wallet.v14) return 'chase'
    const age = r.time - r.gates.eventStart
    if (r.gates.event < 0 && age > 0.7 && age < 2.1) return 'drone'
    if (r.gates.event < 0 && age >= 2.1 && age < 5.4) return 'chase'
    if (r.time - r.gates.lastCash < 1) return 'bank'
    const t = r.time % 14
    return t >= 8 && t < 10.25 ? 'track' : t >= 11 && t < 12.6 ? 'helmet' : 'chase'
  }
  frame(cam: PerspectiveCamera, shot: Shot, r: Run, x: number, y: number, z: number, heading: number) {
    if (this.previous !== shot) {
      this.side = r.x > 0 ? -1 : 1
      this.previous = shot
    }
    if (shot === 'chase' || shot === 'helmet' || shot === 'reverse') return
    const side = this.side
    const t = this.progress
    const angle =
      shot === 'orbit'
        ? this.azimuth + (t - 0.5) * 2.4
        : shot === 'track'
          ? side * 1.15
          : shot === 'drone'
            ? side * 0.31
            : side * 2.78
    const radius = shot === 'orbit' ? this.radius : shot === 'drone' ? 13 : shot === 'track' ? 3.55 : 3.95
    const height =
      shot === 'drone' ? 10.5 : shot === 'track' ? 0.73 : shot === 'orbit' ? 2.1 + this.elevation : 1.34
    const cx = x + Math.sin(angle - heading) * radius,
      cz = z + Math.cos(angle - heading) * radius
    cam.position.set(cx, Math.max(y + height, r.course.height(-cz, cx - r.course.center(-cz)) + 0.52), cz)
    const lead = shot === 'drone' ? 4 : shot === 'track' ? 0.48 : 0
    cam.lookAt(x + Math.sin(heading) * lead, y + (shot === 'drone' ? -0.35 : 0.92), z - lead)
  }
}
