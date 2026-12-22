import {
  base,
  day, startHeat,
  er,
  ring,
  send,
  get,
  wait,
  ix,
  extra,
  meta,
  bn,
  settings,
  assert,
  sleep,
  budget,
  stamp,
  cross,
  pda,
  common,
  Keypair,
  a,
  record,
} from './common.mjs'
import { lobby, stream, commit } from './heat.mjs'
import { transaction } from './evidence.mjs'
export async function invariants() {
  const { heat, seats } = await lobby(1,true),
    { k, key } = seats[0]
  const signal = new AbortController(),
    task = stream(signal.signal)
  const balance = async (key) => BigInt((await base.getTokenAccountBalance(key)).value.amount)
  const snapshot = async () =>
    Promise.all([
      balance(k.vault),
      balance(a.house),
      balance(k.recipient),
      base.getAccountInfo(common.season).then((x) => x?.data.toString('base64')),
    ])
  try {
    const before = await snapshot()
    await startHeat(heat)
    const h = await get(er, 'heat', heat)
    await wait('start', async () => (await stamp(er)) >= Number(h.start))
    const attempt = (offset, order, stake = 10, session = key) =>
      send(
        er,
        'session ' + order,
        ix(
          'rideChunk',
          { ...k, session: session.publicKey },
          { offset, words: [3048, 3048], order, stake: bn(stake * 1e6), gateSlot: bn(0), direction: 0 },
        ),
        [session],
      )
    await assert.rejects(attempt(0, 1, 10, Keypair.generate()), /WrongRun|0x/)
    await assert.rejects(attempt(0, 1, 41), /Limit|0x/)
    await attempt(0, 1)
    await assert.rejects(attempt(0, 1, 11), /Nonce|0x/)
    await assert.rejects(attempt(2, 5), /Hold|0x/)
    await assert.rejects(send(er, 'premature return', ix('returnHeat', { heat })), /Locked|0x/)
    assert.deepEqual(await snapshot(), before)
    await attempt(2, 4)
    await send(base, 'pause', ix('configure', {}, true, { ...settings(7), maxAge: 60, maintenanceBps: 199 }))
    await commit(heat, seats)
    const v = await wait('return after pause', async () => get(base, 'heat', heat))
    assert.equal(v.state, 2)
    const settle = () =>
      send(base, 'permissionless retry', [
        budget(600000),
        extra(
          ix('settleHeat', {
            heat,
            oracle: pda('fork-pyth', [1]),
            medal: pda('medal', heat),
            recipient: k.recipient,
          }),
          [meta(k.ride, false), meta(k.position, false), meta(k.player), meta(k.vault)],
        ),
      ])
    await wait(
      'failed action',
      async () => {
        const sigs = await base.getSignaturesForAddress(heat, { limit: 12 })
        for (const s of sigs.filter((s) => s.err)) {
          const t = await transaction(base, s.signature)
          if (t?.version === 1) {
            record({
              chain: 'base',
              sig: s.signature,
              name: 'failed action',
              slot: s.slot,
              cu: t.meta.computeUnitsConsumed,
              err: s.err,
            })
            return true
          }
        }
      },
      15000,
      500,
    )
    assert.deepEqual(await snapshot(), before)
    // The initial Magic Action failed because the season had not opened.
    // Create it and retry with the original exit observation.
    await send(base,'initSeason',ix('initSeason',{},bn(day)))
    await settle()
    const after = await snapshot()
    assert.equal(after[0] + after[1], before[0] + before[1])
    // Four ticks cannot earn a trophy. The full browser race below must
    // award exactly one to its >=400 winner, verified against all four ATAs.
    assert.equal(after[2], 0n)
    assert.equal((await get(base,'heat',heat)).rows[0].score, 1)
    assert.notEqual(after[3], before[3])
    assert.equal((await get(base, 'heat', heat)).state, 3)
    await assert.rejects(settle(), /Nonce|0x/)
    assert.deepEqual(await snapshot(), after)
    await send(
      base,
      'resume',
      ix('configure', {}, false, { ...settings(7), maxAge: 60, maintenanceBps: 199 }),
    )
    console.log(
      'PASS limits, replay, flip lock, unreturned pair, pause, failed action, atomic retry, payout and no trophy below 400',
    )
  } finally {
    signal.abort()
    await task
  }
}
