import { Connection, PublicKey, Transaction } from '@solana/web3.js'
import type { WalletAdapter } from '@solana/wallet-adapter-base'
import { StandardWalletAdapter } from '@solana/wallet-standard-wallet-adapter-base'
import { accounts, arenaProgram, claimInstructions, rideMemo, type RideSummary } from './arena-actions.ts'

const devnet = new Connection('https://api.devnet.solana.com', {
  commitment: 'confirmed',
  disableRetryOnRateLimit: true,
})
const genesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
const pending = new Map<string, string>()
const explorer = (sig: string) =>
  'https://explorer.solana.com/tx/' + encodeURIComponent(sig) + '?cluster=devnet'
const wait = () => new Promise((resolve) => setTimeout(resolve, 1500))
export function arenaPanel(root: HTMLElement, adapter: WalletAdapter, ride?: RideSummary) {
  const owner = new PublicKey(adapter.publicKey!)
  const key = 'pado.devnet.' + owner.toBase58() + '.' + (ride ? ride.finished : 'claim')
  const stored = () => {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  }
  const panel = document.createElement('aside')
  panel.className = 'arena-panel'
  panel.innerHTML = `<div><b>${ride ? 'Publish your run' : 'Pado Arena'} · Solana devnet</b>
    <p></p><span role="status"></span> <a hidden target="_blank" rel="noopener">View transaction ↗</a></div>
    <button type="button" disabled></button>`
  root.append(panel)
  const action = panel.querySelector('button')!
  const note = panel.querySelector('p')!
  const status = panel.querySelector('span')!
  const link = panel.querySelector('a')!
  const showTx = (sig: string) => {
    link.hidden = false
    link.href = explorer(sig)
  }
  const reset = () => {
    action.disabled = false
    action.textContent = 'Retry'
    action.onclick = load
  }
  async function load() {
    action.disabled = true
    action.textContent = 'Checking…'
    status.textContent = ''
    note.textContent = ride
      ? 'Share your wallet address, course, finish time, score, simulated fill count and PnL in a public memo. Requires a devnet fee.'
      : 'Claim daily test tokens. First claim creates your player and token accounts. Devnet SOL pays rent and fees. Trading stays simulated.'
    try {
      if (!PublicKey.isOnCurve(owner)) {
        status.textContent = 'Choose a Solana account that can sign and pay devnet fees.'
        action.textContent = 'Reconnect wallet'
        return
      }
      if ((await devnet.getGenesisHash()) !== genesis) throw Error('Unexpected network')
      if (!panel.isConnected) return
      const previous = pending.get(key) || stored()
      if (previous && /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(previous)) {
        showTx(previous)
        const result = (await devnet.getSignatureStatus(previous, { searchTransactionHistory: true })).value
        if (
          !result ||
          (!result.err && !['confirmed', 'finalized'].includes(result.confirmationStatus ?? ''))
        ) {
          status.textContent = 'Confirmation pending. Check Explorer before retrying.'
          reset()
          return
        }
        if (!result.err && ride) {
          action.textContent = 'Published ✓'
          status.textContent = 'Ride memo confirmed.'
          return
        }
        pending.delete(key)
        try {
          localStorage.removeItem(key)
        } catch {}
      }
      const { player, wallet } = accounts(owner)
      const [payer, profile, token] = await devnet.getMultipleAccountsInfo([owner, player, wallet])
      if (!panel.isConnected) return
      if (profile && !profile.owner.equals(arenaProgram)) throw Error('Wrong program')
      const amount = token ? Number(token.data.readBigUInt64LE(64)) / 1e6 : 0
      if (!ride) {
        const day = profile ? profile.data.readInt32LE(40) : -1
        status.textContent = amount.toLocaleString('en-US', { maximumFractionDigits: 6 }) + ' pUSD in wallet'
        if (day >= Math.floor(Date.now() / 86400000)) {
          action.textContent = 'Claimed today ✓'
          return
        }
      }
      if (
        adapter instanceof StandardWalletAdapter &&
        !adapter.wallet.accounts.some(
          (a) => a.address === owner.toBase58() && a.chains.includes('solana:devnet'),
        )
      ) {
        status.textContent = 'Select Solana devnet in your wallet, then reconnect.'
        reset()
        return
      }
      if (!payer || payer.lamports < 5000) {
        status.textContent = 'You need devnet SOL. '
        const faucet = document.createElement('a')
        faucet.href = 'https://faucet.solana.com/'
        faucet.target = '_blank'
        faucet.rel = 'noopener'
        faucet.textContent = 'Get test SOL ↗'
        status.append(faucet)
        reset()
        return
      }
      action.textContent = ride
        ? 'Publish ride ↗'
        : profile
          ? 'Claim 1,000 pUSD'
          : 'Register & claim 1,000 pUSD'
      action.disabled = false
      action.onclick = async () => {
        if (action.disabled || pending.has(key)) return
        action.disabled = true
        status.textContent = 'Preparing devnet transaction…'
        try {
          const latest = await devnet.getLatestBlockhash()
          if (!panel.isConnected || !adapter.publicKey?.equals(owner)) return
          const tx = new Transaction({ feePayer: owner, ...latest })
          if (ride) tx.add(rideMemo(owner, ride))
          else tx.add(...claimInstructions(owner, !profile))
          const simulation = await devnet.simulateTransaction(tx)
          if (simulation.value.err) {
            status.textContent = 'Simulation failed. Check your devnet SOL for rent and fees, then refresh.'
            reset()
            return
          }
          if (!panel.isConnected || !adapter.publicKey?.equals(owner)) return
          status.textContent = 'Review in your wallet on Solana devnet.'
          const sig = await adapter.sendTransaction(tx, devnet, { preflightCommitment: 'confirmed' })
          pending.set(key, sig)
          try {
            localStorage.setItem(key, sig)
          } catch {}
          showTx(sig)
          status.textContent = 'Waiting for confirmation…'
          for (let i = 0; i < 16; i++) {
            await wait()
            if (!panel.isConnected) return
            const result = (await devnet.getSignatureStatus(sig)).value
            if (result?.err) {
              pending.delete(key)
              try {
                localStorage.removeItem(key)
              } catch {}
              status.textContent = 'Transaction failed. See Explorer for details.'
              reset()
              return
            }
            if (result && ['confirmed', 'finalized'].includes(result.confirmationStatus ?? '')) break
          }
          await load()
        } catch {
          status.textContent = pending.has(key)
            ? 'Check confirmation in Explorer.'
            : 'Unable to confirm. Check your wallet before retrying.'
          reset()
        }
      }
    } catch {
      status.textContent = 'Cannot check Solana devnet right now. Your ride is still available.'
      reset()
    }
  }
  void load()
}
