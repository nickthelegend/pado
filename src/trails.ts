import * as T from 'three/webgpu'
import { hash, clamp } from './logic'
// Samples are world-space points taken at the rider's actual tail, never reconstructed from a chart image.
export class Wake {
  mesh = new T.InstancedMesh(
    new T.BoxGeometry(),
    new T.MeshBasicNodeMaterial({ transparent: true, opacity: 0.92, depthWrite: false }),
    240,
  )
  point = new T.Object3D()
  path: { p: T.Vector3; at: number; price: number }[] = []
  gold = [0xfff7a2, 0xffb11c, 0xff590f].map((c) => new T.Color(c).multiplyScalar(1.8))
  candles = [0x30ffe2, 0xff456c].map((c) => new T.Color(c).multiplyScalar(2))
  ribbon: boolean
  constructor(scene: T.Object3D, ribbon: boolean) {
    this.ribbon = ribbon
    this.mesh.frustumCulled = false
    this.mesh.setColorAt(0, new T.Color(0xffb11c))
    this.mesh.count = 0
    scene.add(this.mesh)
  }
  draw(position: T.Vector3, time: number, price: number) {
    const path = this.path
    if (!path.length || time - path[0].at >= 0.022) path.unshift({ p: position.clone(), at: time, price })
    while (path.length > 54 || time - path[path.length - 1].at > 1.25) path.pop()
    const mesh = this.mesh,
      o = this.point
    mesh.count = 0
    for (let i = 1; i < path.length; i++) {
      const { p, at, price: v } = path[i],
        age = time - at,
        fade = Math.max(0, 1 - age / 1.25)
      const prev = path[i - 1]
      if (this.ribbon) {
        // Actual returns set height, green/red body extent and wick colour.
        const base = path.at(-1)!.price
        const a = base ? clamp((v / base - 1) * 500, -0.55, 0.55) : 0,
          b = base ? clamp((prev.price / base - 1) * 500, -0.55, 0.55) : 0
        for (const j of [-1, 1]) {
          o.position.copy(p)
          o.position.x += j * (0.24 + age * 0.56)
          o.position.y += 0.17 + age * 0.59 + (a + b) / 2
          o.rotation.set(0, 0, 0)
          o.scale.set(0.059 * fade, 0.065 + Math.abs(b - a), Math.max(0.08, p.distanceTo(prev.p) * 1.13))
          o.updateMatrix()
          mesh.setMatrixAt(mesh.count, o.matrix)
          mesh.setColorAt(mesh.count++, this.candles[b >= a ? 0 : 1])
        }
      } else
        for (let k = 0; k < 4; k++) {
          const id = Math.round(at * 1000) * 4 + k,
            h = hash(id * 7)
          o.position.copy(p)
          o.position.x += (k % 2 ? 1 : -1) * (0.12 + age * (0.6 + hash(id) * 3.7))
          o.position.y += 0.1 + age * (1.8 + h * 4.3) - age * age * 3
          o.rotation.set(age * 12, h * 4, h * 6)
          const w = (0.018 + 0.037 * h) * fade
          o.scale.set(w, w * 0.58, w * 2.38)
          o.updateMatrix()
          mesh.setMatrixAt(mesh.count, o.matrix)
          mesh.setColorAt(mesh.count++, this.gold[h > 0.8 ? 0 : h > 0.26 ? 1 : 2])
        }
    }
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }
}
