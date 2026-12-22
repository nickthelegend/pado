import {
  Connection,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js'
import {
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
} from '@solana/spl-token'
import bs58 from 'bs58'
import type { Candle } from '../course'

export interface Market {
  symbol: string
  venue: 'Phoenix' | 'Jupiter'
  mark: number
  change: number
  max: number
  fee: number
  exitFee: number
  spark: number[]
  decimals: number
}
export interface MarkTick {
  time: number
  price: number
  symbol: string
  slot: number
  markSlot: number
  observed: number
  received: number[]
  source: 'ws' | 'poll'
  chartAt?: number
}
export interface Tape {
  marks?: MarkTick[]
  five: Candle[]
  minute: Candle[]
  source: string
}
export interface Config {
  expectedPlayer?: string
  fork: boolean
  live: boolean
  genesis: string
  player: string
  jupiter: boolean
}
export interface Position {
  lots: number
  collateral: number
  registered?: boolean
  entry?: number
  mark?: number
  liquidation?: number
  liquidatable?: boolean
  unrealized?: number
  margin?: number
  funding?: number
  queued?: boolean
  rent?: number
  value?: number
  notional?: number
}
export interface Balance {
  lamports: number
  units: number
}
export interface Fill {
  side: string
  price: number
  size: number
  fee: number
  netQuote?: number
}
export interface Receipt {
  execution?: { submitted: number; tick: MarkTick }
  confirmedAt?: number
  sig: string
  slot: number
  time: number
  clock?: string
  fee: number
  cu: number
  error?: string
  notice?: string
  fill?: Fill
  ms: number
  op: string
}
export interface Session {
  player: string
  authority: string
  key: CryptoKey
  symbol: string
  venue: string
  leverage: number
  margin: number
  genesis: string
  real: boolean
  pending?: { sig: string; blockhash: string; op: string; expected?: number; lane: number }
}
export const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
export async function request<T>(op: string, args: object = {}): Promise<T> {
  const r = await fetch('/api/perps', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...args, op }),
    signal: AbortSignal.timeout(30000),
  })
  if (!r.headers.get('content-type')?.includes('application/json'))
    throw Error('Start npm run fork:real to connect the local trading service.')
  const j = await r.json()
  if (!r.ok || j.error) throw Error(j.error || 'Trading service unavailable')
  return j.value
}
// A non-exportable CryptoKey survives a tab reload. It never goes through
// JSON, the application server, localStorage, the film or the proof bundle.
export async function savedRide(value?: Session | null, create = false): Promise<Session | undefined> {
  const open = indexedDB.open('pado.ride15', 1)
  open.onupgradeneeded = () => open.result.createObjectStore('sessions')
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  return new Promise((resolve, reject) => {
    const tr = db.transaction('sessions', value === undefined ? 'readonly' : 'readwrite'),
      store = tr.objectStore('sessions')
    const q =
      value === undefined
        ? store.get('active')
        : value === null
          ? store.delete('active')
          : create
            ? store.add(value, 'active')
            : store.put(value, 'active')
    tr.oncomplete = () => {
      db.close()
      resolve(value === undefined ? q.result : undefined)
    }
    tr.onabort = () => {
      db.close()
      reject(
        tr.error?.name === 'ConstraintError'
          ? Error('A ride is already open. Reload to withdraw.')
          : tr.error,
      )
    }
  })
}
export async function freshKey() {
  const k = (await crypto.subtle.generateKey({ name: 'Ed25519' }, false, ['sign', 'verify'])) as CryptoKeyPair
  const authority = bs58.encode(new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey)))
  return { authority, key: k.privateKey }
}
const mainGenesis = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
const main = () => new Connection('https://api.mainnet-beta.solana.com', 'confirmed')
function extension() {
  const wallet = (window as any).phantom?.solana
  if (!wallet?.isPhantom) throw Error('Install Phantom to fund a mainnet ride.')
  return wallet
}
export async function connect() {
  return String((await extension().connect()).publicKey)
}
async function fundReal(s: Session, c: Connection) {
  const player = new PublicKey(s.player),
    ride = new PublicKey(s.authority),
    mint = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')
  const dest = getAssociatedTokenAddressSync(mint, ride)
  const instructions = [
    SystemProgram.transfer({ fromPubkey: player, toPubkey: ride, lamports: 20000000 }),
    createAssociatedTokenAccountIdempotentInstruction(player, dest, ride, mint),
    createTransferInstruction(getAssociatedTokenAddressSync(mint, player), dest, player, s.margin * 1e6),
  ]
  const tx = new VersionedTransaction(
    new TransactionMessage({
      payerKey: player,
      instructions,
      recentBlockhash: (await c.getLatestBlockhash()).blockhash,
    }).compileToV0Message(),
  )
  if (String(extension().publicKey) !== s.player) throw Error('Player wallet changed')
  const message = tx.message.serialize()
  const signed: VersionedTransaction = await extension().signTransaction(tx)
  if (!Buffer.from(message).equals(Buffer.from(signed.message.serialize())))
    throw Error('Funding message changed. No transfer sent.')
  return signed
}
async function relay(url: string, body: object) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(60000),
  })
  const result = await r.json()
  if (!r.ok || !(result.txid || result.signature))
    throw Error(result.message || 'Venue relay did not confirm a signature')
  return String(result.txid || result.signature)
}
export class RideWallet {
  log: Receipt[] = []
  session: Session
  config: Config
  constructor(config: Config, session: Session) {
    if (
      session.genesis !== config.genesis ||
      (!config.fork && (!session.real || !config.live || config.genesis !== mainGenesis)) ||
      (config.fork && (session.real || config.genesis === mainGenesis))
    )
      throw Error('Wrong cluster or real money off')
    this.session = session
    this.config = config
  }
  call<T>(op: string, extra: object = {}) {
    const { key, ...publicFields } = this.session
    return request<T>(op, { ...publicFields, ...extra })
  }
  state() {
    return this.call<Position>('state')
  }
  balance() {
    return this.call<Balance>('balance')
  }
  // Save only public transaction metadata. A closed tab or a lost relay response
  // must not let a later sweep race a still-valid mainnet transaction.
  private async remember(tx: VersionedTransaction, op: string, lane: number, expected?: number) {
    const sig = bs58.encode(tx.signatures[0])
    if (!tx.signatures[0].some(Boolean)) throw Error('Transaction has no payer signature')
    this.session.pending = { sig, op, lane, expected, blockhash: tx.message.recentBlockhash }
    await savedRide(this.session)
    return sig
  }
  private async settled() {
    if (!this.session.pending) return
    delete this.session.pending
    await savedRide(this.session)
  }
  async reconcile() {
    const pending = this.session.pending
    if (!pending) return
    const c = main()
    if (this.config.fork || !this.session.real || (await c.getGenesisHash()) !== mainGenesis)
      throw Error('Wrong network for pending transaction')
    const { sig, op, expected, lane, blockhash } = pending
    const confirmed = await c.getTransaction(sig, { maxSupportedTransactionVersion: 0 })
    if (!confirmed) {
      if (
        (await c.isBlockhashValid(blockhash, { commitment: 'finalized' })).value ||
        (await c.isBlockhashValid(blockhash, { commitment: 'confirmed' })).value ||
        (await c.getSignatureStatus(sig, { searchTransactionHistory: true })).value
      )
        throw Error('Awaiting ' + op + ' confirmation. Keep this tab and retry withdrawal.')
      const row = this.log.find((r) => r.sig === sig)
      if (row) {
        row.error = 'Expired without confirmation'
        delete row.notice
      }
      await this.settled()
      return
    }
    const receipt = await this.call<Receipt>('receipt', { sig, expected, confirmed })
    const row = this.log.find((r) => r.sig === sig)
    if (row) {
      delete row.notice
      Object.assign(row, receipt)
    }
    if (!receipt.error && this.session.venue === 'Jupiter' && ['order', 'close'].includes(op)) {
      const fill = await this.call<Fill | null>('jupFill', { sig })
      if (!fill) throw Error('Jupiter keeper outcome pending. Check the venue and retry withdrawal.')
      if (row) row.fill = { ...fill, side: lane > 0 ? 'BUY' : 'SHORT' }
    }
    await this.settled()
  }
  async transact(op: string, lane = 0) {
    const start = performance.now(),
      s = this.session
    const c = this.config.fork ? null : main()
    if (s.pending) throw Error('Previous transaction still pending')
    if (c && (!s.real || (await c.getGenesisHash()) !== mainGenesis)) throw Error('Mainnet check failed')
    let sig: string, expected: number | undefined, signed: string | undefined
    if (op === 'fund') {
      if (c) {
        const tx = await fundReal(s, c)
        signed = await this.remember(tx, op, lane)
        sig = await c.sendRawTransaction(tx.serialize())
      } else sig = (await this.call<{ sig: string }>('fund')).sig
    } else {
      const build = await this.call<{ bytes: string; expected?: number; action?: string }>(op, { lane })
      const tx = VersionedTransaction.deserialize(Buffer.from(build.bytes, 'base64'))
      if (String(tx.message.staticAccountKeys[0]) !== s.authority) throw Error('Wrong ride payer')
      expected = build.expected
      const signature = await crypto.subtle.sign('Ed25519', s.key, new Uint8Array(tx.message.serialize()))
      tx.addSignature(new PublicKey(s.authority), new Uint8Array(signature))
      const bytes = Buffer.from(tx.serialize()).toString('base64')
      if (c) signed = await this.remember(tx, op, lane, expected)
      if (!c) sig = await this.call<string>('submit', { bytes, intent: op })
      else if (op === 'register')
        sig = await relay('https://perp-api.phoenix.trade/v1/exchange/send-register-ixs', {
          transaction: bytes,
          traderAuthority: s.authority,
          txFeePayer: s.authority,
          maxPositions: 32,
          traderPdaIndex: 0,
          traderSubaccountIndex: 0,
        })
      else if (build.action)
        sig = await relay('https://perps-api.jup.ag/v2/transaction/execute', {
          action: build.action,
          serializedTxBase64: bytes,
        })
      else sig = await c.sendRawTransaction(tx.serialize())
    }
    if (signed && signed !== sig)
      throw Error('Unexpected signature from the venue. Check pending transaction.')
    const row: Receipt = {
      sig,
      op,
      slot: 0,
      time: Date.now(),
      ms: 0,
      fee: 0,
      cu: 0,
      notice: 'Awaiting confirmation',
    }
    this.log.push(row)
    for (let i = 0; i < 70; i++) {
      const confirmed = c ? await c.getTransaction(sig, { maxSupportedTransactionVersion: 0 }) : undefined
      if (!c || confirmed) {
        const receipt = await this.call<Receipt | null>('receipt', { sig, expected, confirmed })
        if (receipt) {
          delete row.notice
          Object.assign(row, receipt)
          row.confirmedAt = Date.now()
          row.ms = Math.round(performance.now() - start)
          if (row.error || row.notice) {
            await this.settled()
            throw Error(row.error ? 'Rejected · ' + row.error : row.notice)
          }
          if (s.venue === 'Jupiter' && (op === 'close' || op === 'order')) {
            for (let t = 0; t < 40; t++) {
              const fill = await this.call<Fill | null>('jupFill', { sig })
              if (fill) {
                row.fill = { ...fill, side: lane > 0 ? 'BUY' : 'SHORT' }
                break
              }
              await delay(500)
            }
            row.ms = Math.round(performance.now() - start)
            if (!row.fill) throw Error('Jupiter request confirmed. Keeper fill still unverified.')
          }
          await this.settled()
          return row
        }
      }
      await delay(c ? 500 : 110)
    }
    throw Error('Confirmation pending · check the signature before retrying')
  }
}
