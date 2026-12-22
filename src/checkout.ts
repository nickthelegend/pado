import { Transaction, PublicKey } from '@solana/web3.js'
import { Buffer } from 'buffer'
import { address, purchase, resale, type Order, usdcDev } from '../chain/wardrobe'
import { type ArenaWallet, cluster, post, rpc } from './wallet'
import { type Stock, type Inventory, type Closet, sku } from './catalog'
import { api } from './network'
import devnet from '../deployments/store-devnet.json'
export const inventory = () => post<Closet>('closet')
type Packet = { blockhash: string; lastValidBlockHeight: number; tx: string }
type Sale = Packet & { seller: string; buyer: string; id: string; mint: string; lamports: number }
type Step = (text: string) => void
function owner(wallet: ArenaWallet) {
  if (!wallet.adapter?.publicKey) throw Error('Connect a wallet')
  return wallet.adapter.publicKey
}
export async function fetchStock() {
  const stock = await api<Stock>('/store')
  if (stock.genesis !== (await rpc.getGenesisHash())) throw Error('Select the matching Solana network')
  if (
    cluster === 'devnet' &&
    (stock.authority !== devnet.authority ||
      stock.treasury !== devnet.treasury ||
      stock.usdc !== usdcDev ||
      stock.site !== devnet.site)
  )
    throw Error('Unknown seller or currency')
  return stock
}
async function submit(
  wallet: ArenaWallet,
  tx: Transaction,
  block: Pick<Packet, 'blockhash' | 'lastValidBlockHeight'>,
  step: Step,
) {
  step('Approve in your wallet…')
  const signed = await wallet.approve(tx)
  step('Confirming on ' + cluster + '…')
  const signature = await rpc.sendRawTransaction(signed.serialize(), { preflightCommitment: 'confirmed' })
  const result = await rpc.confirmTransaction({ ...block, signature }, 'confirmed')
  if (result.value.err) throw Error('Transaction failed. No items changed hands.')
  return signature
}
export async function buy(wallet: ArenaWallet, stock: Stock, order: Order, step: Step) {
  const player = owner(wallet)
  if (cluster === 'localnet') await post('gas')
  const query = new URLSearchParams(location.search), heat = query.get('heat'), host = query.get('host')
  if (order.amount && heat && host && host !== String(player)) order = { ...order, heat, host }
  const packet = await post<Packet>('buy', order)
  const tx = Transaction.from(Buffer.from(packet.tx, 'base64'))
  const expected = await purchase(player, stock, order, (n) => rpc.getMinimumBalanceForRentExemption(n))
  expected.recentBlockhash = packet.blockhash
  if (
    !tx.serializeMessage().equals(expected.serializeMessage()) ||
    !tx.verifySignatures(false) ||
    !tx.signatures.some((s) => s.signature && String(s.publicKey) === stock.authority)
  )
    throw Error('The wallet order does not match this item.')
  return submit(wallet, tx, packet, step)
}
export async function sendItem(
  wallet: ArenaWallet,
  item: Inventory,
  to: string,
  lamports: number,
  step: Step,
) {
  const seller = owner(wallet),
    buyer = new PublicKey(to)
  if (sku(item.id).bound) throw Error('This item stays with you')
  const tx = resale(seller, buyer, item, lamports),
    block = await rpc.getLatestBlockhash('confirmed')
  tx.recentBlockhash = block.blockhash
  if (!lamports) return { signature: await submit(wallet, tx, block, step) }
  step('Approve a private offer in your wallet…')
  const signed = await wallet.approve(tx)
  const sale: Sale = {
    ...block,
    seller: String(seller),
    buyer: to,
    id: item.id,
    mint: item.mint,
    lamports,
    tx: signed.serialize({ requireAllSignatures: false }).toString('base64'),
  }
  return { url: location.origin + '/#offer=' + btoa(JSON.stringify(sale)) }
}
export const readSale = (): Sale | undefined => {
  try {
    if (!location.hash.startsWith('#offer=') || location.hash.length > 4500) return
    const sale = JSON.parse(atob(location.hash.slice(7)))
    if (
      typeof sale.id === 'string' &&
      !sku(sale.id).bound &&
      Number.isSafeInteger(sale.lamports) &&
      sale.lamports > 0
    ) {
      if (
        ![sale.seller, sale.buyer, sale.mint, sale.blockhash].every(
          (k) => typeof k === 'string' && String(new PublicKey(k)) === k,
        )
      )
        return
      if (
        !Number.isSafeInteger(sale.lastValidBlockHeight) ||
        typeof sale.tx !== 'string' ||
        sale.tx.length > 1644
      )
        return
      return sale
    }
  } catch {}
}
export async function offeredItem(sale: Sale) {
  const item = await post<Inventory>('offer', { seller: sale.seller, mint: sale.mint })
  if (item.id !== sale.id || item.mint !== sale.mint) throw Error('Invalid offer')
  return item
}
export async function accept(wallet: ArenaWallet, sale: Sale, stock: Stock, step: Step) {
  const buyer = owner(wallet),
    seller = new PublicKey(sale.seller)
  if (sale.buyer !== String(buyer)) throw Error('Offer addressed to a different wallet')
  const item = await offeredItem(sale)
  const mint = await address(new PublicKey(stock.authority), sale.id, item.serial)
  if (String(mint) !== sale.mint || (sku(sale.id).rarity === 'Legendary' && !item.serial))
    throw Error('Unexpected season mint')
  const tx = Transaction.from(Buffer.from(sale.tx, 'base64'))
  const expected = resale(seller, buyer, item, sale.lamports)
  expected.recentBlockhash = sale.blockhash
  if (
    item.id !== sale.id ||
    !tx.signatures[0].signature ||
    !tx.verifySignatures(false) ||
    !tx.serializeMessage().equals(expected.serializeMessage())
  )
    throw Error('Invalid offer')
  if (!(await rpc.isBlockhashValid(sale.blockhash, { commitment: 'confirmed' })).value)
    throw Error('Offer expired. Ask for a fresh link.')
  if (cluster === 'localnet') await post('gas')
  return submit(wallet, tx, sale, step)
}
