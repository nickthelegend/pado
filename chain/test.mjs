import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { Keypair, SystemProgram, ComputeBudgetProgram, Transaction } from '@solana/web3.js'
import { getMint, getNonTransferable, getTokenMetadata, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token'
import { Account, preview, pnl, fee } from '../src/logic.ts'
import { bootstrap, referee, bn, rpc, send, clock } from './local.ts'

const { a, payer } = await bootstrap(1_000_000_000)
let stamp = await clock()
const now = () => stamp
const unit = 1_000_000
const amount = async (key) => Number((await rpc.getTokenAccountBalance(key)).value.amount)
const mint = await getMint(rpc, a.mint)
assert.equal(mint.decimals, 6)
assert(mint.mintAuthority.equals(a.accounts(payer.publicKey).faucet))
let seq = 0
const tx = (wallet, ...ix) =>
  send(wallet, ComputeBudgetProgram.setComputeUnitLimit({ units: 400000 + seq++ }), ...ix)
async function reject(promise, re) {
  await assert.rejects(promise, (e) => {
    assert.match([e.message, ...(e.logs ?? [])].join(' '), re)
    return true
  })
}
const status = { survived: {}, liqCrash: {}, liqPrice: {} }
const result = (name, exit = 101, nonce = 1) => ({
  nonce: bn(nonce),
  status: { [name]: status[name] },
  exit: bn(exit * unit),
  time: bn(now()),
  quotedAt: bn(now()),
  expires: bn(now() + 40),
  bonus: bn(0),
  funding: bn(0),
  score: bn(12345),
  shard: true,
  proof: Array(16).fill(2),
})
async function rider(kind, side) {
  const wallet = Keypair.generate(),
    owner = wallet.publicKey,
    keys = a.accounts(owner)
  await tx(
    payer,
    SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: owner, lamports: 100000000 }),
  )
  const exec = (...ix) => tx(wallet, ...ix)
  const ix = (name, ...args) => a.ix(name, keys, ...args)
  const signed = async (name, arg, key, as = owner) => a.signed(as, await ix(name, arg), key)
  await exec(...(await a.init(owner)), await ix('faucet'))
  assert.equal(await amount(keys.wallet), 10000 * unit)
  await reject(exec(await ix('faucet')), /DailyLimit/)
  await exec(await ix('deposit', bn(5000 * unit)), await ix('withdraw', bn(1000 * unit)))
  assert.equal(await amount(keys.vault), 4000 * unit)
  assert.equal(await amount(keys.wallet), 6000 * unit)
  stamp = await clock()
  const order = {
    market: 1,
    kind: { [kind]: {} },
    side: { [side]: {} },
    leverage: kind === 'spot' ? 1 : 5,
    margin: bn(100 * unit),
    seed: bn(124),
    run: Array(16).fill(1),
    nonce: bn(1),
    entry: bn(100 * unit),
    time: bn(now()),
    quotedAt: bn(now()),
    expires: bn(now() + 35),
  }
  for (const invalid of [
    { leverage: 0 },
    { leverage: 51 },
    { market: 3 },
    { margin: bn(0) },
    ...(kind === 'spot' ? [{ leverage: 2 }, { side: { short: {} } }] : []),
  ])
    await reject(exec(...(await signed('openPosition', { ...order, ...invalid }))), /Invalid terms/)
  const open = await signed('openPosition', order)
  await exec(...open)
  return {
    wallet,
    owner,
    keys,
    exec,
    ix,
    signed,
    order,
    open,
    settle: async (...args) => exec(...(await signed('settle', result(...args)))),
  }
}
const [long, short, spot] = await Promise.all([
  rider('perp', 'long'),
  rider('perp', 'short'),
  rider('spot', 'long'),
])
console.log('PASS mint, daily limit, deposit, withdraw and three opens')
await reject(long.exec(await long.ix('withdraw', bn(3999 * unit))), /Locked/)
await reject(long.settle('survived'), /Hold/)
await reject(long.exec(...long.open), /Nonce/)
const loss = result('liqCrash')
await reject(long.exec(await long.ix('settle', loss)), /Signature/)
await reject(long.exec(...(await long.signed('settle', loss, Keypair.generate()))), /Signature/)
await reject(long.exec(...(await long.signed('settle', loss, undefined, short.owner))), /Signature/)
await reject(long.exec(...(await long.signed('settle', { ...loss, expires: bn(now() - 10) }))), /Expired/)
await reject(long.exec(...(await long.signed('settle', { ...loss, quotedAt: bn(now() - 90) }))), /Expired/)
await reject(long.exec(...(await long.signed('settle', { ...loss, nonce: bn(2) }))), /Nonce/)
const [ed] = await long.signed('settle', loss)
await reject(long.exec(ed, await long.ix('settle', { ...loss, bonus: bn(1) })), /Signature/)
await reject(short.exec(await long.ix('withdraw', bn(1))), /signature|signer/i)
await reject(
  short.exec(await a.ix('withdraw', { ...short.keys, player: long.keys.player }, bn(1))),
  /ConstraintSeeds|ConstraintHasOne/,
)
await reject(
  long.exec(await a.ix('rotateReferee', { admin: long.owner, config: a.config }, short.owner)),
  /ConstraintHasOne/,
)
for (const key of [short.owner, referee().publicKey]) {
  await tx(payer, await a.ix('rotateReferee', { admin: payer.publicKey, config: a.config }, key))
  if (key.equals(short.owner)) await reject(long.settle('liqCrash'), /Signature/)
}
console.log('PASS locked margin, hold, replay, wrong signer/player, expiry, tamper and admin rotation')

// Random prices in six-decimal ticks and margins in micro-pUSD. Compare the
// deployed quote against the real v3 position and fee functions, not a JS port.
let state = 20261219
function random(max) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0
  return Math.floor((state / 2 ** 32) * max)
}
const cases = Array.from({ length: 200 }, (_, i) => {
  const base = [long, short, spot][i % 3].order
  const entry = 1 + random(100_000 * unit),
    exit = Math.max(1, Math.round(entry * (0.5 + random(10000) / 10000)))
  const order = {
    ...base,
    leverage: base.kind.spot ? 1 : 1 + random(50),
    margin: bn(unit + random(9000 * unit)),
    entry: bn(entry),
  }
  const { p } = preview(
    {
      product: base.kind.spot ? 'Spot' : 'Isolated',
      side: base.side.short ? 'Short' : 'Long',
      leverage: order.leverage,
      stake: order.margin.toNumber() / unit,
    },
    entry / unit,
    10000,
  )
  return {
    order,
    exit,
    expected: (pnl(p, exit / unit) - p.fee - fee(p.product, (p.qty * exit) / unit)) * unit,
  }
})
let maxError = 0
const { blockhash } = await rpc.getLatestBlockhash()
for (let n = 0; n < cases.length; n += 8)
  await Promise.all(
    cases.slice(n, n + 8).map(async ({ order, exit, expected }) => {
      const ix = await a.ix('quote', {}, order, bn(exit))
      const t = new Transaction({ feePayer: payer.publicKey, recentBlockhash: blockhash }).add(ix)
      const { value } = await rpc.simulateTransaction(t)
      assert.equal(value.err, null)
      const line = value.logs.find((x) => x.startsWith('Program return: '))
      const actual = Number(Buffer.from(line.split(' ').at(-1), 'base64').readBigInt64LE())
      maxError = Math.max(maxError, Math.abs(actual - expected))
      assert(Math.abs(actual - expected) < 3)
    }),
  )
console.log('PASS 200 on-chain PnL comparisons · worst absolute error', maxError, 'micro-pUSD')
const until =
  Math.max(
    ...(await Promise.all([long, short, spot].map((x) => a.player(x.owner)))).map((p) => p.openTs.toNumber()),
  ) + 61
while ((stamp = await clock()) < until) await delay(600)
await reject(long.settle('survived', 9999), /PoolInsolvent/)
assert.equal((await a.player(long.owner)).margin.toNumber(), 100 * unit)
for (const [r, exit] of [
  [long, 101],
  [short, 98],
  [spot, 102],
]) {
  await r.settle('survived', exit)
  const account = new Account()
  account.balance = 4000
  const side = r.order.side.long ? 'Long' : 'Short'
  account.open(side, 100, 0, 0, {
    side,
    product: r === spot ? 'Spot' : 'Isolated',
    stake: 100,
    leverage: r.order.leverage,
  })
  account.close(exit, 61, 61000)
  assert.equal(await amount(r.keys.vault), Math.round(account.balance * unit))
  assert.equal((await a.player(r.owner)).survived.toNumber(), 1)
  await reject(r.settle('survived', exit), /Nonce/)
}
console.log('PASS atomic pool insolvency, long, short, spot settlement')
for (const [r, why] of [
  [long, 'liqCrash'],
  [short, 'liqPrice'],
]) {
  await r.exec(
    ...(await r.signed('openPosition', {
      ...r.order,
      nonce: bn(2),
      time: bn(now()),
      quotedAt: bn(now()),
      expires: bn(now() + 30),
    })),
  )
  const before = (await getMint(rpc, a.mint, 'confirmed')).supply
  await r.settle(why, why === 'liqCrash' ? 100 : 130, 2)
  assert.equal(before - (await getMint(rpc, a.mint, 'confirmed')).supply, 100000000n)
}
const trophy = a.trophy(long.owner, 0, 123)
const award = {
  nonce: bn(1),
  expires: bn(now() + 30),
  category: 0,
  event: bn(123),
  name: 'Daily Candle Top 10',
  uri: 'http://localhost:5180/?challenge=sample',
}
const claim = a.signed(long.owner, await a.ix('claimTrophy', trophy, award))
await long.exec(...claim)
const medal = await getMint(rpc, trophy.trophy, 'confirmed', TOKEN_2022_PROGRAM_ID)
assert(getNonTransferable(medal))
assert.equal(medal.supply, 1n)
assert.equal(medal.mintAuthority, null)
assert.equal(await amount(trophy.recipient), 1)
assert.equal(
  (await getTokenMetadata(rpc, trophy.trophy, 'confirmed', TOKEN_2022_PROGRAM_ID)).name,
  award.name,
)
await reject(long.exec(...claim), /already in use|already been processed|custom program error/)
console.log(
  'PASS crash and price burns, non-transferable Token-2022 trophy, metadata and duplicate claim rejection',
)
