import * as T from 'three/webgpu'
import { clamp, type Run, type Candle } from './logic'
import { liquidation } from './exchange'
import type { Landscape } from './landscape'

const dollars = (p: number) => '$' + p.toFixed(p >= 1 ? 2 : p >= 0.01 ? 4 : 8)
const red = new T.Color(0xff1643),
  entryRope = new T.Color(0x86b5c6)

// Two quiet ropes follow the actual bank. The exchange panel owns the price axis.
export class SlopeChart {
  private geo = new T.BufferGeometry()
  private pos = new T.BufferAttribute(new Float32Array(512 * 3), 3)
  private colors = new T.BufferAttribute(new Float32Array(512 * 4), 4)
  private index = 0
  private a = new T.Vector3()
  private b = new T.Vector3()
  private v = new T.Vector3()
  private tag = document.createElement('div')
  // Cover art must not show a recorded ticket price behind a live order.
  private cover =
    document.body.classList.contains('noHud') && new URLSearchParams(location.search).has('cover')
  net?: number
  threshold?: number
  venueEntry?: number
  constructor(private map: Landscape) {
    this.geo.setAttribute('position', this.pos.setUsage(T.DynamicDrawUsage))
    this.geo.setAttribute('color', this.colors.setUsage(T.DynamicDrawUsage))
    const indices = []
    for (let i = 0; i < 512; i += 4) indices.push(i, i + 1, i + 2, i + 1, i + 3, i + 2)
    this.geo.setIndex(indices)
    const mesh = new T.Mesh(
      this.geo,
      new T.MeshBasicNodeMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        side: T.DoubleSide,
        fog: false,
      }),
    )
    mesh.frustumCulled = false
    mesh.renderOrder = 1
    map.scene.add(mesh)
    this.tag.className = 'quote14'
    this.tag.hidden = true
    document.body.append(this.tag)
  }
  dispose() {
    this.tag.remove()
  }
  private point(out: T.Vector3, d: number, x: number, y = 0.054) {
    const c = this.map.course
    return out.set(c.center(d) + x, c.height(d, x) + this.map.bank(x, d) + y, -d)
  }
  private segment(
    a: T.Vector3,
    b: T.Vector3,
    w: number,
    color: T.Color,
    alpha = 1,
    gain = 1,
    pole = false,
    upright = false,
  ) {
    const dx = b.x - a.x,
      dz = b.z - a.z
    const k = w / Math.max(0.0001, Math.hypot(dx, dz))
    const x = pole ? w : -dz * k,
      z = pole ? 0 : dx * k
    for (let j = 0; j < 4; j++) {
      const p = j < 2 ? a : b,
        s = j % 2 ? 1 : -1,
        i = this.index++
      if (upright) this.pos.setXYZ(i, p.x, p.y + w * s, p.z)
      else this.pos.setXYZ(i, p.x + x * s, p.y, p.z + z * s)
      this.colors.setXYZW(i, color.r * gain, color.g * gain, color.b * gain, alpha)
    }
  }
  draw(r: Run, cam: T.PerspectiveCamera, bars: Candle[], price: number, symbol: string, cockpit: boolean) {
    this.index = 0
    const { a, b, v } = this,
      p = r.wallet.pos,
      mobile = cam.aspect < 0.86
    const last = bars.at(-1)
    const current = price || last?.c
    this.tag.hidden = !current || !p || !!r.crash || !r.time
    if (!current) {
      this.geo.setDrawRange(0, 0)
      return
    }
    if (p && !this.tag.hidden) {
      const delta = 100 * (current / p.entry - 1)
      const net = this.net ?? r.wallet.projectedNet(current)
      const text =
        symbol + ' ' + dollars(current) + ' ' + (delta >= 0 ? '▲ +' : '▼ ') + delta.toFixed(2) + '%'
      const pnl = (net >= 0 ? '+' : '') + net.toFixed(2) + ' pUSD'
      const id = text + pnl
      if (this.tag.dataset.quote !== id) {
        this.tag.dataset.quote = id
        this.tag.textContent = text
        const line = document.createElement('b')
        line.style.color = net >= 0 ? '#62ffc1' : '#ff8b98'
        line.textContent = pnl
        this.tag.append(line)
      }
      this.point(v, r.d, r.x, r.y - r.course.height(r.d, r.x) + (this.map.snow ? 1.57 : 1.92)).project(cam)
      this.tag.style.left =
        clamp(cockpit ? innerWidth * 0.5 : ((1 + v.x) * innerWidth) / 2, 92, innerWidth - 92) + 'px'
      this.tag.style.top = innerHeight * (mobile ? 0.315 : 0.305) + 'px'
    }
    const entry = this.venueEntry ?? p?.entry
    if (entry && !this.cover) {
      const limit = this.threshold ?? (p ? liquidation(p, r.wallet.balance) : 0)
      for (let j = 0; j < 2; j++) {
        if (j && !(limit > 0)) continue
        const dist = j ? (limit < entry ? 1.27 : 10.15) : 4.6
        const d = r.d + dist
        const width = (dist + 4.5) * (mobile ? 0.375 : 0.92)
        const x0 = r.x * Math.exp(-dist * 0.07)
        this.point(a, d, x0 - width, 0.14)
        for (let k = 1; k <= 64; k++) {
          this.point(b, d, x0 + width * (k / 32 - 1), 0.14)
          this.segment(a, b, 0.0018 * (dist + 4), j ? red : entryRope, j ? 0.8 : 0.46, 1, false, true)
          a.copy(b)
        }
      }
    }
    this.geo.setDrawRange(0, this.index * 1.5)
    this.pos.needsUpdate = this.colors.needsUpdate = true
  }
}
