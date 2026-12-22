import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'

test('compressed GLBs retain the skeleton, weighted vertices, eight moving takes and bike linkage', async () => {
  await MeshoptDecoder.ready
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
  for (const name of ['Avalanche', 'Trail', 'Moto']) {
    const root = (await io.read('public/models/' + name + '.glb')).getRoot()
    const nodes = new Map(root.listNodes().map((n) => [n.getName(), n]))
    const mesh = nodes.get('Rider')!
    assert.ok(mesh.getSkin()!.listJoints().length >= 10)
    const primitive = mesh.getMesh()!.listPrimitives()[0]
    for (const attr of ['WEIGHTS_0', 'JOINTS_0', 'TEXCOORD_0']) assert.ok(primitive.getAttribute(attr))
    for (const clip of ['Stance', 'CarveL', 'CarveR', 'Balance', 'Pump', 'Grab', 'Land', 'Tumble']) {
      const action = root.listAnimations().find((a) => a.getName() === clip)!
      assert.ok(
        action.listChannels().some((c) => {
          const sampler = c.getSampler()!
          const values = sampler.getOutput()!
          const width = values.getElementSize(),
            data = values.getArray()!
          return values.getCount() > 1 && data.some((v, i) => Math.abs(v - data[i % width]) > 1e-4)
        }),
        name + ' / ' + clip,
      )
    }
    if (name !== 'Avalanche')
      for (const part of ['Front', 'Rear', 'Fork', 'Swing', 'Shock', 'Cockpit']) assert.ok(nodes.has(part))
  }
})
test('packed terrain maps preserve a fourth channel and match the ridge sampler dimensions', () => {
  const maps = 'public/maps/'
  for (const key of ['granite', 'soil', 'snow', 'sandstone'])
    for (const suffix of ['', '-nr']) {
      const png = readFileSync(maps + key + suffix + '.png')
      assert.equal(png.readUInt32BE(16), 1024)
      assert.equal(png.readUInt32BE(20), 1024)
      assert.equal(png[25], 6) // truecolor + alpha
    }
  assert.equal(statSync(maps + 'ridge.bin').size, 1025 * 193 * 2)
})
