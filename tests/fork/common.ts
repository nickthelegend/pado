import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { checkCluster, signer, local, rpc } from '../../chain/cluster.ts'
import { arena, bn, clock, send } from '../../chain/local.ts'
import {
  PublicKey,
  Keypair,
  Transaction,
  sendAndConfirmTransaction,
  type TransactionInstruction,
} from '@solana/web3.js'
import { randomBytes } from 'node:crypto'
import { inspectFeeds } from '../../chain/feeds.ts'
import m from '../../deployments/devnet.json' with { type: 'json' }

export { sleep, rpc, clock, send, bn, signer }
export const work = process.env.PADO_FORK_DIR ?? '.tmp/v8b'
export const dir = process.env.PADO_FORK_QA ?? 'qa/v8b'
mkdirSync(dir, { recursive: true })
assert(local && rpc.rpcEndpoint === 'http://127.0.0.1:8899', 'Refusing nonlocal fork tests')
export const genesis = await checkCluster()
assert(((await rpc.getVersion()) as any)['surfnet-version'], 'Expected Surfpool')
export const a = arena()
assert.equal(String(a.id), m.programId)
assert.equal(String(a.config), m.config)
assert.equal((await a.fetchState('config', a.config)).version, 8)
export const rider = (letter: string) => {
  assert(/^[A-E]$/.test(letter))
  return signer('keys/fork/' + letter + '.json')
}
export function save(file: string, data: unknown) {
  writeFileSync(dir + '/' + file + '.json', JSON.stringify(data, null, 2) + '\n')
}
export function receipt(test: string, action: string, signature: string, details: object = {}) {
  appendFileSync(dir + '/receipts.jsonl', JSON.stringify({ test, action, signature, ...details }) + '\n')
}
export async function wait<T>(f: () => Promise<T> | T, ms = 35000, interval = 350) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const v = await f()
    if (v) return v
    await sleep(interval)
  }
  throw Error('Timed out waiting for ' + String(f).slice(0, 130))
}
export async function surf(method: string, ...params: unknown[]) {
  const r = await (
    await fetch(rpc.rpcEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      redirect: 'error',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
  ).json()
  if (r.error) throw Error(r.error.message)
  return r.result
}
export const token = async (addr: PublicKey) => BigInt((await rpc.getTokenAccountBalance(addr)).value.amount)
export const state = async (owner: PublicKey) => {
  const k = a.accounts(owner),
    p = await a.player(owner)
  const [vault, wallet, house, lamports] = await Promise.all([
    token(k.vault),
    token(k.wallet),
    token(k.house),
    rpc.getBalance(owner),
  ])
  return {
    vault,
    wallet,
    house,
    lamports,
    total: BigInt(p.totalNet.toString()),
    runs: p.runs.toNumber(),
    active: String(p.active),
    margin: p.margin.toNumber(),
  }
}
export async function fresh() {
  return wait(
    async () => {
      const f = (await inspectFeeds(rpc))[1]
      return f.enabled && 'age' in f && f.age < 50 && f
    },
    95000,
    1200,
  )
}
export const confirm = async (payer: Keypair, ix: TransactionInstruction[], extra: Keypair[] = []) =>
  sendAndConfirmTransaction(rpc, new Transaction().add(...ix), [payer, ...extra], {
    preflightCommitment: 'confirmed',
    commitment: 'confirmed',
  })
export async function register(who: string, seconds = 250, leverage = 10) {
  const wallet = rider(who),
    owner = wallet.publicKey,
    key = Keypair.generate(),
    run = [...randomBytes(16)]
  const k = a.session(owner, run, key.publicKey),
    p = await a.player(owner)
  assert(p.active.equals(PublicKey.default), 'Existing position for ' + who)
  const terms = {
    run,
    seed: bn(1),
    kind: { perp: {} },
    market: 1,
    maxStake: bn(3000000),
    maxLeverage: leverage,
    expires: bn((await clock()) + seconds),
    nonce: bn(p.sessionNonce.toNumber() + 1),
  }
  const ix = await a.ix('registerSession', k, terms)
  const signature = await confirm(wallet, [ix], [key])
  const open = (side = 'long', amount = 1000000, id = run) =>
    a.ix('openPosition', k, id, { [side]: {} }, leverage, bn(amount))
  const session = () => a.fetchState('session', k.session)
  const close = async () => send(key, await a.ix('closePosition', k, run, (await session()).step))
  return {
    key,
    owner,
    wallet,
    terms,
    k,
    run,
    signature,
    open,
    session,
    close,
    end: async () => send(key, await a.ix('closeSession', k)),
  }
}
export async function config(paused: boolean, maintenanceBps?: number) {
  const admin = signer('keys/devnet/deployer.json'),
    cfg = await a.fetchState('config', a.config)
  assert(cfg.admin.equals(admin.publicKey))
  assert.equal(await checkCluster(), genesis)
  return send(
    admin,
    await a.ix('configure', { admin: admin.publicKey, config: a.config }, paused, {
      ...cfg.settings,
      maintenanceBps: maintenanceBps ?? cfg.settings.maintenanceBps,
    }),
  )
}
export async function tx(signature: string) {
  const t = await rpc.getTransaction(signature, {
    commitment: 'confirmed',
    maxSupportedTransactionVersion: 0,
  })
  assert(t?.meta && !t.meta.err, signature)
  return t
}
