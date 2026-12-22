import type { Rider } from './rider'
import type { Wake } from './trails'
import { sku } from './catalog'
import * as T from 'three/webgpu'
import { normalView, vec3 } from 'three/tsl'
import { ghostAt } from './rival'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import type { Landscape } from './landscape'
import { clamp, hash, hole, type Obstacle, type Run } from './logic'
import type { Frame, Ghost } from './replay'

const wood = 0x61391f,
  amber = 0xed5921,
  ink = 0x1e252a,
  white = 0xfff6d5,
  rock = 0x726561
function batch(geometry: T.BufferGeometry, n = 480, debug = false) {
  const mat = debug
    ? new T.MeshBasicNodeMaterial({ wireframe: true, depthTest: false })
    : new T.MeshStandardNodeMaterial({ roughness: 0.76 })
  const mesh = new T.InstancedMesh(geometry, mat, n)
  mesh.castShadow = mesh.receiveShadow = !debug
  mesh.frustumCulled = false
  mesh.count = 0
  return mesh
}
function paintLabel(canvas: HTMLCanvasElement, text: string, color: string) {
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#10151bef'
  ctx.fillRect(0, 0, 512, 100)
  ctx.fillStyle = color
  ctx.fillRect(0, 90, 512, 10)
  ctx.font = '800 57px "Barlow Semi Condensed"'
  ctx.textAlign = 'center'
  ctx.fillText(text, 256, 66, 482)
}
function label(text: string, color: string) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 100
  paintLabel(canvas, text, color)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  const sprite = new T.Sprite(new T.SpriteNodeMaterial({ map, depthWrite: false }))
  sprite.scale.set(3.8, 0.75, 1)
  return sprite
}
export class Hazards {
  boxes = batch(new T.BoxGeometry())
  stones = batch(new T.IcosahedronGeometry(0.5, 2))
  tubes = batch(new T.CylinderGeometry(0.5, 0.5, 1, 12))
  debug = new URLSearchParams(location.search).get('debug') === 'colliders'
  hit = batch(new T.BoxGeometry(), 90, true)
  private meshes = [this.boxes, this.stones, this.tubes, this.hit]
  obj = new T.Object3D()
  color = new T.Color()
  labels = new Map<string, T.Sprite>()
  camera = new T.Vector3()
  ghosts: Ghost[] = []
  friends = new Map<string, Rider>()
  wakes = new Map<string, Wake>()
  price = 0
  live = new Map<string, { name: string; frame: Frame; time: number }>()
  models = new Map<
    string,
    {
      model: T.Object3D
      tag: T.Sprite
      side: number
      color: string
      mat: T.MeshBasicNodeMaterial
    }
  >()
  constructor(
    public map: Landscape,
    public rider: T.Object3D,
    assets: T.Group,
    normal: T.Texture,
  ) {
    this.stones.geometry.dispose()
    this.stones.geometry = (assets.getObjectByName('Rock6') as T.Mesh).geometry
      .clone()
      .scale(0.55, 0.55, 0.55)
    const mat = this.stones.material as T.MeshStandardNodeMaterial
    mat.normalMap = normal
    map.scene.add(this.boxes, this.tubes, this.stones)
    if (this.debug) map.scene.add(this.hit)
  }
  part(
    mesh: T.InstancedMesh,
    d: number,
    x: number,
    y: number,
    w: number,
    h: number,
    l: number,
    color: number,
    z = 0,
    rx = 0,
    rz = 0,
    ry = 0,
  ) {
    const { map, obj: o } = this,
      c = map.course
    if (mesh.count >= mesh.instanceMatrix.count) return
    o.position.set(c.center(d) + x, c.height(d, x) + map.bank(x, d) + y, -d + z)
    o.scale.set(w, h, l)
    o.rotation.set(rx, ry, rz, 'YXZ')
    o.updateMatrix()
    mesh.setMatrixAt(mesh.count, o.matrix)
    mesh.setColorAt(mesh.count++, this.color.setHex(color))
  }
  sign(id: string, text: string, d: number, x: number, y: number, color = '#c2ff46') {
    let tag = this.labels.get(id)
    if (!tag) {
      tag = label(text, color)
      this.map.scene.add(tag)
      this.labels.set(id, tag)
    }
    tag.visible = true
    const c = this.map.course
    tag.position.set(c.center(d) + x, c.height(d, x) + y, -d)
  }
  obstacle(h: Obstacle, r: Run) {
    const { d, x, r: w, kind: k } = h,
      { boxes: b, tubes: t, stones: s } = this
    const side = Math.sign(x),
      eta = (d - r.d) / Math.max(5, r.speed)
    const progress = clamp(1 - eta / 1.55, 0, 1)
    const gx = x + side * 6 * (1 - progress) ** 2
    const slope = Math.atan(r.course.slope(d, x))
    if (k === 'fork' || k === 'funding flip') {
      for (const j of [-1, 1]) {
        const color = k === 'fork' ? (j > 0 ? 0x56efaf : 0xff747d) : 0xf8bb41
        this.part(t, d, j * 5, 1.8, 0.1, 4, 0.1, color)
        if (k === 'fork' && !r.wallet.v6)
          this.sign(
            d + '-' + j,
            j > 0 ? 'LOW  /  LONG' : 'HIGH  /  SHORT',
            d,
            j * 2.7,
            3.4,
            j > 0 ? '#56efaf' : '#ff747d',
          )
      }
      if (k === 'funding flip') this.sign(String(d), 'FUNDING FLIP', d, 0, 3.7)
      return
    }
    if (this.debug) this.part(this.hit, d, x, h.high / 2, (w + r.margin) * 2, h.high, 0.16, 0xff1e98)
    if (h.tree || k === 'boulder') return
    if (hole(k)) this.sign('gap' + d, k.toUpperCase() + '  /  JUMP', d, x, 1.72, '#ffce6b')
    if (this.map.snow && (k === 'snow fence' || k==='tape' || k==='liq wall' || k==='snowcat')) {
      // Retain the obstacle's physical envelope as a broken snow shelf.
      const height=k==='liq wall'||k==='snowcat'?2.64:1.02
      for(let i=0;i<5;i++) {
        const f=hash(i+d)
        const dx=x+w*(i*.39-.78)
        this.part(s,d,dx,height*.34,w*.69,height*(.92+.25*f),.78+f,0x596271,0,f)
        this.part(s,d,dx,height*(.72+f*.12),w*.72,height*.34,.96+f,0xe6f3fc,.04,f*.22)
      }
      return
    }
    if (k === 'liq wall') {
      const count = Math.ceil(w * 2)
      for (let i = 0; i < count; i++)
        for (let j = 0; j < 5; j++) {
          const f = hash(i * 5 + j + d),
            fall = j > 2 ? clamp((0.85 - eta) * 1.7 - f, 0, 1) : 0
          this.part(
            s,
            d,
            x - w + ((i + 0.5) * 2 * w) / count,
            0.33 + j - fall * 1.9,
            (2.65 * w) / count,
            1.64,
            1.8,
            this.map.snow ? 0xbcd6e9 : this.map.moto ? 0xb86238 : rock,
            fall * 1.2,
            f,
            r.time * fall + f,
          )
        }
      this.sign(String(d), 'LIQ WALL', d, 0, 5.85, '#ffbe55')
    } else if (k === 'truck' || k === 'snowcat') {
      const snow = k === 'snowcat'
      // Retire the body after the collision plane and before it can envelop the chase camera.
      if (d - r.d < -0.74) return
      this.part(b, d, x, 0.91, 2.78, 0.76, 3.83, ink)
      for (const j of [-1, 1]) {
        this.part(b, d, x + j * 1.21, 1.1, 0.39, 0.23, 3.66, snow ? amber : 0x9e482d)
        this.part(b, d, x + j * 1.225, 1.99, 0.072, 0.72, 1.52, 0x18323b, 0.43)
        this.part(b, d, x + j * 1.29, 1.53, 0.09, 0.108, 1.95, white, 0.45)
        for (let k = 0; k < 12; k++)
          this.part(b, d, x + j * 1.127, 0.69, 0.76, 0.13, 0.096, 0x535a61, k * 0.32 - 1.77)
        this.part(t, d, x + j * 1.035, 2.53, 0.087, 0.86, 0.087, ink, -0.84)
      }
      this.part(b, d, x, 2.55, 2.65, 0.136, 2.11, ink, 0.42)
      for (let k = -5; k <= 5; k++) this.part(b, d, x + k * 0.16, 0.94, 0.053, 0.37, 0.095, 0x748188, 1.94)
      this.part(b, d, x, 2.66, 2.19, 0.065, 0.084, white, 1.37)
      this.part(b, d, x, 1.93, 2.48, 1.2, 1.91, snow ? 0x9e4620 : white, 0.42)
      this.part(b, d, x, 2, 2.28, 0.79, 0.09, 0x243c46, 1.4, -0.06)
      this.part(b, d, x, 0.68, 2.94, 0.23, 0.23, ink, 2)
      for (const j of [-1, 1]) {
        this.part(b, d, x + j * 0.95, 1.14, 0.49, 0.24, 0.12, white, 2)
        this.part(b, d, x + j * 0.71, 2.69, 0.24, 0.24, 0.24, amber)
        if (snow) this.part(b, d, x + j * 1.12, 0.32, 0.75, 0.72, 4.1, ink)
        for (const z of [-1.2, 1.2])
          this.part(t, d, x + j * 1.22, 0.42, 0.96, 0.55, 0.96, ink, z, 0, Math.PI / 2)
      }
      if (snow) this.part(b, d, x, 0.37, 3.1, 0.7, 0.26, 0xe99326, 2.46, -0.14)
    } else if (k === 'barrel') {
      this.part(t, d, x, 0.56, 1.28, 1.14, 1.28, amber)
      for (const y of [0.22, 0.83]) this.part(t, d, x, y, 1.32, 0.13, 1.32, white)
    } else if (k === 'tape') {
      for (const j of [-1, 1]) this.part(t, d, x + j * w, 0.59, 0.09, 1.56, 0.09, amber)
      for (let j = 0; j < 12; j++)
        this.part(b, d, x - w + ((j + 0.5) * w) / 6, 0.95, w / 6, 0.19, 0.065, j % 2 ? amber : white)
    } else if (k === 'cactus') {
      this.part(t, d, x, 1.23, 0.55, 2.63, 0.53, 0x50702e)
      for (const j of [-1, 1]) {
        this.part(t, d, x + j * 0.28, 1 + j * 0.36, 0.23, 0.66, 0.24, 0x5a7a38, 0, 0, 1.57)
        this.part(t, d, x + j * 0.57, 1.31 + j * 0.36, 0.24, 0.82, 0.25, 0x5a7a38)
      }
    } else if (hole(k) || ['sand', 'mud', 'ice', 'cornice', 'slab fracture'].includes(k)) {
      const cracked = k === 'slab fracture'
      const color =
        hole(k) || cracked ? 0x152027 : k === 'sand' ? 0xeeb271 : k === 'mud' ? 0x4e3022 : 0x9cd4f6
      for (let i = 0; i < 11; i++) {
        const f = hash(i + d)
        this.part(
          b,
          d,
          x - w + ((i + 0.5) * w) / 5.5,
          hole(k) ? -1.24 : 0.065,
          w * 0.21,
          0.072,
          (cracked ? 0.24 : 2.5) + f * 0.65,
          color,
          f * 0.12,
          slope,
          0,
          f * 0.07,
        )
        if (k === 'cattle grid' && i % 2 === 0)
          this.part(b, d, x - w + (i * w) / 5.5, 0.15, 0.09, 0.08, 2.9, 0x979899, 0, slope)
      }
      if (hole(k))
        for (const j of [-1, 1]) {
          this.part(t, d, x + j * w, 0.46, 0.07, 1.3, 0.07, amber)
          this.part(b, d, x + j * w, 0.92, 0.35, 0.23, 0.09, white)
        }
    } else if (k === 'flash flood') {
      // Local wash crossings are shallow, with a broken line of whitecaps.
      this.part(b, d, gx, 0.08, w * 2, 0.18, 2.12, 0x633d20, slope)
      for (let i = 0; i < 32; i++) {
        const u = (hash(i) + r.time * 0.62) % 1
        this.part(
          t,
          d,
          gx + side * w * (1 - u * 2),
          0.23 + 0.06 * Math.sin(i + r.time * 8),
          0.53,
          0.06,
          0.19,
          i % 4 ? 0x946442 : 0xf6eddd,
          hash(i + 99) * 1.72 - 0.86,
          slope,
        )
      }
    } else if (k === 'rock garden' || k === 'rockfall' || k === 'rockslide' || k === 'rolling boulder') {
      const single = k === 'rolling boulder'
      for (let i = 0; i < (single ? 1 : 7); i++) {
        const f = hash(d + i),
          sz = single ? 2.21 : 1.17 - f * 0.42
        this.part(
          s,
          d,
          h.dynamic ? gx + (single ? 0 : (f - 0.5) * w) : x + (i / 3 - 1) * w * 0.82,
          sz * 0.39 + (k === 'rockfall' ? (1 - progress) ** 2 * 7 : 0),
          sz,
          sz,
          sz,
          this.map.moto ? 0xa25232 : rock,
          single ? 0 : f - 0.5,
          h.dynamic ? r.time * 2 : f,
          i,
          h.dynamic ? r.time : 0,
        )
      }
    } else if (k === 'roots' || k === 'log ride') {
      const ride = k === 'log ride'
      for (let i = 0; i < (ride ? 3 : 7); i++)
        this.part(
          t,
          d,
          x + (ride ? (i - 1) * 0.32 : (hash(i) - 0.5) * 2),
          0.13,
          ride ? 0.4 : 0.18,
          ride ? 5 : 1.87,
          ride ? 0.4 : 0.18,
          wood,
          ride ? 0 : hash(i * 6) - 0.5,
          1.57 + slope,
          0,
          ride ? 0 : i,
        )
    } else {
      const theta = k === 'falling tree' ? (Math.PI / 2) * (1 - progress ** 2) : 0
      const cx = x + side * w * (1 - Math.cos(theta))
      this.part(
        t,
        d,
        cx,
        0.32 + w * Math.sin(theta),
        0.61,
        w * 2,
        0.61,
        wood,
        0,
        0,
        Math.PI / 2 - side * theta,
      )
      for (const j of [-1, 1])
        this.part(
          t,
          d,
          cx + j * w * Math.cos(theta),
          0.32 + w * Math.sin(theta) * (1 - j * side),
          0.55,
          0.04,
          0.55,
          0xe6b875,
          0,
          0,
          Math.PI / 2 - side * theta,
        )
    }
  }
  ghost(g: Ghost, frame: Frame | undefined, r: Run, warm = false) {
    if (!frame) return
    const d = frame[4] / 1000,
      x = frame[5] / 1000,
      side = frame[7],
      c = r.course
    if (!warm && Math.abs(d - r.d) > 115) return
    let pair = this.models.get(g.id)
    const friend = this.friends.get(g.id)
    if (!pair) {
      const hue = Array.from(g.id).reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 0)
      const color = g.look?.Banner
        ? sku(g.look.Banner).color
        : new T.Color().setHSL(hue / 360, 0.87, 0.69).getStyle()
      const model = friend?.root ?? clone(this.rider)
      const mat = new T.MeshBasicNodeMaterial({
        color,
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
      })
      mat.colorNode = vec3(0.018, 0.235, 0.39).add(
        vec3(0.23, 0.87, 1).mul(normalView.z.abs().oneMinus().pow(2)),
      )

      model.traverse((o) => {
        if (o instanceof T.Mesh) {
          if (!friend) o.material = mat
          else {
            o.material.transparent = true
            o.material.depthWrite = false
          }
          o.renderOrder = 4
          o.castShadow = o.receiveShadow = false
        }
      })
      const tag = label(g.name, color)
      pair = { model, tag, mat, color, side: 9 }
      this.models.set(g.id, pair)
      this.map.scene.add(model, tag)
    }
    if (pair.side !== side) {
      const { color } = pair
      const twin = this.ghosts.some((other) => other.id !== g.id && other.name === g.name)
      const texture = pair.tag.material.map!
      paintLabel(
        texture.image as HTMLCanvasElement,
        (g.look?.Banner ? '▰ ' + sku(g.look.Banner).name + ' / ' : '') +
          g.name +
          (twin ? ' #' + (this.ghosts.indexOf(g) + 1) : '') +
          ' · ' +
          (side === 1 ? 'L' : side === -1 ? 'S' : '—'),
        color,
      )
      texture.needsUpdate = true
      if (!friend)
        pair.model.traverse((o) => {
          if (o instanceof T.Mesh) o.material.color.set(color)
        })
      pair.side = side
    }
    // Fade a rival riding the exact same line before the two silhouettes merge.
    const separation = clamp((Math.hypot(x - r.x, d - r.d) - 0.27) / 0.84, 0, 1)
    pair.model.position.set(c.center(d) + x, frame[6] / 1000 + this.map.bank(x, d), -d)
    // Include the head as well as the contact patch. Fully cull at the
    // lens so overlapping transparent faces, kit and wakes cannot bloom.
    const distance = this.camera.distanceTo(pair.model.position)
    const fade = warm ? 1 : clamp((distance - 7.8) / 3.2, 0, 1)
    pair.mat.opacity = 0.52 * separation * fade
    if (friend) {
      friend.pose(r.time)
      friend.distance(Math.hypot(d - r.d, x - r.x), warm)
      friend.root.traverse((o) => {
        if (o instanceof T.Mesh) o.material.opacity = 0.8 * separation * fade
      })
    }
    pair.model.visible = warm || (separation > 0 && fade > 0)
    pair.tag.visible = warm || (separation > 0.12 && fade > 0.9)
    const front = pair.model.getObjectByName('Front'),
      rear = pair.model.getObjectByName('Rear')
    if (front && rear) front.rotation.x = rear.rotation.x = -d / 0.357
    const wake = this.wakes.get(g.id)
    if (wake) {
      wake.mesh.visible = pair.model.visible && fade === 1
      wake.draw(pair.model.position, r.time, this.price)
    }
    pair.model.rotation.set(
      Math.atan(c.slope(d, x)),
      -Math.atan((c.center(d + 1) - c.center(d - 1)) / 2),
      -frame[0] * 0.00023,
      'YXZ',
    )
    const live = this.live.has(g.id)
    const width = clamp((d - r.d + 4) * (live ? 0.237 : 0.192), 1.06, live ? 10.8 : 4.2)
    if (live && (d - r.d > 82 || d - r.d < 1.4)) pair.tag.visible = false
    pair.tag.scale.set(width, width * 0.195, 1)
    pair.tag.position.copy(pair.model.position)
    pair.tag.position.y += 2.25
  }
  draw(r: Run, warm = false) {
    const meshes = this.meshes
    for (const mesh of meshes) mesh.count = 0
    this.labels.forEach((s) => (s.visible = false))
    if (warm) for (const h of r.course.hazards) this.obstacle(h, r)
    for (const h of r.course.hazards)
      if (h.d > r.d - 14 && h.d < r.d + 158 && r.course.active(h)) this.obstacle(h, r)
    for (const rival of this.ghosts) {
      const d = rival.distance
      if (d == null || d < r.d - 1 || d > r.d + 78) continue
      const x = rival.x ?? 0
      this.sign('crash' + rival.id, '×  ' + rival.name + '  ·  CRASH', d, x, 2.48, '#ffbf60')
      for (const j of [-1, 1]) this.part(this.boxes, d, x, 0.84, 0.092, 1.41, 0.095, 0xff9c36, 0, 0, j * 0.67)
    }
    if (this.debug)
      for (const side of [-1, 1]) this.part(this.hit, r.d, side * 5.9, 0.8, 0.08, 1.6, 4, 0xff1e98)
    // Seed the instance-colour attribute even when the start has no moving
    // hazards. The first boulder, flood or fork can then use a compiled pipeline.
    if (warm)
      for (const mesh of meshes)
        if (!mesh.count && (mesh !== this.hit || this.debug)) this.part(mesh, -36, 0, 0, 1, 1, 1, rock)
    for (const mesh of meshes) {
      mesh.visible = !!mesh.count
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
    for (const w of this.wakes.values()) w.mesh.visible = false
    this.models.forEach((pair) => (pair.model.visible = pair.tag.visible = false))
    for (const ghost of this.ghosts) this.ghost(ghost, ghostAt(ghost, r.time), r, warm)
    this.live.forEach(({ name, frame, time }, id) => {
      if (performance.now() - time < 2000)
        this.ghost({ id, name, frames: [], score: 0, survival: 0 }, frame, r)
    })
  }
  dispose() {
    for (const f of this.friends.values()) f.dispose()
    this.labels.forEach((tag) => tag.material.map?.dispose())
    this.models.forEach(({ tag, mat }) => {
      tag.material.map?.dispose()
      mat.dispose()
    })
  }
}
