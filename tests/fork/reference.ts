// Loaded only by Playwright through the local Vite test server.
import { getWallets } from '@wallet-standard/app'
import { registerWallet } from '@wallet-standard/wallet'
import { StandardWalletAdapter } from '@solana/wallet-standard-wallet-adapter-base'
import { PublicKey } from '@solana/web3.js'
import { ArenaWallet } from '../../src/wallet.ts'
export async function exercise(addresses: string[]) {
  const registry = getWallets()
  const events: string[] = [],
    listeners = new Set<(event: any) => void>()
  const observe = registry.on('register', (...wallets) =>
    events.push(...wallets.map((w) => 'register ' + w.name)),
  )
  const account = (address: string, chain = 'solana:localnet') =>
    Object.freeze({
      address,
      publicKey: new PublicKey(address).toBytes(),
      chains: [chain],
      features: ['solana:signMessage', 'solana:signTransaction'],
    })
  const change = (properties: any) => {
    Object.assign(wallet, properties)
    for (const f of listeners) f(properties)
  }
  const wallet: any = {
    name: 'QA reference',
    version: '1.0.0',
    icon: 'data:image/svg+xml;base64,PHN2Zy8+',
    accounts: [],
    chains: ['solana:localnet'],
    features: {
      'standard:connect': {
        version: '1.0.0',
        connect: async () => {
          change({ accounts: [account(addresses[0], wallet.chains[0])] })
          return { accounts: wallet.accounts }
        },
      },
      'standard:disconnect': { version: '1.0.0', disconnect: async () => change({ accounts: [] }) },
      'standard:events': {
        version: '1.0.0',
        on: (type: string, f: any) => {
          if (type !== 'change') throw Error('Unknown event')
          listeners.add(f)
          return () => listeners.delete(f)
        },
      },
      'solana:signMessage': {
        version: '1.0.0',
        signMessage: async ({ message }: any) => [
          {
            signedMessage: message,
            signature: Uint8Array.from(await (window as any).padoForkSign('login', [...message])),
          },
        ],
      },
      'solana:signTransaction': {
        version: '1.0.0',
        supportedTransactionVersions: ['legacy'],
        signTransaction: async () => {
          throw Error('Unexpected transaction')
        },
      },
    },
  }
  registerWallet(wallet)
  if (!registry.get().includes(wallet)) throw Error('Wallet was not discovered')
  const adapter = new StandardWalletAdapter({ wallet }),
    client = new ArenaWallet()
  adapter.on('connect', (p) => events.push('connect ' + String(p)))
  adapter.on('disconnect', () => events.push('disconnect'))
  await client.connect(adapter)
  if (client.profile?.address !== addresses[0]) throw Error('Wrong connected identity')
  change({ accounts: [account(addresses[1])] })
  if (client.profile || client.adapter || client.active) throw Error('Old account retained')
  await adapter.disconnect()
  await client.connect(adapter)
  await adapter.disconnect()
  if (client.profile || client.adapter) throw Error('Disconnect failed')
  await client.connect(adapter)
  change({ chains: ['solana:mainnet'] })
  if (client.profile) throw Error('Network change retained old session')
  await adapter.disconnect()
  try {
    await client.connect(adapter)
    throw Error('Accepted wrong cluster')
  } catch (e) {
    if (!String(e).includes('LOCALNET')) throw e
    events.push('wrong cluster rejected')
  }
  observe()
  return events
}
