import * as T from 'three/webgpu'
import {
  attribute,
  texture,
  uv,
  vec3,
  uniform,
  positionLocal,
  positionView,
  viewportLinearDepth,
  linearDepth,
  cameraFar,
  vec2,
  smoothstep,
  float,
  abs,
  sin,
} from 'three/tsl'
import { Run, clamp, hash } from './logic'
import type { Landscape } from './landscape'

// One texel per 12.5 cm of travel. The strip records actual board positions,
// including breaks in the track when the board is in the air.
export class Tracks {
  data = new Uint8Array(512 * 4)
  strip = new T.DataTexture(this.data, 512, 1)
  cursor = uniform(new T.Vector3())
  prev = -1
  prevX = 0
  constructor() {
    this.strip.wrapS = T.RepeatWrapping
    this.strip.magFilter = this.strip.minFilter = T.LinearFilter
    this.strip.needsUpdate = true
  }
  update(r: Run) {
    const tick = Math.floor(r.d * 8)
    for (let i = this.prev + 1; i <= tick; i++) {
      const x = this.prevX + ((r.x - this.prevX) * (i - this.prev)) / (tick - this.prev)
      const j = (i % 512) * 4
      this.data[j] = clamp(Math.round(128 + x * 16), 0, 255)
      this.data[j + 1] = r.air > 0.04 || r.crash ? 0 : 255
      this.data[j + 2] = Math.abs(r.lean) * 255
    }
    if (tick !== this.prev) {
      this.prev = tick
      this.prevX = r.x
      this.strip.needsUpdate = true
    }
    this.cursor.value.set(r.x, r.d, r.y - r.course.height(r.d))
  }
  shade(mat: T.MeshStandardNodeMaterial, snow: boolean) {
    const delta = uv().sub(this.cursor.xy)
    const contact = delta
      .mul(vec2(2.1, 1.12))
      .length()
      .mul(-2.25)
      .exp()
      .mul(this.cursor.z.max(0).mul(-2).exp())
    mat.aoNode = (mat.aoNode as T.Node<'float'>).mul(float(1).sub(contact.mul(0.83)))

    const record = texture(
      this.strip,
      vec2(
        uv()
          .y.div(64)
          .add(0.5 / 512),
        0.5,
      ),
    ).level(float(0))
    const line = record.r.mul(255).sub(128).div(16)
    const width = record.b.mul(snow ? 0.124 : 0.032).add(snow ? 0.129 : 0.063)
    const outer = abs(uv().x.sub(line)).sub(width)
    const fade = smoothstep(-45, -2, delta.y)
      .mul(smoothstep(-0.32, 0, delta.y).oneMinus())
      .mul(record.g)
    const trench = smoothstep(-0.07, 0.03, outer).oneMinus().mul(fade)
    const lip = smoothstep(0.01, 0.092, outer.abs()).oneMinus().mul(fade)
    mat.positionNode = positionLocal.add(vec3(0, lip.mul(0.049).sub(trench.mul(0.055)), 0))
    const color = mat.colorNode as T.Node<'vec3'>
    // Repeating diagonal chevrons are clipped to actual recorded contact.
    const tread = snow
      ? float(0)
      : smoothstep(-0.35, 0.17, sin(uv().y.mul(60).add(outer.mul(44))))
          .mul(trench)
          .mul(0.26)
    mat.colorNode = color.mul(
      vec3(1)
        .sub(vec3(0.34, 0.266, 0.187).mul(trench))
        .add(lip.mul(0.28))
        .sub(tread),
    )
    mat.roughnessNode = (mat.roughnessNode as T.Node<'float'>).sub(trench.mul(0.24))
  }
}

export class Billows {
  tint = new T.Color()
  mesh: T.InstancedMesh
  alpha: T.InstancedBufferAttribute
  temp = new T.Object3D()
  constructor(scene: T.Scene, tex: T.Texture, size: number, color: number, order: number) {
    const g = new T.PlaneGeometry()
    this.alpha = new T.InstancedBufferAttribute(new Float32Array(size), 1)
    g.setAttribute('density', this.alpha)
    const mat = new T.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false })
    const billow = texture(tex)
    mat.colorNode = billow.rgb
      .mul(uniform(new T.Color(color)))
      .mul(order === 2 ? vec3(uv().y.mul(0.85).add(0.36), uv().y.mul(0.55).add(0.63), 1.18) : vec3(1))
    mat.opacityNode = billow.a
      .mul(attribute('density', 'float'))
      .mul(smoothstep(0.28, 1.95, positionView.z.negate()))
    if (order === 2) {
      // Fade the last metre at terrain and rider intersections, in eye-space metres.
      const depth = viewportLinearDepth.sub(linearDepth()).mul(cameraFar)
      mat.opacityNode = (mat.opacityNode as T.Node<'float'>).mul(smoothstep(0.015, 0.94, depth))
    }
    const mesh = (this.mesh = new T.InstancedMesh(g, mat, size))
    mesh.frustumCulled = false
    mesh.renderOrder = order
    mesh.count = 0
    scene.add(mesh)
  }
  emit(
    cam: T.Camera,
    x: number,
    y: number,
    z: number,
    diam: number,
    opacity: number,
    angle: number,
    light: number,
  ) {
    if (this.mesh.count >= this.alpha.count) return
    const o = this.temp,
      i = this.mesh.count++
    o.position.set(x, y, z)
    o.scale.setScalar(diam)
    o.quaternion.copy(cam.quaternion)
    o.rotateZ(angle)
    o.updateMatrix()
    this.mesh.setMatrixAt(i, o.matrix)
    this.mesh.setColorAt(i, this.tint.setRGB(light, light, light))
    this.alpha.setX(i, opacity)
  }
  flush() {
    this.mesh.visible = !!this.mesh.count
    this.mesh.instanceMatrix.needsUpdate = this.alpha.needsUpdate = true
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
  }
}
// Keep a short history of the rear contact patch, in world coordinates.
// Unlike the near-camera wake these plumes remain where the tyre dug in,
// including after a jump or a change of steering direction.
class Roost {
  private dirt: T.InstancedMesh
  private cursor = 0
  private last = -1
  private color = new T.Color()
  private source = new T.Vector3()
  private next = new T.Vector3()
  private events = Array.from({ length: 112 }, () => ({
    p: new T.Vector3(),
    time: -10,
    power: 0,
    slip: 0,
    seed: 0,
  }))
  private o = new T.Object3D()
  constructor(private map: Landscape) {
    const mat = new T.MeshStandardNodeMaterial({ roughness: 0.94, color: map.moto ? 0xc07b4a : 0x815b42 })
    this.dirt = new T.InstancedMesh(new T.IcosahedronGeometry(1, 0), mat, 224)
    this.dirt.frustumCulled = false
    this.dirt.receiveShadow = true
    this.dirt.count = 0
    this.dirt.setColorAt(0, this.color)
    map.scene.add(this.dirt)
  }
  draw(r: Run, cam: T.Camera, wake: Billows, power: number, wind: number, low: boolean) {
    const { moto } = this.map
    const now = r.time,
      step = low ? 0.048 : 0.022
    const axle = moto ? 0.73 : 0.626
    const d = r.d - axle
    const x = r.x - axle * r.lean * 0.29
    this.next.set(r.course.center(d) + x, r.course.height(d, x) + this.map.bank(x, d) + 0.042, -d)
    if (this.last < 0 || now < this.last || now - this.last > 0.31) {
      this.last = now
      this.source.copy(this.next)
      for (const e of this.events) e.time = -10
    }
    const slip = now < r.slide ? 1 : Math.abs(r.lean)
    const force = clamp(power * 0.76 + slip * 0.35, 0, 1.45)
    const begin = this.last
    while (this.last + step <= now) {
      this.last += step
      if (r.air > 0.055 || r.crash) continue
      const e = this.events[this.cursor++ % this.events.length]
      e.p.lerpVectors(this.source, this.next, (this.last - begin) / (now - begin))
      e.time = this.last
      e.power = force
      e.slip = r.lean
      e.seed = this.cursor
    }
    if (begin !== this.last) this.source.lerp(this.next, (this.last - begin) / (now - begin))
    this.dirt.count = 0
    const o = this.o
    for (const e of this.events) {
      const age = now - e.time
      const life = moto ? 2.26 : 1.32
      if (age < 0 || age >= life) continue
      const i = e.seed,
        a = age / life
      const side = 2 * hash(i * 21) - 1
      const spread = side * (0.74 + e.power * 2.1) - e.slip * 1.87
      const lift = (moto ? 0.72 : 0.46) + e.power * 1.45
      const drift = 1 - Math.exp(-2.45 * age)
      wake.emit(
        cam,
        e.p.x + spread * drift + wind * age * 0.8,
        e.p.y + 0.04 + drift * lift * (0.33 + hash(i + 43) * 0.68),
        e.p.z + age * (moto ? 1.22 : 0.45),
        (0.24 + drift * (1.29 + hash(i + 84) * 1.75)) * (moto ? 1.33 : 1),
        (1 - a) ** 1.7 * (0.16 + 0.31 * e.power) * (moto ? 1 : 0.67),
        i + age * side * 0.84,
        0.73 + hash(41 * i) * 0.59,
      )
      if (age > 0.69) continue
      for (let j = 0; j < (low ? 2 : 4); j++) {
        const k = i * 189 + j
        const speed = (1 + hash(k + 12) * 2.72) * (0.61 + e.power) * (moto ? 1.28 : 1)
        const rise = age * (speed - 7.5 * age)
        if (rise < 0) continue
        const s = (0.009 + hash(k + 1) ** 2 * 0.024) * (0.82 + e.power * 0.48)
        const out = (hash(k + 907) - 0.5) * 6.2 - e.slip * 3.5
        o.position.set(e.p.x + out * age, e.p.y + rise, e.p.z + age * (2 + hash(k + 2) * 5))
        o.rotation.set(i + age * 15, j + age * 8, k + age * 11)
        o.scale.set(s, s * 0.77, s * 1.39)
        o.updateMatrix()
        this.dirt.setMatrixAt(this.dirt.count, o.matrix)
        this.color.setScalar(0.41 + hash(133 * k) * 1.56)
        this.dirt.setColorAt(this.dirt.count++, this.color)
      }
    }
    this.dirt.instanceMatrix.needsUpdate = true
    if (this.dirt.instanceColor) this.dirt.instanceColor.needsUpdate = true
  }
}

export class Effects {
  private roost?: Roost
  wake: Billows
  flakes?: T.InstancedMesh
  temp = new T.Object3D()
  burst = 0
  constructor(
    public map: Landscape,
    tex: T.Texture,
  ) {
    if (!map.snow) this.roost = new Roost(map)
    this.wake = new Billows(
      map.scene,
      tex,
      map.snow ? 102 : 192,
      map.snow ? 0xd3ebff : map.moto ? 0xf5ac6a : 0xdeaa78,
      4,
    )
    const fleck = new T.MeshBasicNodeMaterial({
      color: map.snow ? 0xf8ffff : map.moto ? 0xc6854e : 0xbb9660,
      transparent: true,
      opacity: 0.74,
      side: T.DoubleSide,
      depthWrite: false,
    })
    // A feathered core keeps close grit and snow from reading as quads.
    if (map.snow) fleck.colorNode = vec3(2.1, 2.95, 4.1)
    fleck.opacityNode = smoothstep(0.12, 0.5, uv().sub(0.5).length()).oneMinus().mul(0.87)
    this.flakes = new T.InstancedMesh(new T.PlaneGeometry(), fleck, 510)
    this.flakes.frustumCulled = false
    this.flakes.renderOrder = 5
    map.scene.add(this.flakes)
  }
  draw(
    r: Run,
    cam: T.PerspectiveCamera,
    dt: number,
    reverse: boolean,
    low: boolean,
    strength = 0,
    drift = r.time * 0.29,
  ) {
    const snow = this.map.snow,
      moto = this.map.moto,
      c = r.course,
      t = r.time
    this.burst = Math.max(this.burst * Math.exp(-dt * 4), r.impact * 9)
    const force = clamp(0.24 + (moto ? r.throttle * .78 : 0) + Math.abs(r.lean) * 1.58 + this.burst, 0, 1.42)
    const o = this.temp,
      flakes = this.flakes!,
      x = c.center(r.d) + r.x,
      y = r.y + this.map.bank(r.x, r.d)
    const awake = r.air < 0.045 && !r.crash && r.speed>1
    this.wake.mesh.count = 0
    if (awake && !reverse) {
      // Keep the wake below the knees even at full edge pressure. The
      // smaller flecks carry the motion without stacking opaque billows.
      const count = snow ? (low ? 16 : 34) : low ? 24 : 52
      for (let i = 0; i < count; i++) {
        const age = (hash(i) + t * 1.99) % 1,
          side = hash(i + 813) * 2 - 1
        const travel = age * (snow ? 3.16 : 3.78)
        const d = r.d - travel - 0.38
        const cross =
          r.x -
          (r.vx * travel) / r.speed +
          side * (0.14 + age * (0.68 + force * 2.24)) -
          r.lean * (snow ? .16+age*2.32 : age*.49)
        const h = c.height(d) + this.map.bank(cross, d)
        const radius = 0.13 + age * ((snow ? 1.15 : 0.81) + hash(i + 301) * 1.26 + this.burst * 0.7)
        const lift = age * hash(i + 41) * (0.23 + force * (snow ? 0.56 : 0.74))
        this.wake.emit(
          cam,
          c.center(d) + cross,
          h + lift * (moto ? 0.56 : 1) + 0.067,
          -d,
          radius * (snow ? 0.62 : 0.86),
          (1 - age) ** 1.8 * (snow ? 0.16 : moto ? 0.17 : 0.14) * (0.57 + force),
          i + age * side,
          (moto ? 1.43 : 0.81) + hash(i) * 0.79 + (snow ? 0.48 : 0),
        )
      }
    }
    this.roost?.draw(r, cam, this.wake, force, strength, low)
    this.wake.flush()
    flakes.count = 0
    const local = low ? 75 : 195
    const count = local + Math.floor((low ? 80 : 315) * ((snow ? 0.31 : 0) + strength * (snow ? 0.69 : 1)))
    for (let i = 0; i < count; i++) {
      const wind = i >= local
      if (!wind && (!awake || reverse)) continue
      const a = (hash(i) + (wind ? drift : t * 2.72)) % 1
      if (wind) {
        o.position.set(
          x + 19 * (hash(i + 202) - 0.5) + a * (3.7 + strength * 5.2),
          y + 7 * hash(i + 71) - a * 3,
          -r.d + 3 - 16 * hash(i + 843),
        )
      } else {
        const spread = (hash(i + 504) - 0.5) * a * (1.88 + force * 3.2)
        o.position.set(
          x + spread - r.lean * (snow ? .15+a*1.6 : a*.77),
          y + 0.075 + Math.sin(a * 2.64) * hash(i + 480) * (0.38 + (snow ? 1.41 : 0.8) * force),
          -r.d + 0.57 + a * 2.85,
        )
      }
      const size =
        (wind ? 0.016 + 0.038 * Math.max(0, Math.sin(13 * t + i)) ** 16 : snow ? 0.034 : 0.04) *
        (0.21 + hash(i + 741)) *
        Math.sin(Math.PI * a)
      o.scale.set(size, size * 0.69, size)
      o.quaternion.copy(cam.quaternion)
      o.rotateZ(i + t * 2)
      o.updateMatrix()
      flakes.setMatrixAt(flakes.count++, o.matrix)
    }
    flakes.instanceMatrix.needsUpdate = true
  }
}
