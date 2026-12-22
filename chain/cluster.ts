import { Connection, Keypair } from '@solana/web3.js'
import { readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'

export const cluster = process.env.PADO_CLUSTER ?? 'devnet'
if (!['devnet', 'localnet'].includes(cluster)) throw Error('Only devnet or localnet may be used')
export const local = cluster === 'localnet'
export const endpoint =
  process.env.PADO_RPC_URL ?? (local ? 'http://127.0.0.1:8899' : 'https://api.devnet.solana.com')
if (local && !['127.0.0.1', 'localhost'].includes(new URL(endpoint).hostname))
  throw Error('Localnet requires loopback RPC')
export const rpc = new Connection(endpoint, {
  commitment: 'confirmed',
  fetch: async (url, init) => {
    try {
      return await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(12000) })
    } catch {
      throw Error(cluster + ' RPC unreachable')
    }
  },
})
export const devGenesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
export async function checkCluster() {
  const genesis = await rpc.getGenesisHash()
  if (
    local
      ? [devGenesis, '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'].includes(genesis)
      : genesis !== devGenesis
  )
    throw Error('Wrong RPC network for ' + cluster)
  return genesis
}
export function signer(path: string) {
  if (!resolve(path).startsWith(resolve('keys') + sep)) throw Error('Signer path must be inside keys/')
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, 'utf8'))))
}
export function referee() {
  return signer(process.env.PADO_REFEREE_KEY ?? 'keys/referee.json')
}
export const keeper = () => signer(process.env.PADO_KEEPER_KEY ?? 'keys/keeper.json')
