import { base, get, PublicKey, pda, assert, writeFileSync } from './common.mjs'
import { difficulty } from '../../src/run-score.ts'
import { rideSeed, replayHeat } from '../../src/heat-motion.ts'
import { readFileSync } from 'node:fs'
export async function tapes(destination) {
  const proof = JSON.parse(readFileSync(destination + '/summary.json'))
  const heat = new PublicKey(proof.heat),
    h = await get(base, 'heat', heat)
  const recordings = []
  for (const { owner } of h.rows.slice(0, h.count)) {
    const ride = pda('ride', heat, owner),
      r = await get(base, 'ride', ride),
      p = await get(base, 'position', pda('position', ride))
    const words = r.tape.slice(0, r.motion[7]),
      level = difficulty(p.leverage)
    const { pose } = replayHeat(r,p,h)
    assert.deepEqual(pose, r.motion)
    assert.equal(r.status === 3, !!pose[8])
    assert.equal(r.verifiedBy, 1)
    recordings.push({
      owner: String(owner),
      ride: String(ride),
      world: h.world,
      level,
      seed: rideSeed(h.seed,r.owner),
      words,
      terrain: [...r.pad],
      pose,
      status: r.status,
      oracle: String(new PublicKey(r.oracle)),
      slot: String(r.slot),
      price: String(r.price),
      age: Number(r.age),
      lastGate: String(r.lastGate),
      side: p.side,
      used: String(p.used),
    })
  }
  writeFileSync(destination + '/tapes.json', JSON.stringify(recordings) + '\n')
  console.log('PASS replayed returned tapes against all four on-chain motion states')
}
