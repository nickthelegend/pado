import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  ComputeBudgetProgram,
  sendAndConfirmTransaction,
} from '@solana/web3.js'
import { getMint, getNonTransferable, getTokenMetadata, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token'
import bs58 from 'bs58'
import { bootstrap, clock, bn, rpc, settings } from './local.ts'
import { feeds, decodeFeed } from './feeds.ts'
import { local } from './cluster.ts'

assert(local && rpc.rpcEndpoint === 'http://127.0.0.1:37699')

const { a, payer } = await bootstrap()
const U = 1e6
const lo = new PublicKey('11111111111111111111111111111112'),
  hi = new PublicKey('11111111111111111111111111111113')
for (const f of feeds)
  console.log('Clone', f.coin, f.address.toBase58(), decodeFeed(await rpc.getAccountInfo(f.address), f.id))
let seq = 0
async function tx(signers, ...ix) {
  const t = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400000 + seq++ }), ...ix)
  return sendAndConfirmTransaction(rpc, t, Array.isArray(signers) ? signers : [signers], {
    commitment: 'confirmed',
    preflightCommitment: 'confirmed',
  })
}
const amount = async (addr) => Number((await rpc.getTokenAccountBalance(addr)).value.amount)
const reject = (promise, reason) =>
  assert.rejects(promise, (e) => {
    assert.match([e.message, ...(e.logs ?? [])].join(' '), reason)
    return true
  })
const config = async (extra = {}, pause = false) =>
  tx(
    payer,
    await a.ix('configure', { admin: payer.publicKey, config: a.config }, pause, {
      ...settings(),
      maxAge: 0x7fffffff,
      ...extra,
    }),
  )
async function player() {
  const wallet = Keypair.generate(),
    owner = wallet.publicKey,
    k = a.accounts(owner)
  await tx(
    payer,
    SystemProgram.transfer({
      fromPubkey: payer.publicKey,
      toPubkey: owner,
      lamports: 200000000,
    }),
  )
  await tx(wallet, ...(await a.init(owner)), await a.ix('faucet', k), await a.ix('deposit', k, bn(900 * U)))
  assert.equal(await amount(k.wallet), 100 * U)
  await reject(tx(wallet, await a.ix('faucet', k)), /DailyLimit/)
  return wallet
}
async function register(wallet, ttl = 800, spot = false, cap = 400, lev = 50) {
  const owner = wallet.publicKey,
    key = Keypair.generate(),
    run = [...randomBytes(16)],
    p = await a.player(owner)
  const k = a.session(owner, run, key.publicKey),
    nonce = p.sessionNonce.addn(1)
  const terms = {
    run,
    seed: bn(7799),
    market: 1,
    kind: spot ? { spot: {} } : { perp: {} },
    maxStake: bn(cap * U),
    maxLeverage: lev,
    expires: bn((await clock()) + ttl),
    nonce,
  }
  await tx([wallet, key], await a.ix('registerSession', k, terms))
  assert.equal(await rpc.getBalance(key.publicKey), 10000000)
  const read = () => a.fetchState('session', k.session)
  const gate = async (method, oracle, ...args) => tx(key, await a.ix(method, { ...k, oracle }, run, ...args))
  return {
    wallet,
    owner,
    k,
    key,
    run,
    nonce,
    read,
    gate,
    open: (side, oracle = k.oracle, l = 10) => gate('openPosition', oracle, { [side]: {} }, l, bn(100 * U)),
    end: async () => {
      await tx(key, await a.ix('closeSession', k))
      assert.equal(await rpc.getBalance(key.publicKey), 0)
      assert.equal(await read(), null)
    },
  }
}
const day = Math.floor((await clock()) / 86400),
  ranked = a.season(day), season = a.season(day + 1_000_000_000)
await tx(payer, await a.ix('initSeason', {payer:payer.publicKey,season,systemProgram:SystemProgram.programId},bn(day+1_000_000_000)))
async function score(s, sig, n) {
  const proof = {
    run: s.run,
    nonce: s.nonce,
    day: bn(day),
    score: n,
    signature: [...bs58.decode(sig)],
    expires: bn((await clock()) + 35),
  }
  const ix = await a.ix('submitScore', { ...s.k, season }, proof)
  const rank = await a.ix('submitScore', { ...s.k, season: ranked }, proof)
  const before = (await rpc.getAccountInfo(ranked)).data
  await reject(tx(s.key, rank), /Invalid/)
  await reject(tx(s.key, ...a.signed(s.owner, rank)), /Invalid/)
  await reject(tx(s.key, ix), /Signature/)
  for (const score of [-123, 1001]) await reject(tx(s.key, ...a.signed(s.owner, await a.ix('submitScore', { ...s.k, season }, { ...proof, score }))), /Invalid/)
  await reject(
    tx(s.key, ...a.signed(s.owner, await a.ix('submitScore', { ...s.k, season }, { ...proof, score: 1301 }))),
    /Invalid/,
  )
  await tx(s.key, ...a.signed(s.owner, ix))
  await reject(tx(s.key, ...a.signed(s.owner, ix)), /WrongRun/)
  await reject(tx(s.key, ...a.signed(s.owner, rank)), /WrongRun/)
  assert.deepEqual((await rpc.getAccountInfo(ranked)).data,before)
}
const wallets = await Promise.all(Array.from({ length: 5 }, player))
const w = wallets[0]
await reject(register(w, 901), /SessionExpired/)
const s = await register(w, 600, false, 350, 10)
await reject(
  tx(
    s.key,
    SystemProgram.transfer({
      fromPubkey: s.key.publicKey,
      toPubkey: wallets[1].publicKey,
      lamports: 100000,
    }),
  ),
  /data|invalid argument/i,
)
await reject(tx(s.key, await a.ix('closeSession', { ...s.k, owner: wallets[1].publicKey })), /Constraint/)
await reject(s.open('long', s.k.oracle, 11), /Limit/)
await reject(s.gate('openPosition', s.k.oracle, { long: {} }, 5, bn(351 * U)), /Limit/)
await reject(s.open('long', feeds[0].address), /WrongFeed/)
await reject(
  tx(s.key, await a.ix('openPosition', s.k, Array(16).fill(0), { long: {} }, 2, bn(U))),
  /WrongRun/,
)
await reject(
  tx(
    s.key,
    await a.ix(
      'withdraw',
      {
        ...s.k,
        owner: s.key.publicKey,
        wallet: a.accounts(wallets[1].publicKey).wallet,
      },
      bn(U),
    ),
  ),
  /Constraint|authority/i,
)
await config({ maxAge: 1 })
await reject(s.open('long', lo), /StaleOracle/)
await config({ confidenceBps: 0 })
await reject(s.open('long'), /LowConfidence/)
await config({}, true)
await reject(s.open('long'), /Paused/)
await config()
await s.open('long', lo)
assert.equal(await amount(s.k.escrow), 100 * U)
await reject(s.gate('closePosition', lo, 2), /Nonce/)
await reject(s.gate('liquidate', lo), /Healthy/)
await reject(tx(s.key, await a.ix('closeSession', s.k)), /Locked/)
await reject(s.gate('addToPosition', hi, 1, bn(251 * U)), /Limit/)
await s.gate('addToPosition', hi, 1, bn(100 * U))
let state = await s.read()
assert(Math.abs(state.entry.toNumber() - 2e6 / (1 / 60.417215 + 1 / 60.4441)) < 1)
await s.gate('addToPosition', hi, 2, bn(50 * U))
await s.gate('addToPosition', hi, 3, bn(50 * U))
await reject(s.gate('addToPosition', hi, 4, bn(U)), /Limit/)
await s.gate('protect', s.k.oracle, 4, 0)
assert((await s.read()).protected)
await config({}, true)
const sig = await s.gate('closePosition', hi, 5)
assert.equal((await s.read()).hold, false)
await config()
await score(s, sig, 400)
await s.end()
const flip = await register(w)
await reject(flip.open('short'), /Hold/)
await flip.end()
console.log(
  'PASS faucet, session funding/refund, limits, destination, run, stale/confidence/feed, pause, weighted adds, protect, early exit, flip',
)
await config({ feeBps: 0 })
for (const [i, side, open, exit, positive] of [
  [1, 'long', lo, hi, true],
  [2, 'short', hi, lo, true],
  [3, 'long', hi, lo, false],
  [4, 'short', lo, hi, false],
]) {
  const r = await register(wallets[i])
  const before = await amount(r.k.vault),
    house = await amount(r.k.house)
  await r.open(side, open)
  const sig = await r.gate('closePosition', exit, 1)
  const state = await r.read(),
    net = state.net.toNumber()
  assert(positive ? net > 0 : net < 0)
  assert.equal(await amount(r.k.vault), before + net)
  assert.equal(await amount(r.k.house), house - net)
  await score(r, sig, [0, 500, 0, 900, 300][i])
  await r.end()
  console.log('PASS', side, net / U, 'pUSD', sig)
}
assert.deepEqual(
  (await a.fetchState('season', season)).top.map((x) => x.score),
  [900, 500, 400, 300, 0],
)
console.log('PASS signed scores, bounds, replay, descending season')
await config({ maintenanceBps: 199 })
const liq = await register(wallets[1])
await liq.open('long', hi, 50)
await tx(payer, await a.ix('liquidate', { ...liq.k, oracle: lo, signer: payer.publicKey }, liq.run))
assert.equal((await liq.read()).status, 2)
assert.equal(await amount(liq.k.escrow), 0)
await liq.end()
await config()
const spot = await register(w, 600, true)
await reject(spot.open('short', hi, 1), /Limit/)
await spot.open('long', hi, 1)
assert((await spot.read()).liquidation.isZero())
await reject(spot.gate('liquidate', lo), /Healthy/)
await spot.gate('closePosition', lo, 1)
await spot.end()
const crash = await register(w)
await crash.open('long')
const proof = {
  nonce: crash.nonce,
  tapeHash: [...randomBytes(32)],
  tick: 73,
  expires: bn((await clock()) + 35),
}
const ci = await a.ix('liquidateByCrash', crash.k, crash.run, proof)
await reject(tx(crash.key, ...a.signed(w.publicKey, ci, Keypair.generate())), /Signature/)
await reject(
  tx(
    crash.key,
    a.signed(w.publicKey, ci)[0],
    await a.ix('liquidateByCrash', crash.k, crash.run, { ...proof, tick: 74 }),
  ),
  /Signature/,
)
await tx(crash.key, ...a.signed(w.publicKey, ci))
assert.equal((await crash.read()).net.toNumber(), -100 * U)
await crash.end()
await config({ fundingBps: 100 })
const held = await register(w)
await held.open('long', lo)
const opened = (await held.read()).opened.toNumber()
const exp = await register(wallets[1], 4)
const expiration = (await exp.read()).terms.expires.toNumber()
while ((await clock()) < expiration) await sleep(400)
await reject(exp.open('long'), /SessionExpired/)
await tx(payer, await a.ix('closeSession', { ...exp.k, signer: payer.publicKey }))
assert.equal(await rpc.getBalance(exp.key.publicKey), 0)
assert.equal(await exp.read(), null)
console.log('PASS keeper reclaimed expired fee account without ephemeral key')
console.log('PASS permissionless price liquidation, spot, crash proof, expired session')
const trophy = a.trophy(w.publicKey, 0, day)
const name = 'Avalanche · ' + new Date(day * 86400000).toISOString().slice(0, 10) + ' · 400 pts'
const award = {
  category: 0,
  event: bn(day),
  nonce: bn(1),
  expires: bn((await clock()) + 30),
  name,
  uri: 'urn:pado:run:' + Buffer.from(s.run).toString('hex'),
}
const claim = await a.ix('claimTrophy', trophy, award)
await reject(tx(w,...a.signed(w.publicKey,claim)),/Invalid/)
claim.keys.push({pubkey:season,isSigner:false,isWritable:false})
await tx(w, ...a.signed(w.publicKey,claim))
const mint = await getMint(rpc, trophy.trophy, 'confirmed', TOKEN_2022_PROGRAM_ID)
assert(getNonTransferable(mint) && mint.supply === 1n && !mint.mintAuthority)
assert.equal((await getTokenMetadata(rpc, trophy.trophy, 'confirmed', TOKEN_2022_PROGRAM_ID)).name, name)
console.log('PASS Token-2022 non-transferable metadata', name)

while ((await clock()) < opened + 60) await sleep(500)
await held.gate('closePosition', lo, 1)
const settled = await held.read()
assert(settled.hold && settled.funding.toNumber() > 0)
assert.equal(settled.net.toNumber(), -settled.funding.toNumber() - settled.fees.toNumber())
await held.end()
const opposite = await register(w)
await opposite.open('short', hi)
await opposite.gate('closePosition', hi, 1)
await opposite.end()
console.log('PASS validator Clock hold, funding and flip after 60 seconds')
