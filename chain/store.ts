import { PublicKey, Transaction, type Keypair } from '@solana/web3.js'
import {
  TOKEN_2022_PROGRAM_ID as token,
  unpackAccount,
  unpackMint,
  getTokenGroupState,
  getTokenGroupMemberState,
  getAssociatedTokenAddressSync as ata,
  getTransferFeeConfig,
  getNonTransferable,
} from '@solana/spl-token'
import { checkCluster, local, rpc, signer } from './cluster.ts'
import { inspectFeeds } from './feeds.ts'
import { address, cap, cost, next, one, purchase, usdcDev, type Order } from './wardrobe.ts'
import {
  catalog,
  editionSize,
  offer,
  windowUTC,
  type Stock,
  type Closet,
  type Inventory,
} from '../src/catalog.ts'
import { arena } from './local.ts'
import { readFileSync } from 'node:fs'
export const manifest =
  process.env.PADO_STORE_MANIFEST ??
  (local ? 'server/data/store-local.json' : 'deployments/store-devnet.json')
export const authority = () => {
  const path = process.env.PADO_MINT_AUTHORITY
  if (!path) throw Error('Set PADO_MINT_AUTHORITY to the ignored store signer path')
  return signer(path)
}
export type Registry = Omit<Stock, 'sold' | 'price'> & { mints: Record<string, string> }
export function registry(): Registry {
  const cfg: Registry = JSON.parse(readFileSync(manifest, 'utf8'))
  if (!local && cfg.usdc !== usdcDev) throw Error('Wrong USDC mint')
  return cfg
}
export async function stock(cfg = registry()): Promise<Stock> {
  const genesis = await checkCluster()
  if (cfg.genesis !== genesis) throw Error('Refresh the season mints for this ledger')
  const [prices, accounts] = await Promise.all([
    inspectFeeds(rpc, local && !process.env.PADO_STORE_MANIFEST ? 604800 : 60),
    rpc.getMultipleAccountsInfo(catalog.map((i) => new PublicKey(cfg.mints[i.id]))),
  ])
  const sold: Record<string, number> = {}
  for (const [index, item] of catalog.entries()) {
    const key = await address(new PublicKey(cfg.authority), item.id)
    const row = accounts[index]
    if (!row || String(key) !== cfg.mints[item.id]) throw Error('Season mint missing')
    const mint = unpackMint(key, row, token),
      fee = getTransferFeeConfig(mint)
    if (
      String(mint.mintAuthority) !== cfg.authority ||
      mint.decimals !== 6 ||
      fee?.newerTransferFee.transferFeeBasisPoints !== 500 ||
      fee.newerTransferFee.maximumFee !== cap ||
      String(fee.withdrawWithheldAuthority) !== cfg.treasury ||
      !!getNonTransferable(mint) !== item.bound
    )
      throw Error('Season mint mismatch')
    if (item.rarity === 'Legendary') {
      const group = getTokenGroupState(mint)
      if (group?.maxSize !== BigInt(editionSize) || String(group.updateAuthority) !== cfg.authority)
        throw Error('Edition cap mismatch')
      sold[item.id] = Number(group.size)
    } else sold[item.id] = Number(mint.supply / one)
  }
  const sol = prices.find((p) => p.coin === 'SOL' && p.enabled)
  return { ...cfg, price: sol && 'price' in sol ? sol.price : undefined, sold }
}
export async function holdings(owner: PublicKey, cfg = registry()): Promise<Inventory[]> {
  const { value } = await rpc.getTokenAccountsByOwner(owner, { programId: token })
  const owned: Inventory[] = [],
    other: Inventory[] = []
  for (const { pubkey, account } of value) {
    const a = unpackAccount(pubkey, account, token)
    if (!a.owner.equals(owner) || a.isFrozen || a.amount <= one / 2n) continue
    const mint = String(a.mint),
      item = catalog.find((i) => cfg.mints[i.id] === mint)
    const row = { id: item?.id ?? '', mint, account: String(pubkey), amount: Number(a.amount) }
    if (!item) other.push(row)
    else if (item.rarity !== 'Legendary') owned.push(row)
  }
  for (let start = 0; start < other.length; start += 100) {
    const rows = other.slice(start, start + 100)
    const mints = await rpc.getMultipleAccountsInfo(rows.map((i) => new PublicKey(i.mint)))
    for (const [i, row] of rows.entries()) {
      const mint = unpackMint(new PublicKey(row.mint), mints[i], token),
        member = getTokenGroupMemberState(mint)
      if (!member || mint.mintAuthority || mint.supply > one) continue
      const item = catalog.find((t) => t.rarity === 'Legendary' && cfg.mints[t.id] === String(member.group))
      const serial = Number(member.memberNumber)
      if (
        item &&
        serial > 0 &&
        serial <= editionSize &&
        row.mint === String(await address(new PublicKey(cfg.authority), item.id, serial))
      )
        owned.push({ ...row, id: item.id, serial })
    }
  }
  const a = arena()
  const shop = PublicKey.findProgramAddressSync([Buffer.from('shop')], a.id)[0]
  if (await rpc.getAccountInfo(shop)) {
    const titles = await (a.program.account as any).listing.all([{ memcmp: { offset: 8, bytes: String(owner) } }])
    for (const { publicKey, account: l } of titles) {
      const match = /^s01([a-z0-9]+)-(\d+)$/.exec(l.code)
      if (!match || Number(l.units) <= 500000) continue
      const item = catalog.find(i => i.id === match[1])
      if (!item || item.bound) continue
      const serial = Number(match[2])
      if (!l.mint.equals(await address(new PublicKey(cfg.authority), item.id, serial))) continue
      owned.push({ id:item.id, mint:String(l.mint), account:String(publicKey), listing:String(publicKey), amount:Number(l.units), serial:serial || undefined })
    }
  }
  return owned
}
export function validate(order: Order, s: Stock, closet: Closet, now = Date.now()) {
  if (now < windowUTC[0] || now >= windowUTC[1]) throw Error('Season closed')
  const { goods, cents } = offer(order.id)
  if (order.amount !== (cents ? cost(cents, order.currency, s.price) : 0))
    throw Error('Price changed. Refresh your quote.')
  for (const item of goods) {
    if (item.rarity === 'Legendary' && order.serial !== next(s.sold[item.id]))
      throw Error('Edition changed. Refresh your quote.')
    if (closet.owned.some((i) => i.id === item.id)) throw Error('Already in your Garage')
    if (item.tier && !closet.owned.some((i) => i.id === 'pass')) throw Error('Ride Pass required')
    if (closet.xp < item.xp) throw Error('Keep riding to reach ' + item.xp + ' XP')
  }
}
export async function coSign(tx: Transaction, expected: Transaction, key: Keypair, validHeight: number) {
  if (!tx.serializeMessage().equals(expected.serializeMessage())) throw Error('Unexpected instructions')
  if (
    (await rpc.getBlockHeight('confirmed')) > validHeight ||
    !(await rpc.isBlockhashValid(tx.recentBlockhash!, { commitment: 'confirmed' })).value
  )
    throw Error('Quote expired. Refresh to try again.')
  expected.partialSign(key)
  return expected.serialize({ requireAllSignatures: false }).toString('base64')
}
export const rent = (size: number) => rpc.getMinimumBalanceForRentExemption(size)
export async function checkout(
  owner: PublicKey,
  order: Order,
  progress: { xp: number; trophies: number },
  candidate?: string,
) {
  const key = authority(),
    cfg = registry()
  if (cfg.authority !== String(key.publicKey)) throw Error('Wrong season authority')
  const [s, owned] = await Promise.all([stock(cfg), holdings(owner, cfg)])
  validate(order, s, { ...progress, owned })
  if (order.currency === 'USDC' && order.amount) {
    const account = await rpc.getAccountInfo(ata(new PublicKey(cfg.usdc), owner))
    if (!account || account.data.readBigUInt64LE(64) < BigInt(order.amount))
      throw Error(
        local
          ? 'Not enough local test USDC. Select SOL.'
          : 'Not enough devnet USDC. Get some at faucet.circle.com.',
      )
  }
  if (order.heat !== undefined || order.host !== undefined) {
    if (!order.heat || !order.host || !order.amount || order.host === String(owner))
      throw Error('Invalid referral')
    const a = arena()
    const address = new PublicKey(order.heat)
    const info = await rpc.getAccountInfo(address)
    if (!info?.owner.equals(a.id)) throw Error('Unknown creator heat')
    const h = a.program.coder.accounts.decode('heat', info.data) as any
    if (!h.title || h.state !== 3 || String(h.host) !== order.host ||
        !h.rows.slice(0,h.count).some((r:any) => r.owner.equals(owner)))
      throw Error('Referral requires a completed creator heat and a participating buyer')
  }
  const expected = await purchase(owner, cfg, order, rent)
  // Use a recent but already aged bank hash. A client-side countdown alone cannot shorten validity.
  const tip = await rpc.getSlot('confirmed')
  const slots = await rpc.getBlocks(Math.max(1, tip - 93), Math.max(1, tip - 80), 'confirmed')
  const bank: { blockHeight?: number | null; blockhash: string } | null = slots.length
    ? await rpc.getBlock(slots[0], { transactionDetails: 'none', rewards: false, commitment: 'confirmed' })
    : null
  const block = bank?.blockHeight
    ? { blockhash: bank.blockhash, lastValidBlockHeight: bank.blockHeight + 150 }
    : await rpc.getLatestBlockhash('confirmed')
  expected.recentBlockhash = block.blockhash
  // Never sign client instructions. A supplied packet must match the independently built message byte for byte.
  const tx = candidate ? Transaction.from(Buffer.from(candidate, 'base64')) : expected
  return { ...block, tx: await coSign(tx, expected, key, block.lastValidBlockHeight) }
}
