import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Vector3 } from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { BikePose } from '../src/bike-pose.ts'

for (const mode of ['Trail', 'Moto']) {
  test(
    mode + ' keeps both wrists on the bars and the boots joined to the knees through suspension and lean',
    async () => {
      const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
      for (const variant of ['', '-s0', '-s1', '-s2', '-s3']) {
        const bytes = readFileSync('public/models/' + mode + variant + '.glb')
        const { scene } = await loader.parseAsync(
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
          '',
        )
        const rig = new BikePose(scene, mode === 'Moto')
        const get = (name: string) => scene.getObjectByName(name)!
        const arms = [-1, 1].map((sign) => {
          const side = sign < 0 ? 'L' : 'R'
          const hand = get('Hand' + side),
            knee = get('Knee' + side),
            boot = get('Boot' + side)
          const grip = new Vector3(0.361 * sign, 1.113, -0.423)
          const ankle = boot.position.clone()
          const forearm = grip.clone().sub(hand.position)
          const shin = ankle.clone().sub(knee.position)
          return { sign, hand, knee, boot, grip, ankle, forearm, shin }
        })
        for (const lean of [-1, -0.5, 0, 0.5, 1])
          for (const load of [0, 0.5, 1])
            for (const tuck of [0, 1]) {
              rig.ride(lean, load, tuck, 1, 0.91)
              for (const { sign, hand, knee, boot, grip, ankle, forearm, shin } of arms) {
                const wrist = forearm.clone().applyQuaternion(hand.quaternion).add(hand.position)
                const sole = shin.clone().applyQuaternion(knee.quaternion).add(knee.position)
                assert(wrist.distanceTo(grip) < 0.0001)
                assert(sole.distanceTo(boot.position) < 0.0001)
                if (mode === 'Moto' && sign * lean === 1 && !tuck) {
                  assert(boot.position.y < ankle.y && boot.position.z < ankle.z)
                  assert(Math.abs(boot.position.x) > Math.abs(ankle.x))
                } else if (mode === 'Trail' || tuck || sign * lean <= 0) assert(boot.position.equals(ankle))
              }
              rig.restore()
              for (const { boot, ankle } of arms) assert(boot.position.equals(ankle))
            }
      }
    },
  )
}

test('Trail boots and shins track opposed pedals through a complete revolution, braking and manuals', async () => {
  const bytes = readFileSync('public/models/Trail.glb')
  const { scene } = await new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '')
  const rig = new BikePose(scene, false)
  const legs = [-1, 1].map((sign) => {
    const side = sign < 0 ? 'L' : 'R'
    const boot = scene.getObjectByName('Boot' + side)!
    const knee = scene.getObjectByName('Knee' + side)!
    return { sign, boot, knee, shin: boot.position.clone().sub(knee.position) }
  })
  for (const lean of [-1, 0, 1])
    for (const [manual, brake] of [
      [0, 0],
      [0.52, 0],
      [0, 1],
    ]) {
      for (let frame = 0; frame < 48; frame++) {
        const crank = (frame * Math.PI) / 24
        rig.ride(lean, 0, 0, 0.65, crank, { crank, manual, brake, release: 0, extend: 0 })
        for (const { boot, knee, sign, shin } of legs) {
          const axle = new Vector3(
            0.164 * sign,
            0.32 + sign * 0.15 * Math.sin(crank),
            -sign * 0.15 * Math.cos(crank),
          )
          const ankle = shin.clone().applyQuaternion(knee.quaternion).add(knee.position)
          assert(ankle.distanceTo(boot.position) < 0.0001)
          assert(boot.position.distanceTo(axle.setY(axle.y + 0.09)) < 0.0001)
        }
        rig.restore()
      }
    }
})
