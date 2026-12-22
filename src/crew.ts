import * as T from 'three/webgpu'
import { attribute, texture, vec2, vec4, float, mix, buffer, instanceIndex } from 'three/tsl'
import { hash } from './course'
import type { Landscape } from './landscape'

export function crowd(data: ArrayBuffer, land: Landscape) {
  const [vertices, frames, indexCount] = new Uint32Array(data, 0, 3)
  const geo = new T.BufferGeometry()
  geo.setIndex(new T.BufferAttribute(new Uint16Array(data, 12, indexCount), 1))
  const offset = 12 + indexCount * 2
  const part = new Uint8Array(data, offset, vertices)
  const atlas = new Uint16Array(data.slice(offset + vertices))
  const vat = new T.DataTexture(atlas, vertices, frames, T.RGBAFormat, T.HalfFloatType)
  vat.wrapT = T.RepeatWrapping
  vat.minFilter = vat.magFilter = T.LinearFilter
  vat.needsUpdate = true
  const positions = [],
    uvs = [],
    color = [],
    coat = [],
    phase = [],
    jacket = []
  for (let i = 0; i < vertices; i++) {
    for (let j = 0; j < 3; j++) positions.push(T.DataUtils.fromHalfFloat(atlas[i * 4 + j]))
    uvs.push((i + 0.5) / vertices)
    const tint = [0x26334b, 0, 0x191a23, 0xc78965, 0xfaf2e1, 0xffb525, 0x172435, 0xd6ff3e][part[i]]
    color.push(...new T.Color(tint).toArray())
    coat.push(part[i] === 1 ? 1 : 0)
  }
  for (let i = 0; i < 40; i++) {
    phase.push(hash(i + 33), 0.7 + hash(i + 87) * 0.48)
    jacket.push(
      ...new T.Color([0xe85128, 0xfca917, 0x3fc1a8, 0x3374d6, 0xa26bc3, 0xf2e8d2, 0x1a6357][i % 7]).toArray(),
    )
  }
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geo.setAttribute('atlasX', new T.Float32BufferAttribute(uvs, 1))
  geo.setAttribute('baseTint', new T.Float32BufferAttribute(color, 3))
  geo.setAttribute('coat', new T.Float32BufferAttribute(coat, 1))
  geo.setAttribute('cheer', new T.InstancedBufferAttribute(new Float32Array(phase), 2))
  geo.setAttribute('jacket', new T.InstancedBufferAttribute(new Float32Array(jacket), 3))
  geo.computeVertexNormals()
  const mat = new T.MeshStandardNodeMaterial({ side: T.DoubleSide, flatShading: true, roughness: 0.83 })
  const timing = attribute('cheer', 'vec2')
  const v = timing.x.add(land.clock.mul(timing.y)).add(0.5 / frames)
  const position = texture(vat, vec2(attribute('atlasX', 'float'), v)).level(float(0)).xyz
  mat.colorNode = mix(attribute('baseTint', 'vec3'), attribute('jacket', 'vec3'), attribute('coat', 'float'))
  const mesh = new T.InstancedMesh(geo, mat, 40)
  // BufferNode's declarations omit the TSL array accessor available at runtime.
  const transforms = buffer(mesh.instanceMatrix.array, 'mat4', 40) as unknown as {
    element(index: typeof instanceIndex): T.Node<'mat4'>
  }
  mat.positionNode = transforms.element(instanceIndex).mul(vec4(position, 1)).xyz
  mesh.name = 'Race crew'
  mesh.castShadow = mesh.receiveShadow = true
  mesh.frustumCulled = false
  geo.addEventListener('dispose', () => vat.dispose())
  return mesh
}
