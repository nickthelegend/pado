import * as T from 'three/webgpu'
import { hash } from './logic'

// Build the small repeated meshes once. Each colony has its own root and
// irregular heights, so a patch can follow the changing bank of the road.
class Shape {
  positions: number[] = []
  colors: number[] = []
  indices: number[] = []
  private tint = new T.Color()
  point(x: number, y: number, z: number, color: number, brightness = 1) {
    this.positions.push(x, y, z)
    const c = this.tint.setHex(color)
    this.colors.push(c.r * brightness, c.g * brightness, c.b * brightness)
    return this.positions.length / 3 - 1
  }
  bridge(a: number, b: number, c: number, d: number) {
    this.indices.push(a, b, c, c, b, d)
  }
  finish() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    g.setIndex(this.indices)
    g.computeVertexNormals()
    return g
  }
}

export function groundCover(desert: boolean) {
  const g = new Shape()
  for (let i = 0; i < (desert ? 36 : 80); i++) {
    const a = i * 2.39996
    const ux = Math.cos(a),
      uz = Math.sin(a)
    const length = 0.17 + hash(i * 111 + 5) * 0.47
    const w = (desert ? 0.018 : 0.012) + hash(i + 74) * (desert ? 0.029 : 0.011)
    const x = desert ? 0 : (hash(i * 71) - 0.5) * 1.13
    const z = desert ? 0 : (hash(i * 31) - 0.5) * 0.85
    const bend = desert ? hash(i + 125) * 1.22 : 0.35 + hash(i + 228) * 0.63
    const c = desert ? (i % 5 ? 0x819477 : 0xc08b46) : i % 4 ? 0x96b43e : 0xdbb956
    const shade = 0.58 + hash(21 * i) * 0.62
    let prev = 0
    for (let k = 0; k <= 4; k++) {
      const t = k / 4
      const s = length * bend * t ** 1.6
      const y = length * (t - 0.48 * bend * t * t) - 0.065
      const width = w * (1 - t * t * 0.989)
      const edge = g.point(x + s * ux + uz * width, y, z + s * uz - ux * width, c, shade * (0.17 + t))
      g.point(x + s * ux - uz * width, y + 0.008, z + s * uz + ux * width, c, shade * (0.28 + 1.44 * t))
      if (k) g.bridge(prev, prev + 1, edge, edge + 1)
      prev = edge
    }
  }
  return g.finish()
}

// The taper and the growth rings share a centre. Leave bark on the rim
// and grow moss only along the upward-facing side of the fallen trunk.
export function windfall() {
  const g = new Shape()
  let prev = 0
  for (let k = 0; k <= 13; k++) {
    const u = k / 13,
      end = k === 0 || k === 13
    const row = g.positions.length / 3
    for (let i = 0; i < 22; i++) {
      const a = (i * Math.PI) / 11
      const r = (0.225 - 0.049 * u) * (0.945 + 0.13 * hash(i) + 0.039 * hash(i * 25 + k))
      const moss = Math.cos(a) > 0.27 + 0.57 * hash(i + 11 * k)
      g.point(
        (u - 0.5) * 3.4 + (end ? 0.077 * hash(i + k) : 0),
        r * Math.cos(a) + 0.113 + 0.024 * Math.sin(4 * u),
        r * Math.sin(a),
        moss ? 0x839a31 : 0x66412a,
        0.46 + 0.76 * hash(71 * i + 2 * k),
      )
    }
    if (k)
      for (let i = 0; i < 22; i++) {
        const j = (i + 1) % 22
        g.bridge(prev + i, prev + j, row + i, row + j)
      }
    if (end) {
      let edge = row
      for (let ring = 0; ring < 7; ring++) {
        const start = g.positions.length / 3
        for (let i = 0; i < 22; i++) {
          const a = (i * Math.PI) / 11,
            r = ((0.18 - 0.047 * u) * (6 - ring)) / 6
          g.point((u - 0.5) * 3.4, r * Math.cos(a) + 0.113, r * Math.sin(a), ring % 2 ? 0x956032 : 0xdfa762)
        }
        for (let i = 0; i < 22; i++) {
          const j = (i + 1) % 22
          g.bridge(edge + i, edge + j, start + i, start + j)
        }
        edge = start
      }
    }
    prev = row
  }
  return g.finish()
}

export function roots() {
  const g = new Shape()
  for (let branch = 0; branch < 5; branch++) {
    const start = branch ? 0.12 + 0.123 * branch : 0
    const len = branch ? 0.26 + 0.35 * hash(branch) : 1
    let prev = 0
    for (let i = 0; i < 16; i++) {
      const t = i / 15,
        u = start + len * t
      const x = (u - 0.5) * 2.4
      const z =
        0.091 * Math.sin(u * 13) + 0.05 * Math.sin(u * 22) + (branch % 2 ? 1 : -1) * t * (branch ? 0.59 : 0)
      const r = (branch ? 0.047 : 0.094) * (1 - 0.92 * t)
      const row = g.positions.length / 3
      for (let j = 0; j < 7; j++) {
        const a = (j * Math.PI * 2) / 7
        g.point(
          x,
          r * Math.cos(a) + 0.018 * Math.sin(19 * u),
          z + r * Math.sin(a),
          0x805439,
          0.49 + 0.48 * hash(i + 17 * j),
        )
      }
      if (i)
        for (let j = 0; j < 7; j++) {
          const k = (j + 1) % 7
          g.bridge(prev + j, prev + k, row + j, row + k)
        }
      prev = row
    }
  }
  return g.finish()
}

// Hard beds overhang the softer, recessed layers. Continuous vertical
// flutes pass through several ledges, with a different fault on each face.
export function butte() {
  const g = new Shape()
  const levels = [
    [-0.48, 1.28],
    [-0.08, 1.11],
    [0.12, 0.96],
    [0.16, 1.01],
    [0.2, 1],
    [0.23, 0.91],
    [0.39, 0.84],
    [0.42, 0.89],
    [0.46, 0.88],
    [0.49, 0.81],
    [0.57, 0.79],
    [0.591, 0.73],
    [0.606, 0.74],
    [0.62, 0.81],
    [0.66, 0.795],
    [0.71, 0.69],
    [0.81, 0.68],
    [0.845, 0.625],
    [0.91, 0.6],
    [0.93, 0.66],
    [0.968, 0.654],
    [0.99, 0.62],
    [1, 0.56],
    [1.002, 0.01],
  ]
  const n = 56
  const corner = (v: number) => Math.sign(v) * Math.abs(v) ** 0.66
  for (let k = 0; k < levels.length; k++) {
    const [y, r] = levels[k]
    for (let i = 0; i < n; i++) {
      const a = (i * 2 * Math.PI) / n
      const flute =
        1 + 0.081 * Math.sin(a * 7 + y * 0.87) + 0.045 * Math.cos(a * 13 - y * 2) + 0.083 * hash(271 * i)
      const rad = r * (flute + 0.042 * hash(191 * i + 453 * k))
      const h = y + 0.009 * Math.sin(3 * a) + 0.014 * hash(37 * i) + 0.004 * hash(31 * i + k)
      const at = g.point(corner(Math.cos(a)) * rad, h, corner(Math.sin(a)) * rad + 0.13 * y, 0xffffff)
      const next = k * n + ((i + 1) % n)
      if (k) g.bridge(at - n, at, next - n, next)
    }
  }
  for (let i = 2; i < n; i++)
    g.indices.push((levels.length - 1) * n, levels.length * n - i + 1, levels.length * n - i)
  return g.finish()
}
