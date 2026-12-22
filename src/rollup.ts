import { heatRevision } from '../deployments/devnet.json'
import { nativeOracles, readiness, teeUrl } from '../chain/readiness'
import { Program, BN, type Idl } from '@coral-xyz/anchor'
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  type TransactionInstruction,
} from '@solana/web3.js'
import { TOKEN_PROGRAM_ID } from '@solana/spl-token'
import * as mb from '@magicblock-labs/ephemeral-rollups-sdk'
import { getWallets } from '@wallet-standard/app'
import { StandardWalletAdapter } from '@solana/wallet-standard-wallet-adapter-base'
import { ArenaWallet, cluster, rpc } from './wallet'
import idl from '../chain/pado_arena.json'
import nacl from 'tweetnacl'
import bs58 from 'bs58'
import { Buffer } from 'buffer'
export const local = cluster === 'localnet'
// Only the guarded upgrade advances the public ticket to the new cap.
// The on-chain marker on an individual Ride is authoritative during play.
export const v14 = local || heatRevision >= 14
export const v13 = local || heatRevision >= 13
export const currentHeat = local || heatRevision >= 12
if (!local && import.meta.env.VITE_ER_URL && import.meta.env.VITE_ER_URL !== teeUrl)
  throw Error('Use devnet-tee')
export const erRoot = local ? 'http://127.0.0.1:38297' : teeUrl
export const er = new Connection(erRoot, 'confirmed')
export const api = new Program(idl as unknown as Idl, { connection: rpc })
export const id = api.programId
export const bn = (v: number) => new BN(v)
export const num = (v: number) => bn(v).toArrayLike(Buffer, 'le', 8)
export const pda = (tag: string, ...keys: (PublicKey | number[] | Buffer)[]) =>
  PublicKey.findProgramAddressSync(
    [Buffer.from(tag), ...keys.map((k) => (k instanceof PublicKey ? k.toBuffer() : Buffer.from(k)))],
    id,
  )[0]
export const markets = ['BTC', 'SOL', 'ETH']
export const oracles = nativeOracles
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
export const esc = (s: unknown) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
export const short = (key: unknown) => String(key).slice(0, 5) + '…' + String(key).slice(-4)
export const explorer = (sig: string, rollup = false) =>
  'https://explorer.solana.com/tx/' +
  sig +
  (rollup || local
    ? '?cluster=custom&customUrl=' + encodeURIComponent(rollup ? erRoot : rpc.rpcEndpoint)
    : '?cluster=devnet')
export const link = (sig: string, rollup = false, label = short(sig)) =>
  '<a target="_blank" rel="noopener" href="' + explorer(sig, rollup) + '">' + esc(label) + ' ↗</a>'
export const ix = (method: string, keys: Record<string, any>, ...args: any[]) =>
  api.methods[method](...args)
    .accountsStrict({
      systemProgram: SystemProgram.programId,
      tokenProgram: TOKEN_PROGRAM_ID,
      config: pda('config'),
      house: pda('house'),
      shop: pda('shop'),
      ...keys,
    })
    .instruction()
export function delegate(target: PublicKey, payer: PublicKey) {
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
export const wallet = new ArenaWallet()
export async function available() {
  if (import.meta.env.DEV && local && rpc.rpcEndpoint === 'http://127.0.0.1:38399')
    (await import('./local-wallet')).registerBurner(rpc.rpcEndpoint)
  return getWallets()
    .get()
    .filter((w) => w.chains.includes(('solana:' + cluster) as any) && 'solana:signTransaction' in w.features)
}
export async function connect() {
  if (wallet.adapter?.publicKey) return wallet.adapter.publicKey
  const genesis = await rpc.getGenesisHash()
  if (
    local
      ? rpc.rpcEndpoint !== 'http://127.0.0.1:38399' ||
        [
          'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
          '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',
        ].includes(genesis)
      : genesis !== 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
  )
    throw Error('Wrong Solana network')
  const list = await available()
  if (!list.length) throw Error('Setup required: connect a Wallet Standard wallet on ' + cluster)
  const selected =
    list.length === 1
      ? list[0].name
      : prompt('Wallet name · ' + list.map((w) => w.name).join(', '), list[0].name)
  const w = list.find((w) => w.name === selected)
  if (!w) throw Error('Choose a wallet')
  const adapter = new StandardWalletAdapter({ wallet: w as any })
  await adapter.connect()
  if (!adapter.publicKey) throw Error('Wallet disconnected')
  if (
    import.meta.env.DEV &&
    local &&
    adapter.name === 'Local test wallet' &&
    !(window as any).padoForkSign &&
    (await rpc.getBalance(adapter.publicKey)) < 30000000
  ) {
    const sig = await rpc.requestAirdrop(adapter.publicKey, 500000000)
    for (let i = 0; i < 50; i++) {
      if (
        (await rpc.getSignatureStatuses([sig])).value[0]?.confirmationStatus === 'confirmed' ||
        (await rpc.getBalance(adapter.publicKey)) >= 30000000
      )
        break
      await sleep(200)
    }
  }
  wallet.adapter = adapter as typeof wallet.adapter
  return adapter.publicKey
}
export async function read(conn: Connection, type: string, key: PublicKey): Promise<any> {
  const row = await conn.getAccountInfo(key)
  return row?.owner.equals(id) ? api.coder.accounts.decode(type, row.data) : undefined
}
export async function signBase(
  list: (TransactionInstruction | Promise<TransactionInstruction>)[],
  session?: Keypair,
) {
  const owner = await connect(),
    block = await rpc.getLatestBlockhash()
  const tx = new Transaction().add(...(await Promise.all(list)))
  tx.recentBlockhash = block.blockhash
  tx.feePayer = owner
  if (session) tx.partialSign(session)
  const signed = await wallet.approve(tx)
  const sig = await rpc.sendRawTransaction(signed.serialize(), { preflightCommitment: 'confirmed' })
  if ((await rpc.confirmTransaction({ ...block, signature: sig }, 'confirmed')).value.err)
    throw Error('Transaction failed · ' + sig)
  return sig
}
const writers = new WeakMap<Keypair, Connection>()
export async function writer(key: Keypair) {
  if (local) return er
  const prior = writers.get(key)
  if (prior) return prior
  const { token } = await mb.getAuthToken(erRoot, key.publicKey, async (m) =>
    nacl.sign.detached(m, key.secretKey),
  )
  // Keep the token out of public connection metadata and Explorer URLs.
  const client = new Connection(erRoot, {
    commitment: 'confirmed',
    fetch: async (_, init) => {
      try {
        const response = await fetch(erRoot + '?token=' + encodeURIComponent(token), {
          ...init,
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        })
        if (!response.ok) throw Error()
        return response
      } catch {
        throw Error('TEE connection unavailable. Check the session and retry.')
      }
    },
  })
  writers.set(key, client)
  return client
}
// The ER accepts the same recent blockhash for distinct, offset-bound chunks.
// Keep the short cache per connection and refresh immediately on a failed send.
const hashes = new WeakMap<Connection, { at: number; hash: string }>()
export async function sendER(conn: Connection, session: Keypair, i: TransactionInstruction[]) {
  const start = performance.now(),
    tx = new Transaction().add(...i)
  tx.feePayer = session.publicKey
  let recent = hashes.get(conn)
  if (!recent || start - recent.at > 2500) {
    recent = { at: start, hash: (await conn.getLatestBlockhash()).blockhash }
    hashes.set(conn, recent)
  }
  tx.recentBlockhash = recent.hash
  tx.sign(session)
  // Start the first confirmation read while the send response is travelling
  // back. Only a matching, confirmed signature advances the input cursor.
  const expected = bs58.encode(tx.signature!)
  const send = conn
    .sendRawTransaction(tx.serialize(), {
      preflightCommitment: 'confirmed',
      skipPreflight: true,
      maxRetries: 2,
    })
    .catch((error) => {
      hashes.delete(conn)
      throw error
    })
  const [sig, early] = await Promise.all([
    send,
    sleep(local ? 4 : 42)
      .then(() => conn.getSignatureStatuses([expected]))
      .catch(() => null),
  ])
  if (sig !== expected) throw Error('ER returned an unexpected signature')
  for (let n = 0; n < 150; n++) {
    const status = (n === 0 && early ? early : await conn.getSignatureStatuses([sig])).value[0]
    if (status?.err) {
      hashes.delete(conn)
      throw Error('ER rejected ' + sig + ' · ' + JSON.stringify(status.err))
    }
    if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized')
      return { sig, slot: status.slot, ms: Math.round((performance.now() - start) * 10) / 10 }
    await sleep(10)
  }
  throw Error('Confirmation pending · ' + sig)
}

export function marketHealth() {
  return readiness(rpc, er, api, local)
}
