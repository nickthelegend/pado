import * as T from 'three/webgpu'
import {
  positionWorld,
  positionLocal,
  normalWorldGeometry,
  cameraPosition,
  reflect,
  normalViewGeometry,
  texture,
  uv,
  vec2,
  vec3,
  vec4,
  smoothstep,
  mix,
  sin,
  abs,
  float,
  uniform,
  cameraViewMatrix,
  normalize,
  attribute,
  fract,
  dot,
} from 'three/tsl'
import { groundCover, windfall, roots, butte } from './biome-detail'
import { Course, clamp, hash, hole } from './logic'
import { bank, candleEnvelope, chunks } from './relief'

export type Maps = Record<string, T.Texture>
export async function loadMaps(c: Course) {
  const pine = c.mode === 'Avalanche' ? 'winter' : 'cedar'
  const surfaces =
    c.mode === 'Moto' ? ['sandstone', 'soil'] : ['granite', c.mode === 'Avalanche' ? 'snow' : 'soil']
  const list = [
    ...surfaces.flatMap((s) => [s, s + '-nr']),
    'weave-nr',
    'fracture-nr',
    ...(c.mode === 'Avalanche' ? ['powder'] : ['earth']),
    ...(c.mode === 'Moto' ? ['current', 'rapids'] : []),
    'billow',
    'ridge',
    ...(c.mode === 'Moto' && !c.route ? [] : [pine, pine + '-far']),
  ]
  const loader = new T.TextureLoader()
  const maps: Maps = {}
  await Promise.all(
    list.map(async (name) => {
      const tex = (maps[name] = await loader.loadAsync('./maps/' + name + '.png'))
      if (name.startsWith(pine)) tex.colorSpace = T.SRGBColorSpace
      else if (name !== 'ridge' && name !== 'billow') {
        tex.wrapS = tex.wrapT = T.RepeatWrapping
        tex.anisotropy = 4
      }
    }),
  )
  return maps
}

// Blend normal deviations in the tangent plane of each projection. The
// packed alpha channels carry AO for color and roughness for normals.
function surface(maps: Maps, key: string, ground: boolean, snow: boolean, desert = false) {
  const mat = new T.MeshStandardNodeMaterial()
  const scale = ground ? 0.28 : key === 'sandstone' ? 0.135 : 0.226
  const p = positionWorld.mul(scale),
    n = normalWorldGeometry
  const b = n.abs().pow(5)
  const weight = b.div(dot(b, vec3(1)))
  const xy = p.xy,
    xz = p.xz,
    zy = p.zy
  const albedo = maps[key],
    normal = maps[key + '-nr']
  const blend = (tex: T.Texture) =>
    texture(tex, xy).mul(weight.z).add(texture(tex, xz).mul(weight.y)).add(texture(tex, zy).mul(weight.x))
  const base = blend(albedo),
    nr = blend(normal)
  const broad = texture(albedo, p.xz.mul(0.213).add(p.y.mul(0.089))).r
  const micro = texture(normal, p.xz.mul(4.7))
  const dx = texture(normal, xy).xy.sub(0.5),
    dy = texture(normal, xz).xy.sub(0.5),
    dz = texture(normal, zy).xy.sub(0.5)
  const offset = vec3(dx, 0)
    .mul(weight.z)
    .add(vec3(dy.x, 0, dy.y).mul(weight.y))
    .add(vec3(0, dz.y, dz.x).mul(weight.x))
  const grain = ground ? offset.add(vec3(micro.x.sub(0.5), 0, micro.y.sub(0.5)).mul(0.43)) : offset
  mat.normalNode = normalize(
    normalViewGeometry.add(
      cameraViewMatrix.mul(vec4(grain.mul(ground ? (snow ? 2.32 : 1.17) : 1.51), 0)).xyz,
    ),
  )
  mat.roughnessNode = nr.a.clamp(0.32, 0.99)
  mat.aoNode = base.a
  let color = base.rgb.mul(base.a.mul(0.45).add(0.55))
  if (ground) {
    const lateral = uv().x,
      d = uv().y
    const line = lateral.add(sin(d.mul(0.19)).mul(0.24)).add(sin(d.mul(0.51)).mul(0.12))
    const rut = smoothstep(0.018, 0.14, abs(abs(line).sub(0.34))).oneMinus()
    const groomed = smoothstep(1.62, 3.2, lateral.abs().add(broad)).oneMinus()
    const ribs = sin(line.mul(snow ? 92 : 51).add(d.mul(0.24))).mul(snow ? 0.012 : 0.042)
    color = color.mul(
      float(1)
        .sub(rut.mul(snow ? 0.081 : 0.28))
        .add(ribs.mul(groomed)),
    )
    if (snow) {
      const crystal = fract(
        sin(dot(positionWorld.xz.floor().add(positionWorld.xz.mul(116).floor()), vec2(5.71, 17.33))).mul(
          781.77,
        ),
      )
      mat.emissiveNode = vec3(
        smoothstep(0.992, 1, crystal)
          .mul(smoothstep(0.52, 0.67, micro.r))
          .mul(2.6),
      )
      mat.roughnessNode = nr.a.sub(groomed.mul(0.23)).sub(rut.mul(0.085))
      const ripple = texture(albedo, vec2(p.x.mul(2.36), p.z.mul(6.2).add(sin(p.x.mul(3.1)).mul(0.13)))).r
      color = color.mul(broad.mul(2.58).sub(1.03)).mul(ripple.mul(2.16).sub(0.67))
    } else {
      // Packed centre, a ragged mineral shoulder, then moss or blown sand.
      // These fields are fixed in the world so banking never drags a texture.
      const chips = texture(maps.earth, positionWorld.xz.mul(0.293))
      const field = texture(maps.earth, positionWorld.xz.mul(0.042)).a
      const grit = chips.b.sub(0.45)
      const path = lateral.abs().add(field.mul(1.35)).add(chips.a.mul(0.64))
      const shoulder = smoothstep(desert ? 3.65 : 3.05, desert ? 5.42 : 4.59, path)
      const worn = smoothstep(0.09, 0.53, abs(abs(line).sub(1.08))).oneMinus()
      const tread = smoothstep(0.1, 0.44, sin(d.mul(desert ? 43 : 56).add(line.abs().mul(29))))
      const cut = worn.mul(tread.mul(0.23).add(0.16)).add(rut.mul(0.19))
      const detail = vec3(chips.x.sub(0.5), 0, chips.y.sub(0.5))
      mat.normalNode = normalize(
        (mat.normalNode as T.Node<'vec3'>).add(
          cameraViewMatrix.mul(vec4(detail.mul(shoulder.mul(0.9).add(0.68)), 0)).xyz,
        ),
      )
      mat.roughnessNode = nr.a.mul(0.52).add(0.48).sub(worn.mul(0.095)).sub(rut.mul(0.04)).clamp(0.36, 0.99)
      const loam = color
        .mul(desert ? vec3(1.02, 0.97, 0.92) : vec3(1.57, 1.45, 1.29))
        .mul(chips.a.mul(0.5).add(0.79))
        .mul(float(1).sub(cut))
      const verge = desert
        ? mix(vec3(0.31, 0.11, 0.04), vec3(0.84, 0.51, 0.24), field)
        : mix(
            vec3(0.061, 0.052, 0.022),
            vec3(0.285, 0.318, 0.079),
            smoothstep(0.22, 0.82, field.add(chips.a.mul(0.26))),
          )
      color = mix(loam, verge.mul(base.r.mul(1.92).add(0.24)), shoulder)
        .mul(grit.mul(0.78).add(1))
        .mul(broad.mul(0.8).add(0.76))
      if (!desert) {
        // High-frequency penumbra between shadow-map texels. Project along
        // the same direction as the sun, including onto the raised berm.
        const lightPlane = positionWorld.xz.sub(positionWorld.y.mul(vec2(1.58, -3.85)))
        const needles = texture(maps.earth, lightPlane.mul(0.082)).a
        const crowns = texture(maps.earth, lightPlane.mul(0.024)).a
        const sunlight = smoothstep(0.47, 0.68, crowns.mul(0.62).add(needles.mul(0.49)))
        color = color.mul(mix(vec3(0.57, 0.61, 0.69), vec3(1.52, 1.49, 1.32), sunlight))
      } else {
        const dunes = sin(positionWorld.x.mul(12).add(d.mul(35)).add(chips.a.mul(6)).add(field.mul(23)))
        color = color.mul(dunes.mul(shoulder).mul(0.054).add(1))
      }
    }
    mat.vertexColors = false
    // Feather the material over the same cross-section as the mesh. The
    // signed envelope goes to zero at every join, including the 12/48 m
    // transition. Keep the original albedo, normal, roughness and tracks.
    const tint = attribute('color', 'vec3')
    const candle = attribute('candle', 'vec2')
    const rise = smoothstep(-0.01, 0.01, candle.x)
    const swell = candle.y.clamp(0, 1)
    const shoulder = lateral.abs().sub(swell.mul(0.65)).sub(2.275)
    const coverage = smoothstep(-1.28, 1.36, shoulder).oneMinus().mul(swell)
    const tone = mix(vec3(1.55, 0.23, 0.12), vec3(0.08, 1.55, 0.56), rise)
    const soil = color.mul(tint)
    const weight = coverage.mul(0.045)
    // Colour by reflected intensity so a warm soil texture can still
    // carry green without flattening its dark grooves and light flecks.
    const value = dot(soil, vec3(0.36, 0.52, 0.12))
    const occlusion = float(1).sub(coverage.mul(rise.oneMinus()).mul(0.21))
    mat.colorNode = mix(soil, tone.mul(value), weight).mul(occlusion)
    // A fine open contour on the bank, without a luminous face or end caps.
    const edge = smoothstep(0.009, 0.043, abs(shoulder))
      .oneMinus()
      .mul(smoothstep(0.04, 0.5, swell))
    const light = mix(vec3(1, 0.075, 0.028), vec3(0.03, 0.94, 0.38), rise).mul(edge.mul(0.09))
    mat.emissiveNode = snow ? (mat.emissiveNode as T.Node<'vec3'>).add(light) : light
  } else {
    const strata = p.y.add(p.x.mul(0.076)).add(base.r.mul(0.082)).add(broad.mul(0.19))
    color = color.mul(
      sin(strata.mul(87))
        .mul(0.09)
        .add(sin(strata.mul(227)).mul(0.063))
        .add(0.86),
    )
    if (key === 'sandstone') {
      const layer = positionWorld.y
        .mul(0.75)
        .add(positionWorld.x.mul(0.054))
        .add(sin(p.z.mul(0.68)).mul(0.87))
        .add(base.r.mul(0.36))
      const shelf = smoothstep(0.18, 0.42, sin(layer.mul(2.12)).add(sin(layer.mul(0.58)).mul(0.62)))
      color = color.mul(mix(vec3(0.73, 0.5, 0.42), vec3(1.47, 1.28, 0.93), shelf)).mul(
        smoothstep(-1, -0.81, sin(layer.mul(7)))
          .mul(0.29)
          .add(0.71),
      )
    }
    if (key === 'sandstone') {
      const face = vec2(p.x.mul(0.73).add(p.z), p.y)
      const stain = texture(maps.earth, face.mul(vec2(0.53, 0.081))).a
      const deposits = texture(maps.earth, face.mul(vec2(0.047, 0.88))).a
      const seam = smoothstep(0.24, 0.39, deposits.add(stain.mul(0.13)))
      const ledge = smoothstep(0.33, 0.85, n.y.add(broad.mul(0.24)))
      color = mix(
        color.mul(mix(vec3(0.64, 0.46, 0.45), vec3(1.21, 1.13, 1.07), stain)).mul(seam.mul(0.46).add(0.54)),
        vec3(0.69, 0.395, 0.191).mul(base.r.add(0.33)),
        ledge,
      )
      mat.emissiveNode = color.mul(vec3(0.137, 0.063, 0.041)).mul(n.y.oneMinus().clamp(0, 1))
    } else if (!snow) {
      const patch = texture(maps.earth, positionWorld.xz.mul(0.17)).a
      const moss = smoothstep(0.51, 0.87, n.y.mul(0.63).add(patch).add(base.r.mul(0.32)))
      color = mix(color.mul(0.84), vec3(0.101, 0.172, 0.039).mul(patch.mul(1.84)).mul(broad.mul(3.5)), moss)
    }
    const fracture = texture(albedo, vec2(p.x.add(p.z.mul(0.55)), p.y).mul(2.9)).r
    const scree = base.r.add(fracture).sub(0.38)
    const accumulation = smoothstep(0.35, 0.88, n.y.add(scree.mul(1.83)).add(sin(strata.mul(179)).mul(0.076)))
    mat.colorNode = snow
      ? mix(color.mul(0.58), vec3(0.78, 0.85, 0.95).mul(fracture.mul(1.37).add(0.72)), accumulation)
      : color
  }
  return mat
}
const widths = [
  -168,
  -108,
  -75,
  -55,
  -42,
  -31,
  -24,
  -19,
  -15,
  -12,
  -10,
  -9,
  -8,
  -7.5,
  -7,
  -6.5,
  ...Array.from({ length: 49 }, (_, i) => i / 4 - 6),
  6.5,
  7,
  7.5,
  8,
  9,
  10,
  12,
  15,
  19,
  24,
  31,
  42,
  55,
  75,
  108,
  168,
]
export class Landscape {
  snow: boolean
  moto: boolean
  sets = new Map<string, T.InstancedMesh>()
  clock = uniform(0)
  clearance = uniform(0)
  helper = new T.Object3D()
  private marker = -Infinity
  private nextChunk = -Infinity
  private builds: Generator<void, T.Mesh<T.BufferGeometry, T.MeshStandardNodeMaterial>>[] = []
  private ready = new Map<number, T.Mesh<T.BufferGeometry, T.MeshStandardNodeMaterial>>()
  private pool: T.Mesh<T.BufferGeometry, T.MeshStandardNodeMaterial>[] = []
  release() {
    this.wetMap.dispose()
    for (const m of this.pool) m.geometry.dispose()
    for (const m of this.ready.values()) m.geometry.dispose()
    this.builds.length = this.pool.length = 0
    this.ready.clear()
  }
  tiles = new Map<number, T.Mesh<T.BufferGeometry, T.MeshStandardNodeMaterial>>()
  private wet = new Uint8Array(8192)
  private wetMap = new T.DataTexture(this.wet, 8192, 1, T.RedFormat)
  // One sample per metre survives both terrain tile recycling and later waves.
  inundate(from: number, to: number, power: number) {
    const value = Math.round(255 * power)
    let dirty = false
    for (let i = Math.max(0, Math.floor(from)); i <= Math.min(to, this.wet.length - 1); i++)
      if (this.wet[i] < value) {
        this.wet[i] = value
        dirty = true
      }
    if (dirty) this.wetMap.needsUpdate = true
  }
  ground: T.MeshStandardNodeMaterial
  constructor(
    public scene: T.Scene,
    public course: Course,
    assets: T.Group,
    maps: Maps,
  ) {
    this.snow = course.mode === 'Avalanche'
    this.moto = course.mode === 'Moto'
    const pine = this.snow ? 'winter' : 'cedar'
    this.ground = surface(maps, this.snow ? 'snow' : 'soil', true, this.snow, this.moto)
    const rock = surface(maps, this.moto ? 'sandstone' : 'granite', false, this.snow)
    if (this.moto) {
      this.wetMap.minFilter = this.wetMap.magFilter = T.LinearFilter
      this.wetMap.needsUpdate = true
      for (const mat of [this.ground, rock]) {
        const station = positionWorld.z.negate()
        const flood = texture(this.wetMap, vec2(station.add(0.5).div(8192), 0.5)).r
        const gate =
          mat === this.ground
            ? smoothstep(4.5, 9, uv().x.abs()).oneMinus()
            : smoothstep(0.18, 0.81, normalWorldGeometry.y)
        const wet = flood.mul(gate)
        mat.colorNode = (mat.colorNode as T.Node<'vec3'>).mul(wet.mul(-0.59).add(1))
        mat.roughnessNode = mix(mat.roughnessNode as T.Node<'float'>, float(0.24), wet)
        if (mat === this.ground) {
          const pockets = texture(maps.rapids, positionWorld.xz.mul(vec2(0.11, 0.065))).b
          const pool = wet.mul(smoothstep(0.65, 0.74, pockets))
          const ray = reflect(positionWorld.sub(cameraPosition).normalize(), vec3(0, 1, 0))
          const sky = smoothstep(0.15, 0.47, ray.y.sub(ray.x.abs().mul(0.43)))
          mat.emissiveNode = (mat.emissiveNode as T.Node<'vec3'>).add(
            mix(vec3(0.091, 0.056, 0.028), vec3(0.39, 0.61, 0.88), sky).mul(pool),
          )
          mat.roughnessNode = mix(mat.roughnessNode as T.Node<'float'>, float(0.065), pool)
        }
      }
    }
    const add = (key: string, g: T.BufferGeometry, mat: T.Material, max: number, shadow = true) => {
      const mesh = new T.InstancedMesh(g, mat, max)
      mesh.name = key
      mesh.castShadow = shadow
      mesh.receiveShadow = key !== 'Far'
      mesh.frustumCulled = false
      mesh.count = 0
      this.sets.set(key, mesh)
      scene.add(mesh)
    }
    if (!this.snow) {
      const cover = new T.MeshLambertNodeMaterial({ vertexColors: true, side: T.DoubleSide })
      const sway = sin(positionLocal.z.mul(1.7).add(this.clock.mul(2.4))).mul(0.045)
      cover.positionNode = positionLocal.add(vec3(sway.mul(positionLocal.y.max(0)), 0, 0))
      cover.normalNode = normalize(
        normalViewGeometry.mul(0.57).add(cameraViewMatrix.mul(vec4(0, 0.74, 0, 0)).xyz),
      )
      add('Cover', groundCover(this.moto), cover, 650, false)
      if (!this.moto) {
        const bark = new T.MeshStandardNodeMaterial({ side: T.DoubleSide, roughness: 0.92 })
        const fiber = texture(
          maps.earth,
          vec2(positionLocal.x.mul(0.38), positionLocal.z.mul(2.9).add(positionLocal.y)),
        ).a
        bark.colorNode = attribute('color', 'vec3').mul(fiber.mul(1.39).add(0.37))
        add('Windfall', windfall(), bark, 45)
        add('Roots', roots(), bark, 90)
      }
    }
    const gravel = new T.IcosahedronGeometry(1, 0)
    if (this.moto) {
      add(
        'Stake',
        new T.CylinderGeometry(0.034, 0.045, 1.3, 7),
        new T.MeshLambertNodeMaterial({ color: 0x775035 }),
        60,
      )
      add('Tape', new T.BoxGeometry(), new T.MeshLambertNodeMaterial({ color: 0xf2efe3 }), 60, false)
    } else if (!this.snow) {
      const needles = []
      for (let i = 0; i < 36; i++) {
        const x = hash(i) * 1.6,
          z = hash(i + 80) * 1.6,
          a = hash(i + 172) * 6.28
        needles.push(
          x,
          0.01,
          z,
          x + 0.009,
          0.012,
          z + 0.012,
          x + 0.18 * Math.sin(a),
          0.024,
          z + 0.18 * Math.cos(a),
        )
      }
      const mat = new T.MeshLambertNodeMaterial({ color: 0xad733e, side: T.DoubleSide })
      const litter = new T.BufferGeometry()
      litter.setAttribute('position', new T.Float32BufferAttribute(needles, 3))
      litter.computeVertexNormals()
      add('Litter', litter, mat, 250, false)
    }
    add(
      'Gravel',
      gravel,
      new T.MeshLambertNodeMaterial({ color: this.snow ? 0x8e9298 : this.moto ? 0x904c32 : 0x644f41 }),
      750,
      false,
    )
    assets.updateMatrixWorld(true)
    assets.traverse((o) => {
      if (!(o instanceof T.Mesh)) return
      const key = o.name
      if (
        [this.snow ? 'Fir' : 'SnowFir'].includes(key) ||
        (this.moto && !course.route && ['Fir', 'Trunk'].includes(key))
      )
        return
      // Dequantize before applying the meshopt node transform.
      const g = new T.BufferGeometry()
      for (const k of ['position', 'normal', 'color', 'uv']) {
        const src = o.geometry.getAttribute(k)
        if (!src) continue
        const size = k === 'uv' ? 2 : 3
        const dst = new T.Float32BufferAttribute(new Float32Array(src.count * size), size)
        for (let i = 0; i < src.count; i++) {
          dst.setXY(i, src.getX(i), src.getY(i))
          if (size === 3) dst.setZ(i, src.getZ(i))
        }
        g.setAttribute(k, dst)
      }
      g.setIndex(o.geometry.index)
      g.applyMatrix4(o.matrixWorld)
      if (key === 'Rock' || key === 'Mesa') {
        add(key, this.moto && key === 'Mesa' ? butte() : g, rock, key === 'Mesa' ? 290 : 450)
        return
      }
      const branches = key.endsWith('Fir')
      const mat = new T.MeshLambertNodeMaterial({ vertexColors: true, side: T.DoubleSide })
      if (branches || key === 'Trunk') {
        mat.alphaTest = 0.44
        mat.opacityNode = smoothstep(
          this.clearance,
          this.clearance.add(0.25),
          positionWorld.sub(cameraPosition).length(),
        )
      }
      if (!this.snow && key === 'Trunk') {
        const bark = texture(
          maps.earth,
          vec2(positionWorld.x.add(positionWorld.z).mul(1.5), positionWorld.y.mul(0.13)),
        )
        mat.colorNode = vec3(0.235, 0.127, 0.063).mul(bark.a.mul(1.64).add(0.21)).mul(bark.b.add(0.47))
        mat.vertexColors = false
      }
      if (branches) {
        if (!this.snow) {
          // Lift the live crown to leave a clear understory below the whorls.
          const p = g.getAttribute('position')
          for (let i = 0; i < p.count; i++) p.setY(i, 2.44 + p.getY(i) * 0.77)
          mat.color.setRGB(1.13, 1.31, 1.16)
        }
        mat.map = maps[pine]
        const swing = sin(positionLocal.x.mul(0.39).add(positionLocal.y.mul(0.7)).add(this.clock.mul(1.86)))
        mat.positionNode = positionLocal.add(vec3(swing.mul(uv().x).mul(0.065), 0, swing.mul(0.031)))
        mat.normalNode = normalize(
          normalViewGeometry.mul(0.59).add(cameraViewMatrix.mul(vec4(0, 0.73, 0, 0)).xyz),
        )
      }
      if (this.moto && key === 'Shrub') mat.color.setRGB(1.42, 1.21, 0.84)
      if (!this.snow && (key === 'Fern' || key === 'Grass' || key === 'Dry')) {
        mat.color.setRGB(1.31, 1.42, 1.14)
        mat.normalNode = normalize(
          normalViewGeometry.mul(0.44).add(cameraViewMatrix.mul(vec4(0, 0.79, 0, 0)).xyz),
        )
      }
      const bush = ['Dry', 'Grass', 'Fern', 'Shrub'].includes(key)
      add(key, g, mat, bush ? 1450 : 125, !bush && key !== 'Root')
    })
    if (!this.moto || course.route) {
      const g = new T.PlaneGeometry(5.25, 10.5).translate(0, 5.05, 0)
      const mat = new T.MeshBasicNodeMaterial({
        map: maps[pine + '-far'],
        alphaTest: 0.35,
        side: T.DoubleSide,
        color: this.snow ? 0xc8dcf7 : 0xc6bf94,
      })
      add('Far', g, mat, 1800, false)
    }
  }
  bank(x: number, d: number) {
    return bank(this.course, x, d)
  }
  *tile(id: number, step: number) {
    const w = widths.length,
      n = w * (24 / step + 1)
    const index = this.pool.findIndex((m) => m.userData.step === step)
    const mesh = index >= 0 ? this.pool.splice(index, 1)[0] : new T.Mesh(new T.BufferGeometry(), this.ground)
    const g = mesh.geometry
    if (index < 0) {
      g.setAttribute('position', new T.BufferAttribute(new Float32Array(n * 3), 3))
      g.setAttribute('candle', new T.BufferAttribute(new Float32Array(n * 2), 2))
      g.setAttribute('color', new T.BufferAttribute(new Float32Array(n * 3), 3))
      g.setAttribute('uv', new T.BufferAttribute(new Float32Array(n * 2), 2))
      const idx = new Uint16Array((((w - 1) * 24) / step) * 6)
      let j = 0
      for (let k = w + 1; k < n; k++)
        if (k % w) {
          idx[j++] = k - w - 1
          idx[j++] = k - w
          idx[j++] = k
          idx[j++] = k - w - 1
          idx[j++] = k
          idx[j++] = k - 1
        }
      g.setIndex(new T.BufferAttribute(idx, 1))
    }
    const pos = g.getAttribute('position'),
      col = g.getAttribute('color'),
      candle = g.getAttribute('candle'),
      uvs = g.getAttribute('uv')
    candle.needsUpdate = true
    const color = new T.Color()
    const line = new T.Color(this.snow ? 0xffffff : this.moto ? 0xffdda8 : 0xf4d6c4)
    const verge = new T.Color(this.snow ? 0xe3edfa : this.moto ? 0xfcc9a4 : 0xd5dfb3)
    for (let row = 0; row <= 24 / step; row++) {
      if (row && row % 10 === 0) yield
      const d = id * 24 + row * step,
        band = this.course.bandAt(d),
        length = this.course.bandLength(d),
        swell = band ? candleEnvelope(d, length) : 0,
        center = this.course.center(d),
        height = this.course.height(d),
        breakAt = this.course.hazards.find((h) => Math.abs(h.d - d) < 1.7 && hole(h.kind))
      for (let i = 0; i < w; i++) {
        const x = widths[i],
          k = row * w + i
        const cut = breakAt
          ? clamp((breakAt.r - Math.abs(x - breakAt.x)) * 4, 0, 1) *
            clamp((1.55 - Math.abs(d - breakAt.d)) * 3, 0, 1)
          : 0
        pos.setXYZ(k, center + x, height + this.course.fork(d, x) + this.bank(x, d) - cut * 1.55, -d)
        uvs.setXY(k, x, d)
        candle.setXY(k, band * swell, swell)
        const edge = Math.abs(x) + 0.19 * Math.sin(0.38 * d + x) + hash(d + x) * 0.31
        const f = clamp((edge - (this.snow ? 4.6 : this.moto ? 2.82 : 1.95)) * 0.69, 0, 1)
        color
          .copy(line)
          .lerp(verge, f)
          .multiplyScalar(1 - f * (0.075 + hash(d + x) * 0.18))
        color.multiplyScalar(1 - 0.94 * cut)
        col.setXYZ(k, color.r, color.g, color.b)
      }
    }
    pos.needsUpdate = col.needsUpdate = uvs.needsUpdate = true
    g.computeVertexNormals()
    g.computeBoundingSphere()
    mesh.userData.step = step
    mesh.userData.force = this.course.relief.get(id)
    mesh.userData.length = this.course.length
    mesh.receiveShadow = true
    mesh.userData.id = id
    return mesh
  }
  place(key: string, d: number, x: number, sx: number, sy = sx, sz = sx, yaw = d * 3, dy = 0) {
    const a = this.sets.get(key)!
    if (a.count >= a.instanceMatrix.count) return
    const o = this.helper,
      c = this.course
    o.position.set(c.center(d) + x, c.height(d, x) + this.bank(x, d) + dy, -d)
    o.rotation.set(0, yaw, 0)
    if (key === 'Windfall' || key === 'Roots' || key === 'Litter' || key === 'Cover') {
      const reach = key === 'Windfall' ? 1.48 : key === 'Roots' ? 0.95 : 0.44
      const along = Math.sin(yaw) * reach * sx,
        across = Math.cos(yaw) * reach * sx
      const level = (j: number) => {
        const station = d + j * along
        const lateral = o.position.x + j * across - c.center(station)
        return c.height(station, lateral) + this.bank(lateral, station)
      }
      o.rotation.set(0, yaw, Math.atan2(level(1) - level(-1), 2 * reach * sx), 'YXZ')
    }
    o.scale.set(sx, sy, sz)
    o.updateMatrix()
    a.setMatrixAt(a.count++, o.matrix)
  }
  update(distance: number, low: boolean) {
    const start = Math.floor(distance / 12) * 12,
      c = this.course,
      snow = this.snow,
      moto = this.moto
    // Amortise the next LOD transition over the preceding 24 m. Cache
    // complete tiles off-scene and recycle the GPU buffers they replace.
    if (this.builds.length) {
      const job = this.builds[0].next()
      if (job.done) {
        this.ready.set(job.value.userData.id, job.value)
        this.builds.shift()
      }
    }
    const marker = start * 1000000 + c.revision * 2 + Number(low)
    if (marker === this.marker) return
    this.marker = marker
    const wanted = chunks(distance, low)
    for (const [id, mesh] of this.tiles)
      if (
        mesh.userData.force !== c.relief.get(id) ||
        (id * 24 + 24 >= mesh.userData.length && c.length !== mesh.userData.length) ||
        !wanted.some((t) => t.id === id && t.step === mesh.userData.step)
      ) {
        this.scene.remove(mesh)
        this.pool.push(mesh)
        this.tiles.delete(id)
      }
    for (const { id, step } of wanted)
      if (!this.tiles.has(id)) {
        let mesh = this.ready.get(id)
        if (mesh && (mesh.userData.step !== step || mesh.userData.force !== c.relief.get(id))) {
          this.pool.push(mesh)
          mesh = undefined
        }
        if (!mesh) {
          const builder = this.tile(id, step)
          let job = builder.next()
          while (!job.done) job = builder.next()
          mesh = job.value
        }
        this.ready.delete(id)
        this.tiles.set(id, mesh)
        this.scene.add(mesh)
      }
    const chunk = Math.floor(distance / 24) * 2 + Number(low)
    if (this.nextChunk !== chunk) {
      this.nextChunk = chunk
      for (const m of this.ready.values()) this.pool.push(m)
      this.ready.clear()
      this.builds.length = 0
      for (const { id, step } of chunks(distance + 24, low))
        if (this.tiles.get(id)?.userData.step !== step) this.builds.push(this.tile(id, step))
    }
    this.sets.forEach((a) => (a.count = 0))
    const tree = (d: number, x: number, s: number, near: boolean) => {
      if (near) {
        const width = s * (0.76 + hash(d + 13) * 0.46)
        this.place(snow ? 'SnowFir' : 'Fir', d, x, width, s, width)
        this.place('Trunk', d, x, snow ? s : s * 0.79, s, snow ? s : s * 0.79)
      } else this.place('Far', d, x, s * (0.7 + 0.6 * hash(d + 13)), s, s, 0.52 * (hash(d) - 0.5))
    }
    for (let d = start - 45; d < start + (low ? 186 : 325); d++) {
      const h = (i: number) => hash(d * 401 + i)
      for (const j of [-1, 1]) {
        const near = d < start + (low ? 30 : 54) && d >= start - 21
        if (!moto) {
          const forest = snow
            ? 0.19 + 0.58 * Math.pow(Math.max(0, Math.sin(d * 0.012 - 2.1 + j * 0.49)), 3)
            : (0.67 + 0.23 * Math.sin(d * 0.024 + j * 1.48)) *
              (0.61 + 0.49 * (c.route?.vegetation(d) ?? 0.83)) *
              (j < 0 ? 1 : 0.16 + 0.84 * clamp(0.29 + 1.34 * Math.cos(d * 0.019 + 0.79), 0, 1))
          if (d > (snow ? 18 : -24) && h(j) > 1 - forest * (snow ? 0.47 : 0.58)) {
            // Leave the open face clear of the forest edge.
            const x = j * ((snow ? 30 - forest * 12 : 6.79) + h(3 * j) * (snow ? 9.3 : 7.6))
            tree(d, x, (snow ? 0.56 : 1.03) + h(5 * j) * (snow ? 0.89 : 1.14), near)
          }
          for (let k = 0; k < (low ? 1 : 3); k++)
            if (h(j * (7 + k)) < forest * 0.83) {
              const x = j * ((snow ? 30 : 14) + 13 * k + h(j * (31 + k)) * 16)
              tree(d + 0.4 * k, x, 0.58 + h(j * (8 + k)) * 1.55, false)
            }
        }
        if (d >= start + 164) continue
        if (moto && c.route && c.route.vegetation(d) > 0.95 && h(j * 8) < 0.085) {
          const x = j * (13 + h(j * 27) * 10)
          // Short dry conifers in the canyon's sheltered upper grove.
          tree(d, x, 0.45 + 0.41 * h(j * 29), near)
          if (h(23 * j) > 0.31) tree(d + 0.63, x + j * 8, 0.64 + h(j * 31) * 0.43, false)
          this.place('Shrub', d, x + 1.8 * j, 1.2, 1.45, 1.2)
        }
        if (moto && d % 5 === 0) {
          const size = 2.2 + 3.3 * h(75 * j)
          const offset = j * (9 + size + h(79 * j) * 6)
          this.place('Rock', d, offset, size, size * (1.35 + h(80 * j)), size * 1.42, d, -size * 0.61)
          if (Math.cos(d * 0.027 + j) > 0.29)
            this.place('Mesa', d, offset + j * 4, size * 1.19, 8 + size * 2.72, size * 1.62, d * 0.12, -6)
          this.place('Shrub', d + 0.5, j * (6.3 + h(87 * j) * 3), 1.17, 1.27, 1.32, d)
        }
        if (moto && d % 21 === 0 && h(111 * j) > 0.32) {
          // Slender fins left standing in front of the retreating cliff.
          const size = 1.42 + h(35 * j) * 2.16
          this.place(
            'Mesa',
            d + 2,
            j * (10 + size + h(89 * j) * 5),
            size,
            10 + h(61 * j) * 18,
            size * 0.83,
            d * 0.57,
            -2.7,
          )
        }
        if (moto && d % 9 === 0) {
          const x = j * (23 + h(j) * 17 + Math.sin(d * 0.043) * 5),
            s = 5 + 9 * h(2 * j)
          const height = 11 + h(3 * j) * 17 + Math.cos(0.052 * d + j) * 6
          this.place('Mesa', d, x, s, height, s * 1.15, j * d * 0.1, -6)
          if (h(33 * j) > 0.24)
            this.place(
              'Mesa',
              d,
              x + j * 2,
              s * 0.76,
              height * 0.74,
              s * 0.95,
              j * d * 0.1 + 0.17,
              height * 0.43 - 5,
            )
          this.place('Mesa', d, j * (48 + h(j * 7) * 28), s * 1.82, 23 + h(4 * j) * 41, s * 1.72, 2 * d, -14)
        }
        if (snow && Math.cos(0.018 * d - 2.25 + j * 0.5) > 0.68 && d > 47 && d % 4 === 0) {
          const r = 2.2 + 4 * h(23 * j)
          this.place('Rock', d, j * (24 + r + h(j) * 5), r, 1.65 * r, r * 1.23, d, -0.29 * r)
          this.place(
            'Rock',
            d - 1,
            j * (24 + r * 0.74 + h(j) * 4),
            r * 0.78,
            r * 0.81,
            r * 0.91,
            d * 0.71,
            -0.18 * r,
          )
        }
        if (h(11 * j) > (j === 1 && !snow && !moto ? 0.91 : 0.76)) {
          const r = h(10 * j) ** 2 * (snow ? 3.4 : 2.1) + 0.41
          this.place(
            'Rock',
            d,
            j * ((snow ? 23 : 7) + r + h(14 * j) * 10),
            r * 1.15,
            r * 1.17,
            r * 1.5,
            j * d,
            -r * 0.41,
          )
        }
        if (!near) continue
        if (!moto && !snow) {
          this.place('Litter', d, j * (1.78 + h(52 * j) * 3.5), 1, 1, 1, d, 0.014)
          if (d % 6 === 0)
            this.place(
              'Roots',
              d,
              j * (2.59 + 1.74 * h(67 * j)),
              j * 1.05,
              1,
              1,
              j * (h(21 * j) - 0.5) * 1.25,
              0.009,
            )
          if (d % 9 === 0 && h(83 * j) > 0.24)
            this.place(
              'Windfall',
              d,
              j * (6.72 + h(17 * j) * 2.7),
              0.89 + h(27 * j) * 0.61,
              1,
              1,
              1.13 + h(38 * j),
              -0.042,
            )
          if (h(47 * j) > 0.47) this.place('Fern', d, j * (4.85 + h(j + 41) * 2.5), 1.48, 1.25, 1.51, d)
        }
        if (!snow && d >= start - 10 && d < start + (low ? 23 : 40)) {
          for (let k = 0; k < (low ? 2 : moto ? 3 : 6); k++) {
            const x = j * ((moto ? 4.08 : 3.5) + h(j * 208 + k) ** 1.4 * 6.42)
            const size = 0.36 + h(j * 194 + k) * 1.16
            this.place('Cover', d + h(j * 166 + k), x, size, size * (moto ? 1.11 : 0.82), size, d + k)
          }
        }
        for (let k = 0; k < (low ? 1 : moto ? 6 : snow ? 3 : 5); k++) {
          const r = (snow ? 0.032 : 0.019) + h(17 * j + k) ** 4 * (snow ? 0.126 : 0.088)
          this.place(
            'Gravel',
            d + h(j * 33 + k),
            j * ((snow ? 5.3 : 0.28) + r * 7 + 4.1 * h(19 * j + k)),
            r,
            r * 0.63,
            r * 1.23,
            d * 3,
            -r * 0.13,
          )
        }
        if (snow && h(j * 33) > 0.6)
          this.place('Shrub', d, j * (23 + 13 * h(j * 47)), 0.87, 0.67, 0.9, d, -0.12)
        if (!snow)
          for (let k = 0; k < (moto ? 5 : low ? 3 : 8); k++) {
            const x = j * ((moto ? 4.15 : 3.69) + h(j * 22 + k) ** 1.45 * 8),
              r = 0.33 + 1.13 * h(j * 35 + k)
            this.place(
              moto ? (k === 0 ? 'Shrub' : 'Dry') : k % 5 ? 'Grass' : 'Fern',
              d + h(56 * j + k),
              x,
              r,
              r,
              r,
              k + d,
              -0.066,
            )
          }
      }
      if (!moto && !snow && d % 17 === 0)
        this.place('Roots', d, Math.sin(d) * 1.95, 1.15, 0.59, 0.84, 0.29, -0.004)
    }
    for (const h of c.hazards)
      if (c.active(h) && h.d > start - 14 && h.d < start + 188) {
        if (h.tree) tree(h.d, h.x, 0.92, h.d < start + 70)
        else if (h.kind === 'boulder') this.place('Rock', h.d, h.x, h.r, h.high, h.r)
      }
    this.sets.forEach((a) => {
      a.visible = a.count > 0
      a.instanceMatrix.needsUpdate = true
    })
  }
}
