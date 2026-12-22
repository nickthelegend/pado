import { Connection, PublicKey, type TransactionInstruction } from '@solana/web3.js'
import {
  getAssociatedTokenAddressSync as ata,
  createAssociatedTokenAccountIdempotentInstruction as createAta,
  TOKEN_2022_PROGRAM_ID as gearProgram,
  TOKEN_PROGRAM_ID,
  getTokenGroupMemberState,
  unpackMint,
} from '@solana/spl-token'
import { api, bn, connect, esc, ix, link, markets, num, pda, read, short, signBase } from './rollup'
import { api as request } from './network'
import { rpc, cluster } from './wallet'
import { action, el } from './live'
import { qaRun } from './heat-display'
import deployment from '../deployments/devnet.json'
import { er, marketHealth, id } from './rollup'
import sales from '../qa/v9/devnet.json'
import dev from '../deployments/store-devnet.json'
import { catalog } from './catalog'
import { address, seed } from '../chain/wardrobe'
const day = Math.floor(Date.now() / 86400000)
const fmt = (n: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 }).format(n)
const title = (heading: string, caption: string) =>
  '<small>' + esc(caption) + '</small><h1>' + heading + '</h1>'
const row = (left: string, right: string) =>
  '<div class="line10"><b>' + left + '</b><span>' + right + '</span></div>'
const stat = (label: string, n: string) =>
  '<div class="panel10 metric10"><small>' + label + '</small><h2>' + n + '</h2></div>'
const policy = () => read(rpc, 'shopPolicy', pda('shop'))
async function chain(body: HTMLElement) {
  const v14 = deployment.v14
  const current =
    cluster === 'devnet' && v14?.heat
      ? '<section id="release14"><h2>v14 devnet receipts</h2>' +
        row('Program upgrade · slot ' + v14.slot, link(deployment.signatures.upgradeV14, false, 'Upgrade')) +
        row(
          '<a href="/heats?heat=' + v14.heat.address + '">SOL Race · ' + v14.heat.riders.length + ' BOTs</a>',
          link(v14.heat.result, false, 'Settlement'),
        ) +
        '</section>'
      : ''
  const v12 = deployment.v12
  const proof =
    cluster === 'devnet' && v12?.heat && v12?.daily
      ? '<section id="release12"><h2>v12 devnet receipts</h2>' +
        row('Program upgrade · slot ' + v12.slot, link(deployment.signatures.upgradeV12, false, 'Upgrade')) +
        [v12.heat, v12.daily]
          .map((run) =>
            row(
              '<a href="/heats?heat=' +
                run.address +
                '">' +
                (run.riders.length === 1 ? 'Daily · BOT' : 'SOL Race · 8 BOTs') +
                '</a>',
              link(run.result, false, 'Settlement'),
            ),
          )
          .join('') +
        '</section>'
      : ''
  body.innerHTML =
    title('On chain', cluster + ' · Solana × MagicBlock') +
    '<section class="panel10" id="networkState">Reading program and keeper…</section>' +
    current +
    proof +
    '<h2>Five-second candles</h2><section id="candleState">Checking the rollup…</section>' +
    '<p id="observedAt"></p><h2>Recent heats</h2><section id="recent10">Reading settlement receipts…</section>' +
    '<h2>How a heat settles</h2><p>Each rider reserves play pUSD on Solana. The rollup checks controls, five-second candles and price risk. A Magic Action checks Pyth, pays the vaults, ranks riders by Run Score and awards a medal if the winner reaches 400 points.</p>'
  const account = (key: PublicKey) =>
    '<a target="_blank" rel="noopener" href="https://explorer.solana.com/address/' +
    key +
    (cluster === 'devnet'
      ? '?cluster=devnet'
      : '?cluster=custom&customUrl=' + encodeURIComponent(rpc.rpcEndpoint)) +
    '">' +
    short(key) +
    ' ↗</a>'
  const refresh = async () => {
    const currentDay = Math.floor(Date.now() / 86400000)
    const [config, drop, keeper, shop, executable, slot] = await Promise.all([
      read(rpc, 'config', pda('config')),
      read(rpc, 'dropSeed', pda('drop', num(currentDay))),
      read(er, 'crankKeeper', pda('keeper')),
      policy(),
      rpc.getAccountInfo(id),
      rpc.getSlot(),
    ])
    const schedule = await request<{ nextRenewal: string | null }>('/cranks').catch(() => null)
    const next = schedule?.nextRenewal ?? (deployment as any).v11?.renewal?.nextRenewal
    el('networkState').innerHTML =
      row(
        'Arena · ' +
          (!executable?.executable || !config ? 'Unavailable' : config.paused ? 'Paused' : 'Active'),
        account(id),
      ) +
      row('Keeper · ' + (keeper ? 'On rollup' : 'Unavailable'), account(pda('keeper'))) +
      row(
        'Next crank renewal',
        next
          ? (Date.parse(next) < Date.now() ? 'Overdue · ' : '') +
              new Date(next).toISOString().slice(0, 16).replace('T', ' ') +
              ' UTC' +
              (schedule?.nextRenewal ? '' : ' · last recorded')
          : 'Schedule unavailable',
      ) +
      row(
        'Daily · ' + (Number(drop?.slot) ? 'VRF revealed at slot ' + Number(drop.slot) : 'Pending'),
        account(pda('drop', num(currentDay))),
      ) +
      row('Store policy · ' + (shop ? 'Configured' : 'Pending'), account(pda('shop')))
    const health = await marketHealth()
    el('candleState').innerHTML = health
      .map((m) =>
        row(
          m.coin +
            ' · ' +
            (m.live
              ? '$' + fmt(m.teePrice) + ' · ' + Math.max(0, m.observed - m.teePublished) + 's ago'
              : 'Awaiting fresh tick'),
          m.closes + ' closes · ' + (m.enabled ? 'Pyth ready' : 'Race only · ' + m.reason),
        ),
      )
      .join('')
    el('observedAt').textContent =
      'Solana slot ' + slot + ' · Checked ' + new Date().toISOString().slice(11, 19) + ' UTC'
  }
  let busy = false
  const check = async () => {
    if (busy || document.hidden) return
    busy = true
    try {
      await refresh()
    } catch {
      el('candleState').textContent = 'Live data unavailable. Retrying in 10 seconds.'
      el('networkState').textContent = 'Network check failed.'
      el('observedAt').textContent = ''
    } finally {
      busy = false
    }
  }
  void check()
  const timer = setInterval(check, 10000)
  addEventListener('pagehide', () => clearInterval(timer), { once: true })
  if (!(await rpc.getAccountInfo(pda('keeper')))) {
    el('recent10').textContent = 'Setup required: Live Heat keeper on ' + cluster + '.'
    return
  }
  const list = (await (api.account as any).heat.all())
    .filter((x: any) => x.account.state === 3)
    .sort((a: any, b: any) => Number(b.account.start) - Number(a.account.start))
    .slice(0, 6)
  const receipts = await Promise.all(
    list.map(async ({ account: h, publicKey: key }: any) => {
      const sig = (await rpc.getSignaturesForAddress(key, { limit: 10 })).find((t) => !t.err)
      return row(
        '<a href="/heats?heat=' +
          key +
          '">' +
          esc(Number(h.nonce) === Number(h.day) ? 'Daily' : h.title || 'Race') +
          ' · ' +
          markets[h.market] +
          ' · ' +
          h.count +
          (qaRun(key) ? (h.count === 1 ? ' BOT' : ' BOTs') : h.count === 1 ? ' rider' : ' riders') +
          (h.rows.slice(0, h.count).every((r: any) => r.status === 4) ? ' · Expired' : '') +
          '</a>',
        sig ? link(sig.signature) : 'Receipt unavailable',
      )
    }),
  )
  el('recent10').innerHTML =
    receipts.join('') || '<p class="empty10">No settled heats yet. <a href="/heats">Browse lobbies ↗</a></p>'
}
async function business(body: HTMLElement) {
  body.innerHTML =
    title('Business', 'Devnet · play tokens only') +
    '<p>QA wallets tested checkout and resale. No customer revenue. Only confirmed payments to the store count as primary proceeds.</p>' +
    '<section id="sales10">Checking Solana receipts…</section><h2>Devnet treasury</h2><div id="balances10">Reading balances…</div>' +
    '<p>The treasury also pays for deployments. Its balance includes funding, returned rent and network costs. Resales between QA wallets are separate from store proceeds.</p>' +
    '<a class="cta10" href="/sponsor">Browse sponsor dates</a>'
  const net = new Connection('https://api.devnet.solana.com', 'confirmed'),
    owner = new PublicKey(dev.treasury)
  if ((await net.getGenesisHash()) !== dev.genesis) throw Error('Wrong devnet genesis')
  const current = (deployment as { v10c?: { commerce?: { rows: { sig: string }[] } } }).v10c?.commerce
  const signatures = new Set([
    ...(current?.rows.map((t) => t.sig) ?? []),
    ...sales.transactions.filter((t) => ['purchase', 'resale'].includes(t.stage)).map((t) => t.signature),
  ])
  const results = await Promise.allSettled(
    [...signatures].map(async (sig) => {
      const receipt = await net.getParsedTransaction(sig, {
        maxSupportedTransactionVersion: 0,
        commitment: 'confirmed',
      })
      if (!receipt?.meta || receipt.meta.err) throw Error('Receipt unavailable')
      const keys = receipt.transaction.message.accountKeys
      const list = receipt.transaction.message.instructions.flatMap((i) => ('parsed' in i ? [i] : []))
      const tx = list.find((i) => i.program === 'system' && i.parsed.type === 'transfer')?.parsed.info
      const gear = list.find(
        (i) =>
          i.programId.equals(gearProgram) &&
          i.parsed.info?.mint === dev.mints.a8 &&
          ['mintToChecked', 'transferCheckedWithFee'].includes(i.parsed.type),
      )?.parsed
      if (
        !tx ||
        !gear ||
        !keys.some((k) => k.signer && String(k.pubkey) === tx.source) ||
        !Number.isSafeInteger(tx.lamports) ||
        tx.lamports <= 0
      )
        throw Error('Unverified purchase')
      const primary = gear.type === 'mintToChecked'
      if (primary && (tx.destination !== dev.treasury || gear.info.mintAuthority !== dev.authority))
        throw Error('Unverified treasury')
      const dest = gear.info.account ?? gear.info.destination
      const balance = receipt.meta.postTokenBalances?.find(
        (b) => String(keys[b.accountIndex]?.pubkey) === dest,
      )
      if (balance?.owner !== tx.source || balance?.mint !== dev.mints.a8)
        throw Error('Buyer inventory mismatch')
      if (!primary && gear.info.authority !== tx.destination) throw Error('Seller mismatch')
      return { sig, primary, amount: tx.lamports, fee: receipt.meta.fee, slot: receipt.slot }
    }),
  )
  const verified = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
  const primary = verified.filter((t) => t.primary)
  const sol = (lamports: number) => (lamports / 1e9).toFixed(9) + ' SOL'
  el('sales10').innerHTML =
    (verified.length
      ? '<div class="grid10">' +
        stat('Verified purchases', String(primary.length)) +
        stat('QA proceeds', sol(primary.reduce((s, r) => s + r.amount, 0))) +
        stat('Network fees', fmt(verified.reduce((s, r) => s + r.fee, 0)) + ' lamports') +
        '</div><h2>Devnet receipts</h2>' +
        verified
          .map((t) =>
            row(
              '<a href="https://explorer.solana.com/tx/' +
                t.sig +
                '?cluster=devnet" target="_blank" rel="noopener">Aurora · ' +
                (t.primary ? 'primary' : 'QA resale') +
                ' ↗</a>',
              sol(t.amount) + ' · slot ' + t.slot,
            ),
          )
          .join('')
      : '') +
    (verified.length < signatures.size
      ? '<p class="error10">' +
        (signatures.size - verified.length) +
        ' receipts unavailable or unverified. Excluded from totals. <a href="">Retry</a></p>'
      : '')
  try {
    const [balance, accounts] = await Promise.all([
      net.getBalance(owner),
      net.getTokenAccountsByOwner(owner, { mint: new PublicKey(dev.usdc) }),
    ])
    el('balances10').innerHTML = row(
      short(owner),
      sol(balance) +
        ' · ' +
        fmt(accounts.value.reduce((n, t) => n + Number(t.account.data.readBigUInt64LE(64)), 0) / 1e6) +
        ' USDC',
    )
  } catch {
    el('balances10').innerHTML = '<p class="error10">Current balances unavailable. <a href="">Retry</a></p>'
  }
}
const payment = (cfg: any, buyer: PublicKey) => ({
  buyer,
  source: ata(cfg.usdc, buyer),
  shop: pda('shop'),
  treasury: ata(cfg.usdc, cfg.treasury),
  tokenProgram: TOKEN_PROGRAM_ID,
})
async function paid(
  parts: Promise<TransactionInstruction>[] | Array<Promise<TransactionInstruction> | TransactionInstruction>,
) {
  const sig = await signBase(parts)
  el('receipt10').innerHTML = link(sig, false, 'Confirmed · view receipt')
  el('receipt10').scrollIntoView({ behavior: 'smooth', block: 'center' })
}
async function sponsor(body: HTMLElement) {
  body.innerHTML =
    title('Sponsor a day', cluster + ' / test USDC') +
    '<p>Reserve a UTC day on the start gantry or candle ridge. All artwork remains Pado house ads. There are no external sponsors or guaranteed impressions. Each reservation is a single on-chain payment.</p><div class="grid10">' +
    stat('Start gantry', '25 USDC') +
    stat('Candle ridge', '15 USDC') +
    '</div><div id="receipt10"></div><h2>Upcoming dates</h2><div id="slots10"><p role="status">Checking reservations…</p></div>'
  const cfg = await policy()
  const dates = Array.from({ length: 14 }, (_, i) => ({ date: day + 1 + Math.floor(i / 2), slot: i % 2 }))
  const addresses = dates.map(({ date, slot }) => pda('booking', num(date), [slot]))
  const booked = cfg ? await rpc.getMultipleAccountsInfo(addresses) : []
  el('slots10').innerHTML = dates
    .map(({ date, slot }, i) =>
      row(
        new Date(date * 86400000).toISOString().slice(0, 10) + ' · ' + ['Gantry', 'Candle ridge'][slot],
        '<button id="book' +
          i +
          '" ' +
          (!cfg || booked[i] ? 'disabled' : '') +
          '>' +
          (booked[i] ? 'Booked' : !cfg ? 'Unavailable' : 'Reserve · ' + [25, 15][slot] + ' USDC') +
          '</button>',
      ),
    )
    .join('')
  if (!cfg) throw Error('Setup required: shop policy on ' + cluster + '. Booking is disabled.')
  dates.forEach(({ date, slot }, i) =>
    action('book' + i, async () => {
      const buyer = await connect()
      await paid([
        ix('bookSlot', { buyer, payment: payment(cfg, buyer), booking: addresses[i] }, bn(date), slot),
      ])
      el('book' + i).replaceWith('Booked')
    }),
  )
}
const ask = (id: string) => {
  const price = (el(id) as HTMLInputElement).value
  if (!/^\d+(\.\d{1,6})?$/.test(price) || Number(price) < 0.00002 || Number(price) > 1e6)
    throw Error('Enter 0.000020 to 1,000,000 USDC.')
  return bn(Math.round(Number(price) * 1e6))
}
async function resale(body: HTMLElement) {
  body.innerHTML =
    title('Gear exchange', cluster + ' / escrow') +
    '<p>Sellers keep 95% of the price in test USDC. The treasury receives 5%.</p><details><summary>Gear transfers and escrow fees</summary><p>Deposit one transferable cosmetic. Original Token-2022 fees take 5% of gear on deposit and another 5% on withdrawal. Trades inside escrow keep the gear balance intact. Cancel a listing to wear the gear in escrow.</p></details><div id="receipt10"></div><button id="manage10" class="main10">Connect to manage gear</button><div id="owned10"></div><h2>Listings</h2><div id="list10">Reading exchange…</div>'
  const cfg = await policy()
  if (!cfg) {
    el('manage10').hidden = true
    el('list10').textContent = 'Setup required: escrow is unavailable on ' + cluster + '.'
    return
  }
  async function refresh(owner?: PublicKey) {
    const list = (await (api.account as any).listing.all()).filter(
      (r: any) =>
        Number(r.account.units) > 0 &&
        (Number(r.account.ask) || r.account.owner.equals(owner ?? PublicKey.default)),
    )
    el('list10').innerHTML =
      list
        .map(({ account: l }: any, i: number) =>
          row(
            esc(l.code) + ' · ' + fmt(Number(l.units) / 1e6) + ' gear · ' + short(l.owner),
            l.owner.equals(owner ?? PublicKey.default)
              ? '<input id="price' +
                  i +
                  '" aria-label="USDC asking price" value="' +
                  Number(l.ask) / 1e6 +
                  '"><button id="edit' +
                  i +
                  '">Set price</button><button id="cancel' +
                  i +
                  '">Cancel</button><button id="take' +
                  i +
                  '">Withdraw</button>'
              : '<button id="buy' + i + '">Buy · ' + fmt(Number(l.ask) / 1e6) + ' USDC</button>',
          ),
        )
        .join('') || '<p class="empty10">No gear listed yet. <a href="/?shop=1">Visit the shop ↗</a></p>'
    list.forEach(({ account: l, publicKey: listing }: any, i: number) => {
      const custody = pda('custody', listing)
      if (owner && l.owner.equals(owner)) {
        for (const key of ['edit', 'cancel'])
          action(key + i, async () => {
            await paid([ix('reprice', { owner, listing }, key === 'cancel' ? bn(0) : ask('price' + i))])
            await refresh(owner)
          })
        action('take' + i, async () => {
          const destination = ata(l.mint, owner, false, gearProgram)
          await paid([
            createAta(owner, destination, owner, l.mint, gearProgram),
            ix('redeemGear', { owner, listing, custody, mint: l.mint, destination, gearProgram }),
          ])
          await refresh(owner)
        })
      } else
        action('buy' + i, async () => {
          const buyer = await connect(),
            proceeds = ata(cfg.usdc, l.owner)
          await paid([
            createAta(buyer, proceeds, l.owner, cfg.usdc),
            ix('buyGear', { payment: payment(cfg, buyer), listing, proceeds }, l.version, l.ask),
          ])
          await refresh(buyer)
        })
    })
    if (!owner) return
    const accounts = await rpc.getParsedTokenAccountsByOwner(owner, { programId: gearProgram })
    const goods = []
    for (const { account, pubkey: source } of accounts.value) {
      const info = account.data.parsed.info
      if (Number(info.tokenAmount.amount) <= 554017) continue
      const mint = new PublicKey(info.mint)
      const itemInfo = await rpc.getAccountInfo(mint)
      const group = getTokenGroupMemberState(unpackMint(mint, itemInfo, gearProgram))
      const serial = group ? Number(group.memberNumber) : 0
      for (const item of catalog.filter(
        (item) => !item.bound && (item.rarity === 'Legendary') === !!serial,
      )) {
        if (mint.equals(await address(cfg.issuer, item.id, serial)))
          goods.push({ source, mint, code: seed(item.id, serial), name: item.name })
      }
    }
    el('owned10').innerHTML =
      '<h2>Your wallet</h2>' +
      (goods
        .map((item, i) =>
          row(
            esc(item.name),
            '<input aria-label="Asking price in USDC" id="ask' +
              i +
              '" placeholder="USDC"><button id="sell' +
              i +
              '">List in escrow</button>',
          ),
        )
        .join('') || 'No transferable gear with enough units to withdraw.')
    goods.forEach(({ mint, code, source }, i) =>
      action('sell' + i, async () => {
        const nonce = Date.now(),
          listing = pda('listing', owner, num(nonce))
        await paid([
          ix(
            'listGear',
            { seller: owner, source, mint, listing, custody: pda('custody', listing), gearProgram },
            bn(nonce),
            code,
            ask('ask' + i),
          ),
        ])
        await refresh(owner)
      }),
    )
  }
  action('manage10', async () => refresh(await connect()))
  await refresh()
}
export async function pages(body: HTMLElement) {
  if (location.pathname === '/chain') return chain(body)
  if (location.pathname === '/business') return business(body)
  if (location.pathname === '/sponsor') return sponsor(body)
  return resale(body)
}
