import test from 'node:test'
import assert from 'node:assert/strict'
import { Transaction, PublicKey, type TransactionInstruction, type Keypair } from '@solana/web3.js'
import bs58 from 'bs58'
import { owned } from './processes.ts'
import {
  a,
  rider,
  rpc,
  register,
  wait,
  clock,
  send,
  config,
  state,
  fresh,
  receipt,
  save,
  work,
  token,
  bn,
} from './common.ts'

async function rejected(
  caseName: string,
  step: string,
  payer: Keypair,
  ix: TransactionInstruction,
  code: number,
) {
  const block = await rpc.getLatestBlockhash(),
    packet = new Transaction({ ...block, feePayer: payer.publicKey }).add(ix)
  packet.sign(payer)
  const signature = bs58.encode(packet.signature!)
  const raw = packet.serialize()
  try {
    await rpc.sendRawTransaction(raw, { skipPreflight: true })
  } catch (e) {
    if (!(e as Error).message.includes('Transaction simulation failed')) throw e
  }
  const status = await wait(async () => (await rpc.getSignatureStatus(signature)).value, 10000)
  assert.deepEqual(status.err, { InstructionError: [0, { Custom: code }] })
  receipt(caseName, step, signature, { error: status.err })
}
test('flip before 60 seconds is refused and a later flip lands', async () => {
  const who = 'D',
    first = await register(who)
  await fresh()
  receipt('flip', 'register long', first.signature)
  receipt('flip', 'long', await send(first.key, await first.open()))
  const opened = (await first.session()).opened.toNumber()
  receipt('flip', 'close long', await first.close())
  receipt('flip', 'refund', await first.end())
  const next = await register(who)
  receipt('flip', 'register short', next.signature)
  const early = (await clock()) - opened
  assert(early < 60)
  await rejected('flip', 'early short', next.key, await next.open('short'), 6006)
  await wait(async () => (await clock()) - opened >= 60, 85000, 800)
  await fresh()
  receipt('flip', 'later short', await send(next.key, await next.open('short')))
  const later = (await next.session()).opened.toNumber() - opened
  assert(later >= 60)
  save('flip', { early, later })
  receipt('flip', 'close short', await next.close())
  receipt('flip', 'refund', await next.end())
})
test('session cap, run binding, refund destination and expiry', async () => {
  await fresh()
  const s = await register('E', 16)
  receipt('abuse', 'register', s.signature)
  await rejected('abuse', 'over stake limit', s.key, await s.open('long', 3000001), 6014)
  await rejected(
    'abuse',
    'wrong run',
    s.key,
    await s.open(
      'long',
      1000000,
      s.run.map((v) => v ^ 1),
    ),
    6015,
  )
  const dest = rider('B').publicKey,
    before = await rpc.getBalance(dest)
  await rejected('abuse', 'redirect refund', s.key, await a.ix('closeSession', { ...s.k, owner: dest }), 2012)
  assert.equal(await rpc.getBalance(dest), before)
  const wallet = a.accounts(dest).wallet,
    balance = await token(wallet)
  await rejected('abuse', 'withdraw to B', s.wallet, await a.ix('withdraw', { ...s.k, wallet }, bn(1)), 2015)
  assert.equal(await token(wallet), balance)
  // Keep the expired account present for the program check, then let the keeper reclaim it.
  const pid = owned(work, 'keeper')
  process.kill(pid, 'SIGSTOP')
  try {
    await wait(async () => (await clock()) >= s.terms.expires.toNumber())
    await rejected('abuse', 'expired open', s.key, await s.open(), 6013)
  } finally {
    process.kill(pid, 'SIGCONT')
  }
  await wait(async () => !(await s.session()))
  assert.equal(await rpc.getBalance(s.key.publicKey), 0)
})
test('pause blocks new exposure but settlement and refund remain available', async () => {
  await fresh()
  const active = await register('A'),
    empty = await register('E')
  receipt('pause', 'active session', active.signature)
  receipt('pause', 'empty session', empty.signature)
  receipt('pause', 'open', await send(active.key, await active.open()))
  try {
    receipt('pause', 'pause', await config(true))
    await rejected('pause', 'blocked open', empty.key, await empty.open(), 6012)
    receipt('pause', 'cash out', await active.close())
    receipt('pause', 'refund active', await active.end())
    receipt('pause', 'refund unused', await empty.end())
    for (const owner of [active.owner, empty.owner]) {
      const p = await state(owner)
      assert.equal(p.active, String(PublicKey.default))
      assert.equal(p.margin, 0)
    }
  } finally {
    receipt('pause', 'resume', await config(false))
  }
})
