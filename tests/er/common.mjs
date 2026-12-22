import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import anchor from '@coral-xyz/anchor'
import {
  Connection,
  PublicKey,
  Transaction,
  Keypair,
  SystemProgram,
  ComputeBudgetProgram,
  SYSVAR_SLOT_HASHES_PUBKEY,
  SYSVAR_CLOCK_PUBKEY,
} from '@solana/web3.js'
import * as mb from '@magicblock-labs/ephemeral-rollups-sdk'
import { readFileSync, appendFileSync, writeFileSync } from 'node:fs'
import { TOKEN_PROGRAM_ID } from '@solana/spl-token'
import { feeds, decodeFeed } from '../../chain/feeds.ts'
import { rpc as base, signer, checkCluster, referee } from '../../chain/cluster.ts'
import { arena, bn, settings, clock } from '../../chain/local.ts'
export {
  base,
  signer,
  sleep,
  assert,
  Keypair,
  PublicKey,
  SystemProgram,
  ComputeBudgetProgram,
  clock,
  bn,
  mb,
  settings,
  writeFileSync,
}
assert.equal(base.rpcEndpoint, 'http://127.0.0.1:38399')
export const genesis = await checkCluster(),
  er = new Connection('http://127.0.0.1:38297', 'confirmed')
export const dir = process.env.PADO_ER_RUN ?? readFileSync('.tmp/v10/active', 'utf8')
export const payer = signer('keys/admin.json'),
  admin = payer.publicKey,
  a = arena()
export const idl = JSON.parse(readFileSync('.tmp/v10/local.json', 'utf8')),
  program = new anchor.Program(idl, { connection: base }),
  id = program.programId
assert(id.equals(a.id))
export const pda = (s, ...parts) =>
  PublicKey.findProgramAddressSync(
    [Buffer.from(s), ...parts.map((x) => (x instanceof PublicKey ? x.toBuffer() : Buffer.from(x)))],
    id,
  )[0]
export const num = (n) => bn(n).toArrayLike(Buffer, 'le', 8),
  day = Math.floor((await clock()) / 86400),
  market = 1,
  ring = pda('ring', [market]),
  keeper = pda('keeper'),
  dropSeed = pda('drop', num(day))
export const oracles = [
  '71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr',
  'ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu',
  '5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG',
].map((s) => new PublicKey(s))
export const tee = new Connection('https://devnet-tee.magicblock.app', 'confirmed'),
  devnet = new Connection('https://api.devnet.solana.com', 'confirmed')
export const common = {
  admin,
  payer: admin,
  config: a.config,
  house: a.house,
  ring,
  keeper,
  dropSeed,
  oracle: oracles[market],
  baseOracle: pda('fork-pyth', [market]),
  season: a.season(day),
  tokenProgram: TOKEN_PROGRAM_ID,
  systemProgram: SystemProgram.programId,
  magicProgram: mb.MAGIC_PROGRAM_ID,
  magicContext: mb.MAGIC_CONTEXT_ID,
  magicFeeVault: mb.magicFeeVaultPdaFromValidator(
    new PublicKey('mAGicPQYBMvcYveUZA5F5UNNwyHvfYh5xkLS2Fr1mev'),
  ),
}
export const ix = (method, keys = {}, ...args) =>
  program.methods[method](...args)
    .accountsStrict({ ...common, ...keys })
    .instruction()
export const meta = (pubkey, isWritable = true) => ({ pubkey, isSigner: false, isWritable })
export const extra = async (instruction, keys) => {
  const i = await instruction
  i.keys.push(...keys)
  return i
}
export const get = async (conn, type, key) => {
  const row = await conn.getAccountInfo(key)
  if (!row?.owner.equals(id)) return
  return program.coder.accounts.decode(type, row.data)
}
export const wait = async (name, fn, ms = 30000, interval = 100) => {
  const until = Date.now() + ms
  do {
    const v = await fn()
    if (v) return v
    await sleep(interval)
  } while (Date.now() < until)
  throw Error('Timed out: ' + name)
}
export const stamp = async (conn) =>
  Number((await conn.getAccountInfo(SYSVAR_CLOCK_PUBKEY)).data.readBigInt64LE(32))
export function record(row) {
  appendFileSync(dir + '/receipts.jsonl', JSON.stringify(row) + '\n')
}
export async function send(conn, name, instructions, signers = [payer]) {
  assert(conn === base || conn === er)
  const tx = new Transaction().add(...(await Promise.all([instructions].flat())))
  tx.feePayer = signers[0].publicKey
  const t = performance.now()
  tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash
  tx.sign(...signers)
  let sig
  try {
    sig = await conn.sendRawTransaction(tx.serialize(), {
      preflightCommitment: 'confirmed',
      skipPreflight: false,
      maxRetries: 3,
    })
    const status = await wait(
      name,
      async () => {
        const s = (await conn.getSignatureStatuses([sig])).value[0]
        if (s?.err) throw Error(JSON.stringify(s.err))
        return ['confirmed', 'finalized'].includes(s?.confirmationStatus) && s
      },
      25000,
      conn === er ? 8 : 100,
    )
    const ms = Math.round((performance.now() - t) * 10) / 10
    const txInfo = await conn.getTransaction(sig, {
      maxSupportedTransactionVersion: 0,
      commitment: 'confirmed',
    })
    const row = {
      chain: conn === er ? 'er' : 'base',
      name,
      sig,
      slot: status.slot,
      ms,
      cu: txInfo?.meta?.computeUnitsConsumed,
      fee: txInfo?.meta?.fee,
    }
    record(row)
    if (!['mirrorTee', 'rideChunk'].includes(name)) console.log(name, sig.slice(0, 10), ms, row.cu)
    return row
  } catch (e) {
    throw Error(
      name + ' ' + (sig ?? 'preflight') + ' ' + e.message + ' ' + (e.logs ?? []).slice(-10).join('\n'),
    )
  }
}
export function delegate(target, payer = admin) {
  return ix('delegateTarget', {
    payer,
    target,
    bufferTarget: mb.delegateBufferPdaFromDelegatedAccountAndOwnerProgram(target, id),
    delegationRecordTarget: mb.delegationRecordPdaFromDelegatedAccount(target),
    delegationMetadataTarget: mb.delegationMetadataPdaFromDelegatedAccount(target),
    ownerProgram: id,
    delegationProgram: mb.DELEGATION_PROGRAM_ID,
  })
}
export const budget = (units) => ComputeBudgetProgram.setComputeUnitLimit({ units })
let lastPost=0
export async function mirror(buffer) {
  const resp = await tee.getMultipleAccountsInfo([...oracles,feeds[market].address])
  // Relay only newly published, independently verified receiver updates.
  const sample=decodeFeed(resp.at(-1),feeds[market].id)
  if (sample.published>lastPost && Math.abs(Date.now()/1000-sample.published)<58){
    await send(base,'mirrorPyth',ix('mirrorPyth',{target:common.baseOracle},market,resp.at(-1).data))
    lastPost=sample.published
    console.log('Receiver updated',lastPost,sample.micros)
  }
  // A sponsored receiver post takes several seconds to land. Preserve
  // the exact native bytes and publication order in the stress relay.
  let info = resp[market]
  if(buffer){
    const now=Date.now()
    buffer.push({info,now})
    if(now-buffer[0].now<4180)return
    info=buffer.shift().info
    while(buffer.length && now-buffer[0].now>4180)info=buffer.shift().info
  }
  assert.equal(String(info.owner), 'PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd')
  assert.equal(info.data.readInt32LE(89), 8)
  const ts = Number(info.data.readBigInt64LE(93))
  await send(er, 'mirrorTee', ix('mirrorTee', {}, info.data))
  if(buffer && Math.abs(sample.published-ts)<4) console.log('Native pairing',Math.round(Date.now()/1000)-ts,ts,Number(info.data.readBigInt64LE(73))/100,sample.micros)
  return { ts, price: Number(info.data.readBigInt64LE(73)) / 1e8 }
}
export async function cross(once=false) {
  const {info,quote}=await wait('fresh sponsored Pyth sample',async()=>{
    const info = await devnet.getAccountInfo(feeds[market].address)
    const quote = decodeFeed(info, feeds[market].id)
    const age=await stamp(base)-quote.published
    return age>=-2 && age<=(once?59:42) ? {info,quote} : once ? {info:null} : false
  },145000,3000)
  if (!info) return
  await send(base, 'mirrorPyth', ix('mirrorPyth', { target: pda('fork-pyth', [market]) }, market, info.data))
  return quote
}
export async function setup(deferSeason = false) {
  if (!(await base.getAccountInfo(a.config))) {
    const programData = PublicKey.findProgramAddressSync(
      [id.toBuffer()],
      new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'),
    )[0]
    await send(
      base,
      'initialize',
      ix(
        'initialize',
        { ...a.accounts(admin), program: id, programData },
        referee().publicKey,
        bn('1000000000000000'),
      ),
    )
    await send(base, 'configure', [
      ix('configure', {}, false, { ...settings(7), maxAge: 60, maintenanceBps: 199 }),
      ...(deferSeason ? [] : [ix('initSeason', {}, bn(day))]),
    ])
  }
  if (!(await base.getAccountInfo(dropSeed))) {
    await send(base, 'requestDrop', [
      budget(600000),
      ix(
        'requestDrop',
        {
          oracleQueue: new PublicKey('GKE6d7iv8kCBrsxr78W3xVdjGLLLJnxsGiuzrsZCGEvb'),
          programIdentity: pda('identity'),
          vrfProgram: new PublicKey('Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz'),
          slotHashes: SYSVAR_SLOT_HASHES_PUBKEY,
        },
        bn(day),
      ),
    ])
  }
  const seed = await wait('VRF callback', async () => {
    const d = await get(base, 'dropSeed', dropSeed)
    return d.slot.toNumber() > 0 && d
  })
  console.log('VRF revealed', seed.slot.toString())
  if (!(await base.getAccountInfo(keeper)))
    await send(base, 'initCrank', [
      ix('initCrank'),
      SystemProgram.transfer({ fromPubkey: admin, toPubkey: keeper, lamports: 100000000 }),
    ])
  if (!(await base.getAccountInfo(ring))) await send(base, 'initRing', ix('initRing', {}, market))
  for (const [key, type] of [
    [keeper, 'crankKeeper'],
    [ring, 'candleRing'],
  ]) {
    if ((await base.getAccountInfo(key)).owner.equals(id))
      await send(base, 'delegate ' + type, [budget(500000), delegate(key)])
    await wait('delegated ' + type, () => get(er, type, key))
  }
  const escrow = mb.escrowPdaFromEscrowAuthority(keeper, 255)
  if (!(await base.getBalance(escrow)))
    await send(base, 'action escrow', mb.createTopUpEscrowInstruction(escrow, keeper, admin, 100000000, 255))
  console.log('clock', await stamp(er), await clock(), Date.now() / 1000)
  console.log('live SOL', await mirror())
  await cross()
  if (!(await get(er, 'candleRing', ring)).forming[0].toNumber())
    await send(
      er,
      'schedule candles',
      extra(ix('scheduleTask', {}, false, bn(process.env.PADO_API_PORT === '38181' ? 86400 : 3600)), [
        meta(ring),
        meta(common.oracle, false),
      ]),
    )
}

export async function startHeat(heat) {
  const roll=pda('roll',heat)
  if (!await base.getAccountInfo(roll)) {
    const grid = await get(er,'heat',heat)
    assert.equal(grid.seed,0)
    assert.equal(Number(grid.start),0)
    await send(base,'requestStart',[budget(600000),ix('requestStart',{
      heat,roll,oracleQueue:new PublicKey('GKE6d7iv8kCBrsxr78W3xVdjGLLLJnxsGiuzrsZCGEvb'),
      programIdentity:pda('identity'),vrfProgram:new PublicKey('Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz'),
      slotHashes:SYSVAR_SLOT_HASHES_PUBKEY
    })])
  }
  const draw = await wait('start VRF callback',async()=>{
    const v=await get(base,'startRoll',roll)
    return Number(v?.started)>0 && v
  })
  await wait('roll on ER',async()=>Number((await get(er,'startRoll',roll))?.started)>0)
  await send(er,'startHeat',ix('startHeat',{heat,roll}))
  const live=await get(er,'heat',heat)
  assert.equal(Number(live.start),Number(draw.started))
  assert.equal(live.seed,Buffer.from(draw.random).readUInt32LE())
  console.log('PASS fresh VRF at start, locked grid, authenticated callback')
  return live
}
