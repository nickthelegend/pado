import './v14.css'
import { Director, motion } from './director'
import { styling, airtime } from './skills'
import { MarketView } from './market-view'
import { dress, flourish } from './kit'

import { sku, type Look } from './catalog'
import { Wake } from './trails'
import * as T from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { Run, clamp } from './logic'
import { Landscape, loadMaps, type Maps } from './landscape'
import { Atmosphere, Film, profile, type Quality } from './atmosphere'
import { SlopeChart } from './slope-chart'
import { Effects, Tracks } from './effects'
import { Hazards } from './hazards'
import { Rider } from './rider'
import { Surge } from './surge'
import type { Ghost } from './replay'
import { GateView } from './gate-view'
export const poseKeys = [
  'd',
  'x',
  'y',
  'time',
  'angle',
  'lean',
  'gap',
  'speed',
  'wheelie',
  'impact',
  'air',
  'throttle',
  'brake',
  'phase',
  'load',
  'wobble',
] as const
// Exact critically damped response to a constant target over one render interval.
class Spring {
  position = NaN
  velocity = 0
  follow(goal: number, dt: number, omega: number) {
    if (!Number.isFinite(this.position) || !dt) {
      this.velocity = 0
      return (this.position = goal)
    }
    const delta = this.position - goal,
      k = this.velocity + omega * delta,
      fall = Math.exp(-omega * dt)
    this.velocity = (this.velocity - omega * k * dt) * fall
    return (this.position = goal + (delta + k * dt) * fall)
  }
}
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
export class World {
  renderer: T.WebGPURenderer
  scene = new T.Scene()
  camera = new T.PerspectiveCamera(60, 1, 0.09, 2250)
  rider = new T.Group()
  map!: Landscape
  maps: Maps = {}
  run!: Run
  director = new Director()
  showroom = false
  first = false
  quality: Quality = 'Auto'
  ratio = 1
  effective = 1
  film?: Film
  air?: Atmosphere
  obstacles?: Hazards
  number = 27
  skin = 0
  model?: Rider
  look: Look = {}
  price = 0
  wake?: Wake
  victory = -1
  chart?: SlopeChart
  symbol = 'SOL'
  effects!: Effects
  tracks?: Tracks
  gates?: GateView
  surge!: Surge
  market!: MarketView
  private vertical = new Spring()
  private lateral = new Spring()
  private yaw = new Spring()
  private zoom = new Spring()
  private pose!: Run
  private low = false
  camY = NaN
  tilt = 0
  bankRoll = 0
  focus = 0
  lag = 0
  backend = ''
  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new T.WebGPURenderer({
      canvas,
      powerPreference: 'high-performance',
      antialias: false,
      forceWebGL: new URLSearchParams(location.search).has('webgl'),
    })
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    window.addEventListener('resize', () => this.resize())
  }
  private anchor = new T.Vector3()
  pulse(r: Run, hidden: boolean) {
    const svg = document.querySelector<SVGSVGElement>('#pulsePath')!
    const g = r.gates,
      minor = !g.event && r.time - g.tremorStart < 0.6
    const elapsed = r.time - (minor ? g.tremorStart : g.eventStart)
    const active = !motion.matches && !hidden && (minor || !!g.event) && elapsed >= 0 && elapsed < 0.58
    svg.style.display = active ? 'block' : 'none'
    if (!active) return
    const bar = document.querySelector('#candles')!.getBoundingClientRect()
    const d = minor ? g.tremorPlane - 12 : g.eventPlane - (g.event > 0 ? 2 : 24)
    const v = this.anchor.set(r.course.center(d), r.course.height(d) + 0.19, -d).project(this.camera)
    const x = ((1 + v.x) * innerWidth) / 2,
      y = ((1 - v.y) * innerHeight) / 2
    const path = svg.firstElementChild!
    path.setAttribute('d', `M${bar.right - 12},${bar.top + 8} Q${x + 80},${bar.top + 32} ${x},${y}`)
    path.setAttribute('stroke', g.signal.move > 0 ? '#ffc232' : '#ff354e')
    path.setAttribute('stroke-dashoffset', String(16 - (116 * elapsed) / 0.58))
  }
  chooseQuality(quality: Quality) {
    if (quality === this.quality) return
    this.quality = quality
    if (this.air) {
      this.film?.dispose()
      this.film = undefined
      this.air.setShadows(this.scene, profile(quality, this.ratio).tier)
      this.resize()
    }
  }
  resize() {
    if (!this.run || !this.air) return
    const w = innerWidth,
      h = innerHeight,
      level = profile(this.quality, this.ratio)
    this.low = level.low
    this.camera.aspect = w / h
    const scale = Math.min(
      devicePixelRatio,
      level.dpi,
      Math.sqrt((level.tier === 'Ultra' ? 4200000 : 2100000) / (w * h)),
    )
    this.effective = scale
    this.renderer.setSize(w, h, false)
    this.renderer.setPixelRatio(scale)
    const size = this.renderer.getDrawingBufferSize(new T.Vector2())
    if (!this.film || this.film.full !== level.full) {
      this.film?.dispose()
      this.film = new Film(this.run.course.mode, level.full)
    }
    this.film.resize(size.x, size.y)
    if (this.air.shadow.camera) this.air.shadow.updateFrustums()
  }
  adjust(fps: number) {
    if (this.quality !== 'Auto') return
    const val = clamp(this.ratio + (fps < 49 ? -0.12 : fps > 58 ? 0.05 : 0), 0.55, 1.15)
    if (val !== this.ratio) {
      this.ratio = val
      this.resize()
    }
  }
  clear() {
    this.gates?.dispose()
    this.map?.release()
    this.chart?.dispose()
    this.tracks?.strip.dispose()
    this.obstacles?.dispose()
    this.obstacles = undefined
    this.model?.dispose()
    this.model = undefined
    this.air?.dispose()
    this.air = undefined
    this.film?.dispose()
    this.film = undefined
    this.scene.traverse((o) => {
      if (o instanceof T.Mesh || o instanceof T.Sprite) {
        if (o instanceof T.InstancedMesh) o.dispose()
        if (o instanceof T.SkinnedMesh) o.skeleton.dispose()
        if (o instanceof T.Mesh) o.geometry.dispose()
        o.material.dispose()
      }
    })
    Object.values(this.maps).forEach((t) => t.dispose())
    this.scene.clear()
    this.camera.clear()
    this.scene = new T.Scene()
    this.maps = {}
    this.tracks = undefined
    this.chart = undefined
  }
  async load(run: Run, quality: Quality, ghosts: Ghost[] = [], look: Look = {}, day?: number) {
    const mode = run.course.mode
    const [kit, props, maps, data, fractures, rival] = await Promise.all([
      dress(mode, look),
      loader.loadAsync('./models/biomes.glb'),
      loadMaps(run.course),
      fetch('./maps/ridge.bin').then((r) => r.arrayBuffer()),
      loader.loadAsync('/models/fractures.glb'),
      Promise.all(ghosts.map((g) => dress(mode, g.look ?? {}))),
      this.renderer.init(),
    ])
    this.clear()
    this.backend = this.renderer.coordinateSystem === T.WebGPUCoordinateSystem ? 'WebGPU' : 'WebGL2'
    this.maps = maps
    this.quality = quality
    this.run = run
    this.pose = Object.create(run)
    this.sample()
    this.director = new Director()
    this.first = false
    this.camY = NaN
    this.tilt = run.course.slope(0)
    this.bankRoll = 0
    this.focus = -0.21
    this.lag = 0
    this.ratio = innerWidth < 700 ? 0.78 : 1
    this.air = new Atmosphere(
      this.scene,
      maps,
      mode,
      new Uint16Array(data),
      profile(quality, this.ratio).tier,
    )
    this.resize()
    this.look = look
    this.victory = -1
    this.price = 0
    this.wake = look.Trail ? new Wake(this.scene, sku(look.Trail).variant === 1) : undefined
    this.model = new Rider(
      kit,
      this.camera,
      maps['weave-nr'],
      mode,
      look.Outfit || look.Skin ? 0 : this.skin,
      this.number,
      look,
    )
    this.rider = this.model.root
    this.scene.add(this.rider, this.camera)
    this.map = new Landscape(this.scene, run.course, props.scene, maps)
    this.gates = new GateView(this.map)
    this.obstacles = new Hazards(this.map, this.rider, fractures.scene, maps['fracture-nr'])
    this.obstacles.ghosts = ghosts
    for (const [i, ghost] of ghosts.entries()) {
      const outfit = ghost.look ?? {}
      this.obstacles.friends.set(
        ghost.id,
        new Rider(rival[i], new T.PerspectiveCamera(), maps['weave-nr'], mode, 0, 27, outfit),
      )
      if (outfit.Trail)
        this.obstacles.wakes.set(ghost.id, new Wake(this.scene, sku(outfit.Trail).variant === 1))
    }
    this.chart = new SlopeChart(this.map)
    this.surge = new Surge(this.map, maps, fractures.scene, this.backend === 'WebGPU' && !this.low)
    this.market = new MarketView(this.map)
    this.effects = new Effects(this.map, maps.billow)
    this.tracks = new Tracks()
    this.tracks.shade(this.map.ground, this.map.snow)
    // Exercise both rider and cockpit, including depth and post passes.
    // Compilation alone skips invisible meshes and empty instance buffers.
    for (const cockpit of mode === 'Avalanche' ? [false] : [true, false]) {
      this.first = cockpit
      this.draw(0, 1, true)
      await this.renderer.compileAsync(this.scene, this.camera)
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    }
    for (const mesh of this.map.sets.values()) mesh.visible = mesh.count > 0
    this.draw(0)
    // Present the first compiled scene before starting the active ride clock.
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
  }
  // Interpolate the two authoritative samples for smooth high-refresh rendering.
  private previous = new Float64Array(poseKeys.length)
  sample() {
    for (let i = 0; i < poseKeys.length; i++) this.previous[i] = this.run[poseKeys[i]]
  }
  draw(dt: number, alpha = 1, warm = false, snapshot?: Run) {
    const r = snapshot ?? this.pose
    if (!snapshot)
      for (let i = 0; i < poseKeys.length; i++) {
        const key = poseKeys[i]
        r[key] = this.previous[i] + (this.run[key] - this.previous[i]) * alpha
      }
    // A flight phase resets at contact. Interpolating 1 → 0 would replay the trick backwards.
    if (!snapshot && !this.run.phase) r.phase = 0
    const c = r.course,
      snow = this.map.snow,
      speed = r.speed
    this.obstacles!.price = this.price
    this.tracks!.update(r)
    this.map.clock.value = r.time
    this.map.update(r.d, this.low)
    // Bring the forest and distant-prop materials into the warm-up pass,
    // including the ones whose first instance is several hundred metres away.
    if (warm) for (const mesh of this.map.sets.values()) mesh.visible = true
    const x = c.center(r.d) + r.x,
      z = -r.d,
      ground = c.height(r.d, r.x),
      y = r.y + this.map.bank(r.x, r.d) + 0.032
    const heading = Math.atan((c.center(r.d + 2) - c.center(r.d - 2)) * 0.25)
    const f = 1 - Math.exp(-dt * 8)
    const onBand = !r.air
    const pitchDelta = onBand ? this.map.bank(r.x, r.d + 0.5) - this.map.bank(r.x, r.d - 0.5) : 0
    const roll =
      onBand && !r.air ? Math.atan(this.map.bank(r.x + 0.5, r.d) - this.map.bank(r.x - 0.5, r.d)) : 0
    this.bankRoll = clamp(roll, -0.45, 0.45)
    this.tilt = clamp(c.slope(r.d, r.x) + pitchDelta, -1.2, 0.92)
    const tumble = r.crash ? 2.15 - r.crash : 0
    const shot = this.director.select(r, this.first)
    const view = shot === 'helmet' && !r.crash
    const flight = Math.sin(Math.PI * r.phase)
    const slope = Math.atan(this.tilt)
    this.rider.position.set(x, y + (snow ? 0.067 * Math.abs(r.lean) : 0), z)
    this.rider.rotation.set(
      r.crash ? slope : slope * (1 - flight) + flight * (0.38 - 0.8 * r.phase) + r.angle + r.wheelie,
      -heading - (r.crash ? 0 : r.lean * (snow ? 0.52 : 0.29)),
      this.bankRoll - (r.crash ? 0 : r.lean * (snow ? 0.43 : 0.51)) + r.wobble * 0.39,
      'YXZ',
    )
    if (r.move && !r.crash) {
      const u = r.phase,
        spin = u * u * (3 - 2 * u) * Math.PI * 2
      // Rotate about the rider's centre of mass, not the contact patch.
      const pivot = snow ? 0.68 : 0.91
      this.anchor.set(0, pivot, 0).applyQuaternion(this.rider.quaternion)
      this.rider.position.add(this.anchor)
      switch (r.move) {
        case '360 spin':
          this.rider.rotateY(spin)
          this.rider.rotateZ(0.29 * flight)
          break
        case 'Backflip':
          this.rider.rotateX(spin)
          break
        case 'Method grab':
          this.rider.rotateY(1.52 * flight)
          this.rider.rotateZ(-0.89 * flight)
          break
        case 'Tabletop':
          this.rider.rotateY(0.78 * flight)
          this.rider.rotateZ(-1.43 * flight)
          break
        case 'Whip':
          this.rider.rotateY(-1.42 * flight)
          this.rider.rotateZ(0.58 * flight)
          break
        case 'Superman':
          this.rider.rotateX(0.32 * flight)
          this.rider.rotateY(0.61 * flight)
          break
        case 'No-hander':
          this.rider.rotateX(0.33 * flight)
          break
      }
      this.rider.position.sub(this.anchor.set(0, pivot, 0).applyQuaternion(this.rider.quaternion))
    } else if (styling(r.skills) && r.air) {
      const phase = Math.min(1, Math.max(0, (airtime(r.skills) - 3) / 11))
      const arc = Math.sin(Math.PI * phase)
      this.rider.rotation.y += arc * (snow ? 1.16 : this.map.moto ? -1.03 : 0.24)
      this.rider.rotation.z += arc * (snow ? 0.24 : this.map.moto ? 0.47 : -1.08)
    }
    this.model!.animate(r, dt, view, this.camera.aspect)
    this.lag += (r.lean - this.lag) * (1 - Math.exp(-dt * 5))
    const cam = this.camera,
      behind = view ? 0.065 : snow ? 4.9 : 5.03,
      lift = view ? 1.47 : snow ? 2.31 : 2.14
    const desired = y + lift + (view ? 0 : Math.max(0.08, (c.height(r.d - behind) - ground) * 0.75))
    this.camY = this.vertical.follow(desired, dt, view ? 52 : 30)
    const punch = motion.matches ? 0 : clamp(1 - (r.time - r.gates.lastPass) / 0.32, 0, 1)
    const shake = motion.matches
      ? 0
      : (clamp((speed - 12) * 0.0007, 0, 0.016) +
          r.impact * 0.32 +
          (r.gates.event < 0 ? 0.017 : 0) +
          (r.crash ? 0.055 * r.crash : 0)) *
        Math.sin(64 * r.time)
    const bend = Math.atan((c.center(r.d + 17) - c.center(r.d + 3)) / 14)
    const aim = this.yaw.follow(heading * 0.42 + bend * 0.58, dt, 18)
    // A small, sprung over-the-shoulder offset reveals the drivetrain and
    // the suspension stroke. Reduce it on narrow screens and tight turns.
    const shoulder =
      !snow && shot === 'chase' ? (cam.aspect < 0.85 ? 0.39 : 0.94) * (1 - 0.39 * Math.abs(this.lag)) : 0
    cam.position.set(
      this.lateral.follow(
        x + shoulder * Math.cos(heading) - behind * Math.sin(heading) - this.lag * 0.36,
        dt,
        view ? 58 : 36,
      ),
      this.camY + shake + 0.095 * Math.sin(punch * 5) * punch,
      z + behind * Math.cos(heading) + shoulder * Math.sin(heading),
    )
    this.focus += (clamp((c.height(r.d + 16) - ground) / 16, -0.54, 0.09) - this.focus) * f
    const anchor = Math.tan(Math.atan2(y - this.camY, behind) + 0.27)
    const pitch = view
      ? this.focus - 0.154
      : snow
        ? clamp(anchor * 0.64 + (this.focus * 0.55 - 0.084) * 0.36, -0.41, -0.067)
        : clamp(this.focus, -0.35, -0.15) - 0.145
    // Keep the contact patch in frame over sharp closed-candle peaks.
    // Leave room below the board for the stacked touch controls.
    const contact = cam.aspect < 0.85 ? 0.34 : snow ? 0.5 : 0.56
    const framed =
      Math.atan2(y - this.camY, behind) + Math.atan(contact * Math.tan((cam.fov * Math.PI) / 360))
    const chase = Math.atan(pitch) + (cam.aspect < 0.85 ? 0.14 : 0.065)
    cam.rotation.set(
      (view ? Math.atan(pitch) : clamp(chase, framed - 0.038, framed + 0.025)) + shake * 0.12,
      -aim - this.lag * 0.053 + Math.atan2(shoulder, behind + 1.54),
      -this.lag * (view ? 0.109 : 0.066),
      'YXZ',
    )
    if (shot === 'reverse') {
      cam.position.set(x, y + 1.45 + shake, z - 3.9)
      cam.lookAt(c.center(r.d - r.gap), c.height(r.d - r.gap) + 2.5, z + r.gap)
    }
    const surgeTime = r.time - r.gates.eventStart
    const sweep =
      r.gates.event < 0 ? clamp((surgeTime - 2.05) / 1.04, 0, 1) * clamp((5.4 - surgeTime) / 1.15, 0, 1) : 0
    if (!motion.matches && ((this.director.replay && !r.wallet.v14 && sweep > 0) || r.crash)) {
      const swing = sweep * sweep * (3 - 2 * sweep)
      const orbit = swing * (this.map.moto ? 2.68 : 2.84)
      const theta = orbit + clamp(tumble * 1.34, 0, 2.2) * (r.x > 0 ? -1 : 1)
      cam.position.set(
        x + Math.sin(theta) * (3.7 + swing * 2.55),
        y + 1.48 + swing * (this.map.moto ? 2.95 : snow ? 0.48 : 1.14) + 0.54 * Math.sin(theta),
        z + Math.cos(theta) * (3.7 + swing * 2.55),
      )
      if (r.crash) {
        const drift = Math.min(26, speed) * 0.16 * (1 - Math.exp(-1.6 * tumble))
        cam.position.z -= drift
        cam.position.y -= drift * Math.sin(-slope)
        cam.lookAt(x, y + 0.76 - drift * Math.sin(-slope), z - drift)
      } else cam.lookAt(x, y + 1.18 + swing * (snow ? 1.24 : 0.52), z)
    } else if (
      !motion.matches &&
      this.director.replay &&
      !r.wallet.v14 &&
      r.gates.event > 0 &&
      r.gates.launched &&
      r.air
    ) {
      const sweep = Math.sin(Math.min(1, r.air / 1.25) * Math.PI)
      cam.position.y += 1.38 * sweep
      cam.position.x += 1.65 * sweep
      cam.rotation.x -= 0.18 * sweep
      cam.rotation.y += 0.27 * sweep
    }
    this.wake?.draw(this.rider.position, r.time, this.price)
    if (this.victory >= 0 && this.look.Victory) {
      const t = this.victory,
        flip = sku(this.look.Victory).variant === 1
      const weight = Math.sin(t * Math.PI)
      this.model!.pose(r.time + t, flip ? 'Invert' : 'Salute', t)
      flourish(this.rider, c.mode, flip, t)
      cam.position.set(x + 3.25 * weight, y + 2.01 + 1.04 * weight, z + 3.8 - 2.4 * weight)
      cam.lookAt(x, y + 0.82 + weight * (flip ? 1.24 : 0.65), z)
    }
    this.director.frame(cam, shot, r, x, y, z, heading)
    if (this.showroom) {
      // Leave the left third to the menu. Keep the helmet clear on portrait phones.
      if (cam.aspect > 1) cam.rotateY(0.36)
      else cam.rotateX(-0.17)
    }
    this.model!.distance(cam.position.distanceTo(this.rider.position))
    const lastFov = cam.fov
    cam.fov = this.zoom.follow(
      (view ? 75 : innerWidth < 650 ? 72 : snow ? 56 : 58) + speed * 0.32 + 9 * punch * punch,
      dt,
      13,
    )
    // Only cut foliage between the lens and the subject. Moving the
    // projection's near plane here would also slice through the course.
    this.map.clearance.value =
      shot === 'chase' || shot === 'helmet' || shot === 'reverse'
        ? 0
        : Math.max(0, Math.hypot(cam.position.x - x, cam.position.y - y - 0.92, cam.position.z - z) - 1.25)
    cam.updateProjectionMatrix()
    if (Math.abs(lastFov - cam.fov) > 3 && this.air!.shadow.camera) this.air!.shadow.updateFrustums()
    this.obstacles!.camera.copy(cam.position)
    this.obstacles!.draw(r, warm)
    cam.updateMatrixWorld()
    this.gates!.draw(r, cam, dt, warm)
    if (shot === 'orbit') for (const sign of this.gates!.signs) sign.group.visible = false
    for (const sign of this.obstacles!.labels.values())
      if (cam.position.z - sign.position.z < 6.75) sign.visible = false
    this.chart?.draw(r, cam, this.market.signal.history, this.price, this.symbol, view)
    this.market.draw(r, this.rider.position, this.price, warm)
    const { momentum, wind, drift } = this.market.signal
    this.air!.update(cam, r.time, momentum, wind, drift)
    this.effects.draw(r, cam, dt, warm || view || shot === 'reverse', this.low, wind, drift)
    this.surge.draw(r, cam, warm)
    this.film!.motion.value = motion.matches
      ? 0
      : clamp((speed * 3.6 - (snow ? 70 : 41)) / (snow ? 22 : 49), 0, 1)
    this.film!.loss.value = clamp((1.8 - (r.time - r.liquidated)) * 2, 0, 1)
    this.film!.powder.value = this.surge.dusting
    this.film!.clock.value = r.time
    this.film!.cockpit.value = Number(view)
    this.film!.draw(this.renderer, this.scene, cam, this.air!.direction, this.air!.shadow)
  }
}
