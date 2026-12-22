import * as T from 'three/webgpu'
import { dress, flourish } from './kit'
import { Rider } from './rider'
import { Wake } from './trails'
import { sku, type Look, type Slot } from './catalog'
import type { Mode } from './logic'
export class Studio {
  renderer = new T.WebGPURenderer({ alpha: true, antialias: true })
  camera = new T.PerspectiveCamera(33, 1, 0.01, 40)
  scene = new T.Scene()
  weave = new T.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1)
  rider?: Rider
  wake?: Wake
  look: Look = {}
  mode: Mode = 'Avalanche'
  slot?: Slot | 'Pass'
  generation = 0
  angle = 0
  start = 0
  drag = 0
  lastX = 0
  cheer = 0
  host?: HTMLElement
  animation = 0
  constructor() {
    this.weave.needsUpdate = true
    this.scene.add(new T.HemisphereLight(0xe9f6ff, 0xba9b95, 1.86))
    for (const [x, y, z, power, c] of [
      [3, 5, -4, 2.5, 0xfff4df],
      [-4, 2, 1, 2.3, 0xcfe8ff],
      [4, 2, 4, 3.2, 0xffba75],
    ]) {
      const light = new T.DirectionalLight(c, power)
      light.position.set(x, y, z)
      this.scene.add(light)
    }
    const canvas = this.renderer.domElement
    canvas.onpointerdown = (e) => {
      this.drag = e.pointerId
      this.lastX = e.clientX
      canvas.setPointerCapture(e.pointerId)
    }
    canvas.onpointermove = (e) => {
      if (this.drag) {
        this.angle += (e.clientX - this.lastX) * 0.017
        this.lastX = e.clientX
      }
    }
    canvas.onlostpointercapture = () => {
      this.drag = 0
    }
    this.renderer.setClearColor(0, 0)
  }
  stop() {
    cancelAnimationFrame(this.animation)
    this.generation++
    this.renderer.domElement.remove()
    if (this.rider) {
      this.rider.dispose()
      for (const obj of [this.rider.root, this.rider.cockpit]) {
        obj.removeFromParent()
        obj.traverse((o) => {
          if (o instanceof T.Mesh) {
            o.geometry.dispose()
            o.material.dispose()
          }
          if (o instanceof T.SkinnedMesh) o.skeleton.dispose()
        })
      }
      this.rider = undefined
    }
    if (this.wake) {
      this.wake.mesh.removeFromParent()
      this.wake.mesh.geometry.dispose()
      this.wake.mesh.material.dispose()
      this.wake.mesh.dispose()
      this.wake = undefined
    }
  }
  async show(host: HTMLElement, mode: Mode, look: Look, slot?: Slot | 'Pass', still = false) {
    this.stop()
    const id = this.generation
    const [kit] = await Promise.all([dress(mode, look), this.renderer.init()])
    if (id !== this.generation) return
    this.host = host
    this.mode = mode
    this.look = look
    this.slot = slot
    this.rider = new Rider(kit, this.camera, this.weave, mode, 0, 27, look)
    this.scene.add(this.rider.root)
    if (look.Trail) this.wake = new Wake(this.scene, sku(look.Trail).variant === 1)
    host.append(this.renderer.domElement)
    this.angle = mode === 'Avalanche' ? -2.48 : -2.1
    this.start = performance.now()
    this.cheer = 0
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const frame = () => {
      if (!host.isConnected || id !== this.generation) return
      this.draw((performance.now() - this.start) / 1000, reduced)
      if (!still) this.animation = requestAnimationFrame(frame)
    }
    frame()
    host.dataset.ready = 'true'
  }
  draw(t: number, staticView = false) {
    const { host, renderer, camera, rider, mode, slot } = this
    if (!host || !rider) return
    const w = host.clientWidth,
      h = host.clientHeight
    if (!w || !h) return
    const ratio = Math.min(devicePixelRatio, 2)
    if (
      renderer.domElement.width !== Math.floor(w * ratio) ||
      renderer.domElement.height !== Math.floor(h * ratio)
    ) {
      renderer.setPixelRatio(ratio)
      renderer.setSize(w, h, false)
    }
    const snow = mode === 'Avalanche',
      helmet = slot === 'Helmet',
      skin = slot === 'Skin'
    const phase = this.cheer
      ? Math.min(1, (performance.now() - this.cheer) / 1550)
      : slot === 'Victory'
        ? Math.min(1, (t % 3) / 1.6)
        : 0
    const flip = !!this.look.Victory && sku(this.look.Victory).variant === 1
    const root = rider.root
    root.position.set(0, 0, 0)
    root.rotation.set(0, this.angle + (staticView ? 0 : Math.sin(t * 0.48) * 0.49 + t * 0.105), 0, 'YXZ')
    rider.pose(t, phase && phase < 1 ? (flip ? 'Invert' : 'Salute') : 'Stance', phase)
    if (phase && phase < 1) flourish(root, mode, flip, phase)
    const height = helmet ? (snow ? 1.295 : 1.54) : skin ? (snow ? 0.26 : 0.65) : snow ? 0.73 : 0.86
    const focus = helmet
      ? new T.Vector3(snow ? 0.1 : 0, height, snow ? -0.18 : -0.31).applyQuaternion(root.quaternion)
      : new T.Vector3(0, height, 0)
    const span = helmet ? 0.76 : skin ? (snow ? 1.09 : 1.55) : snow ? 1.99 : 2.18
    const distance = Math.max(span, ((snow ? 1.72 : 2.49) / (w / h)) * (helmet ? 0.38 : 1)) * 1.68
    const lift = 4 * phase * (1 - phase)
    focus.y += lift * (flip ? 1.18 : 0.58)
    camera.aspect = w / h
    camera.position.copy(focus).add(new T.Vector3(0, (skin ? 0.52 : 0.12) * distance, distance + lift * 1.57))
    camera.lookAt(focus)
    camera.updateProjectionMatrix()
    if (this.wake) {
      this.wake.path.length = 0
      for (let i = 44; i >= 0; i--) {
        const s = i / 44
        this.wake.path.unshift({
          p: new T.Vector3(-s * 1.25, 0.08 + s * 0.16, 0.17 + s * 0.65),
          at: t - s * 1.24,
          price: 0,
        })
      }
      this.wake.draw(root.position, t, 0)
    }
    renderer.render(this.scene, camera)
  }
}
