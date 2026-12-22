import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Object3D, Vector3 } from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { Suspension } from '../src/suspension.ts'

test('rear linkage follows the axle and shortens the coil without losing its packed rest transform', async () => {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  for (const mode of ['Trail', 'Moto']) {
    const bytes = readFileSync('public/models/' + mode + '.glb')
    const { scene } = await loader.parseAsync(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      '',
    )
    const parts: Record<string, Object3D> = {}
    scene.traverse((o) => {
      parts[o.name] = o
    })
    const matrix = (name: string) => {
      parts[name].updateWorldMatrix(true, false)
      return parts[name].matrixWorld.clone()
    }
    const point = (o: Object3D) => o.getWorldPosition(new Vector3())
    const rest = ['Rear', 'Swing', 'Shock'].map((name) => [name, matrix(name)] as const)
    const axle = point(parts.Rear)
    const kit = new Suspension(parts)
    function checkRest() {
      for (const [name, m] of rest)
        assert.ok(
          matrix(name).elements.every((x, i) => Math.abs(x - m.elements[i]) < 1e-6),
          mode + ' ' + name,
        )
    }
    checkRest()
    const top = parts.Shock.worldToLocal(new Vector3(0, 0.787, -0.11))
    const start = matrix('Shock').determinant()
    const localAxle = parts.Swing.worldToLocal(axle.clone())
    for (const dy of [0.02, 0.048, 0.085]) {
      kit.compress(dy)
      assert.ok(Math.abs(point(parts.Rear).y - axle.y - dy) < 1e-6)
      assert.ok(parts.Swing.localToWorld(localAxle.clone()).distanceTo(point(parts.Rear)) < 1e-6)
      assert.ok(parts.Shock.localToWorld(top.clone()).distanceTo(new Vector3(0, 0.787, -0.11)) < 1e-6)
      assert.ok(matrix('Shock').determinant() < start)
    }
    kit.compress(0)
    checkRest()
  }
})
