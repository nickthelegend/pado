import { printSerial } from './kit'
import type { Look } from './catalog'
import * as T from 'three/webgpu'
import {
  uniform,
  texture,
  attribute,
  normalViewGeometry,
  positionView,
  positionLocal,
  vec3,
  vec2,
  mix,
  smoothstep,
  sin,
  reflect,
  dot,
  float,
} from 'three/tsl'
import { BikePose } from './bike-pose'
import { Ragdoll } from './ragdoll'
import { drivetrain } from './crank'
import { Suspension } from './suspension'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { clamp, type Run } from './logic'

class Computer {
  canvas = document.createElement('canvas')
  ctx = this.canvas.getContext('2d')!
  texture = new T.CanvasTexture(this.canvas)
  speed = -1
  constructor(parent: T.Group) {
    this.canvas.width = 256
    this.canvas.height = 144
    this.texture.colorSpace = T.SRGBColorSpace
    const face = new T.Mesh(
      new T.PlaneGeometry(0.149, 0.084),
      new T.MeshBasicNodeMaterial({ map: this.texture, fog: false }),
    )
    face.position.set(0, -0.288, -0.593)
    face.rotation.x = -0.31
    parent.add(face)
    const rim = new T.Mesh(
      new T.BoxGeometry(0.16, 0.096, 0.024),
      new T.MeshStandardNodeMaterial({ color: 0x182025 }),
    )
    rim.position.set(0, -0.293, -0.613)
    rim.rotation.x = -0.31
    parent.add(rim)
  }
  update(speed: number) {
    const k = Math.round(speed * 3.6)
    if (k === this.speed) return
    this.speed = k
    const b = this.ctx
    b.fillStyle = '#081317'
    b.fillRect(0, 0, 256, 144)
    b.fillStyle = '#f3fcff'
    b.font = 'bold 114px "Barlow Semi Condensed"'
    b.fillText(String(k), 10, 108)
    b.font = 'bold 24px "Barlow Semi Condensed"'
    b.fillStyle = '#c8fb51'
    b.fillText('KM/H', 166, 102)
    b.fillRect(12, 121, k * 2.16, 7)
    b.font = 'bold 22px "Barlow Semi Condensed"'
    b.fillText('PADO', 166, 43)
    this.texture.needsUpdate = true
  }
}
export class Rider {
  private age = uniform(0)
  private dust = uniform(0)
  private tag?: T.CanvasTexture
  private plate?: T.CanvasTexture
  private racePlate(number: number) {
    const canvas = document.createElement('canvas')
    canvas.width = 512
    canvas.height = 464
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#121820'
    ctx.fillRect(0, 0, 512, 464)
    ctx.fillStyle = '#ffe9ba'
    ctx.beginPath()
    ctx.roundRect(13, 13, 486, 438, 35)
    ctx.fill()
    ctx.fillStyle = '#e4471a'
    ctx.fillRect(23, 28, 466, 76)
    ctx.fillStyle = 'white'
    ctx.textAlign = 'center'
    ctx.font = '900 54px "Barlow Semi Condensed"'
    ctx.fillText('P A D O', 256, 86)
    ctx.fillStyle = '#10161d'
    ctx.font = '900 360px "Barlow Semi Condensed"'
    ctx.fillText(String(number).padStart(2, '0'), 244, 405, 435)
    for (const x of [44, 468])
      for (const y of [54, 423]) {
        ctx.fillStyle = '#626974'
        ctx.beginPath()
        ctx.arc(x, y, 10, 0, Math.PI * 2)
        ctx.fill()
      }
    this.plate = new T.CanvasTexture(canvas)
    this.plate.colorSpace = T.SRGBColorSpace
    const face = new T.Mesh(
      new T.PlaneGeometry(0.301, 0.282),
      new T.MeshBasicNodeMaterial({ map: this.plate }),
    )
    face.position.set(0, 1.021, -0.631)
    face.rotation.set(-0.27, Math.PI, 0, 'YXZ')
    this.root.add(face)
    const bib = new T.Mesh(new T.PlaneGeometry(0.287, 0.273), face.material)
    bib.position.set(0, 1.366, 0.163)
    bib.rotation.x = -0.705
    this.root.getObjectByName('Spine')!.attach(bib)
  }
  private far = new T.Group()
  private fine: T.Object3D[] = []
  // Preserve the animated suit, head, visor, livery and frame at every range.
  // Trade subpixel spokes / bindings for continuous tyre and board profiles.
  private equipment(mode: Run['course']['mode']) {
    const snow = mode === 'Avalanche'
    const moto = mode === 'Moto'
    this.root.add(this.far)
    this.far.visible = false
    if (snow) {
      this.fine.push(this.parts.Kit)
      const board = new T.Mesh(
        new T.BoxGeometry(0.33, 0.061, 1.79, 1, 1, 12),
        new T.MeshStandardNodeMaterial({ color: 0xff7620 }),
      )
      const a = board.geometry.attributes.position
      for (let i = 0; i < a.count; i++) a.setY(i, a.getY(i) + Math.max(0, Math.abs(a.getZ(i)) - 0.7) * 0.78)
      board.geometry.computeVertexNormals()
      board.position.y = 0.05
      board.rotation.y = -0.391
      this.far.add(board)
      const strap = new T.Mesh(
        new T.PlaneGeometry(0.045, 0.53, 1, 14),
        new T.MeshStandardNodeMaterial({ color: 0x272234, side: T.DoubleSide }),
      )
      strap.geometry.translate(0, -0.265, 0)
      const u = positionLocal.y.negate()
      const wave = sin(u.mul(18).sub(this.age.mul(22))).mul(u)
      strap.material.positionNode = vec3(
        positionLocal.x.sub(u.mul(0.28)),
        u.mul(-0.34).add(wave.mul(0.18)),
        u.mul(0.91).add(wave.mul(0.08)),
      )
      strap.position.set(-0.366, 0.915, 0.203)
      this.root.getObjectByName('Spine')!.attach(strap)
      this.fine.push(strap)
    } else {
      this.fine.push(this.parts.Front, this.parts.Rear, this.parts.Shock)
      for (const sign of [-1, 1]) {
        const tyre = new T.Mesh(
          new T.TorusGeometry(moto ? 0.297 : 0.32, moto ? 0.068 : 0.042, 7, 28),
          new T.MeshStandardNodeMaterial({ color: 0x151822 }),
        )
        tyre.rotation.y = Math.PI / 2
        tyre.position.set(0, 0.36, sign * (moto ? 0.73 : 0.626))
        this.far.add(tyre)
      }
    }
  }
  distance(metres: number, warm = false) {
    const far = metres > 34
    this.far.visible = warm || far
    for (const part of this.fine) part.visible = warm || !far
  }
  private bike?: BikePose
  private compression = 0
  private wreck?: Ragdoll
  private gear = new T.Group()
  private pedal?: (phase: number) => void
  private crank = 0
  private modified = false
  private rearLoad = 0
  private bones: (T.Object3D | undefined)[]
  private baseAngles = Array.from({ length: 9 }, () => new T.Quaternion())
  root: T.Group
  mixer: T.AnimationMixer
  actions: Record<string, T.AnimationAction> = {}
  parts: Record<string, T.Object3D> = {}
  bind: Record<string, T.Vector3> = {}
  cockpit = new T.Group()
  computer?: Computer
  suspension?: Suspension
  constructor(
    kit: GLTF,
    camera: T.Camera,
    normal: T.Texture,
    mode: Run['course']['mode'],
    skin: number,
    number: number,
    look: Look = {},
  ) {
    this.root = kit.scene
    this.bones = ['ArmL', 'ArmR', 'HandL', 'HandR', 'Head', 'Spine', 'KneeL', 'KneeR', 'Hips'].map((name) =>
      this.root.getObjectByName(name),
    )
    this.mixer = new T.AnimationMixer(this.root)
    this.root.traverse((o) => {
      if (!(o instanceof T.Mesh)) return
      this.parts[o.name] = o
      this.bind[o.name] = o.position.clone()
      const fabric = o instanceof T.SkinnedMesh
      const snow = mode === 'Avalanche',
        mtb = mode === 'Trail'
      const mat = new T.MeshStandardNodeMaterial({
        vertexColors: false,
        roughness: fabric ? 0.83 : 0.51,
        metalness: fabric ? 0.01 : 0.17,
        side: T.DoubleSide,
        normalMap: fabric ? normal : null,
        normalScale: new T.Vector2(0.72, 0.72),
      })
      const dye = attribute('color', 'vec3')
      const lens = smoothstep(0.95, 0.997, dye.g)
        .mul(smoothstep(0.91, 0.96, dye.b))
        .mul(smoothstep(0.002, 0.02, dye.r).oneMinus())
      const cloth = mtb
        ? smoothstep(0.052, 0.19, dye.g.sub(dye.r))
        : smoothstep(0.087, 0.23, dye.r.sub(dye.g))
      const accent = [0, 0x36b7ff, 0xff7e19, 0x8850f9, 0xd7ff27, 0xf32a87][skin] ?? 0
      const paint = accent
        ? mix(
            dye,
            vec3(...new T.Color(accent).toArray()).mul((mtb ? dye.g : dye.r).mul(mtb ? 2.4 : 1.22)),
            cloth,
          )
        : dye
      const p = positionLocal
      const flecks = texture(normal, vec2(p.x.add(p.z.mul(0.63)), p.y).mul(1.87)).r
      const dirt = smoothstep(0.54, 0.75, flecks)
        .mul(this.dust)
        .mul(smoothstep(0.3, 1.34, p.y).oneMinus())
      const base = mix(paint, snow ? vec3(0.74, 0.82, 0.96) : vec3(0.244, 0.091, 0.023), dirt)
      mat.colorNode = base
      if (fabric) {
        const flutter = sin(p.y.mul(61).add(this.age.mul(28)).add(p.x.mul(18)))
          .mul(0.0055)
          .mul(cloth)
        mat.positionNode = p.add(vec3(flutter.mul(0.44), 0, flutter))
        // Polarised, curved goggles reflect the bright skyline over the darker slope.
        const v = reflect(positionView.normalize(), normalViewGeometry)
        const sky = v.y.add(sin(v.x.mul(16)).mul(0.056))
        const lo = snow ? vec3(0.48, 0.035, 0.004) : vec3(0.002, 0.064, 0.15)
        const hi = snow ? vec3(1.95, 0.79, 0.065) : vec3(0.095, 1.1, 1.58)
        const glass = mix(lo, hi, smoothstep(-0.18, 0.49, sky)).add(
          smoothstep(0.002, 0.055, sky.abs()).oneMinus().mul(0.59),
        )
        mat.colorNode = mix(base, vec3(0.014, 0.021, 0.028), lens)
        const range = smoothstep(6, 23, positionView.length())
        const rim = dot(normalViewGeometry, positionView.normalize()).abs().oneMinus().pow(3)
        mat.emissiveNode = glass.mul(lens).add(
          base
            .mul(0.13)
            .add(vec3(0.24, 0.27, 0.3).mul(rim))
            .mul(range),
        )
        if (!snow) {
          // Cool sky reflected in the shoulder pads and the helmet clear coat.
          const edge = rim.mul(vec3(0.048, 0.068, 0.089)).mul(lens.oneMinus())
          mat.emissiveNode = (mat.emissiveNode as T.Node<'vec3'>).add(edge).add(base.mul(0.16))
        }
        mat.roughnessNode = mix(float(0.79), float(0.081), lens)
        mat.metalnessNode = lens.mul(0.94)
      }
      if (!snow && !fabric) {
        const alloy = smoothstep(0.13, 0.4, dye.b.min(dye.g).min(dye.r))
        mat.roughnessNode = mix(float(0.67), float(0.26), alloy)
        mat.metalnessNode = alloy.mul(0.66)
        const v = reflect(positionView.normalize(), normalViewGeometry)
        mat.emissiveNode = base.mul(smoothstep(0.13, 0.86, v.y).mul(alloy).mul(0.69).add(0.066))
      }
      if (o.name.startsWith('Lens')) {
        const refl = reflect(positionView.normalize(), normalViewGeometry)
        const horizon = refl.y.add(sin(refl.x.mul(11)).mul(0.06))
        const chrome = o.name === 'Lens1'
        const tint = chrome ? vec3(0.91, 0.97, 1) : dye
        mat.colorNode = vec3(0.016, 0.023, 0.035)
        mat.emissiveNode = tint.mul(
          smoothstep(-0.2, 0.31, horizon)
            .mul(1.27)
            .add(0.06)
            .add(smoothstep(0.01, 0.06, horizon.abs()).oneMinus().mul(0.89)),
        )
        mat.metalness = 1
        mat.roughness = 0.05
      }
      if (o.name === 'Livery2')
        mat.emissiveNode = dye.mul(
          sin(p.z.mul(20).add(this.age.mul(8)))
            .add(1.2)
            .mul(1.7),
        )
      o.material = mat
      o.castShadow = o.receiveShadow = true
      o.frustumCulled = false
    })
    this.equipment(mode)
    if (look.serial) this.tag = printSerial(this.root, mode, look.serial)
    if (mode === 'Moto') this.racePlate(number)
    if (this.parts.Cockpit) {
      this.suspension = new Suspension(this.parts)
      this.bike = new BikePose(this.root, mode === 'Moto')
      this.cockpit.add(this.parts.Cockpit)
      camera.add(this.cockpit)
      this.parts.Cockpit.castShadow = this.parts.Cockpit.receiveShadow = false
      this.computer = new Computer(this.cockpit)
    }
    if (mode === 'Trail') this.pedal = drivetrain(this.parts.Kit as T.Mesh)
    for (const item of [...this.root.children]) if (item.name !== 'RidingRig') this.gear.add(item)
    this.root.add(this.gear)
    for (const clip of kit.animations)
      this.actions[clip.name] = this.mixer.clipAction(clip).setEffectiveWeight(0).play()
  }
  private rested = new T.Vector3()
  private offset = false
  private blend(dt: number) {
    // A paused mixer can skip writing an unchanged track. Restore the last
    // unmodified pose first so procedural hip offsets never accumulate.
    const hips = this.bones[8]!
    if (this.offset) hips.position.copy(this.rested)
    if (this.modified) {
      this.modified = false
      for (let i = 0; i < this.bones.length; i++) this.bones[i]?.quaternion.copy(this.baseAngles[i])
    }
    this.bike?.restore()
    this.mixer.update(dt)
    this.offset = false
  }
  pose(t: number, action = 'Stance', phase = 0) {
    this.age.value = t
    for (const [key, clip] of Object.entries(this.actions)) {
      clip.setEffectiveWeight(key === action ? 1 : 0)
      clip.time = action === 'Stance' ? t % 1 : Math.min(0.999, phase)
    }
    this.blend(0)
  }
  private weights: Record<string, number> = {}
  animate(r: Run, dt: number, view: boolean, aspect: number) {
    if (r.crash) {
      this.root.visible = true
      this.cockpit.visible = false
      this.wreck ??= new Ragdoll(this.root, this.gear, r.speed, r.vx || r.x, r.course.mode === 'Avalanche')
      this.wreck.draw(2.15 - r.crash)
      return
    }
    if (this.wreck) {
      this.wreck.reset()
      this.wreck = undefined
    }
    this.age.value = r.time
    this.dust.value = clamp(r.d / 2300 + r.crashes * 0.09, 0, 0.68)
    const snow = r.course.mode === 'Avalanche'
    const p = this.parts,
      lean = r.lean
    const air = clamp((r.air - 0.07) * 4, 0, 1)
    const arch = Math.sin(Math.PI * r.phase)
    const trick = r.move ? arch ** 0.78 : 0
    const method = r.move === 'Method grab' ? trick : 0
    const tuck = r.throttle * (1 - air)
    const compress = clamp(
      r.load + r.impact * 7 + Math.max(0, r.course.slope(r.d + 1) - r.course.slope(r.d - 1)) * 0.67,
      0,
      1,
    )
    const travel = clamp((r.speed - 14) / 15, 0, 1)
    const weight = this.weights
    weight.Stance = 0.48
    weight.CarveL = Math.max(-lean, 0) * 1.6
    weight.CarveR = Math.max(lean, 0) * 1.6
    weight.Pump = travel * 0.48 + compress
    weight.Balance = 0.22 + 0.19 * air
    weight.Grab = air * 0.48 + method * 5
    weight.Land = compress * 4 + (snow ? tuck * 2 : 0)
    weight.Tumble = r.crash ? 1 : 0
    const total =
      weight.Stance + weight.CarveL + weight.CarveR + weight.Pump + weight.Balance + weight.Grab + weight.Land
    for (const key in this.actions) {
      const action = this.actions[key]
      action.setEffectiveWeight(key === 'Tumble' ? weight.Tumble : r.crash ? 0 : (weight[key] ?? 0) / total)
      action.timeScale = key === 'Pump' ? 1.45 : 0.69
      if (key === 'Tumble' || key === 'Grab' || key === 'Land') {
        action.timeScale = 0
        action.time = key === 'Tumble' ? clamp((2.15 - r.crash) / 2.15, 0, 0.999) : key === 'Grab' ? 0.5 : 0.5
      }
    }
    this.blend(dt)
    const hips = this.bones[8]!
    this.rested.copy(hips.position)
    this.offset = true
    if (snow) {
      this.modified = true
      for (let i = 0; i < this.bones.length; i++) this.baseAngles[i].copy(this.bones[i]!.quaternion)
      const compact = Math.max(tuck, compress, method)
      hips.position.y -= 0.038 + 0.05 * Math.abs(lean) + 0.11 * compact
      const spine = this.bones[5]!
      spine.rotateY(0.48 * lean - 0.29 * method)
      spine.rotateZ(-0.43 * lean + 0.31 * tuck)
      spine.rotateX(-0.38 * compact)
      this.bones[4]!.rotateY(-0.39 * lean)
      for (const i of [0, 1]) {
        const sign = i ? 1 : -1
        this.bones[i]!.rotateZ(-sign * (0.88 * tuck + 0.39 * compress) + 0.35 * lean)
        this.bones[i + 2]!.rotateY(sign * 0.94 * tuck)
      }
      this.bones[0]!.rotateZ(0.73 * method)
      this.bones[1]!.rotateX(-1.2 * method)
      this.root.rotation.y -= 0.18 + 0.075 * Math.sin(r.time * 2.25)
    } else {
      // Spin at road cadence, coast in air, park the outside foot low in a turn.
      if (!r.air) {
        const weight = clamp((Math.abs(lean) - 0.16) * 1.6, 0, 1)
        const target = (Math.sign(lean) * Math.PI) / 2
        const diff = target - this.crank
        this.crank -= dt * Math.min(13, r.speed * 0.52) * (1 - weight) * (1 - r.brake)
        this.crank += Math.atan2(Math.sin(diff), Math.cos(diff)) * weight * (1 - Math.exp(-dt * 15))
      }
      this.pedal?.(this.crank)
      this.bike!.ride(clamp(lean, -1, 1), compress, air, travel, this.crank, {
        crank: this.crank,
        release: r.move === 'No-hander' ? trick : 0,
        extend: r.move === 'Superman' ? trick : 0,
        manual: r.wheelie,
        brake: r.brake,
      })
    }
    this.root.visible = !view
    if (!snow) {
      // The axle and fork lowers move together. The rear linkage
      // rotates around the bottom bracket, shortening the coil.
      const moto = r.course.mode === 'Moto'
      const base = 0.13 + 0.066 * Math.sin(r.d * 1.29) + compress
      const load = clamp((base + 0.68 * r.brake - 0.18 * tuck) * (1 - air), 0, 1)
      const rear = clamp((base * 0.82 + (moto ? 0.55 * tuck : 0.09) - 0.13 * r.brake) * (1 - air), 0, 1)
      this.rearLoad += (rear - this.rearLoad) * (dt ? 1 - Math.exp(-dt * 18) : 1)
      const back = (moto ? 0.203 : 0.148) * this.rearLoad
      this.compression +=
        (load - this.compression) * (dt ? 1 - Math.exp(-dt * (load > this.compression ? 38 : 13)) : 1)
      const drop = (moto ? 0.203 : 0.148) * this.compression
      p.Front.rotation.x = p.Rear.rotation.x = -r.d / (moto ? 0.365 : 0.362)
      if (moto) p.Rear.rotation.x -= r.time * 4 * tuck
      p.Front.position.y = this.bind.Front.y + drop
      p.Front.position.z = this.bind.Front.z + drop * (moto ? 0.38 : 0.205)
      this.suspension!.compress(back)
      p.Fork.position.y = this.bind.Fork.y + drop
      p.Fork.position.z = this.bind.Fork.z + drop * (moto ? 0.38 : 0.205)
      this.root.position.y -= (drop + back) * 0.5
      this.root.rotation.x -= Math.atan((drop - back) / (moto ? 1.46 : 1.252))
      this.root.position.y += (moto ? 0.73 : 0.626) * Math.sin(r.wheelie) * (1 - air)
      this.cockpit.visible = view
      this.cockpit.rotation.z = -lean * 0.128
      this.cockpit.rotation.y = -lean * 0.067
      this.cockpit.position.y =
        -0.023 + drop * 0.49 - 0.006 * Math.sin(r.d * 0.56) + Math.min(0.155, r.wheelie * 0.32)
      this.cockpit.scale.x = Math.min(1, aspect * 1.1)
      this.computer?.update(r.speed)
    }
  }
  dispose() {
    this.mixer.stopAllAction()
    this.mixer.uncacheRoot(this.root)
    this.tag?.dispose()
    this.plate?.dispose()
    this.computer?.texture.dispose()
  }
}
