import * as T from 'three/webgpu'
import { positionLocal, sin, uniform, vec3, uv } from 'three/tsl'
import type { Landscape } from './landscape'
import type { Run } from './logic'

// Printed fabric between two fibreglass slalom poles. The hems stay fixed
// while the middle of the panel catches the wind.
const clockNode = () => uniform(0)
function panel(buy: boolean, clock: ReturnType<typeof clockNode>) {
  const group = new T.Group()
  const canvas = document.createElement('canvas')
  canvas.width = 768
  canvas.height = 320
  const ctx = canvas.getContext('2d')!
  const ink = buy ? '#008954' : '#ce1637'
  ctx.fillStyle = ink
  ctx.fillRect(0, 0, 768, 320)
  ctx.fillStyle = buy ? '#02cc81' : '#ff2448'
  ctx.fillRect(14, 10, 740, 300)
  ctx.fillStyle = ink
  ctx.fillRect(24, 23, 720, 274)
  ctx.fillStyle = '#ffffff'
  ctx.font = '800 200px "Barlow Semi Condensed", sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(buy ? 'BUY' : 'SHORT', 320, 230, 526)
  ctx.beginPath()
  ctx.moveTo(654, buy ? 97 : 223)
  ctx.lineTo(720, buy ? 215 : 105)
  ctx.lineTo(588, buy ? 215 : 105)
  ctx.fill()
  for (let i = 0; i < 768; i += 4) {
    ctx.fillStyle = 'rgba(0,0,0,' + (0.045 + 0.036 * Math.cos(i * 0.058)) + ')'
    ctx.fillRect(i, 0, 2, 320)
  }
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  const fabric = new T.MeshBasicNodeMaterial({
    map,
    side: T.DoubleSide,
    fog: false,
    transparent: true,
    depthWrite: false,
    depthTest: false,
  })
  const wave = sin(uv().x.mul(15).sub(clock.mul(4.2)).add(uv().y.mul(2)))
    .mul(sin(uv().x.mul(Math.PI)))
    .mul(0.105)
  fabric.positionNode = positionLocal.add(vec3(0, wave.mul(0.26), wave))
  const flag = new T.Mesh(new T.PlaneGeometry(4.12, 1.74, 22, 4), fabric)
  flag.position.y = 2.45
  flag.renderOrder = 4
  group.add(flag)
  const rods: T.Mesh[] = []
  const pole = new T.CylinderGeometry(0.033, 0.046, 3.65, 8)
  const carbon = new T.MeshStandardNodeMaterial({ color: 0x303947, metalness: 0.3 })
  for (const sign of [-1, 1]) {
    const rod = new T.Mesh(pole, carbon)
    rod.position.set(sign * 2.08, 1.68, 0)
    rod.castShadow = true
    rods.push(rod)
    group.add(rod)
    const sleeve = new T.Mesh(
      new T.CylinderGeometry(0.071, 0.092, 0.94, 8),
      new T.MeshBasicNodeMaterial({ color: buy ? 0x00b972 : 0xee1645 }),
    )
    sleeve.position.set(sign * 2.08, 0.45, 0)
    group.add(sleeve)
  }
  return { group, map, rods }
}
export class GateView {
  private proj = new T.Vector3()
  private clock = uniform(0)
  signs = [panel(false, this.clock), panel(true, this.clock)]
  constructor(private map: Landscape) {
    for (const sign of this.signs) map.scene.add(sign.group)
  }
  draw(r: Run, cam: T.PerspectiveCamera, _dt: number, warm: boolean) {
    this.clock.value = r.time
    const gate = r.gates.current
    // A future pair needs only its scheduled time, never an unread candle.
    const preview = r.wallet.v14 && r.gates.next < 12 && !gate && !r.crash
    const d = gate?.d ?? r.d + (preview ? Math.max(0, 3 + r.gates.next * 5 - r.time) * r.speed : 36)
    const dist = d - r.d
    const compact = cam.aspect < 0.85
    // At range, spread the flags so the two words remain legible. Ease
    // back to actual lane centres well before the steering decision.
    const span = 2 * Math.tan((cam.fov * Math.PI) / 360)
    const scale = Math.max(compact ? 0.68 : 1, (dist + 4) * span * (compact ? 0.043 : 0.041))
    for (const [i, sign] of this.signs.entries()) {
      const g = sign.group
      g.visible = warm || ((!!gate || preview) && dist > 0.85 && dist < 198 && !r.crash)
      if (!g.visible) continue
      const x = (i ? 1 : -1) * (3.55 + (scale - 1) * 2.75)
      g.position.set(r.course.center(d) + x, r.course.height(d, x) + this.map.bank(x, d), -d)
      // Guide sightlines on a switchback or behind the next lip. Near
      // the flags the real steering lanes take precedence.
      const k = T.MathUtils.smoothstep(dist, compact ? 5 : 10, compact ? 15 : 27)
      const v = this.proj.copy(g.position)
      v.y += 2.45 * scale
      v.project(cam)
      const side = i ? 1 : -1
      v.x += k * (side * (compact ? 0.54 : 0.235) - v.x) * 0.88
      v.y += k * (T.MathUtils.clamp(v.y, 0.07, 0.21) - v.y)
      v.unproject(cam)
      g.position.copy(v)
      g.position.y -= 2.45 * scale
      g.scale.setScalar(scale)
      for (const [j, rod] of sign.rods.entries()) {
        const edge = g.position.x - r.course.center(d) + (j ? 1 : -1) * 2.08 * scale
        const ground = r.course.height(d, edge) + this.map.bank(edge, d)
        const foot = Math.min(-0.15, (ground - g.position.y) / scale - 0.12)
        rod.scale.y = (3.505 - foot) / 3.65
        rod.position.y = (3.505 + foot) * 0.5
      }
      g.rotation.y = Math.atan2(cam.position.x - g.position.x, cam.position.z + d) * 0.72
    }
  }
  dispose() {
    for (const s of this.signs) s.map.dispose()
  }
}
