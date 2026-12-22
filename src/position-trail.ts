import * as T from 'three/webgpu'
import { uv, smoothstep, sin, uniform, vec3, mix, float } from 'three/tsl'
import { clamp, liquidation, pnl, type Run } from './logic'

// One continuous strip in world space. Width is sampled across the strip
// so the core, halo and loose strands only require a single transparent pass.
export class PositionTrail {
  confirmedEntry = 0
  liquidated = false
  private path = Array.from({ length: 42 }, () => new T.Vector3())
  private count = 0
  private sample = -1
  private epoch = -1
  private dye = uniform(new T.Color())
  private danger = uniform(0)
  private profit = uniform(0)
  private clock = uniform(0)
  private mesh: T.Mesh<T.PlaneGeometry, T.MeshBasicNodeMaterial>
  constructor(scene: T.Scene) {
    const mat = new T.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      fog: false,
    })
    mat.forceSinglePass = true
    const v = uv(),
      x = v.x.sub(0.5).mul(2).abs()
    const core = smoothstep(0.23, 0.42, x).oneMinus(),
      halo = smoothstep(0.22, 0.99, x).oneMinus()
    const phase = sin(v.y.mul(55).sub(this.clock.mul(21)).add(x.mul(25)))
    const loose = smoothstep(0.14, 0.51, phase).mul(0.92).add(0.08)
    const flutter = sin(this.clock.mul(46)).mul(0.37).add(0.62)
    mat.colorNode = this.dye.mul(this.profit.mul(1.41).add(0.95)).add(
      vec3(0.068)
        .mul(core)
        .mul(this.profit)
        .mul(smoothstep(0.05, 0.21, x).oneMinus()),
    )
    mat.opacityNode = core
      .mul(0.79)
      .add(halo.mul(0.31))
      .mul(smoothstep(0, 0.56, v.y))
      .mul(mix(float(1), loose.mul(flutter), this.danger))
    this.mesh = new T.Mesh(new T.PlaneGeometry(1, 1, 1, this.path.length - 1), mat)
    this.mesh.renderOrder = 2
    this.mesh.frustumCulled = false
    scene.add(this.mesh)
  }
  draw(r: Run, root: T.Vector3, price: number, warm: boolean) {
    // The live arena may have a confirmed Pyth fill before its next input frame.
    // Keep that basis local to the rendering. Recorded runs use their own ledger.
    const open = this.liquidated ? undefined : r.wallet.pos
    const p = open && this.confirmedEntry > 0 ? { ...open, entry: this.confirmedEntry } : open,
      mesh = this.mesh
    mesh.visible = !!p || warm
    if (!p) {
      this.count = 0
      mesh.geometry.setDrawRange(0, warm ? 6 : 0)
      return
    }
    if (p.start !== this.epoch) {
      this.epoch = p.start
      this.count = 0
    }
    const points = this.path
    if (!this.count || r.time - this.sample >= 0.018) {
      this.count = Math.min(this.count + 1, points.length)
      for (let i = this.count - 1; i > 0; i--) points[i].copy(points[i - 1])
      this.sample = r.time
    }
    points[0].copy(root)
    const sign = p.side === 'Long' ? 1 : -1
    this.dye.value.setHex(sign > 0 ? 0x00ff76 : 0xff1537)
    this.profit.value = Number(pnl(p, price) > 0)
    const liq = liquidation(p, r.wallet.balance)
    const risk = (this.danger.value =
      p.product === 'Spot'
        ? 0
        : clamp(1 - Math.abs(price - liq) / Math.max(0.0000001, 0.34 * Math.abs(p.entry - liq)), 0, 1))
    this.clock.value = r.time
    const pos = mesh.geometry.attributes.position
    for (let i = 0; i < this.count; i++) {
      const point = points[i],
        u = i / (points.length - 1),
        offset = point.z - root.z
      const w = (0.062 + 0.032 * Math.sqrt(p.leverage)) * (1 - u * 0.68)
      const x =
        point.x + sign * (0.19 + Math.min(1.32, offset * 0.182)) + 0.071 * Math.sin(19 * u - r.time * 6)
      const y =
        point.y +
        (r.course.mode === 'Avalanche' ? 0.67 : 0.94) -
        Math.min(0.39, offset * 0.107) +
        0.063 * Math.sin(25 * u - r.time * 4) +
        risk * 0.08 * Math.sin(91 * u + r.time * 18)
      pos.setXYZ(i * 2, x - w, y - w * 0.26, point.z + 0.29)
      pos.setXYZ(i * 2 + 1, x + w, y + w * 0.26, point.z + 0.29)
    }
    pos.needsUpdate = true
    mesh.geometry.setDrawRange(0, 6 * (this.count - 1))
  }
}
