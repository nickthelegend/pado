import test from 'node:test'
import assert from 'node:assert/strict'
import { items, catalog, riders, slots, offer, rotation, windowUTC, type Stock } from '../src/catalog.ts'
import { validate } from '../chain/store.ts'
import { cost } from '../chain/wardrobe.ts'
import { throttle } from '../server/shop.ts'
const s = { price: 60, sold: { a3: 0 } } as unknown as Stock
const order = { id: 'a3', amount: 14990000, currency: 'USDC' as const, serial: 1 }
const now = windowUTC[0] + 500,
  empty = { xp: 0, trophies: 0, owned: [] }
test('S01 has six slots per rider, ten riding tiers, one free rare and six rotating offers', () => {
  assert.equal(new Set(catalog.map((i) => i.id)).size, 43)
  for (const mode of riders)
    assert.deepEqual(
      slots.map((slot) => items.filter((i) => i.rider === mode && i.slot === slot).length),
      [4, 2, 3, 2, 2, 1],
    )
  assert.deepEqual(
    items
      .filter((i) => i.tier)
      .map((i) => i.tier)
      .sort((a, b) => a - b),
    Array.from({ length: 10 }, (_, i) => i + 1),
  )
  assert.equal(items.filter((i) => i.bound && i.rarity === 'Rare').length, 1)
  assert.equal(offer('starter').cents, 958)
  assert.equal(new Set(rotation(20806)).size, 6)
  assert.notDeepEqual(rotation(20806), rotation(20807))
})
test('reject wrong amount, missing edition, sold out, closed season and unearned rewards', () => {
  validate(order, s, empty, now)
  assert.throws(() => validate({ ...order, amount: 1 }, s, empty, now), /Price/)
  assert.throws(() => validate({ ...order, serial: 2 }, s, empty, now), /Edition/)
  assert.throws(() => validate(order, { ...s, sold: { a3: 100 } }, empty, now), /Sold out/)
  assert.throws(() => validate(order, s, empty, windowUTC[1]), /closed/)
  assert.throws(() => validate({ ...order, id: 'a0', amount: 0 }, s, empty, now), /XP/)
  assert.throws(() => validate({ ...order, id: 'a12', amount: 0 }, s, { ...empty, xp: 1000 }, now), /Pass/)
  assert.throws(() => cost(299, 'SOL'), /price/)
  assert.equal(cost(299, 'SOL', 60), 49833334)
})
test('wallet throttle recovers after a minute', () => {
  const check = throttle(2)
  check('r', 1)
  check('r', 2)
  check('s', 2)
  assert.throws(() => check('r', 3), /Too many/)
  check('r', 60001)
})

test('all season purchases fit a Solana packet with both signatures, including USDC editions', async () => {
  const { purchase } = await import('../chain/wardrobe.ts')
  const { PublicKey, Keypair, PACKET_DATA_SIZE } = await import('@solana/web3.js')
  const { readFileSync } = await import('node:fs')
  const cfg = JSON.parse(readFileSync('deployments/store-devnet.json', 'utf8'))
  const user = Keypair.generate().publicKey
  for (const id of [...catalog.map((i) => i.id), 'starter']) {
    for (const currency of ['SOL', 'USDC'] as const) {
      const { cents, goods } = offer(id)
      const tx = await purchase(
        user,
        cfg,
        {
          id,
          amount: cost(cents, currency, 60),
          currency,
          serial: goods[0].rarity === 'Legendary' ? 100 : undefined,
        },
        async () => 1,
      )
      tx.recentBlockhash = PublicKey.default.toBase58()
      assert.equal(tx.compileMessage().header.numRequiredSignatures, 2)
      assert(tx.serialize({ requireAllSignatures: false }).length <= PACKET_DATA_SIZE, id + ' ' + currency)
    }
  }
})

test('all 12 Blender suits retain skinning and two animated celebrations, with distinct premium geometry', async () => {
  const { NodeIO } = await import('@gltf-transform/core')
  const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions')
  const { MeshoptDecoder } = await import('meshoptimizer')
  await MeshoptDecoder.ready
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
  for (const mode of riders) {
    const prefix = 'public/models/' + mode + '-'
    const counts = []
    for (let version = 0; version < 4; version++) {
      const doc = (await io.read(prefix + 's' + version + '.glb')).getRoot()
      const body = doc.listNodes().find((n) => n.getName() === 'Rider')!
      assert(body.getSkin()!.listJoints().length >= 10)
      counts.push(body.getMesh()!.listPrimitives()[0].getAttribute('POSITION')!.getCount())
      for (const action of ['Salute', 'Invert']) {
        const clip = doc.listAnimations().find((a) => a.getName() === action)!
        assert(
          clip.listChannels().some((channel) => {
            const value = channel.getSampler()!.getOutput()!,
              data = value.getArray()!,
              size = value.getElementSize()
            return data.some((v, j) => Math.abs(v - data[j % size]) > 1e-4)
          }),
        )
      }
    }
    assert(counts[3] > Math.max(...counts.slice(0, 3)))
    const gear = (await io.read(prefix + 'gear.glb'))
      .getRoot()
      .listNodes()
      .map((n) => n.getName())
    for (const part of ['Brow0', 'Rim0', 'Lens0', 'Brow1', 'Rim1', 'Lens1', 'Livery0', 'Livery1', 'Livery2'])
      assert(gear.includes(part))
  }
})
