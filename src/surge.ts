import * as T from 'three/webgpu'
import {
  attribute,
  texture,
  uv,
  vec2,
  vec3,
  vec4,
  float,
  smoothstep,
  mix,
  positionWorld,
  viewportTexture,
  screenUV,
  reflect,
  cameraWorldMatrix,
  cameraViewMatrix,
  normalViewGeometry,
  positionView,
  dot,
  normalize,
  uniform,
  sin,
} from 'three/tsl'
import { Billows } from './effects'
import { clamp, hash, liquidation, type Run } from './logic'
import type { Landscape, Maps } from './landscape'

const sat = (v: number) => clamp(v, 0, 1)
const grid = 112,
  rows = 48
const TAU = Math.PI * 2
const turbulence = (x: number, z: number, t: number) =>
  0.43 * Math.sin(x * 0.89 + Math.sin(z * 1.2 + t) + t) +
  0.31 * Math.cos(z * 1.79 - x * 1.4 + t * 1.8) +
  0.19 * Math.sin(x * 3.7 + z * 4.1 + t * 2.7) +
  0.09 * Math.sin(x * 8.1 - z * 7.7 + t * 3)
function sheet(snow: boolean, maps: Maps, refraction: boolean, clock: ReturnType<typeof uniform<'float'>>) {
  const geo = new T.PlaneGeometry(1, 1, grid, rows)
  geo.setAttribute('state', new T.BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3))
  const mat = new T.MeshStandardNodeMaterial({ side: T.DoubleSide, roughness: snow ? 0.82 : 0.17 })
  const state = attribute('state', 'vec3')
  const xy = uv()
  if (snow) {
    const grain = texture(maps.snow, xy.mul(vec2(10, 6))).r
    mat.colorNode = mix(vec3(0.19, 0.33, 0.52), vec3(0.94, 0.99, 1), state.x).mul(grain.mul(0.83).add(0.38))
    mat.emissiveNode = vec3(0.046, 0.085, 0.138).mul(state.x.add(0.4))
    mat.normalMap = maps['snow-nr']
  } else {
    // Metre-space UVs follow the spline. Blend overlapping periods so the
    // flow field can shear each normal layer without stretching it forever.
    const f = texture(maps.current, xy.mul(vec2(0.094, 0.071))).rg.sub(0.5)
    const flow = vec2(f.x.mul(0.63).add(state.z), f.y.mul(0.4).add(1))
    const swell = (scale: number, speed: number) => {
      const phase = clock.mul(speed).fract(),
        other = phase.add(0.5).fract()
      const at = (p: T.Node<'float'>) =>
        texture(maps.rapids, xy.mul(vec2(scale, scale * 0.6)).sub(flow.mul(p)))
      return mix(at(phase), at(other), phase.sub(0.5).abs().mul(2))
    }
    const a = swell(0.12, 1.35),
      b = swell(0.31, 2.81)
    const ripple = a.rg.sub(0.5).mul(0.54).add(b.rg.sub(0.5).mul(0.29))
    const n = normalize(normalViewGeometry.add(cameraViewMatrix.mul(vec4(ripple.x, 0, ripple.y, 0)).xyz))
    const eye = normalize(positionView)
    const ray = cameraWorldMatrix.mul(vec4(reflect(eye, n), 0)).xyz
    const fresnel = dot(n, eye).abs().oneMinus().pow(4).mul(0.53).add(0.035)
    const skyline = ray.x
      .abs()
      .mul(0.67)
      .add(sin(ray.z.mul(17)).mul(0.07))
      .add(0.045)
    const wall = texture(maps.sandstone, vec2(ray.x.add(ray.z.mul(0.41)), ray.y).mul(3))
    const sky = mix(vec3(0.52, 0.71, 0.84), vec3(0.11, 0.42, 0.91), ray.y.clamp(0, 1))
    const reflection = mix(
      wall.rgb.mul(vec3(1.28, 0.75, 0.46)),
      sky,
      smoothstep(-0.055, 0.048, ray.y.sub(skyline)),
    )
    const shallow = state.x.mul(-2.7).exp()
    const water = mix(vec3(0.11, 0.099, 0.026), vec3(0.33, 0.227, 0.078), shallow)
    const bed = refraction
      ? viewportTexture(screenUV.add(ripple.mul(0.038)).clamp(0.002, 0.998)).rgb
      : texture(maps.soil, xy.mul(0.26).add(ripple.mul(0.34))).rgb
    const breakers = texture(
      maps.rapids,
      vec2(xy.x.mul(0.57), positionWorld.y.mul(0.49).sub(clock.mul(0.78))),
    ).b
    const foam = smoothstep(0.42, 0.99, state.y.add(breakers.sub(0.5).mul(1.13)).add(b.b.sub(0.5).mul(0.72)))
    mat.transparent = refraction
    mat.forceSinglePass = true
    mat.normalNode = n
    mat.colorNode = mix(water.mul(fresnel.oneMinus()), vec3(0.79, 0.76, 0.62), foam)
    mat.emissiveNode = mix(
      reflection
        .mul(fresnel)
        .add(bed.mul(shallow.mul(0.33)))
        .add(vec3(0.052, 0.048, 0.012)),
      vec3(0.23, 0.24, 0.22),
      foam,
    )
    mat.roughnessNode = mix(float(0.195), float(0.61), foam)
  }
  const mesh = new T.Mesh(geo, mat)
  mesh.frustumCulled = false
  mesh.receiveShadow = true
  if (!snow) mesh.renderOrder = -1
  return mesh
}
function batch(scene: T.Scene, geo: T.BufferGeometry, mat: T.Material, count: number) {
  const m = new T.InstancedMesh(geo, mat, count)
  m.castShadow = m.receiveShadow = true
  m.frustumCulled = false
  m.count = 0
  scene.add(m)
  return m
}
export class Surge {
  spray: Billows
  mist: Billows
  pieces: T.InstancedMesh[] = []
  twig: T.InstancedMesh
  grit: T.InstancedMesh
  crack: T.InstancedMesh
  mass?: ReturnType<typeof sheet>
  clock = uniform(0)
  dusting = 0
  waterSound = 0
  contact = false
  private splashAt = -10
  private rocks: { d: number; x: number; r: number }[] = []
  private temp = new T.Object3D()
  private tone = new T.Color()
  private pools: T.InstancedMesh[]
  constructor(
    public map: Landscape,
    maps: Maps,
    assets: T.Group,
    refraction = false,
  ) {
    const { scene, snow, moto } = map
    this.spray = new Billows(
      scene,
      snow ? maps.powder : maps.billow,
      350,
      snow ? 0xe1efff : moto ? 0xf7f6ed : 0xd6b594,
      snow ? 2 : 3,
    )
    this.mist = new Billows(scene, maps.billow, 72, 0xff1429, 4)
    if (snow || moto) {
      this.mass = sheet(snow, maps, refraction, this.clock)
      scene.add(this.mass)
    }
    const mat = new T.MeshStandardNodeMaterial({
      normalMap: maps['fracture-nr'],
      vertexColors: true,
      roughness: snow ? 0.78 : 0.84,
    })
    mat.normalScale.setScalar(snow ? 0.67 : 1.18)
    const grain = texture(
      maps[snow ? 'snow' : moto ? 'sandstone' : 'granite'],
      positionWorld.xy.add(positionWorld.z.mul(0.26)).mul(0.61),
    )
    if (snow) {
      mat.colorNode = grain.rgb.mul(0.66).add(0.46)
      mat.emissiveNode = vec3(0.055, 0.089, 0.14).mul(normalViewGeometry.y.mul(0.37).add(0.79))
    } else {
      const moss = smoothstep(0.02, 0.055, attribute('color', 'vec3').g.sub(attribute('color', 'vec3').r))
      mat.colorNode = grain.rgb.mul(1.95).add(0.45)
      mat.roughnessNode = mix(float(0.62), float(0.96), moss)
    }
    for (let i = 0; i < (snow ? 4 : 8); i++) {
      const g = (assets.getObjectByName((snow ? 'Slab' : 'Rock') + i) as T.Mesh).geometry
      this.pieces.push(batch(scene, g, mat, 90))
    }
    this.twig = batch(
      scene,
      new T.CylinderGeometry(0.68, 1, 1, 7),
      new T.MeshStandardNodeMaterial({ roughness: 0.84 }),
      192,
    )
    this.crack = batch(scene, new T.BoxGeometry(), new T.MeshBasicNodeMaterial(), 120)
    const speck = new T.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide })
    speck.opacityNode = smoothstep(0.14, 0.5, uv().sub(0.5).length()).oneMinus().mul(0.95)
    this.grit = batch(scene, new T.PlaneGeometry(), speck, 840)
    this.grit.castShadow = this.grit.receiveShadow = false
    this.grit.renderOrder = 5
    this.pools = [...this.pieces, this.twig, this.grit, this.crack]
  }
  private part(
    m: T.InstancedMesh,
    d: number,
    x: number,
    h: number,
    w: number,
    y: number,
    l: number,
    color: number,
    rx = 0,
    ry = 0,
    rz = 0,
    cam?: T.Camera,
  ) {
    if (m.count >= m.instanceMatrix.count) return
    const o = this.temp,
      c = this.map.course
    o.position.set(c.center(d) + x, c.height(d, x) + this.map.bank(x, d) + h, -d)
    o.scale.set(w, y, l)
    if (cam) {
      o.quaternion.copy(cam.quaternion)
      o.rotateZ(rz)
    } else o.rotation.set(rx, ry, rz, 'YXZ')
    o.updateMatrix()
    m.setMatrixAt(m.count, o.matrix)
    m.setColorAt(m.count++, this.tone.setHex(color))
  }
  private puff(
    cam: T.Camera,
    d: number,
    x: number,
    y: number,
    size: number,
    density: number,
    turn: number,
    light: number,
  ) {
    const c = this.map.course
    this.spray.emit(
      cam,
      c.center(d) + x,
      c.height(d, x) + this.map.bank(x, d) + y,
      -d,
      size,
      density,
      turn,
      light,
    )
  }
  private lip(x: number, t: number) {
    return (
      Math.sin(x * 0.84 + t * 1.3) * 0.64 +
      Math.cos(x * 1.73 - t * 2) * 0.32 +
      Math.sin(x * 3.51 + t * 3) * 0.13
    )
  }
  private roll(x: number, z: number, t: number) {
    const breaker = 1 - Math.exp(-z * 0.43)
    return (
      breaker *
        (3.4 +
          1.25 * Math.sin(0.45 * x + t * 1.91 + Math.cos(z * 0.57)) +
          1.22 * turbulence(x, z, t * 1.8) +
          1.42 * Math.sin(z * 0.75 + t * 3.7)) +
      0.24 * z
    )
  }
  // Rows crowd together at the breaker. The inside of a turn drains
  // towards the outer bank. Opposing streams rejoin downstream of each rock.
  private water(
    r: Run,
    front: number,
    t: number,
    power: number,
    plane: number,
    minor: boolean,
    warm: boolean,
  ) {
    const { map } = this,
      c = map.course,
      mesh = this.mass!,
      geo = mesh.geometry
    const { position, uv, state } = geo.attributes
    mesh.visible = power > 0
    const rocks = this.rocks
    rocks.length = 0
    if (!minor) for (const side of [-1, 1]) rocks.push({ d: plane - 29 + side * 5, x: side * 4.23, r: 1.35 })
    for (const h of c.hazards)
      if (h.kind === 'boulder' && h.d > front - 74 && h.d < front + 5 && c.active(h)) rocks.push(h)
    const span = minor ? 9 : 68
    if (!warm && power > 0.08) map.inundate(front - span, front, power)
    this.waterSound = power * sat(1 - Math.max(0, r.d - front, front - r.d - span) / 30)
    const touched = front + this.wave(r.x, t) - r.d
    const tyre = r.y - c.height(r.d) + map.bank(r.x, r.d)
    const crest = power * (1.12 + 0.5 * Math.exp(-((touched - 0.6) ** 2) * 0.6))
    this.contact =
      !warm &&
      touched > -0.79 &&
      touched < span &&
      tyre < crest + 0.14 &&
      power > 0.24 &&
      (!r.crash || r.crash > 1.54)
    if (this.contact) this.splashAt = t
    for (let j = 0; j <= rows; j++) {
      const z = (j / rows) ** 1.93 * span,
        station = front - z
      const center = c.center(station),
        grade = c.slope(station),
        base = c.height(station)
      const left = c.center(station - 5),
        right = c.center(station + 5)
      const turn = clamp((2 * center - left - right) * 2.55, -1, 1)
      const fade = Math.exp(-z * 0.21),
        lip = Math.exp(-((z - 0.91) ** 2) * 2.72)
      const edge = sat(z * 1.11) * sat((span - z) / (minor ? 2 : 11))
      for (let i = 0; i <= grid; i++) {
        const k = j * (grid + 1) + i,
          x = (i / grid - 0.5) * 24
        const advance = this.wave(x, t) * fade
        const d = station + advance
        let deflect = 0,
          impact = 0,
          split = 0
        for (let a = 0; a < rocks.length; a++) {
          const rock = rocks[a],
            dx = (x - rock.x) / rock.r,
            dz = (d - rock.d) / rock.r
          if (Math.abs(dx) > 4 || Math.abs(dz) > 8) continue
          const influence = Math.exp(-0.59 * dx * dx - 0.127 * dz * dz)
          deflect += Math.tanh(dx * 2) * influence
          split += influence * sat(dz * 0.9)
          impact += Math.exp(-((Math.hypot(dx, dz * 0.81) - 1.04) ** 2) * 3.4) * sat(0.98 - dz * 0.42)
        }
        const wake = r.d - d,
          lateral = Math.abs(x - r.x + (r.vx * wake) / Math.max(5, r.speed))
        const bow =
          this.contact && wake > -0.9 && wake < 6
            ? Math.exp(-((lateral - 0.39 - 0.42 * wake) ** 2) * 9) * sat(1 - wake / 6)
            : 0
        const floor = map.bank(x, d) + c.fork(d, x)
        const swell =
          0.086 * Math.sin(x * 1.6 + Math.sin(0.83 * x + z * 0.5) - z * 0.88 - t * 3.7) +
          0.058 * turbulence(x, z, t)
        const level =
          (1.06 +
            (0.42 + 0.28 * Math.sin(x * 2.5 + t * 3) + 0.26 * turbulence(x, z, t)) * lip +
            swell * 1.73 +
            turn * x * 0.061 +
            0.56 * impact -
            0.55 * split +
            0.36 * bow) *
          power
        const depth = level * edge - floor * 0.92 * edge - 0.093 - 1.36 * Math.max(0, Math.abs(x) - 7.6)
        const y = base + grade * advance + floor + depth
        position.setXYZ(k, center + (right - left) * 0.1 * advance + x, y, -d)
        state.setXYZ(
          k,
          Math.max(0, depth),
          sat(
            (0.77 + 0.28 * Math.sin(x * 2 + t * 4.1)) * Math.exp(-((z - 0.82) ** 2) * 4.2) +
              impact +
              bow * 0.86,
          ),
          deflect * 0.91 + turn * 0.14,
        )
        uv.setXY(k, x - deflect * 0.75, d)
      }
    }
    uv.needsUpdate = position.needsUpdate = state.needsUpdate = true
    geo.computeVertexNormals()
  }
  private wave(x: number, t: number) {
    return this.lip(x, t) * 1.27 - 0.013 * x * x
  }
  private surface(front: number, t: number, scale: number, minor: boolean) {
    const c = this.map.course,
      mesh = this.mass!,
      geo = mesh.geometry,
      { position, uv, state } = geo.attributes
    mesh.visible = true
    for (let i = 0; i <= grid; i++) {
      const x = (i / grid - 0.5) * 44,
        nose = front + this.lip(x, t) - 0.018 * x * x
      for (let j = 0; j <= rows; j++) {
        const k = i + j * (grid + 1),
          z = (j / rows) ** 1.46 * (minor ? 8 : 25),
          d = nose - z
        const tail = minor ? sat((8 - z) * 0.34) * sat((11 - Math.abs(x)) * 0.45) : 1
        const h = this.roll(x, z, t) * scale * tail - 0.19
        state.setXYZ(k, sat(0.51 + 0.31 * turbulence(x, z, t) + h * 0.035), 0, 0)
        uv.setXY(k, i / grid, (z + t * 3.5) / 25)
        position.setXYZ(k, c.center(d) + x, c.height(d, x) + this.map.bank(x, d) + h, -d)
      }
    }
    uv.needsUpdate = position.needsUpdate = state.needsUpdate = true
    geo.computeVertexNormals()
  }
  private avalanche(cam: T.Camera, front: number, t: number, power: number, minor: boolean) {
    for (let i = 0; i < 48; i++) {
      const x = hash(65 + i) * 30 - 15,
        z = 0.93 + hash(i + 183) * 4.3
      const d = front + this.lip(x, t) - 0.018 * x * x - z
      const s = (0.38 + hash(i + 853) * 1.09) * power
      // Slabs stay buried at the toe. Only the fractured crowns are exposed.
      this.part(
        this.pieces[i % 4],
        d,
        x,
        Math.min(this.roll(x, z, t) * power * 0.45, 0.25 * power) - 0.21,
        s * 1.33,
        s * 0.95,
        s * 0.93,
        0xe9f6ff,
        0.15 * Math.sin(i + 3 * t),
        i * 1.67,
        0.21 * Math.cos(i + t),
      )
    }
    for (let i = minor ? 110 : 0; i < 194; i++) {
      const a = hash(i + 91),
        b = hash(i + 322),
        phase = (hash(i + 61) + t * (0.17 + 0.13 * a)) % 1
      const swell = Math.sin(phase * Math.PI),
        side = hash(i + 76) * 2 - 1
      const band = i < 48 ? 2 : i < 130 ? 1 : 0
      const x = side * (band === 2 ? 38 : 23) + Math.sin(i + phase * TAU) * 1.3
      const d = front - (band === 2 ? 14 : band === 1 ? 6.3 : 1.9) - side * side * 6 - 3.5 * b + 2.9 * swell
      const y = (band === 2 ? 7 + 13 * phase : band === 1 ? 2.1 + 9 * phase : 0.4 + 3.5 * phase) * power
      const size = (band === 2 ? 23 : band === 1 ? 13 : 5.3) * (0.54 + a) * (0.69 + 0.42 * swell) * power
      this.puff(
        cam,
        d,
        x,
        y,
        size,
        (band === 0 ? 0.46 : 0.83) * Math.pow(swell, 0.46) * sat(power * 2),
        i + phase * (i % 2 ? 2 : -2),
        0.56 + 0.57 * b + 0.39 * band + 0.68 * phase,
      )
    }
  }
  private flood(
    r: Run,
    cam: T.Camera,
    front: number,
    t: number,
    power: number,
    plane: number,
    minor: boolean,
  ) {
    if (!minor)
      for (const side of [-1, 1]) {
        const d = plane - 29 + side * 5
        this.part(this.pieces[side + 2], d, side * 4.23, 0.17, 1.52, 2.25, 1.44, 0xb58873, 0.1, side * 2)
      }
    for (let i = 0; i < 78; i++) {
      const x = hash(i + 37) * 16 - 8,
        phase = (hash(i + 372) + t * 1.71) % 1
      const d = front + this.wave(x, t) - 0.88 + phase * 1.03
      const h = power * (1.37 + Math.sin(phase * Math.PI) * (0.23 + hash(i + 7) * 0.59)) - this.map.bank(x, d)
      this.puff(
        cam,
        d,
        x,
        h,
        power * (0.32 + hash(i) * 0.97),
        0.31 * Math.sin(phase * Math.PI),
        phase * 2 + i,
        1.23,
      )
    }
    if (this.contact)
      for (let i = 0; i < 65; i++) {
        const a = (hash(i) + t * 2.42) % 1,
          x = r.x + (i % 2 ? 1 : -1) * (0.28 + a * (0.54 + hash(i + 35) * 1.24))
        const d = r.d + 0.46 - a * 2.84
        const h = (0.38 + Math.sin(a * Math.PI) * (1.37 + hash(2 * i))) * power
        this.puff(cam, d, x, h, 0.21 + 0.58 * a, 0.51 * (1 - a), i + 2 * a, 1.4)
        this.part(this.grit, d, x, h + 0.42, 0.06, 0.153, 1, 0xe9f6ec, 0, 0, i, cam)
      }
    for (let i = 0; i < (minor ? 3 : 16); i++) {
      const z = 2 + ((hash(i + 55) * 32 + t * 1.65) % (minor ? 4 : 33))
      const d = front - z
      let x = (hash(i + 299) - 0.5) * 11.6 + Math.sin(t * 1.7 + i) * 0.65
      for (const rock of this.rocks)
        if (Math.abs(x - rock.x) < rock.r * 1.83)
          x += Math.sign(x - rock.x) * rock.r * 1.46 * Math.exp(-((d - rock.d) ** 2) * 0.12)
      const angle = i + t * (i % 2 ? -0.46 : 0.83),
        len = 0.93 + hash(i + 42) * 2.19
      const h =
        (1.16 + 0.106 * Math.sin(t * 5 + i)) * power - this.map.bank(x, d) - this.map.course.fork(d, x)
      if (i % 6 === 2) {
        for (let j = 0; j < 22; j++) {
          const a = j * 2.4 + angle,
            b = j * 0.71 + t * 2.1
          this.part(
            this.twig,
            d + 0.23 * Math.cos(a),
            x + 0.22 * Math.sin(a),
            h + 0.19 + 0.16 * Math.cos(b),
            0.02,
            0.51,
            0.017,
            0x9b692d,
            b,
            a,
            j,
          )
        }
        continue
      }
      const thick = i % 3 ? 0.069 : 0.151
      this.part(this.twig, d, x, h, thick, len, thick, 0x4c2810, 1.48, angle)
      for (const side of [-1, 1]) {
        const along = side * 0.22 * len
        this.part(
          this.twig,
          d - along * Math.cos(angle),
          x + along * Math.sin(angle),
          h + 0.122,
          0.036,
          0.71,
          0.047,
          0x75421c,
          1.05,
          angle + side * 0.73,
        )
      }
    }
  }
  private fall(cam: T.Camera, front: number, t: number, power: number, minor: boolean) {
    for (let i = 0; i < (minor ? 11 : 44); i++) {
      const a = hash(181 + i),
        b = hash(31 + i),
        s = hash(510 + i)
      const age = (t * 0.93 + hash(i + 2) * 2.6) % 2.6
      const radius = (0.32 + 1.44 * a * a) * power
      const x = -12.8 + age * (8.6 + 3.4 * b)
      const d = front + 3.6 - 17 * s + age * 1.5
      // Ballistic descent followed by two progressively lower restitution arcs.
      const hit = 1.03 + 0.25 * b,
        since = age - hit
      const bounce = since < 0 ? 0 : since < 0.76 ? 1 : 2
      const dt = bounce === 2 ? since - 0.76 : since
      const lift =
        since < 0
          ? 10.5 * (hit * hit - age * age)
          : Math.max(0, dt * ((bounce === 1 ? 10.1 : 5.9) - 13.3 * dt))
      const angle = (age * 5.7 + Math.max(0, since) * 3.4) / (0.79 + a)
      const clear =
        Math.hypot(d + cam.position.z, this.map.course.center(d) + x - cam.position.x) > radius + 1.7
      if (clear)
        this.part(
          this.pieces[i % 8],
          d,
          x,
          radius * 0.77 + lift,
          radius * 1.18,
          radius,
          radius * 0.94,
          0xffffff,
          i + angle * 0.54,
          i * 0.87 + angle * 0.28,
          -angle,
        )
      if (since < 0) continue
      const px = x - dt * (8.6 + 3.4 * b),
        pd = d - dt * 1.5
      if (dt < 0.64) {
        this.puff(
          cam,
          pd,
          px,
          0.4 + dt * 1.7,
          (1 + dt * 4 + radius) * power,
          0.68 * (1 - dt / 0.64),
          i + dt,
          0.79 + b * 0.55,
        )
        for (let j = 0; j < 5; j++) {
          const f = hash(i * 23 + j),
            size = radius * (0.055 + f * 0.17) * sat(2 - dt * 3)
          const dy = Math.max(0, dt * (3 + f * 5 - 12 * dt))
          this.part(
            this.pieces[(i + j) % 8],
            pd + Math.sin(j * 3.71) * dt * 4,
            px + dt * (f * 12 - 3),
            size + dy,
            size * 1.49,
            size,
            size,
            0xe8d8c9,
            i + dt * 16,
            j,
            -dt * 12,
          )
        }
      }
    }
  }
  draw(r: Run, cam: T.PerspectiveCamera, warm: boolean) {
    const { map, mist, spray } = this,
      { course: c, snow, moto } = map,
      g = r.gates,
      p = r.wallet.pos
    for (const m of this.pools) m.count = 0
    spray.mesh.count = mist.mesh.count = 0
    if (this.mass) this.mass.visible = false
    this.dusting = 0
    this.contact = false
    this.waterSound = 0
    const minor = !g.event && r.time - g.tremorStart < 5
    const t = warm ? 3.18 : r.time - (minor ? g.tremorStart : g.eventStart)
    const plane = warm ? 60 : minor ? g.tremorPlane : g.eventPlane
    const lag = minor ? 1 : 2
    const age = Math.max(0, t - lag)
    const chase = !g.event && !minor && (r.gap < 16 || (snow && cam.position.z < -r.d))
    const dump = warm || g.event < 0 || minor || chase
    this.clock.value = r.time
    // The fracture boxes disappear before the warm-up surge reaches full
    // height. Compile them too, before the first warning on a snow run.
    if (warm || (((dump && snow && !chase) || g.event > 0) && t < lag + 0.59)) {
      const impact = plane - (g.event > 0 ? 2 : minor ? 12 : 24)
      const reach = sat((t - 0.31) / (lag - 0.4))
      for (let i = 0; i < 88 * reach; i++) {
        const x = (i - 44) * 0.29
        const d = impact + 0.46 * Math.sin(i * 0.44) + hash(i) * 0.38
        this.part(
          this.crack,
          d,
          x,
          0.055,
          0.47,
          0.07,
          0.29 + age * 0.11,
          g.event > 0 ? 0xffc11d : 0x273c50,
          0,
          Math.cos(i * 0.44) * 0.58,
        )
        if (i % 4 === 0 && (g.event > 0 || age > 0))
          this.puff(cam, d, x, 0.27 + hash(i) * reach, 1.04 * reach, 0.43 * reach, i + t, 0.94)
      }
    }
    if (dump && (age > 0 || chase)) {
      const power = chase
        ? 0.8
        : sat(age * 2.33) * sat(((minor ? 5 : 8) - t) * 1.6) * (minor ? (snow ? 0.26 : 0.46) : 1)
      const front = minor
        ? plane - 12 + 6 * age
        : r.d - r.gap + (r.crash ? Math.min(5, (2.15 - r.crash) * 7) : 0)
      const time = r.time
      if (snow) this.surface(front, time, power, minor)
      if (moto) this.water(r, front, time, power, plane, minor, warm)
      if (snow) {
        this.avalanche(cam, front, time, power, minor)
        this.dusting = sat((4 - r.gap) / 4) * power
      } else if (moto) this.flood(r, cam, front, time, power, plane, minor)
      else this.fall(cam, front, age, power, minor)
      for (let i = 0; i < 800; i++) {
        const phase = (hash(i + 4) + time * (1.1 + hash(i + 87))) % 1,
          x = hash(i + 38) * 26 - 13
        const d = front + (moto ? this.wave(x, time) : this.lip(x, time)) + phase * (snow ? 6 : 3) - 1.4
        const h = (0.41 + Math.sin(phase * Math.PI) * hash(i + 703) * (snow ? 5.8 : 2.8)) * power
        const size = (0.012 + 0.048 * hash(i + 91)) * power * Math.sin(phase * Math.PI)
        this.part(
          this.grit,
          d,
          x,
          h,
          size,
          size * (moto ? 2.3 : 1.4),
          1,
          snow || moto ? 0xf9ffff : 0xc29c78,
          0,
          0,
          i + time,
          cam,
        )
      }
    }
    if (moto && !warm) this.dusting = sat(1 - (r.time - this.splashAt) / 2.19)
    if (g.event > 0 && t < 2.8) {
      for (let i = 0; i < 210; i++) {
        const u = (hash(i) + t * 1.4) % 1,
          s = 0.018 + 0.072 * hash(i + 40)
        this.part(
          this.grit,
          plane - 11 * hash(i + 50),
          (i % 2 ? 1 : -1) * (2.15 + u * 1.2),
          0.08 + Math.sin(u * Math.PI) * hash(i + 7) * 1.72,
          s,
          s * 2,
          1,
          i % 3 ? 0xffcc50 : 0x634438,
          0,
          0,
          i + u * 8,
          cam,
        )
      }
    }
    if (warm || (p && p.product !== 'Spot')) {
      const liq = p ? liquidation(p, r.wallet.balance) : 0
      const danger = warm
        ? 1
        : p
          ? sat(1 - Math.abs(g.mark - liq) / Math.max(1e-12, Math.abs(p.entry - liq)) / 0.56)
          : 0
      if (danger > 0)
        for (let i = 0; i < 72; i++) {
          const d = r.d - 5 + hash(i + 3) * 35,
            x = r.x + (i % 2 ? 1 : -1) * (11 - 9.35 * danger + hash(i + 97))
          mist.emit(
            cam,
            c.center(d) + x,
            c.height(d) + hash(i + 21) * 4,
            -d,
            5 + hash(i) * 4,
            danger * 0.63,
            i + r.time * 0.38,
            1.6,
          )
        }
    }
    for (const m of this.pools) {
      m.visible = !!m.count
      m.instanceMatrix.needsUpdate = true
      if (m.instanceColor) m.instanceColor.needsUpdate = true
    }
    spray.flush()
    mist.flush()
  }
}
