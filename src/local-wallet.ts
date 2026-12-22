import { registerWallet } from '@wallet-standard/wallet'
import type { WalletAdapterCompatibleStandardWallet } from '@solana/wallet-adapter-base'
import { Keypair, PublicKey, Transaction, SystemInstruction, SystemProgram } from '@solana/web3.js'
import nacl from 'tweetnacl'

// Module private, in memory only. No export, persistence, or network method.
export function registerBurner(endpoint: string) {
  if (
    !import.meta.env.DEV ||
    !['http://127.0.0.1:8899','http://127.0.0.1:38399'].includes(endpoint) ||
    !['localhost', '127.0.0.1'].includes(location.hostname)
  )
    return
  // Fork QA signs outside Chrome. Only the public account and signed packets cross the binding.
  const bridge = (window as any).padoForkSign as
    undefined | ((kind: string, bytes: number[]) => Promise<number[]>)
  const key = bridge ? undefined : Keypair.generate()
  const publicKey = key?.publicKey ?? new PublicKey((window as any).padoForkAddress)
  const chains = ['solana:localnet'] as const
  const account = {
    address: publicKey.toBase58(),
    publicKey: publicKey.toBytes(),
    chains,
    features: ['solana:signMessage', 'solana:signTransaction'] as const,
  }
  let connected = false
  const listeners = new Set<(props: { accounts: (typeof account)[] }) => void>()
  function change(value: boolean) {
    connected = value
    const props = { accounts: value ? [account] : [] }
    for (const listener of listeners) listener(props)
    return props
  }
  const wallet: WalletAdapterCompatibleStandardWallet = {
    version: '1.0.0',
    name: 'Local test wallet',
    icon: ('data:image/svg+xml;base64,' +
      btoa(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" rx="9" fill="#c2ff46"/><path d="M5 23 13 12h5L10 23zm8 0 8-11h5l-8 11zm8 0 8-11h3l-8 11z"/></svg>',
      )) as `data:image/svg+xml;base64,${string}`,
    chains,
    get accounts() {
      return connected ? [account] : []
    },
    features: {
      'standard:connect': { version: '1.0.0', connect: async () => change(true) },
      'standard:disconnect': {
        version: '1.0.0',
        disconnect: async () => {
          change(false)
        },
      },
      'standard:events': {
        version: '1.0.0',
        on: (_, listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      },
      'solana:signMessage': {
        version: '1.0.0',
        signMessage: async (...inputs) =>
          Promise.all(
            inputs.map(async ({ message, account: signer }) => {
              if (!connected || signer.address !== account.address) throw Error('Disconnected')
              return {
                signedMessage: message,
                signature: key
                  ? nacl.sign.detached(message, key.secretKey)
                  : Uint8Array.from(await bridge!('login', [...message])),
              }
            }),
          ),
      },
      'solana:signTransaction': {
        version: '1.0.0',
        supportedTransactionVersions: ['legacy'],
        signTransaction: async (...inputs) =>
          Promise.all(
            inputs.map(async ({ transaction, account: signer, chain }) => {
              if (!connected || signer.address !== account.address || (chain && chain !== chains[0]))
                throw Error('Local validator only')
              const tx = Transaction.from(transaction)
              if (
                tx.instructions.some(
                  (ix) => String(ix.programId) === 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
                )
              ) {
                const prompt = document.createElement('dialog')
                prompt.id = 'confirm9'
                const payment = tx.instructions.find(
                  (ix) => ix.programId.equals(SystemProgram.programId) && ix.data[0] === 2,
                )
                const dest = payment?.keys[1].pubkey.toBase58()
                const amount = payment ? Number(SystemInstruction.decodeTransfer(payment).lamports) / 1e9 : 0
                const transfers = tx.instructions.some((ix) => ix.data[0] === 26 && ix.data[1] === 1)
                prompt.innerHTML =
                  '<form method="dialog"><small>LOCAL TEST WALLET</small><h3>Approve ' +
                  (transfers ? 'transfer' : 'order') +
                  '?</h3><p>' +
                  (amount
                    ? transfers && dest === account.address
                      ? 'Sell gear for ' + amount + ' SOL · 5% withheld in gear'
                      : amount + ' SOL to ' + dest
                    : transfers
                      ? 'Transfer with a 5% fee in gear'
                      : 'Claim a season reward') +
                  '</p><p>Localnet only · Account rent and network fees apply.</p><button class="plain9" value="cancel">Cancel</button> <button class="lime9" value="approve">Approve</button></form>'
                document.body.append(prompt)
                const closed = new Promise<void>((done) => (prompt.onclose = () => done()))
                prompt.showModal()
                await closed
                prompt.remove()
                if (prompt.returnValue !== 'approve') throw Error('Wallet request declined')
              }
              if (!key) return { signedTransaction: Uint8Array.from(await bridge!('sign', [...transaction])) }
              tx.partialSign(key)
              return { signedTransaction: tx.serialize({ requireAllSignatures: false }) }
            }),
          ),
      },
    },
  }
  registerWallet(wallet)
}
