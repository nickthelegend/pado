import { createRequire } from 'node:module'
import {
  Transaction,
  sendAndConfirmTransaction,
  type PublicKey,
  type TransactionInstruction,
  type Signer,
} from '@solana/web3.js'
import { rpc, signer } from '../chain/cluster.ts'
import { feeds, receiver } from '../chain/feeds.ts'
import { log } from './runtime.ts'
import { throttle } from './shop.ts'

// The receiver's ESM entry imports an extensionless Jito subpath. Use its Node CJS export.
const require = createRequire(import.meta.url)
const limit = throttle(24)
export const hasHermes = () => !!(process.env.PYTH_API_KEY || process.env.PYTH_HERMES_API_KEY)
export async function signedPrice(market: number) {
  const url = new URL(
    (process.env.PYTH_HERMES_URL || 'https://hermes.pyth.network').replace(/\/$/, '') +
      '/v2/updates/price/latest',
  )
  if (url.protocol !== 'https:' || !hasHermes()) throw Error('Setup required: Hermes key for fresh prices')
  url.searchParams.set('ids[]', feeds[market].id)
  url.searchParams.set('encoding', 'base64')
  const resp = await fetch(url, {
    headers: { Authorization: 'Bearer ' + (process.env.PYTH_API_KEY || process.env.PYTH_HERMES_API_KEY) },
    signal: AbortSignal.timeout(3500),
    redirect: 'error',
  })
  if (!resp.ok) throw Error('Hermes unavailable')
  const { binary, parsed } = await resp.json()
  const row = parsed?.[0]
  if (
    binary?.encoding !== 'base64' ||
    binary.data?.length !== 1 ||
    parsed?.length !== 1 ||
    row.id.replace(/^0x/, '') !== feeds[market].id ||
    !Number.isSafeInteger(row.price.publish_time) ||
    Math.abs(Date.now() / 1000 - row.price.publish_time) > 8
  )
    throw Error('Missing fresh signed update')
  return binary.data as string[]
}
type Part = { instruction: TransactionInstruction; signers: Signer[] }
export async function pullPacket(owner: PublicKey, market: number, gate: TransactionInstruction) {
  if (!hasHermes()) return
  try {
    limit(String(owner))
    const path = process.env.PADO_PYTH_PAYER
    if (!path) throw Error('Missing Pyth payer')
    const relay = signer(path)
    const data = await signedPrice(market)
    const { PythSolanaReceiver } = require('@pythnetwork/pyth-solana-receiver')
    const sdk = new PythSolanaReceiver({ connection: rpc, wallet: { publicKey: relay.publicKey } })
    // The shipped v8 program pins shard 0. Only opt in to ephemeral accounts after upgrading it.
    const ephemeral = process.env.PADO_PYTH_EPHEMERAL === '1'
    const plan = ephemeral
      ? await sdk.buildPostPriceUpdateInstructions(data)
      : await sdk.buildUpdatePriceFeedInstructions(data, 0)
    const oracle = plan.priceFeedIdToPriceUpdateAccount['0x' + feeds[market].id]
    if (
      !oracle ||
      (!ephemeral && !oracle.equals(feeds[market].address)) ||
      Object.keys(plan.priceFeedIdToPriceUpdateAccount).length !== 1
    )
      throw Error('Unexpected feed')
    const prep: Part[] = plan.postInstructions.slice(0, -1),
      post: Part = plan.postInstructions.at(-1)
    const cleanup: Part[] = plan.closeInstructions
    if (
      !post.instruction.programId.equals(ephemeral ? receiver : sdk.pushOracle.programId) ||
      !prep.every(
        (p) =>
          p.instruction.programId.equals(sdk.wormhole.programId) ||
          p.instruction.programId.toBase58() === '11111111111111111111111111111111',
      )
    )
      throw Error('Unexpected update program')
    const consume = new Transaction({ feePayer: owner }).add(
      post.instruction,
      {
        ...gate,
        keys: gate.keys.map((k) => (k.pubkey.equals(feeds[market].address) ? { ...k, pubkey: oracle } : k)),
      },
      ...cleanup.filter((p) => p.instruction.programId.equals(receiver)).map((p) => p.instruction),
    )
    // Stage only the encoded Wormhole VAA. The full receiver post, consumer and ephemeral
    // rent reclaim are indivisible. Never fall back to partial guardian verification.
    const block = await rpc.getLatestBlockhash()
    consume.recentBlockhash = block.blockhash
    consume.partialSign(relay, ...post.signers)
    const tx = consume.serialize({ requireAllSignatures: false }).toString('base64')
    const close = cleanup.find((p) => p.instruction.programId.equals(sdk.wormhole.programId))!
    if (!close || prep.length < 4) throw Error('Unexpected verification plan')
    const stage = (rows: Part[]) =>
      sendAndConfirmTransaction(
        rpc,
        new Transaction().add(...rows.map((p) => p.instruction)),
        [relay, ...rows.flatMap((p) => p.signers)],
        { commitment: 'confirmed', preflightCommitment: 'confirmed' },
      )
    await stage(prep.slice(0, 3))
    // The relay retains write authority over the VAA, never the rider's spending authority.
    setTimeout(
      () =>
        void stage([close]).catch(() =>
          log('vaa_cleanup_failed', { account: String(close.instruction.keys.at(-1)?.pubkey) }),
        ),
      120000,
    ).unref()
    await stage(prep.slice(3))
    return { tx, ...block, pull: true }
  } catch {
    log('hermes_fallback', { market: feeds[market].coin })
  }
}
