import { pushId, receiverId, waitForPrice, type Feed } from './sponsored'
import { apiBase } from './network'
import { points } from './score'
import { Buffer } from 'buffer'
import {
  isWalletAdapterCompatibleStandardWallet,
  WalletReadyState,
  type WalletAdapter,
  type SignerWalletAdapter,
  type MessageSignerWalletAdapter,
} from '@solana/wallet-adapter-base'
import { PhantomWalletAdapter } from '@solana/wallet-adapter-phantom'
import { SolflareWalletAdapter } from '@solana/wallet-adapter-solflare'
import { StandardWalletAdapter } from '@solana/wallet-standard-wallet-adapter-base'
import { getWallets } from '@wallet-standard/app'
import { Connection, Transaction, Ed25519Program, Keypair, type PublicKey } from '@solana/web3.js'
import bs58 from 'bs58'
import { ranks, skins } from './progress'
import type { Track, Upload } from './replay'
import type { Order, Mode } from './logic'

globalThis.Buffer ??= Buffer
export const cluster = import.meta.env.VITE_PADO_CLUSTER ?? 'devnet'
if (!['localnet', 'devnet'].includes(cluster)) throw Error('Choose localnet or devnet')
const endpoint =
  import.meta.env.VITE_RPC_URL ||
  (cluster === 'localnet' ? 'http://127.0.0.1:8899' : 'https://api.devnet.solana.com')
export const networkName = cluster.toUpperCase()
const programId = 'H381eRdi3eDgzZMCaUfCwahswDPw8FZ1LG3rMpRz4ye6'
const networkHelp = 'Open your wallet settings, select ' + networkName + ' under Networks, then reconnect.'
export function comparison(pyth: number, display: number) {
  if (!pyth) return 'Pyth · no exit fill'
  const diff = (display / pyth - 1) * 100
  return (
    'Pyth $' +
    pyth.toFixed(4) +
    ' · Binance candles $' +
    display.toFixed(4) +
    ' · ' +
    (Math.abs(diff) > 0.1 ? '⚠ ' : '') +
    (diff >= 0 ? '+' : '') +
    diff.toFixed(3) +
    '%'
  )
}
// Eight independent wallets can hit the public RPC's connection window
// together. Respect Retry-After and desynchronise retries. Reuse the exact
// request body so a retried submission always refers to the same signature.
export const rpc = new Connection(endpoint, {
  commitment:'confirmed',
  disableRetryOnRateLimit:true,
  fetch: async(url, init) => {
    for(let n=0;;n++){
      const response=await fetch(url,init)
      if(response.status!==429 || n===4)return response
      const delay=Math.max(3,Number(response.headers.get('retry-after'))||0,2**n)
      await response.body?.cancel()
      await new Promise(resolve=>setTimeout(resolve,delay*1000+Math.floor(Math.random()*1200)))
    }
  }
})
const local = ['localhost', '127.0.0.1'].includes(location.hostname)
const $ = (id: string) => document.getElementById(id)!
const short = (key: string) => key.slice(0, 6) + '…' + key.slice(-5)
const money = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 6 })
const escape = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
export const txLink = (sig: string) =>
  `<a class="proof" target="_blank" rel="noopener" title="${sig}" href="${cluster === 'devnet' ? 'https://explorer.solana.com/tx/' + sig + '?cluster=devnet' : '/tx/' + sig}">${short(sig)} ↗</a>`
const providers = new Map<string, WalletAdapter>()
const standard = getWallets()
const discover = () => {
  for (const wallet of standard.get())
    if (
      isWalletAdapterCompatibleStandardWallet(wallet) &&
      wallet.chains.some((c) => c.startsWith('solana:'))
    ) {
      const prev = providers.get(wallet.name)
      if (prev instanceof StandardWalletAdapter && prev.wallet === wallet) continue
      providers.set(wallet.name, new StandardWalletAdapter({ wallet }))
    }
}
const ready = async () => {
  if (!providers.size) {
    for (const adapter of [new PhantomWalletAdapter(), new SolflareWalletAdapter()])
      providers.set(adapter.name, adapter)
    standard.on('register', discover)
    if (import.meta.env.DEV && local && cluster === 'localnet' && ['http://127.0.0.1:8899','http://127.0.0.1:38399'].includes(endpoint))
      (await import('./local-wallet')).registerBurner(endpoint)
  }
  discover()
}
type Award = { id: string; name: string; claimed: boolean; mint: string }
type Profile = {
  genesis: string
  sol: number
  active: boolean
  address: string
  handle: string
  initialized: boolean
  wallet: number
  vault: number
  claimed: boolean
  locked: number
  best: number
  runs: number
  survived: number
  earned: number
  shard: boolean
  awards: Award[]
}
type Packet = { pull?: boolean; feed?: Feed; tx: string; blockhash: string; lastValidBlockHeight: number }
type Settlement = {
  entry: number
  displayEntry: number
  displayExit: number
  funding: number
  basePoints?: number
  marketPoints: number
  ridePoints: number
  change: number
  entryTime: number
  outcome: 'survived' | 'liqCrash' | 'liqPrice'
  receipt: string
  net: number
  score: number
  exit: number
  bonus: number
  fees: number
  time: number
}
type Ranking = {
  id: string
  code: string
  place?: number
  total: number
  percentile?: number
}
type Activity = { label: string; signature: string }
export async function post<T>(action: string, body: unknown = {}): Promise<T> {
  if (!local && location.protocol !== 'https:') throw Error('Use HTTPS to connect your wallet.')
  const res = await fetch(apiBase + '/arena/' + action, {
    method: 'POST',
    body: JSON.stringify({ ...(body as object), cluster }),
    credentials: 'include',
    signal: AbortSignal.timeout(action === 'state' ? 3200 : 30000),
  })
  const data = await res.json()
  if (!res.ok) throw Error(data.error)
  return data
}

export class ArenaWallet {
  adapter?: MessageSignerWalletAdapter & SignerWalletAdapter
  profile?: Profile
  active = false
  history: Activity[] = []
  timer = 0
  changed = () => {}
  private sessionKey?: Keypair
  private run = ''
  private queue: { label: string; step: number }[] = []
  private draining?: Promise<void>
  private failure = ''
  private next = 0
  private poll = 0
  private settled?: string
  private scored?: Settlement
  private ranking?: Ranking
  private refunded = false
  private attempts = new Map<string, string>()
  liquidated = false
  entry = 0
  holdRemaining = 60
  private feed?: Feed
  oracles: (Feed & {
    coin: string
    price?: number
    enabled: boolean
    reason?: string
  })[] = []
  async quotes() {
    if (this.profile) this.oracles = await post('oracles')
  }
  skin = 0
  get rank() {
    return ranks.filter((r) => r <= (this.profile?.earned ?? 0)).length
  }
  async records() {
    return this.rows(await post<Activity[]>('history'))
  }
  get ledger() {
    return this.rows(this.history)
  }
  private rows(history: Activity[]) {
    return history
      .map(
        ({ label, signature }) =>
          `<div class="txRow" data-tx="${signature}"><span>${label}</span>${txLink(signature)}</div>`,
      )
      .join('')
  }
  async refresh() {
    this.profile = await post<Profile>('profile')
    if ((await rpc.getGenesisHash()) !== this.profile.genesis) throw Error(networkHelp)
    await this.quotes()
    const index = Number(localStorage.getItem('pado.skin.' + this.profile.address) ?? 0)
    this.skin = skins[index] && (index < this.rank || index >= ranks.length) ? index : 0
    this.changed()
  }
  toast(label: string, signature: string) {
    if (!this.history.some((t) => t.signature === signature)) this.history.push({ label, signature })
    if (this.run) {
      this.chips()
      return
    }
    const el = $('txToast')
    el.hidden = false
    el.innerHTML = `<b>✓</b> ${label} · Confirmed ${txLink(signature)}`
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => (el.hidden = true), 5000)
  }
  chips(status = '') {
    const el = $('gateChips')
    el.innerHTML =
      this.history
        .slice(-3)
        .map((t) => '<div>' + escape(t.label.toUpperCase()) + ' ✓ ' + txLink(t.signature) + '</div>')
        .join('') + (status ? '<div class="pending">' + escape(status) + '</div>' : '')
  }
  async approve(tx: Transaction) {
    const signer = this.adapter
    if (!signer?.publicKey) throw Error('Connect a wallet')
    const message = tx.serializeMessage()
    let signed: Transaction
    if (signer instanceof StandardWalletAdapter && 'solana:signTransaction' in signer.wallet.features) {
      const account = signer.wallet.accounts.find((a) => a.address === signer.publicKey!.toBase58())
      if (!account?.chains.includes(('solana:' + cluster) as any)) throw Error(networkHelp)
      const [result] = await signer.wallet.features['solana:signTransaction'].signTransaction({
        account,
        chain: ('solana:' + cluster) as `solana:${string}`,
        transaction: tx.serialize({
          requireAllSignatures: false,
          verifySignatures: false,
        }),
      })
      signed = Transaction.from(result.signedTransaction)
    } else signed = await signer.signTransaction(tx)
    if (!message.equals(signed.serializeMessage())) throw Error('Wallet changed the order')
    return signed
  }
  async sign(packet: Packet, label: string, session?: Keypair) {
    const signer = this.adapter
    const tx = Transaction.from(Buffer.from(packet.tx, 'base64'))
    const allowed = new Set([
      programId,
      'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
      Ed25519Program.programId.toBase58(),
    ])
    if (
      !signer?.publicKey ||
      !tx.feePayer?.equals(signer.publicKey) ||
      tx.instructions.some((ix) => !allowed.has(ix.programId.toBase58()))
    )
      throw Error('Unexpected wallet or program')
    if (session) {
      if (tx.instructions.length !== 1 || !tx.instructions[0].keys[1]?.pubkey.equals(session.publicKey))
        throw Error('Session signer mismatch')
      tx.partialSign(session)
    }
    const signed = await this.approve(tx)
    if (session) signed.partialSign(session)
    const signature = await rpc.sendRawTransaction(signed.serialize(), {
      preflightCommitment: 'confirmed',
    })
    const confirmed = await rpc.confirmTransaction(
      {
        signature,
        blockhash: packet.blockhash,
        lastValidBlockHeight: packet.lastValidBlockHeight,
      },
      'confirmed',
    )
    if (confirmed.value.err) throw Error('Transaction failed on ' + cluster)
    this.toast(label, signature)
    // A confirmed registration must keep its in-memory signer through an indexer outage.
    void post('record', {
      signature,
      run: session ? this.run : undefined,
    }).catch(() => {})
    return signature
  }
  private clearSession() {
    clearInterval(this.poll)
    this.sessionKey = undefined
    this.run = ''
    this.queue = []
    this.failure = ''
    this.attempts.clear()
  }
  async connect(adapter: WalletAdapter) {
    await adapter.connect()
    if (!adapter.publicKey || !('signMessage' in adapter) || !('signTransaction' in adapter))
      throw Error('Message and transaction signing required')
    const signer = adapter as MessageSignerWalletAdapter & SignerWalletAdapter
    const address = adapter.publicKey.toBase58()
    if (
      adapter instanceof StandardWalletAdapter &&
      !adapter.wallet.accounts
        .find((a) => a.address === address)
        ?.chains.some((c) => c === 'solana:' + cluster)
    )
      throw Error(networkHelp)
    const { nonce, message } = await post<{ nonce: string; message: string }>('nonce', { address })
    const signature = bs58.encode(await signer.signMessage(new TextEncoder().encode(message)))
    await post('login', { nonce, signature })
    this.adapter = signer
    let unsubscribe: (() => void) | undefined
    const changedAccount = (key: PublicKey) => {
      if (key.toBase58() !== address) reset()
    }
    const reset = () => {
      if (this.adapter !== signer) return
      unsubscribe?.()
      adapter.off('connect', changedAccount)
      adapter.off('disconnect', reset)
      this.clearSession()
      this.active = false
      this.adapter = undefined
      this.profile = undefined
      this.history = []
      this.changed()
    }
    if (adapter instanceof StandardWalletAdapter)
      unsubscribe = adapter.wallet.features['standard:events'].on('change', ({ accounts, chains }) => {
        const expected = 'solana:' + cluster
        if (
          (chains && !chains.some((c) => c === expected)) ||
          (accounts && !accounts.some((a) => a.address === address && a.chains.some((c) => c === expected)))
        )
          reset()
      })
    adapter.once('disconnect', reset)
    adapter.on('connect', changedAccount)
    await this.refresh()
    this.history = (await post<Activity[]>('history')).reverse()
  }
  async funds(action: string, label: string, body: unknown = {}) {
    const gas = await post<{ signature?: string }>('gas', {
      recovery: action === 'recover',
    })
    if (gas.signature) this.toast('Local fee credit', gas.signature)
    if (!this.profile?.initialized) {
      await this.sign(await post<Packet>('init'), 'Player initialized')
      await this.refresh()
    }
    const packet = await post<Packet>(action, body)
    if (packet.feed)
      await waitForPrice(rpc, packet.feed, () => {
        $('walletStatus').textContent = 'waiting for fresh price…'
      })
    await this.sign(packet, label)
    if (action === 'recover') this.clearSession()
    await this.refresh()
  }
  private openLabel = 'Open'
  async open(track: Track, mode: Mode, order: Order, gateEntry = false) {
    if (!this.profile?.vault) throw Error('Deposit play pUSD in your wallet first.')
    if (this.profile.active) throw Error('Close your previous session from the wallet menu.')
    if (cluster === 'devnet' && this.profile.sol < 0.02)
      throw Error('Open your wallet profile for the devnet faucet and receiving address.')
    const key = Keypair.generate()
    const packet = await post<Packet & { arena: NonNullable<Track['arena']>; order: Order }>('register', {
      track: track.id,
      gateEntry,
      mode,
      order,
      key: key.publicKey.toBase58(),
    })
    // Check the Borsh Terms against the ticket before handing anything to the wallet.
    const registration = Transaction.from(Buffer.from(packet.tx, 'base64')).instructions[0]
    const data = registration?.data
    const stake = Math.floor(order.stake * 1e6)
    if (
      !data ||
      data.length !== 59 ||
      registration.programId.toBase58() !== programId ||
      !data.subarray(0, 8).equals(Buffer.from([101, 116, 106, 43, 152, 189, 4, 110])) ||
      data.subarray(8, 24).toString('hex') !== packet.arena.run ||
      Number(data.readBigUInt64LE(24)) !== track.seed ||
      data[32] !== ['BTC', 'SOL', 'ETH'].indexOf(track.coin) ||
      data[33] !== (order.product === 'Spot' ? 0 : 1) ||
      Number(data.readBigUInt64LE(34)) > Math.min(Math.round(this.profile.vault * 1e6), stake * 4) ||
      data[42] !== order.leverage ||
      packet.order.leverage !== order.leverage ||
      packet.order.product !== order.product ||
      packet.order.side !== order.side ||
      Math.round(packet.order.stake * 1e6) !== stake
    )
      throw Error('Session does not match this ticket')
    this.feed = this.oracles.find((f) => f.coin === track.coin)
    if (!this.feed) throw Error('Missing Pyth feed')
    this.run = packet.arena.run!
    this.history = []
    this.sessionKey = key
    this.openLabel = 'Open ' + packet.order.side
    this.queue = []
    this.next = 0
    this.failure = ''
    this.attempts.clear()
    this.refunded = this.liquidated = false
    this.settled = this.scored = this.ranking = undefined
    this.entry = 0
    this.holdRemaining = 60
    try {
      await this.sign(packet, 'Session', key)
    } catch (error) {
      this.sessionKey = undefined
      this.run = ''
      throw error
    }
    if (!gateEntry) this.enqueue('Open')
    clearInterval(this.poll)
    const watched = this.run
    this.poll = window.setInterval(
      () =>
        void this.state().catch(() => {
          if (this.run !== watched || this.liquidated || this.settled) return
          this.failure = 'RPC unavailable · riding continues · Unsettled'
          this.chips(this.failure)
        }),
      3500,
    )
    return {
      track: {
        ...track,
        arena: packet.arena,
        preset: packet.order,
        limit: 1800,
      },
      order: packet.order,
    }
  }
  async cancelEmpty() {
    clearInterval(this.poll)
    await this.transact('end', 'Session refund')
    this.clearSession()
    await this.refresh()
  }
  async state() {
    const run = this.run
    const status = await post<{ status: number; entry: number; holdRemaining: number }>('state', {
      run,
    })
    if (this.run !== run) return
    this.entry = status.entry
    this.holdRemaining = status.holdRemaining
    if (status.status === 2) {
      this.liquidated = true
      this.queue = []
      this.failure = ''
      this.chips('Price liquidation confirmed')
    }
  }
  enqueue(label: string) {
    if (this.liquidated) return
    this.queue.push({ label, step: this.next++ })
    if (!this.failure) void this.drain()
  }
  drain() {
    return (this.draining ??= (async () => {
      while (this.queue.length) {
        const { label, step } = this.queue[0]
        try {
          await this.transact('gate', label === 'Open' ? this.openLabel : label, { step, label })
          this.queue.shift()
          void this.state().catch(() => {})
        } catch (error) {
          if (this.liquidated) return
          this.failure = error instanceof Error ? error.message : 'Gate failed'
          this.chips(this.failure + ' · Unsettled')
          return
        }
      }
    })().finally(() => {
      this.draining = undefined
    }))
  }
  async transact(action: string, label: string, body: object = {}) {
    const id = action + JSON.stringify('step' in body ? body.step : '')
    const run = this.run,
      key = this.sessionKey
    if (!key) throw Error('Session unavailable')
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        this.chips(label + ' · pending')
        const prior = this.attempts.get(id)
        if (prior) {
          const status = (
            await rpc.getSignatureStatus(prior, {
              searchTransactionHistory: true,
            })
          ).value
          if (status && !status.err && ['confirmed', 'finalized'].includes(status.confirmationStatus ?? '')) {
            await post('record', { signature: prior, run })
            this.toast(label, prior)
            return prior
          }
        }
        const packet = await post<Packet & { signature?: string; detail?: Settlement }>(action, {
          ...body,
          run,
        })
        if (packet.detail) {
          this.scored = packet.detail
          const d = packet.detail
          const card = $('cashPrices')
          if (card)
            card.innerHTML =
              'Entry · ' +
              comparison(d.entry, d.displayEntry) +
              '<br>Exit · ' +
              comparison(d.exit, d.displayExit)
        }
        let signature = packet.signature
        if (!signature) {
          const priceNeeded =
            (action === 'gate' && ['Open', 'Add'].includes((body as any).label)) ||
            (action === 'settle' && label !== 'Crash')
          if (priceNeeded && !packet.pull) {
            if (!this.feed) throw Error('Missing Pyth feed')
            await waitForPrice(rpc, this.feed, () => {
              const message = 'waiting for fresh price…'
              this.chips(message)
              const card = $('cashPrices')
              if (card) card.textContent = message
            })
          }
          const tx = Transaction.from(Buffer.from(packet.tx, 'base64'))
          if (
            !tx.feePayer?.equals(key.publicKey) ||
            tx.instructions.some(
              (i) =>
                i.programId.toBase58() !== programId &&
                !i.programId.equals(Ed25519Program.programId) &&
                !(
                  packet.pull &&
                  priceNeeded &&
                  [receiverId, pushId].includes(String(i.programId)) &&
                  !i.keys.some((k) => k.pubkey.equals(key.publicKey))
                ),
            )
          )
            throw Error('Unexpected gate transaction')
          tx.partialSign(key)
          signature = bs58.encode(tx.signature!)
          this.attempts.set(id, signature)
          await rpc.sendRawTransaction(tx.serialize(), {
            preflightCommitment: 'confirmed',
            maxRetries: 2,
          })
          const result = await rpc.confirmTransaction(
            {
              signature,
              blockhash: packet.blockhash,
              lastValidBlockHeight: packet.lastValidBlockHeight,
              abortSignal: AbortSignal.timeout(12000),
            },
            'confirmed',
          )
          if (result.value.err) throw Error('Transaction rejected by ' + cluster)
        }
        await post('record', { signature, run })
        this.toast(label, signature)
        return signature
      } catch (e) {
        const message = e instanceof Error ? e.message : 'RPC timeout'
        if (action === 'end' && this.attempts.has(id) && message.includes('Session ended')) {
          const signature = this.attempts.get(id)!
          const confirmed = (
            await rpc.getSignatureStatus(signature, {
              searchTransactionHistory: true,
            })
          ).value
          if (
            confirmed &&
            !confirmed.err &&
            ['confirmed', 'finalized'].includes(confirmed.confirmationStatus ?? '')
          ) {
            this.toast(label, signature)
            return signature
          }
        }
        const reason = message.match(/Error Message: ([^\n]+)/)?.[1] ?? message.slice(0, 95)
        const failure = label + ' failed · ' + reason
        if (attempt || message.includes('still stale')) throw Error(failure)
        this.chips(failure + ' · retrying')
        await new Promise((resolve) => setTimeout(resolve, 1100))
      }
    }
    throw Error('Unsettled')
  }
  async settle(upload: Upload, retry = false) {
    clearInterval(this.poll)
    if (retry) this.failure = ''
    if (!this.failure) await this.drain()
    if (this.failure && !this.failure.startsWith('RPC unavailable')) await this.state().catch(() => {})
    if (this.failure) throw Error(this.failure)
    this.settled ??= await this.transact(
      'settle',
      upload.result.trades[0]?.lost ? 'Crash' : this.liquidated ? 'Liquidated' : 'Cash out',
      { upload },
    )
    const signature = this.settled
    if (!this.ranking) {
      await this.transact('score', 'Run Score', { signature })
      this.ranking = await post<Ranking>('confirm', {
        run: this.run,
        signature,
      })
    }
    const detail = this.scored!,
      ranking = this.ranking
    if (!this.refunded) {
      await this.transact('end', 'Session refund')
      this.refunded = true
      this.clearSession()
    }
    await this.refresh()
    return { detail, signature, ranking }
  }
  async show(popup: (id: string, title: string, body: string) => void, close: () => void) {
    await ready()
    const again = () => void this.show(popup, close)
    const p = this.profile
    const meta = '<div class="walletMeta"><i></i> Solana · ' + networkName + '</div>'
    const note = '<div id="walletStatus" role="status">pUSD is play money, no value.</div>'
    const task = async (label: string, work: () => Promise<void>) => {
      const el = $('walletStatus')
      el.textContent = label + '…'
      const btns = document.querySelectorAll<HTMLButtonElement>('#walletBody button:enabled')
      btns.forEach((b) => (b.disabled = true))
      try {
        await work()
        if (el.isConnected && !$('shade').hidden) again()
      } catch (e) {
        if (el.isConnected) {
          btns.forEach((b) => (b.disabled = false))
          el.textContent = e instanceof Error ? e.message : 'Try again'
          el.classList.add('problem')
        }
      }
    }
    if (!p) {
      popup(
        'wallet',
        'Connect wallet<em>.</em>',
        `<div id="walletBody">${meta}
        <p>Sign in with Solana to ride for verified results and collect trophies. Practice is available without a wallet.</p>
        <div id="providers"></div>${note}</div>`,
      )
      const brands = new Set(['Phantom', 'Solflare', 'Backpack', ...providers.keys()])
      for (const name of brands) {
        const adapter = providers.get(name),
          available = adapter?.readyState === WalletReadyState.Installed
        const button = document.createElement('button')
        button.className = 'provider' + (available ? ' detected' : '')
        const icon = adapter
          ? '<img alt="" src="' + escape(adapter.icon) + '">'
          : '<i data-bag><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 6V4q0-2 3-2t3 2v2M5 11q0-6 7-6t7 6v9q0 2-2 2H7q-2 0-2-2zM5 14h14M15 14v3"/></svg></i>'
        button.innerHTML =
          icon +
          '<strong>' +
          escape(name) +
          '</strong><span>' +
          (available ? 'Connect →' : 'Not detected') +
          '</span>'
        button.onclick = () =>
          void task('Approve the sign-in message', async () => {
            if (!adapter || adapter.readyState !== WalletReadyState.Installed)
              throw Error('Enable ' + name + ' in this browser and reopen the wallet menu.')
            await this.connect(adapter)
          })
        $('providers').append(button)
      }
      return
    }
    popup(
      'wallet',
      'Rider profile<em>.</em>',
      `<div id="walletBody">${meta}
      <div class="address">${p.address}</div>
      ${cluster === 'devnet' && p.sol < 0.02 ? '<p>Add at least 0.02 devnet SOL for fees to the address above. <a class="proof" target="_blank" rel="noopener" href="https://faucet.solana.com">Open Solana faucet ↗</a></p>' : ''}
      <div class="walletInput"><input id="handle" autocomplete="off" placeholder="@handle" aria-label="Handle" maxlength="16" value="${p.handle ? '@' + p.handle : ''}"><button id="saveHandle">Save handle</button></div>
      <div class="walletStats"><div><small>Rank ${this.rank}</small>${points(p.best)} best pts</div><div><small>${p.runs} runs</small>${p.survived} survived</div><div><small>Insurance</small>${p.shard ? '◆ Ready' : '◇ Empty'}</div></div>
      <div class="funds"><div class="row"><b>pUSD</b><span>Play money, no value</span></div>
      <div class="row"><div><small>Wallet</small>${money(p.wallet)}</div><div><small>Vault</small>${money(p.vault)}</div><div><small>Locked</small>${money(p.locked)}</div></div>
      <button id="faucet" ${p.claimed ? 'disabled' : ''}>${p.claimed ? '✓ Claimed today · resets 00:00 UTC' : 'Get 1,000 play pUSD'}</button>
      <div class="walletInput"><input id="transfer" aria-label="Transfer amount" type="number" min="0.000001" step="0.000001" value="1000"><button id="deposit">Deposit</button><button id="withdraw">Withdraw</button></div></div>
      ${p.active ? '<button class="secondary" id="recover">Close abandoned session</button>' : ''}
      <button id="modeWallet" class="primary">${this.active ? 'Practice without a wallet' : 'Practice (unranked) · On-chain'}</button>
      ${note}<div class="walletExtras"><small>Garage</small>${skins.map((name, i) => `<button data-paint="${i}" ${i < ranks.length && i >= this.rank ? 'disabled' : ''}>${name}${i === this.skin ? ' ✓' : ''}</button>`).join('')}
      <small>Trophies · Token-2022</small>${p.awards.map((award, i) => `<div class="row"><span>${escape(award.name)}</span>${award.claimed ? '<b title="' + award.mint + '">◆ Minted</b>' : '<button data-award="' + i + '">Claim trophy</button>'}</div>`).join('') || 'Complete a verified ride to earn a daily trophy.'}</div>
      ${this.ledger}<button id="disconnect" class="secondary">Disconnect</button></div>`,
    )
    $('saveHandle').onclick = () =>
      void task('Saving', async () => {
        this.profile = await post<Profile>('handle', {
          handle: ($('handle') as HTMLInputElement).value,
        })
        this.changed()
      })
    for (const action of ['faucet', 'deposit', 'withdraw', 'recover']) {
      const btn = $(action)
      if (!btn) continue
      btn.onclick = () => {
        if (
          action === 'recover' &&
          !confirm('Close any open stake at Pyth and end the session without a practice score?')
        )
          return
        void task('Confirm in your wallet', () =>
          this.funds(action, action[0].toUpperCase() + action.slice(1), {
            amount: +($('transfer') as HTMLInputElement).value,
          }),
        )
      }
    }
    document.querySelectorAll<HTMLButtonElement>('[data-award]').forEach(
      (b) =>
        (b.onclick = () =>
          void task('Minting trophy', () =>
            this.funds('claim', 'Trophy minted', {
              id: p.awards[Number(b.dataset.award)].id,
            }),
          )),
    )
    document.querySelectorAll<HTMLButtonElement>('[data-paint]').forEach(
      (b) =>
        (b.onclick = () => {
          this.skin = Number(b.dataset.paint)
          localStorage.setItem('pado.skin.' + p.address, String(this.skin))
          again()
        }),
    )
    $('modeWallet').onclick = () => {
      if (!this.active && p.vault < 1.001) {
        $('walletStatus').textContent = 'Deposit play pUSD to ride on-chain.'
        return
      }
      this.active = !this.active
      this.changed()
      close()
    }
    $('disconnect').onclick = () =>
      void task('Signing out', async () => {
        await post('logout')
        await this.adapter?.disconnect()
        close()
      })
  }
}
