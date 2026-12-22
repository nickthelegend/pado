import test from 'node:test'
import assert from 'node:assert/strict'
import { PublicKey, Transaction, SystemProgram, sendAndConfirmTransaction } from '@solana/web3.js'
import {
  getAccount,
  getMint,
  getTokenGroupState,
  getTransferFeeAmount,
  TOKEN_2022_PROGRAM_ID as token,
  getAssociatedTokenAddressSync as ata,
  createAssociatedTokenAccountIdempotentInstruction as create,
  createTransferCheckedInstruction as transfer,
} from '@solana/spl-token'
import bs58 from 'bs58'
import nacl from 'tweetnacl'
import { rider, rpc, save, receipt, fresh, tx } from './common.ts'
import { registry, stock, holdings, authority, coSign, rent } from '../../chain/store.ts'
import { resale, one, cost, purchase } from '../../chain/wardrobe.ts'
import { sku } from '../../src/catalog.ts'

const A = rider('A'),
  B = rider('B'),
  cfg = registry(),
  origin = 'http://127.0.0.1:5180'
async function login(key: typeof A) {
  let cookie = ''
  async function call(action: string, body: any = {}) {
    const res = await fetch('http://127.0.0.1:5181/arena/' + action, {
      method: 'POST',
      headers: { origin, cookie },
      body: JSON.stringify({ ...body, cluster: 'localnet' }),
    })
    const data = await res.json()
    if (!res.ok) throw Error(data.error)
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie')!.split(';')[0]
    return data
  }
  const { nonce, message } = await call('nonce', { address: String(key.publicKey) })
  await call('login', {
    nonce,
    signature: bs58.encode(nacl.sign.detached(Buffer.from(message), key.secretKey)),
  })
  return call
}
test('SOL and USDC cosmetics, passes, tamper rejection, resale and earned transfer restriction', async () => {
  const usdc = new PublicKey(cfg.usdc),
    treasury = new PublicKey(cfg.treasury)
  const outcomes = []
  for (const [key, currency, gear] of [
    [A, 'USDC', 'a8'],
    [B, 'SOL', 't8'],
  ] as const) {
    const call = await login(key)
    for (const id of [gear, 'pass', ...(key === A ? ['a0'] : [])]) {
      if (currency === 'SOL') await fresh()
      if ((await holdings(key.publicKey)).some((row) => row.id === id)) {
        const prior = (
          await rpc.getSignaturesForAddress(ata(new PublicKey(cfg.mints[id]), key.publicKey, false, token), {
            limit: 1,
          })
        )[0]
        assert(prior && !prior.err)
        await tx(prior.signature)
        outcomes.push({
          buyer: String(key.publicKey),
          id,
          currency,
          signature: prior.signature,
          resumed: true,
        })
        continue
      }
      let packet,
        amount = 0
      for (let n = 0; n < 3; n++) {
        const s = await stock()
        amount = cost(sku(id).cents, currency, s.price)
        try {
          packet = await call('buy', { id, currency, amount })
          break
        } catch (e) {
          if (!String(e).includes('Price changed') || n === 2) throw e
        }
      }
      const order = Transaction.from(Buffer.from(packet.tx, 'base64'))
      if (id === gear) {
        const tampered = Transaction.from(Buffer.from(packet.tx, 'base64')).add(
          SystemProgram.transfer({ fromPubkey: key.publicKey, toPubkey: treasury, lamports: 1 }),
        )
        await assert.rejects(
          coSign(tampered, order, authority(), packet.lastValidBlockHeight),
          /Unexpected instructions/,
        )
        await assert.rejects(
          call('buy', {
            id,
            currency,
            amount,
            tx: tampered
              .serialize({ requireAllSignatures: false, verifySignatures: false })
              .toString('base64'),
          }),
          /Unexpected purchase fields/,
        )
      }
      order.partialSign(key)
      const signature = await rpc.sendRawTransaction(order.serialize(), { preflightCommitment: 'confirmed' })
      assert.equal((await rpc.confirmTransaction({ ...packet, signature }, 'confirmed')).value.err, null)
      const settled = await tx(signature),
        meta = settled.meta!
      if (amount > 0) {
        const dest = currency === 'SOL' ? treasury : ata(usdc, treasury),
          idx = settled.transaction.message.staticAccountKeys.findIndex((k) => k.equals(dest))
        const units = (list: typeof meta.preTokenBalances) =>
          Number(list?.find((t) => t.accountIndex === idx)?.uiTokenAmount.amount ?? 0)
        const delta =
          currency === 'SOL'
            ? meta.postBalances[idx] - meta.preBalances[idx]
            : units(meta.postTokenBalances) - units(meta.preTokenBalances)
        assert.equal(delta, amount)
      }
      assert((await holdings(key.publicKey)).some((row) => row.id === id))
      outcomes.push({ buyer: String(key.publicKey), id, currency, amount, signature })
      receipt('store', id + ' ' + currency, signature, { amount })
    }
  }
  const owned = await holdings(A.publicKey),
    item = owned.find((row) => row.id === 'a8')!
  const sale = resale(A.publicKey, B.publicKey, item, 1000000)
  const signature = await sendAndConfirmTransaction(rpc, sale, [A, B], { commitment: 'confirmed' })
  const got = (await holdings(B.publicKey)).find((row) => row.id === 'a8')!
  assert.equal(got.amount, 950000)
  const withheld = getTransferFeeAmount(
    await getAccount(rpc, new PublicKey(got.account), 'confirmed', token),
  )!.withheldAmount
  assert.equal(withheld, 50000n)
  assert(!(await holdings(A.publicKey)).some((row) => row.id === 'a8'))
  receipt('store', 'resale', signature, { withheld: Number(withheld) })
  const mint = new PublicKey(cfg.mints.a0),
    to = ata(mint, B.publicKey, false, token)
  const blocked = new Transaction().add(
    create(A.publicKey, to, B.publicKey, mint, token),
    transfer(ata(mint, A.publicKey, false, token), mint, to, A.publicKey, one, 6, [], token),
  )
  await assert.rejects(sendAndConfirmTransaction(rpc, blocked, [A]), /non.transferable|0x25|NonTransferable/i)
  assert.equal(await rpc.getAccountInfo(to), null)
  save('store', {
    outcomes,
    signature,
    withheld: Number(withheld),
    received: got.amount,
    tampered: 'refused',
    earnedTransfer: 'refused in preflight',
  })
})
test('fill the cloned Token-2022 group to 100 then refuse edition 101', async () => {
  const id = 't3',
    mint = new PublicKey(cfg.mints[id]),
    payer = rider('C'),
    key = authority()
  const group = async () => getTokenGroupState(await getMint(rpc, mint, 'confirmed', token))!
  const initial = Number((await group()).size)
  const signatures = []
  // Issue real paid editions to one inventory wallet with the authorized season signer.
  // Fill through the same purchase builder, without creating 100 extra identities.
  for (let serial = initial + 1; serial <= 100; serial++) {
    const order = { id, currency: 'USDC' as const, amount: cost(1499, 'USDC'), serial }
    const packet = await purchase(payer.publicKey, cfg, order, rent)
    packet.recentBlockhash = (await rpc.getLatestBlockhash()).blockhash
    packet.sign(payer, key)
    const signature = await rpc.sendRawTransaction(packet.serialize(), { preflightCommitment: 'confirmed' })
    signatures.push(signature)
    if (serial % 10 === 0) console.log('issued', serial)
  }
  const { size, maxSize } = await group()
  assert.equal(size, 100n)
  assert.equal(size, maxSize)
  for (const signature of signatures) await tx(signature)
  const call = await login(A)
  await assert.rejects(
    call('buy', { id, currency: 'USDC', amount: cost(1499, 'USDC'), serial: 101 }),
    /Sold out/,
  )
  save('sold-out', { group: String(mint), initial, size: Number(size), signatures, refused: 101 })
})
