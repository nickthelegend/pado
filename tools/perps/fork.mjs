// Local rehearsal. Onboarding and restart slot patches adapted from xorrpad/tools/phoenix-fork.
// MIT, Copyright (c) 2026 Nivesh Gajengi. See XORRPAD-LICENSE.
import { createServer } from 'node:http'
import { spawn, execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, writeFileSync, readFileSync, unlinkSync, rmdirSync, openSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Connection, Keypair, TransactionInstruction } from '@solana/web3.js'
import bs58 from 'bs58'
import * as R from '@ellipsis-labs/rise'
import * as P from './phoenix.mjs'
import * as J from './jupiter.mjs'
import { marketStream } from './stream.mjs'
export const genesisMain = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
const host = '127.0.0.1',
  dir = '.tmp/v15',
  lock = '.pado-fork-lock'
const marker = 'pado-v15 pid=' + process.pid
const rpc = 'http://127.0.0.1:38870'
const pretty = (e) =>
  String(e.message)
    .replace(/https?:\S+/g, '[endpoint]')
    .slice(0, 260)
let proxy,
  child,
  locked = false,
  marketFeed,
  closed
export async function shutdown() {
  if (closed) return closed
  closed = (async () => {
    marketFeed?.close()
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM')
      await once(child, 'exit')
    }
    proxy?.closeAllConnections()
    proxy?.close()
    if (locked && readFileSync(lock + '/owner', 'utf8') === marker) {
      unlinkSync(lock + '/owner')
      rmdirSync(lock)
    }
  })()
  return closed
}
for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => shutdown().finally(() => process.exit(130)))
export async function reader() {
  // Solana connection errors may contain the endpoint. Keep the credential out of
  // child environments, CLI arguments, browser bundles, and diagnostic strings.
  const env = { ...process.env }
  try {
    process.loadEnvFile('.env')
  } catch {}
  const url = process.env.XORR_MAINNET_RPC
  const wsUrl = process.env.XORR_MAINNET_WS
  for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k]
  delete process.env.XORR_MAINNET_RPC
  delete process.env.XORR_MAINNET_WS
  if (!url) throw Error('Set XORR_MAINNET_RPC in the ignored .env')
  const read = async (_, o) => {
    const qs = JSON.parse(o.body)
    for (const q of [qs].flat())
      if (
        ![
          'getSlot',
          'getGenesisHash',
          'getHealth',
          'getVersion',
          'getEpochInfo',
          'getEpochSchedule',
          'getBlockTime',
          'getBlockHeight',
          'getLatestBlockhash',
          'getAccountInfo',
          'getMultipleAccounts',
          'getBalance',
          'getFeeForMessage',
          'getMinimumBalanceForRentExemption',
          'getTokenAccountBalance',
          'simulateTransaction',
        ].includes(q.method)
      )
        throw Error('Read-only RPC refused ' + q.method)
    try {
      return await fetch(qs.method === 'getEpochSchedule' ? 'https://api.mainnet-beta.solana.com' : url, {
        ...o,
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        signal: AbortSignal.timeout(24000),
      })
    } catch {
      throw Error('Read-only RPC unavailable')
    }
  }
  const main = new Connection('https://read-only.invalid', {
    commitment: 'confirmed',
    fetch: read,
    disableRetryOnRateLimit: true,
  })
  if ((await main.getGenesisHash()) !== genesisMain) throw Error('Wrong upstream cluster')
  return {
    main, read,
    stream: (snap, set, publish) => marketStream(
      wsUrl || url, read, snap, set, publish,
      set && !wsUrl ? 'wss://api.mainnet-beta.solana.com' : undefined,
    ),
  }
}
async function launch(read, genesis) {
  const bin = resolve(process.env.PADO_SURFPOOL ?? '.tmp/v8b/surfpool')
  if (!existsSync(bin) || !execFileSync(bin, ['--version'], { encoding: 'utf8' }).includes('1.11.0'))
    throw Error('Set PADO_SURFPOOL to Surfpool 1.11.0')
  mkdirSync(dir, { recursive: true })
  for (let i = 0; ; i++) {
    try {
      mkdirSync(lock)
      writeFileSync(lock + '/owner', marker)
      locked = true
      break
    } catch (e) {
      if (e.code !== 'EEXIST' || i >= 120) throw Error('Shared chain lock unavailable')
      if (!i) console.log('Waiting for shared chain lock')
      await sleep(5000)
    }
  }
  const free = Number(
    execFileSync('memory_pressure', { encoding: 'utf8' }).match(/free percentage:\s*(\d+)%/)?.[1],
  )
  if (!(free >= 20)) throw Error('Insufficient free memory')
  if (spawnSync('lsof', ['-nP', '-i:38870-38879']).status !== 1)
    throw Error('Fork ports busy or lsof unavailable')
  proxy = createServer(async (req, res) => {
    try {
      let body = ''
      for await (const chunk of req) body += chunk
      const q = JSON.parse(body)
      if (q.params === null) q.params = []
      const result = await read('', { body: JSON.stringify(q) })
      if (!result.ok) console.warn(JSON.parse(body).method, result.status)
      res.writeHead(result.status, { 'content-type': 'application/json' })
      res.end(Buffer.from(await result.arrayBuffer()))
    } catch (e) {
      console.warn('Data source', pretty(e))
      res.writeHead(403)
      res.end()
    }
  })
  proxy.listen(38874, host)
  await once(proxy, 'listening')
  const log = openSync(dir + '/validator.log', 'w')
  child = spawn(
    bin,
    [
      'start',
      '--rpc-url',
      'http://127.0.0.1:38874',
      '--genesis-hash',
      genesis,
      '--no-tui',
      '--no-deploy',
      '--no-studio',
      '--disable-instruction-profiling',
      '--slot-time',
      '400',
      '--airdrop-amount',
      '0',
      '--host',
      host,
      '--port',
      '38870',
      '--ws-port',
      '38871',
      '--tpu-quic-port',
      '38872',
      '--studio-port',
      '38873',
      '--log-bytes-limit',
      '64000',
    ],
    { cwd: dir, stdio: ['ignore', log, log] },
  )
  console.log('Local Surfpool PID', child.pid, '· memory free', free + '%')
  const c = new Connection(rpc, 'confirmed')
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) break
    if ((await c.getGenesisHash().catch(() => null)) === genesis) return c
    await sleep(300)
  }
  throw Error('Fork did not start. See .tmp/v15/validator.log')
}
async function surf(method, ...params) {
  const r = await fetch(rpc, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const j = await r.json()
  if (j.error) throw Error(method + ': ' + j.error.message.slice(0, 140))
  return j.result
}
export async function startFork() {
  const { main, read, stream } = await reader(),
    genesis = bs58.encode(randomBytes(32))
  const player = Keypair.generate(),
    onb = Keypair.generate(),
    authority = String(player.publicKey)
  const [snap, reg] = await Promise.all([P.snapshot(), P.register(authority)])
  const onboard = reg.instructions.find((ix) =>
    ix.keys.some((k) => k.isSigner && String(k.pubkey) === reg.traderOnboarder),
  )
  const perm = onboard.keys.find(
    (k) => k.isWritable && String(k.pubkey) !== reg.traderPda && !k.isSigner,
  ).pubkey
  const acc = await main.getAccountInfo(perm),
    data = Buffer.from(acc.data)
  const local = await R.getPhoenixPermissionAddress(
    R.decodePermission(data).permissionAuthority,
    String(onb.publicKey),
  )
  const offset = data.indexOf(P.pk(reg.traderOnboarder).toBuffer())
  if (offset < 0) throw Error('Missing Phoenix permission signer')
  onb.publicKey.toBuffer().copy(data, offset)
  const patch = (reg) =>
    reg.instructions.map(
      (ix) =>
        new TransactionInstruction({
          ...ix,
          keys: ix.keys.map((k) => ({
            ...k,
            pubkey: k.pubkey.equals(perm)
              ? P.pk(local)
              : String(k.pubkey) === reg.traderOnboarder
                ? onb.publicKey
                : k.pubkey,
          })),
        }),
    )
  const config = snap.exchange.globalConfig
  const global = await main.getAccountInfo(P.pk(config))
  const old = String(global.data.readBigUInt64LE(1096))
  const c = await launch(read, genesis)
  const set = (key, data, other = {}) =>
    surf('surfnet_setAccount', key, { data: data.toString('hex'), ...other })
  const flows = [
    ...reg.instructions,
    ...(await P.collateral(authority, 10000000)),
    ...(await P.collateral(authority, 10000000, true)),
  ]
  for (const m of snap.markets) flows.push(await P.order(authority, m, 1, false, 1))
  const addresses = [
    ...new Set([
      ...flows.flatMap((ix) => [String(ix.programId), ...ix.keys.map((k) => String(k.pubkey))]),
      ...J.jupKeys,
      R.HAWKEYE_PROGRAM_ADDRESS,
    ]),
  ]
  for (let i = 0; i < addresses.length; i += 8)
    await c.getMultipleAccountsInfo(addresses.slice(i, i + 8).map(P.pk))
  console.log('Cloned Phoenix and Jupiter dependencies', addresses.length)
  const restart = (
    await c.getAccountInfo(P.pk('SysvarLastRestartS1ot1111111111111111111111'))
  ).data.readBigUInt64LE()
  console.log('Local restart slot', restart)
  global.data.writeBigUInt64LE(restart, 1096)
  await set(config, global.data)
  console.log('Config restart slot', (await c.getAccountInfo(P.pk(config))).data.readBigUInt64LE(1096))
  await set(local, data, { owner: String(acc.owner), lamports: acc.lamports, executable: false })
  for (const key of [authority, String(onb.publicKey)])
    await surf('surfnet_setAccount', key, { lamports: 2e9 })
  await surf('surfnet_setTokenAccount', authority, String(P.USDC), { amount: 500000000 })
  if ((await c.getTokenAccountBalance(P.ata(authority))).value.uiAmount !== 500)
    throw Error('Player funding failed')
  const meta = {
    genesis,
    player: authority,
    slot: snap.slot,
    oldRestartSlot: old,
    localRestartSlot: String(restart),
    accounts: addresses,
    refresh: [],
  }
  const save = () => writeFileSync(dir + '/fork.json', JSON.stringify(meta, null, 2))
  save()
  try {
    meta.jupiter = await J.rehearse(main, c)
    console.log('Jupiter unsigned simulations', meta.jupiter.mainnet.error, meta.jupiter.fork.error)
  } catch (e) {
    meta.jupiter = { error: pretty(e) }
    console.warn('Jupiter rehearsal:', pretty(e))
  }
  save()
  let updates = 0
  marketFeed = stream(snap, set, tick => {
    meta.refresh.push(tick)
    if (meta.refresh.length > 1800) meta.refresh.shift()
    if (updates++ % 10 === 0) save()
  })
  return {
    genesis, c, main, snap, player, onb, patch, meta,
    ...marketFeed,
    async select(symbol) {
      await marketFeed.select(symbol)
      save()
    },
  }
}
