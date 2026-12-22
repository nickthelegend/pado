import {
  a,
  id,
  program,
  base,
  payer,
  admin,
  er,
  wait,
  send,
  ix,
  extra,
  meta,
  ring,
  keeper,
  common,
  market,
  day,
  bn,
  pda,
  num,
  delegate,
  budget,
  signer,
  Keypair,
  SystemProgram,
  get,
  sleep,
  mirror,
  cross,
  startHeat,
  stamp,
  assert,
} from './common.mjs'
export async function prep(n = 4, ephemeral = false, lamports = 200000000) {
  const riders = ephemeral
    ? Array.from({ length: n }, () => Keypair.generate())
    : Array.from('ABCD'.slice(0, n), (letter) => signer('keys/fork/' + letter + '.json'))
  await send(
    base,
    'fund',
    riders.map(({ publicKey }) =>
      SystemProgram.transfer({ fromPubkey: admin, toPubkey: publicKey, lamports }),
    ),
  )
  for (const player of riders) {
    const owner = player.publicKey,
      k = a.accounts(owner)
    if (!(await base.getAccountInfo(k.player)))
      await send(
        base,
        'deposit',
        [...(await a.init(owner)), ix('faucet', k), ix('deposit', k, bn(1e9))],
        [player],
      )
  }
  return riders
}
export async function lobby(n = 4, daily = false) {
  const riders = await prep(n)
  const host = daily ? riders[0].publicKey : admin,
    sponsor = daily ? riders[0] : payer
  const nonce = daily ? day : Date.now(),
    heat = pda('heat', host, num(nonce)),
    medal = pda('medal', heat)
  const open = (capacity) => ix('openHeat', { host, heat, medal }, bn(nonce), market, 0, capacity)
  if (daily) await assert.rejects(send(base, 'invalid daily capacity', open(2), [sponsor]), /Invalid|0x/)
  await send(base, 'openHeat', open(n), [sponsor])
  if (daily) {
    await assert.rejects(
      send(base, 'duplicate daily', [budget(500000), open(1)], [sponsor]),
      /already in use|0x/,
    )
    const h = await get(base, 'heat', heat)
    assert(h.host.equals(host) && Number(h.nonce) === day && h.capacity === 1)
    console.log('PASS canonical Daily Drop rejects extra seats and repeated UTC-day starts')
  }
  const seats = []
  for (const player of riders) {
    const owner = player.publicKey,
      key = Keypair.generate(),
      ride = pda('ride', heat, owner),
      position = pda('position', ride)
    const k = {
      ...a.accounts(owner),
      ride,
      heat,
      position,
      medal,
      session: key.publicKey,
      recipient: pda('winner', heat, owner),
    }
    if(daily){
      await assert.rejects(send(base,'fresh ranked join',[budget(700000),ix('joinHeat',k,bn(40000000),10)],[player,key]),/RankedAge|0x/)
      console.log('PASS today’s faucet cannot enter ranked Drop')
      return lobby(n,false)
    }
    await send(
      base,
      'joinHeat',
      [
        budget(700000),
        ix('joinHeat', k, bn(40000000), seats.length === 2 ? 50 : 10),
        delegate(position, owner),
        delegate(ride, owner),
      ],
      [player, key],
    )
    seats.push({ k, key })
  }
  await send(base, 'delegate heat', [budget(400000), delegate(heat)])
  for (const { k } of seats) {
    await wait('ride', () => get(er, 'ride', k.ride))
    await send(
      er,
      'schedule risk',
      extra(ix('scheduleTask', {}, true, bn(400)), [
        meta(k.ride),
        meta(k.position),
        meta(ring, false),
        meta(heat,false), meta(common.oracle, false), meta(common.baseOracle,false),
      ]),
    )
  }
  await wait('heat', () => get(er, 'heat', heat))
  return { heat, seats }
}
export async function stream(signal,paired=false) {
  const buffer=paired?[]:undefined
  while(!signal.aborted){
    try {
      await mirror(buffer)
    } catch (e) {
      console.log('TEE unavailable', e.message.slice(0, 140))
    }
    await sleep(210)
  }
}
export async function smoke() {
  const { heat, seats } = await lobby(1)
  const signal = new AbortController()
  const task = stream(signal.signal)
  try {
    await startHeat(heat)
    const h = await get(er, 'heat', heat)
    console.log('start', String(heat), Number(h.start))
    await wait('starting', async () => (await stamp(er)) >= Number(h.start))
    const { k, key } = seats[0]
    for (const offset of [0, 5]) {
      const control = {
        words: Array(5).fill(1000),
        offset,
        stake: bn(10000000),
        order: offset ? 4 : 1,
        direction: 0,
        gateSlot: bn(0),
      }
      const receipt = await send(er, 'rideChunk', ix('rideChunk', k, control), [key])
      console.log(receipt)
    }
    console.log('ring', Number((await get(er, 'candleRing', ring)).count))
    console.log('cross', await cross())
    await commit(heat, seats)
    const state = await wait(
      'settled',
      async () => {
        const h = await get(base, 'heat', heat)
        if (h) console.log('state', h.state)
        return h?.state === 3 && h
      },
      30000,
      1000,
    )
    console.log('settled', state.rows[0].net.toString())
  } finally {
    signal.abort()
    await task
  }
}
export async function commit(heat, seats) {
  for (const [i, { k }] of seats.entries()) {
    await send(er, 'returnPair', [
      budget(450000),
      extra(ix('returnPair', { heat }, i), [meta(k.ride), meta(k.position)]),
    ])
    await wait(
      'return pair ' + i,
      async () => (await get(base, 'ride', k.ride)) && (await get(base, 'position', k.position)),
    )
  }
  await send(er, 'returnHeat', [budget(1200000), ix('returnHeat', { heat })])
}
