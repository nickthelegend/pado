import '../chain/setup.mjs'
import { spawn } from 'node:child_process'
import { spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'

import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { feeds } from '../chain/feeds.ts'
process.env.PADO_CLUSTER = process.env.VITE_PADO_CLUSTER = 'localnet'
process.env.PADO_RPC_URL = process.env.VITE_RPC_URL = 'http://127.0.0.1:37699'
const { signer } = await import('../chain/cluster.ts')
const legacy = process.argv.includes('--legacy')
if (legacy) process.env.PADO_LEGACY = '1'
const { arena, bootstrap, rpc } = await import('../chain/local.ts')
if (rpc.rpcEndpoint !== 'http://127.0.0.1:37699')
  throw Error('Disposable validator requires loopback port 37699')

const children = new Set()
let stopping = false
function stop() {
  stopping = true
  for (const child of children) if (child.exitCode === null && !child.killed) child.kill('SIGTERM')
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
function start(command, args, persistent = false) {
  const child = spawn(command, args, { stdio: 'inherit' })
  children.add(child)
  child.once('exit', (code) => {
    children.delete(child)
    if (persistent && !stopping) {
      process.exitCode = code || 1
      stop()
    }
  })
  return child
}
try {
  const feature=legacy?'legacy-tests':'local-snapshots'
  const run = async (exe,args) => {
    const [code]=await once(start(exe,args),'exit')
    if(code || stopping) throw Error('Local build stopped: '+exe)
  }
  await run('bash',['tools/v10-build.sh',feature])
  if(legacy) await run('anchor',['idl','build','-o','target/idl/pado_arena.json','--','--features',feature])
  if(spawnSync('lsof',['-nP','-i:37600-37701','-i:37880-37881']).status!==1)
    throw Error('Local ports busy or lsof unavailable')
  const admin=signer('keys/admin.json').publicKey.toBase58()
  const validator = start(
    process.env.PADO_AGAVE_VALIDATOR ?? '../clashy/chain/.localnet/agave-4.5.0-beta.0/solana-release/bin/solana-test-validator',
    [
      '--quiet',
      '--clone-feature-set',
      '--dynamic-port-range','37610-37669',
      '--ledger',
      mkdtempSync('keys/regression-'),
      '--bind-address',
      '127.0.0.1',
      '--url',
      'devnet',
      ...(legacy ? [] : feeds.flatMap((f) => ['--clone', f.address.toBase58()])),
      ...(process.argv.includes('--test')
        ? [
            '--account',
            '11111111111111111111111111111112',
            'qa/v8/sol-low.json',
            '--account',
            '11111111111111111111111111111113',
            'qa/v8/sol-high.json',
          ]
        : []),
      '--rpc-port',
      '37699',
      '--gossip-port',
      '37601',
      '--limit-ledger-size',
      '100000',
      '--faucet-port',
      '37602',
      '--mint',
      admin,
      '--upgradeable-program',
      arena().id.toBase58(),
      'target/deploy/pado_arena.so',
      admin,
    ],
    true,
  )
  console.log('Local validator PID', validator.pid)
  for (let n = 0; n < 100 && !stopping; n++) {
    if ((await rpc.getSlot().catch(() => 0)) >= 2) break
    await sleep(250)
  }
  if (!stopping) {
    if ((await rpc.getSlot()) < 2) throw Error('Validator startup timed out')
    if (legacy || process.argv.includes('--test')) {
      const [rc] = await once(
        start(process.execPath, [legacy ? 'chain/test.mjs' : 'chain/test-v8.mjs']),
        'exit',
      )
      if (rc !== 0) process.exitCode = 1
      stop()
    } else await bootstrap()
    if (process.argv.includes('--all')) {
      process.env.PADO_API_PORT = '37881'
      process.env.VITE_API_URL = 'http://127.0.0.1:37881'
      process.env.PADO_MINT_AUTHORITY ??= 'keys/store-local.json'
      const [result] = await once(start(process.execPath, ['tools/store-setup.mjs']), 'exit')
      if (result || stopping) throw Error('Season setup stopped')
      for (const args of [
        ['server/index.ts'],
        ['node_modules/vite/bin/vite.js', '--port', '37880', '--strictPort'],
      ]) {
        const child = start(process.execPath, args, true)
        console.log(args[0], 'PID', child.pid)
      }
    }
  }
} catch (error) {
  if (!stopping) {
    console.error(error.message)
    process.exitCode = 1
  }
  stop()
}
