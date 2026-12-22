import * as T from 'three/webgpu'
import { SkyMesh } from 'three/addons/objects/SkyMesh.js'
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js'
import {
  vec3,
  vec2,
  vec4,
  uv,
  positionWorld,
  positionLocal,
  positionView,
  cameraPosition,
  fog,
  texture,
  mix,
  uniform,
  float,
  smoothstep,
  dot,
  atan,
  sin,
  acesFilmicToneMapping,
  texture3D,
  screenUV,
} from 'three/tsl'
import { hash, clamp, type Mode } from './logic'
import type { Maps } from './landscape'

export const tiers = ['Auto', 'Ultra', 'High', 'Medium', 'Low', 'Phone'] as const
export type Quality = (typeof tiers)[number]
export function profile(q: Quality, ratio: number) {
  const tier =
    q === 'Low' ? 'Phone' : q === 'Auto' ? (ratio < 0.73 ? 'Phone' : ratio < 0.93 ? 'Medium' : 'High') : q
  return {
    tier,
    low: tier === 'Phone',
    full: tier === 'Ultra' || tier === 'High',
    dpi: q === 'Auto' ? ratio : { Ultra: 1.7, High: 1.15, Medium: 0.86, Low: 0.68, Phone: 0.68 }[q],
  }
}

function range(data: Uint16Array, maps: Maps, mode: Mode) {
  const snow = mode === 'Avalanche',
    moto = mode === 'Moto'
  const geo = new T.BufferGeometry(),
    pos = [],
    coords = [],
    idx = []
  const w = 1025,
    h = 193
  for (let j = 0; j < h; j += 2)
    for (let i = 0; i < w; i++) {
      const k = (j / 2) * w + i,
        a = (i / (w - 1) - 0.5) * 3.6,
        r = 330 + j * 6.25
      let y = data[j * w + i] / 50 - 720
      if (!snow) y = moto ? Math.min(y * 0.85, 69 + 22 * Math.sin(a * 15)) : y * 0.41 - 58
      pos.push(Math.sin(a) * r, y, -Math.cos(a) * r)
      coords.push(i / (w - 1), 1 - j / (h - 1))
      if (i && j) idx.push(k - w - 1, k - w, k, k - w - 1, k, k - 1)
    }
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(coords, 2))
  geo.setIndex(idx)
  const mat = new T.MeshBasicNodeMaterial({ side: T.DoubleSide, fog: false })
  const baked = texture(maps.ridge),
    height = positionLocal.y
  const bedrock = moto
    ? vec3(0.49, 0.204, 0.112)
    : snow
      ? vec3(0.142, 0.153, 0.197)
      : vec3(0.122, 0.156, 0.103)
  const cap = snow ? mix(bedrock, vec3(0.97, 0.94, 0.95), baked.g) : bedrock
  const illumination = vec3(0.192, 0.307, 0.51).add(vec3(2.29, 1.47, 0.91).mul(baked.r))
  const face = texture(
    maps[moto ? 'sandstone' : 'granite'],
    vec2(positionLocal.x.mul(0.032).add(positionLocal.z.mul(0.013)), height.mul(0.013)),
  ).r
  const albedo = cap
    .mul(illumination)
    .mul(baked.b)
    .mul(face.mul(1.89).add(moto ? 0.41 : 0.68))
  const mist = smoothstep(-145, 118, height)
    .oneMinus()
    .mul(0.39)
    .add(positionLocal.length().mul(0.000112))
    .clamp(0.12, 0.94)
  const fogColor = moto ? vec3(0.82, 0.49, 0.31) : snow ? vec3(0.44, 0.548, 0.73) : vec3(0.69, 0.61, 0.49)
  mat.colorNode = mix(albedo, fogColor, mist)
  return new T.Mesh(geo, mat)
}
export class Atmosphere {
  private sky = new SkyMesh()
  private climate = uniform(0)
  private fill!: T.HemisphereLight
  private sunPower = 1
  private cold = new T.Color(0x84baff)
  private warm = new T.Color(0xffc36a)
  bg = new T.Group()
  clouds = new T.Group()
  sun = new T.DirectionalLight()
  direction: T.Vector3
  shadow!: CSMShadowNode
  constructor(scene: T.Scene, maps: Maps, mode: Mode, data: Uint16Array, q: Quality) {
    const snow = mode === 'Avalanche',
      moto = mode === 'Moto'
    if (moto) {
      this.cold.set(0xc4caff)
      this.warm.set(0xffa74d)
    }
    const sky = this.sky
    this.direction = new T.Vector3(
      snow ? -0.52 : moto ? 0.41 : 0.41,
      snow ? 0.224 : moto ? 0.276 : 0.26,
      -1,
    ).normalize()
    sky.sunPosition.value.copy(this.direction)
    sky.scale.setScalar(3600)
    sky.material.colorNode = (sky.material.colorNode as T.Node<'vec4'>).mul(vec4(0.78, 0.695, 0.618, 1))
    if (moto) {
      const skyBand = smoothstep(-0.05, 0.38, positionLocal.y)
      const blue = mix(vec3(0.76, 0.544, 0.397), vec3(0.061, 0.243, 0.51), skyBand)
      sky.material.colorNode = mix(sky.material.colorNode as T.Node<'vec4'>, vec4(blue, 1), 0.68)
    }
    sky.material.colorNode = (sky.material.colorNode as T.Node<'vec4'>).mul(
      mix(vec4(0.48, 0.75, 1.23, 1), vec4(1.27, 1.06, 0.81, 1), this.climate.mul(0.5).add(0.5)),
    )
    sky.rayleigh.value = snow ? 1.57 : 1.74
    sky.turbidity.value = moto ? 1.2 : 2.55
    sky.mieCoefficient.value = snow ? 0.00262 : 0.0037
    sky.mieDirectionalG.value = 0.845
    sky.cloudCoverage.value = moto ? 0.26 : 0.53
    sky.cloudDensity.value = 0.76
    this.bg.add(sky, range(data, maps, mode), this.clouds)
    const mist = new T.SpriteMaterial({
      map: maps.billow,
      transparent: true,
      fog: false,
      depthWrite: false,
      opacity: snow ? 0.32 : moto ? 0.094 : 0.19,
      color: snow ? 0xc3d5f0 : 0xf1c999,
    })
    for (let i = 0; i < 28; i++) {
      const a = new T.Sprite(mist)
      a.scale.set(230 + hash(13 + i) * 330, 75 + hash(15 + i) * 126, 1)
      a.position.set(hash(i) * 1400 - 700, hash(i + 54) * 94 - 112, -280 - hash(i + 16) * 359)
      this.clouds.add(a)
    }
    scene.add(
      this.bg,
      (this.fill = new T.HemisphereLight(
        snow ? 0x93bdff : moto ? 0xadd4ff : 0xd3ebff,
        snow ? 0x94aece : moto ? 0xd38c69 : 0xb79262,
        snow ? 1.51 : moto ? 1.31 : 1.37,
      )),
    )
    // A broad reflection from the slope reveals the weave and mechanical
    // details on the backlit rider without adding another shadow pass.
    const bounce = new T.DirectionalLight(
      snow ? 0xb8d6ff : moto ? 0xffb27d : 0xffe0bf,
      snow ? 0.49 : moto ? 0.74 : 0.57,
    )
    bounce.position.set(0.82, 0.18, 0.45)
    scene.add(bounce)
    this.sun.color.set(snow ? 0xffdebb : 0xffddaa)
    this.sunPower = this.sun.intensity = snow ? 5.6 : moto ? 7.83 : 6.46
    this.setShadows(scene, q)
    const dist = positionView.z.negate().max(0)
    const valley = cameraPosition.y
      .sub(positionWorld.y)
      .clamp(0, 68)
      .mul(snow ? 0.0001 : moto ? 0.000036 : 0.000072)
    // Retain the valley gradient beyond the playable foreground.
    const haze = dist.sub(12).max(0)
      .mul(valley.add(snow ? 0.00275 : moto ? 0.00333 : 0.00337))
      .negate()
      .exp()
      .oneMinus()
    const drift = moto
      ? sin(positionWorld.z.mul(0.067).add(positionWorld.x.mul(0.041)))
          .mul(0.22)
          .add(0.82)
      : float(1)
    const forward = dot(positionWorld.sub(cameraPosition).normalize(), vec3(this.direction)).max(0).pow(6)
    const tint = snow ? vec3(0.46, 0.568, 0.75) : moto ? vec3(0.68, 0.417, 0.303) : vec3(0.53, 0.537, 0.503)
    const weather = mix(vec3(0.49, 0.79, 1.46), vec3(1.32, 1.02, 0.68), this.climate.mul(0.5).add(0.5))
    scene.fogNode = fog(tint.mul(weather).add(vec3(0.39, 0.214, 0.081).mul(forward)), haze.mul(drift))
  }
  setShadows(scene: T.Scene, q: Quality) {
    if (this.shadow) {
      this.dispose()
      scene.remove(this.sun, this.sun.target)
      this.sun = new T.DirectionalLight(this.sun.color, this.sun.intensity)
    }
    this.sun.position.copy(this.direction).multiplyScalar(125)
    this.sun.castShadow = true
    const shadow = this.sun.shadow
    shadow.mapSize.setScalar(q === 'Ultra' ? 2048 : q === 'Phone' ? 768 : q === 'Medium' ? 1024 : 1280)
    shadow.camera.far = 240
    shadow.bias = -0.00019
    shadow.normalBias = 0.027
    shadow.radius = this.direction.y > 0.5 ? 0.55 : 1.55
    this.shadow = new CSMShadowNode(this.sun, {
      cascades: q === 'Ultra' ? 3 : q === 'Phone' ? 1 : 2,
      maxFar: q === 'Phone' ? 39 : 80,
      lightMargin: 76,
    })
    this.shadow.fade = true
    Object.assign(shadow, { shadowNode: this.shadow })
    scene.add(this.sun, this.sun.target)
  }
  update(cam: T.PerspectiveCamera, time: number, momentum = 0, wind = 0, drift = time * 0.29) {
    this.bg.position.copy(cam.position)
    momentum = 0.24 + momentum * 0.22
    this.climate.value = momentum
    this.sun.color.copy(this.cold).lerp(this.warm, 0.5 + momentum * 0.5)
    this.sun.intensity = this.sunPower * (1.12 + 0.12 * momentum)
    this.fill.color.setRGB(0.35 + 0.21 * momentum, 0.57 + 0.04 * momentum, 0.9 - 0.18 * momentum)
    this.fill.groundColor.setRGB(0.49 + 0.39 * momentum, 0.43 + 0.08 * momentum, 0.46 - 0.29 * momentum)
    this.sky.cloudCoverage.value = clamp(0.45 - 0.4 * momentum, 0.04, 0.93)
    this.sky.cloudDensity.value = 0.54 + 0.44 * wind
    this.clouds.position.x = Math.sin(drift * 0.135) * 112
    ;(this.clouds.children[0] as T.Sprite).material.opacity = 0.22 - 0.19 * momentum
  }
  dispose() {
    this.shadow.lights.forEach((l) => l.shadow?.dispose())
    this.shadow.dispose()
    this.sun.shadow.dispose()
  }
}

// Work in linear color up to the ACES transform. The film response after
// that is a world-specific 17-cube with cool toes and warm highlights.
function makeLut(mode: Mode) {
  const size = 17,
    data = new Uint8Array(size ** 3 * 4),
    snow = mode === 'Avalanche'
  for (let k = 0; k < size ** 3; k++) {
    const rgb = [k % size, Math.floor(k / size) % size, Math.floor(k / size ** 2)].map((i) => i / (size - 1))
    const y = rgb[0] * 0.213 + rgb[1] * 0.715 + rgb[2] * 0.072
    const grade = snow
      ? [1.012, 0.997, 1.016]
      : mode === 'Moto'
        ? [1.03, 0.991, 0.962]
        : [1.023, 1.004, 0.978]
    for (let j = 0; j < 3; j++) {
      const c =
        (y - 0.25) * (snow ? 1.02 : mode === 'Trail' ? 1.075 : 1.056) +
        0.25 +
        (rgb[j] - y) * (snow ? 1.015 : 0.988)
      data[k * 4 + j] = Math.round(255 * clamp(c * grade[j] + [0.004, 0.007, 0.014][j] * (1 - y) ** 3, 0, 1))
    }
    data[k * 4 + 3] = 255
  }
  const lut = new T.Data3DTexture(data, size, size, size)
  lut.magFilter = lut.minFilter = T.LinearFilter
  lut.needsUpdate = true
  return lut
}
// Integrate lit sections of the view ray in the far cascade. This is
// separate from the solar bloom so a stand of pines can actually block it.
class Scattering {
  target = new T.RenderTarget(4, 4, { depthBuffer: false })
  material = new T.NodeMaterial()
  quad = new T.QuadMesh(this.material)
  basis = uniform(new T.Matrix4())
  cone = uniform(new T.Vector2())
  init(shadow: T.DirectionalLightShadow, depth: T.DepthTexture) {
    const v = screenUV
    const z = texture(depth, v).r.oneMinus().add(0.00004)
    const distance = float(0.09).div(z).min(46)
    const dir = vec3(v.sub(0.5).mul(this.cone), -1)
    const from = this.basis.mul(vec4(0, 0, 0, 1)).xyz
    const span = this.basis.mul(vec4(dir.mul(distance), 0)).xyz
    const shade = texture(shadow.map!.depthTexture!)
    const steps = 16
    let exposure: T.Node<'float'> = float(0)
    const jitter = dot(v, vec2(815.9, 591.2)).sin().mul(931.94).fract()
    for (let i = 0; i < steps; i++) {
      const at = from.add(span.mul(jitter.add(i).div(steps)))
      const lit = shade.sample(vec2(at.x, at.y.oneMinus())).compare(at.z.sub(0.00042)).r
      exposure = exposure.add(lit)
    }
    this.material.colorNode = vec3(exposure.div(steps).mul(distance.div(46)))
  }
  draw(renderer: T.WebGPURenderer, camera: T.PerspectiveCamera, csm: CSMShadowNode, depth: T.DepthTexture) {
    const shadow = csm.lights.at(-1)?.shadow
    if (!shadow?.map?.depthTexture) return
    if (!this.material.colorNode) this.init(shadow, depth)
    this.basis.value.multiplyMatrices(shadow.matrix, camera.matrixWorld)
    const slope = 2 * Math.tan((camera.fov * Math.PI) / 360)
    this.cone.value.set(slope * camera.aspect, -slope)
    renderer.setRenderTarget(this.target)
    this.quad.render(renderer)
  }
  dispose() {
    this.target.dispose()
    this.material.dispose()
  }
}

export class Film {
  private ray = new T.Vector3()
  scatter = new Scattering()
  target = new T.RenderTarget(4, 4, { type: T.HalfFloatType, depthTexture: new T.DepthTexture(4, 4) })
  motion = uniform(0)
  loss = uniform(0)
  powder = uniform(0)
  clock = uniform(0)
  cockpit = uniform(0)
  sun = uniform(new T.Vector2())
  pixel = uniform(new T.Vector2())
  lut: T.Data3DTexture
  material = new T.NodeMaterial()
  quad = new T.QuadMesh(this.material)
  constructor(
    public mode: Mode,
    public full: boolean,
  ) {
    this.lut = makeLut(mode)
    const screen = screenUV,
      q = screen.sub(0.5),
      radius = q.length()
    const frame = texture(this.target.texture),
      depth = texture(this.target.depthTexture!)
    // Convection refracts only distant rock faces. Exclude the sky, the
    // terrain at the wheels and, in particular, the rider silhouette.
    let v: T.Node<'vec2'> = screen
    if (mode === 'Moto') {
      const metres = float(0.09).div(depth.sample(screen).r.oneMinus().add(0.00004))
      const band = smoothstep(24, 79, metres).mul(smoothstep(157, 320, metres).oneMinus())
      const phase = screen.y.mul(245).add(this.clock.mul(6.3))
      const gust = sin(screen.x.mul(61).add(this.clock.mul(2.09)))
      const wave = sin(phase.add(gust.mul(4.2))).add(sin(phase.mul(0.61).sub(gust.mul(1.73))).mul(0.61))
      v = screen.add(vec2(gust.mul(0.32), wave).mul(this.pixel).mul(band).mul(1.68))
    }
    const d = depth.sample(v).r.oneMinus().add(0.00004)
    const extent = smoothstep(0.235, 0.71, radius)
      .mul(this.motion)
      .mul(this.cockpit.mul(0.052).add(mode === 'Avalanche' ? 0.019 : 0.034))
    const defocus = smoothstep(0.004, 0.021, float(0.09).div(d).sub(4).abs().mul(0.0011))
      .mul(this.cockpit.oneMinus())
      .mul(0.26)
      .add(full ? 0.365 : 0.26)
    let accum = frame.sample(v).rgb,
      glow: T.Node<'vec3'> = vec3(0),
      shaft: T.Node<'float'> = float(0)
    const n = full ? 8 : 3
    for (let i = 1; i <= n; i++) {
      const dir = vec2(Math.sin(i * 2.4), Math.cos(i * 2.4))
      const ray = v.sub(q.mul(extent).mul(i / n))
      const sample = frame.sample(ray.add(dir.mul(this.pixel).mul(defocus))).rgb
      accum = accum.add(sample)
      if (full) {
        glow = glow.add(
          frame
            .sample(v.add(dir.mul(this.pixel).mul(i * 2.45)))
            .rgb.sub(1.12)
            .max(0)
            .min(5),
        )
        const at = mix(v, this.sun, i * 0.098)
        const z = depth.sample(at.clamp(0.002, 0.998)).r
        shaft = shaft.add(smoothstep(0.9983, 0.99997, z).mul(1 - i * 0.069))
      }
    }
    const delta = v.sub(this.sun),
      sunFade = delta.length().mul(-3.6).exp()
    const core = smoothstep(0, 0.224, delta.length()).oneMinus().pow(3)
    const shafts = vec3(1, 0.597, 0.237)
      .mul(shaft.mul(0.024).add(0.095))
      .mul(sunFade.add(core.mul(2.1)))
    const light = full
      ? texture(this.scatter.target.texture, v)
          .r.mul(mode === 'Trail' ? 0.13 : mode === 'Avalanche' ? 0.072 : 0.125)
          .mul(sunFade.mul(3.55).add(0.31))
      : float(0)
    // Screen-space obscurance. Paired, opposing depths reject flat
    // inclines and the range cutoff prevents halos around the silhouette.
    let ao: T.Node<'float'> = float(0)
    if (full)
      for (let i = 0; i < 4; i++) {
        const u = vec2(Math.cos(i * 2.4), Math.sin(i * 2.4))
          .mul(this.pixel)
          .mul(3 + i * 2.3)
        const a = depth.sample(v.add(u)).r.oneMinus().sub(d).div(d)
        const b = depth.sample(v.sub(u)).r.oneMinus().sub(d).div(d)
        const near = smoothstep(0.06, 0.42, a.abs().max(b.abs())).oneMinus()
        ao = ao.add(smoothstep(0.003, 0.055, a.add(b)).mul(near))
      }
    const hdr = accum
      .mul(ao.mul(-0.083).add(1))
      .div(n + 1)
      .add(vec3(1, 0.677, 0.367).mul(light))
      .add(glow.mul(0.016))
      .add(shafts)
      .mul(dot(q, q).mul(-0.48).add(1.066))
    const film = acesFilmicToneMapping(hdr, float(mode === 'Avalanche' ? 1.01 : 1.045))
    const graded = texture3D(this.lut, (film as T.Node<'vec3'>).mul(16 / 17).add(0.5 / 17)).rgb
    const angle = atan(q.y, q.x)
    const streak = smoothstep(0.993, 1, sin(angle.mul(89).add(sin(angle.mul(47)).mul(8))))
      .mul(smoothstep(0.36, 0.68, radius))
      .mul(this.motion)
      .mul(smoothstep(0.21, 0.99, sin(radius.mul(36).sub(this.clock.mul(19)).add(angle.mul(11)))))
      .mul(mode === 'Avalanche' ? 0.27 : 0.059)
    const mono = dot(graded, vec3(0.26, 0.64, 0.1))
    this.material.colorNode = mix(
      graded.add(streak),
      vec3(1.4, 0.24, 0.28)
        .mul(mono)
        .add(vec3(0.055, 0.002, 0.006)),
      this.loss.mul(smoothstep(0.28, 0.67, radius)).mul(0.86),
    )
    if (mode === 'Moto') {
      // Sparse beads refract the resolved scene. Gravity draws the large ones down first.
      const cell = v.mul(vec2(17, 10))
      const id = cell.floor()
      const seed = dot(id, vec2(43.73, 19.37)).sin().mul(4237).fract()
      const center = vec2(
        seed.mul(49).fract().mul(0.68).add(0.16),
        seed.mul(13).fract().mul(0.37).add(0.18).add(this.powder.oneMinus().mul(0.28)),
      )
      const offset = cell.fract().sub(center).mul(vec2(1, 0.82))
      const r = offset.length().div(seed.mul(23).fract().pow(2).mul(0.089).add(0.036))
      const bead = smoothstep(0.82, 1, r)
        .oneMinus()
        .mul(smoothstep(0.77, 0.91, seed))
        .mul(this.powder)
      const color = frame.sample(v.sub(offset.mul(0.21)).clamp(0.002, 0.998)).rgb
      const glint = smoothstep(0.51, 0.87, r).mul(offset.y.mul(-9).max(0))
      this.material.colorNode = mix(
        this.material.colorNode as T.Node<'vec3'>,
        color.mul(0.72).add(glint),
        bead.mul(0.66),
      )
    }
    if (mode === 'Avalanche') {
      const speck = dot(v.mul(770).floor(), vec2(41.3, 17.57)).sin().mul(1931).fract()
      const frost = smoothstep(0.74, 1, speck)
        .mul(0.44)
        .add(0.21)
        .mul(smoothstep(0.16, 0.67, radius))
      const veil = this.powder.mul(frost.add(0.6)).clamp(0, 0.98)
      this.material.colorNode = mix(this.material.colorNode as T.Node<'vec3'>, vec3(0.73, 0.85, 0.98), veil)
    }
  }
  resize(w: number, h: number) {
    this.pixel.value.set(1 / w, 1 / h)
    this.target.setSize(w, h)
    this.scatter.target.setSize(Math.ceil(w / 4), Math.ceil(h / 4))
  }
  draw(
    renderer: T.WebGPURenderer,
    scene: T.Scene,
    camera: T.PerspectiveCamera,
    direction: T.Vector3,
    csm: CSMShadowNode,
  ) {
    camera.updateMatrixWorld()
    const p = this.ray.copy(direction).transformDirection(camera.matrixWorldInverse)
    if (p.z < -0.1) {
      p.applyMatrix4(camera.projectionMatrix)
      this.sun.value.set(0.5 + 0.5 * p.x, 0.5 - 0.5 * p.y)
    } else this.sun.value.set(-10, -10)
    renderer.setRenderTarget(this.target)
    renderer.render(scene, camera)
    if (this.full) this.scatter.draw(renderer, camera, csm, this.target.depthTexture!)
    renderer.setRenderTarget(null)
    this.quad.render(renderer)
  }
  dispose() {
    this.scatter.dispose()
    this.material.dispose()
    this.lut.dispose()
    this.target.dispose()
  }
}
