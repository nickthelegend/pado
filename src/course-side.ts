import type { SponsorDraw } from './sponsor'
import { crowd } from './crew'
import * as T from 'three/webgpu'
import { hash } from './logic'
import type { Landscape } from './landscape'

const ink = 0x18202c,
  lime = 0xc3fa49
function panel(finish: boolean, ad: SponsorDraw) {
  const canvas = document.createElement('canvas')
  canvas.width = 1536
  canvas.height = 144
  const g = canvas.getContext('2d')!
  g.fillStyle = '#101720'
  g.fillRect(0, 0, 1536, 144)
  g.fillStyle = '#c1fa45'
  g.fillRect(0, 137, 1536, 7)
  for (const side of [0, 1230])
    for (let i = 0; i < 7; i++) {
      g.fillStyle = i % 3 === 0 ? '#c1fa45' : '#394631'
      g.fillRect(side + i * 44, 0, 22, 138)
    }
  g.textBaseline = 'middle'
  g.textAlign = 'center'
  g.font = '900 108px "Barlow Semi Condensed"'
  g.fillStyle = '#fbfcf8'
  g.fillText('PADO', 568, 78)
  g.fillStyle = '#c1fa45'
  g.font = '900 88px "Barlow Semi Condensed"'
  g.fillText(finish ? 'FINISH' : 'DROP IN', 980, 78)
  if (ad) {
    g.resetTransform()
    ad(g, 1536, 144)
  }
  const tex = new T.CanvasTexture(canvas)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}
// The gantry, pennants and cheering crew share a local course station.
// The finish stays on the latest candle as history is extended.
class Gate {
  group = new T.Group()
  boxes = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshLambertNodeMaterial(), 540)
  fans: T.InstancedMesh
  banner: T.Mesh
  tex: T.CanvasTexture
  last = NaN
  constructor(
    public land: Landscape,
    public finish: boolean,
    data: ArrayBuffer,
    ad: SponsorDraw,
  ) {
    this.fans = crowd(data, land)
    this.tex = panel(finish, ad)
    this.banner = new T.Mesh(
      new T.PlaneGeometry(11.86, 1.11),
      new T.MeshBasicNodeMaterial({ map: this.tex, side: T.DoubleSide }),
    )
    this.group.add(this.boxes, this.fans, this.banner)
    for (const mesh of [this.fans, this.boxes]) {
      mesh.castShadow = mesh.receiveShadow = true
      mesh.frustumCulled = false
    }
    land.scene.add(this.group)
  }
  update(d: number) {
    const c = this.land.course
    const at = this.finish ? c.length - 6 : 13
    this.group.visible = d > at - 152 && d < at + 58
    if (!this.group.visible || this.last === at) return
    this.last = at
    this.fans.count = this.boxes.count = 0
    const o = new T.Object3D()
    const shape = (
      mesh: T.InstancedMesh,
      p: T.Vector3,
      x: number,
      y: number,
      z: number,
      color: number,
      rot = 0,
      dir?: T.Vector3,
    ) => {
      o.position.copy(p)
      o.scale.set(x, y, z)
      o.rotation.set(0, 0, rot)
      if (dir) o.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir)
      o.updateMatrix()
      mesh.setMatrixAt(mesh.count, o.matrix)
      mesh.setColorAt(mesh.count++, new T.Color(color))
    }
    const place = (l: number, x: number, h: number) =>
      new T.Vector3(c.center(l) + x, c.height(l) + this.land.bank(x, l) + h, -l)
    const bar = (a: T.Vector3, b: T.Vector3, width: number, color: number, depth = width) => {
      shape(
        this.boxes,
        a.clone().lerp(b, 0.5),
        width,
        a.distanceTo(b),
        depth,
        color,
        0,
        b.clone().sub(a).normalize(),
      )
    }
    const y = c.height(at)
    this.banner.position.set(c.center(at), y + 4.76, -at + 0.26)
    shape(this.boxes, new T.Vector3(c.center(at), y + 4.76, -at), 12.25, 1.15, 0.5, ink)
    for (const sign of [-1, 1]) {
      const sx = sign * 5.94
      for (const [height, size, w, tone] of [
        [2.5, 6, 0.48, ink],
        [1.41, 1.21, 0.51, lime],
        [3.7, 0.089, 0.53, lime],
      ]) {
        shape(this.boxes, new T.Vector3(c.center(at) + sx, y + height, -at), w, size, w, tone)
      }
      for (let i = 0; i < 8; i++) {
        const l = at - 6 + i * 3.6
        bar(place(l, sx, -0.12), place(l, sx, 1.04), 0.052, ink)
        for (let j = 0; j < 3; j++) {
          const z = l + j * 1.2
          bar(place(z, sx, 0.87), place(z + 1.2, sx, 0.87), 0.068, (j + i) % 2 === 0 ? ink : lime, 0.058)
        }
      }
      for (let i = 0; i < 20; i++) {
        const l = at - 8 + i * 1.51 + hash(i * sign) * 0.54
        const x = sign * (6.4 + hash(i * sign + 1) * 0.91)
        const size = 0.89 + hash(i + 19 * sign) * 0.22
        o.position.copy(place(l, x, -0.045))
        o.rotation.set(0, -sign * (1 + hash(i * sign + 18) * 0.65), 0)
        o.scale.set(size * (0.91 + 0.17 * hash(i)), size, size)
        o.updateMatrix()
        this.fans.setMatrixAt(this.fans.count++, o.matrix)
      }
    }
    const flags: number[] = [],
      colors: number[] = []
    for (let row = 0; row < 2; row++) {
      const l = at + 10 + row * 9,
        point = (x: number, h = 0) =>
          new T.Vector3(c.center(l) + x, c.height(l) + 4.84 + x * x * 0.021 + h, -l + row * x * 0.21)
      for (const j of [-1, 1]) bar(place(l, j * 6.5, -0.32), point(j * 6.5), 0.067, ink)
      for (let i = 0; i < 26; i++) {
        const x = -6.5 + i * 0.5
        bar(point(x), point(x + 0.5), 0.022, ink)
        const color = new T.Color([lime, ink, 0xffffff][i % 3])
        for (const p of [point(x), point(x + 0.429), point(x + 0.29, -0.57)]) {
          flags.push(...p.toArray())
          colors.push(...color.toArray())
        }
      }
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(flags, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    const old = this.group.getObjectByName('Bunting') as T.Mesh | undefined
    if (old) {
      old.geometry.dispose()
      old.geometry = g
    } else {
      const mesh = new T.Mesh(g, new T.MeshBasicNodeMaterial({ vertexColors: true, side: T.DoubleSide }))
      mesh.name = 'Bunting'
      this.group.add(mesh)
    }
    for (const mesh of [this.boxes, this.fans]) {
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
  }
}
export class Trackside {
  gates: Gate[]
  constructor(land: Landscape, data: ArrayBuffer, ad?: SponsorDraw) {
    this.gates = [new Gate(land, false, data, ad), new Gate(land, true, data, ad)]
  }
  update(d: number) {
    for (const gate of this.gates) gate.update(d)
  }
  dispose() {
    for (const gate of this.gates) gate.tex.dispose()
  }
}
