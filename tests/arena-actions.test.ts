import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Keypair, Transaction } from '@solana/web3.js'
import { accounts, arenaProgram, claimInstructions, rideMemo } from '../src/perps/arena-actions.ts'

test('Arena registration and daily pUSD claim use the deployed program and only the connected rider', () => {
  const owner = Keypair.generate().publicKey
  const { player, mint, wallet } = accounts(owner)
  assert.equal(mint.toBase58(), '7y6D6rDMm9bqz9AewEGm38NhBuKmBGYxMtQUkcCN7aqP')
  const instructions = claimInstructions(owner, true)
  assert.equal(instructions.length, 3)
  const [register, ata, claim] = instructions
  assert(register.programId.equals(arenaProgram))
  assert(claim.programId.equals(arenaProgram))
  assert(register.keys[1].pubkey.equals(player))
  assert(ata.keys[1].pubkey.equals(wallet))
  assert(claim.keys[4].pubkey.equals(wallet))
  assert.deepEqual(claimInstructions(owner, false), [ata, claim])
  assert(instructions.flatMap((ix) => ix.keys).every((key) => !key.isSigner || key.pubkey.equals(owner)))
  const tx = new Transaction({ feePayer: owner, recentBlockhash: Keypair.generate().publicKey.toBase58() })
  tx.add(...instructions)
  assert(tx.serialize({ requireAllSignatures: false }).length <= 1232)
})

test('Ride receipt is a signed public memo with no writable accounts or private trading details', () => {
  const owner = Keypair.generate().publicKey
  const summary = { world: 'Moto', finished: 1, score: { score: 50 }, net: -0.1, log: [{ fill: {} }] }
  const memo = rideMemo(owner, summary)
  assert.equal(memo.programId.toBase58(), 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')
  assert.deepEqual(memo.keys, [{ pubkey: owner, isSigner: true, isWritable: false }])
  assert.match(memo.data.toString(), /Pado practice .*Moto .*50 pts .*1 simulated fill .*-0\.100000 pUSD/)
  assert.throws(() => rideMemo(owner, { ...summary, world: 'unknown' }))
  assert.throws(() => rideMemo(owner, { ...summary, net: Infinity }))
})
