import {
  WalletReadyState,
  isWalletAdapterCompatibleStandardWallet,
  type WalletAdapter,
} from '@solana/wallet-adapter-base'
import { PhantomWalletAdapter } from '@solana/wallet-adapter-phantom'
import { SolflareWalletAdapter } from '@solana/wallet-adapter-solflare'
import { StandardWalletAdapter } from '@solana/wallet-standard-wallet-adapter-base'
import { getWallets } from '@wallet-standard/app'
import './rider-wallet.css'

// Connection is separate from the optional, explicitly approved devnet actions.
const registry = getWallets()
const fallback = [new PhantomWalletAdapter(), new SolflareWalletAdapter()]
const adapters = new WeakMap<object, StandardWalletAdapter>()
function installed() {
  const wallets = new Map<string, WalletAdapter>()
  for (const adapter of fallback)
    if (adapter.readyState === WalletReadyState.Installed) wallets.set(adapter.name, adapter)
  for (const wallet of registry.get()) {
    if (
      !wallet.chains.some((chain) => chain.startsWith('solana:')) ||
      !isWalletAdapterCompatibleStandardWallet(wallet)
    )
      continue
    let adapter = adapters.get(wallet)
    if (!adapter) {
      adapter = new StandardWalletAdapter({ wallet })
      adapters.set(wallet, adapter)
    }
    wallets.set(wallet.name, adapter)
  }
  return wallets
}

let active: WalletAdapter | undefined
let address = ''
export function riderAddress() {
  return active?.connected && active.publicKey?.toBase58() === address ? address : ''
}
function endSession() {
  // Clear account-bound state, including any pending countdown or replay.
  if (!active) return
  active = undefined
  address = ''
  location.reload()
}

export function connectedRider() {
  return riderAddress() ? active : undefined
}

export function requireRider() {
  if (!active) return true // guest
  if (riderAddress()) return true
  endSession()
  return false
}

export function walletGate(onConnected: () => void) {
  const dialog = document.createElement('dialog')
  dialog.id = 'rider-wallet'
  dialog.setAttribute('aria-labelledby', 'choose-wallet')
  dialog.innerHTML = `<div class="rider-head"><span>SOLANA / RIDER</span><button type="button" aria-label="Close">×</button></div>
    <h2 id="choose-wallet">Connect wallet</h2>
    <p>Connect to claim test pUSD and publish ride results on Solana devnet. Each transaction needs separate approval.</p>
    <div class="rider-list"></div>
    <p role="status"></p>
    <a href="/demo/">Watch the demo ↗</a>`
  document.body.append(dialog)
  const list = dialog.querySelector<HTMLElement>('.rider-list')!
  const status = dialog.querySelector<HTMLElement>('[role=status]')!
  const close = dialog.querySelector('button')!
  close.onclick = () => dialog.close()
  let pending = false
  dialog.oncancel = (event) => {
    if (pending) event.preventDefault()
  }
  const refresh = () => {
    if (pending || active) return
    list.replaceChildren()
    const choices = installed()
    if (!choices.size) {
      list.innerHTML = `<p>Open this site in your wallet’s browser or install a Solana wallet to play.</p>
        <a href="https://phantom.com/download" target="_blank" rel="noopener">Get Phantom ↗</a>
        <a href="https://www.solflare.com/" target="_blank" rel="noopener">Get Solflare ↗</a>`
      return
    }
    for (const [name, adapter] of choices) {
      const button = document.createElement('button')
      button.textContent = name
      list.append(button)
      button.onclick = async () => {
        if (pending || active) return
        pending = close.disabled = true
        list.querySelectorAll('button').forEach((b) => (b.disabled = true))
        status.textContent = 'Connect in ' + name + '…'
        try {
          await adapter.connect()
          if (!adapter.connected || !adapter.publicKey) throw Error('No account')
          address = adapter.publicKey.toBase58()
          active = adapter
          adapter.once('disconnect', endSession)
          adapter.on('connect', (key) => {
            if (key.toBase58() !== address) endSession()
          })
        } catch {
          status.textContent = 'Wallet not connected. Try again or choose another wallet.'
          pending = close.disabled = false
          refresh()
          return
        }
        dialog.close()
        dialog.remove()
        document.addEventListener('click', (event) => {
          if ((event.target as Element).closest('#disconnect-rider')) {
            const connected = active
            if (connected)
              void connected
                .disconnect()
                .catch(() => {})
                .finally(endSession)
          }
        })
        window.addEventListener('pageshow', requireRider)
        window.addEventListener('focus', requireRider)
        onConnected()
      }
    }
  }
  const stopListening = registry.on('register', refresh)
  registry.on('unregister', (...wallets) => {
    if (active instanceof StandardWalletAdapter && wallets.some((w) => adapters.get(w) === active))
      endSession()
    else refresh()
  })
  for (const adapter of fallback) adapter.on('readyStateChange', refresh)
  dialog.onclose = () => {
    if (!active) return
    stopListening()
    for (const adapter of fallback) adapter.off('readyStateChange', refresh)
  }
  return () => {
    status.textContent = ''
    refresh()
    dialog.showModal()
  }
}
