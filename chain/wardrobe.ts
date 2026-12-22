// The same deterministic builders run on the server and in the paying wallet.
import { PublicKey, SystemProgram, Transaction, type TransactionInstruction } from '@solana/web3.js'
import {
  ExtensionType as E,
  TOKEN_2022_PROGRAM_ID as token,
  getMintLen,
  getAssociatedTokenAddressSync as ata,
  createInitializeTransferFeeConfigInstruction,
  createInitializeNonTransferableMintInstruction,
  createInitializeMetadataPointerInstruction,
  createInitializeMint2Instruction,
  createInitializeGroupPointerInstruction,
  createInitializeGroupMemberPointerInstruction,
  createAssociatedTokenAccountIdempotentInstruction as createAta,
  createAssociatedTokenAccountInstruction,
  createMintToCheckedInstruction,
  createSetAuthorityInstruction,
  AuthorityType,
  createTransferCheckedInstruction,
  createTransferCheckedWithFeeInstruction,
} from '@solana/spl-token'
import { pack, createInitializeInstruction, createUpdateFieldInstruction } from '@solana/spl-token-metadata'
import {
  createInitializeGroupInstruction,
  createInitializeMemberInstruction,
  TOKEN_GROUP_SIZE,
  TOKEN_GROUP_MEMBER_SIZE,
} from '@solana/spl-token-group'
import {
  editionSize,
  offer,
  season,
  serialLabel,
  type Item,
  type Stock,
  type Inventory,
} from '../src/catalog.ts'
export const usdcDev = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU'
export const one = 1_000_000n,
  cap = one / 20n
export type Currency = 'USDC' | 'SOL'
export function cost(cents: number, currency: Currency, price?: number) {
  if (currency === 'USDC') return cents * 10000
  if (currency !== 'SOL' || !price || price <= 0 || !Number.isFinite(price))
    throw Error('Fresh SOL/USD price unavailable. Try USDC or refresh.')
  return Math.ceil((cents * 1e7) / price)
}
export const seed = (id: string, n = 0) => 's' + season + id + '-' + n
export const address = (auth: PublicKey, id: string, n = 0) =>
  PublicKey.createWithSeed(auth, seed(id, n), token)
export function next(sold: number) {
  if (!Number.isInteger(sold) || sold < 0 || sold >= editionSize) throw Error('Sold out')
  return sold + 1
}
type Config = Pick<Stock, 'authority' | 'treasury' | 'site' | 'usdc'>
export async function prepare(
  item: Item,
  cfg: Config,
  payer: PublicKey,
  rent: (bytes: number) => Promise<number>,
  n = 0,
) {
  const auth = new PublicKey(cfg.authority),
    mint = await address(auth, item.id, n)
  const group = !n && item.rarity === 'Legendary'
  const extensions = [E.MetadataPointer, E.TransferFeeConfig]
  if (item.bound) extensions.push(E.NonTransferable)
  if (group) extensions.push(E.GroupPointer)
  if (n) extensions.push(E.GroupMemberPointer)
  const space = getMintLen(extensions)
  const metadata = {
    mint,
    updateAuthority: auth,
    name: item.name + (n ? ' ' + serialLabel(n) : ''),
    symbol: 'PADO',
    uri: cfg.site + '/kit/' + item.id + '.webp',
    additionalMetadata: [
      ['rider', item.slot === 'Pass' ? 'All' : item.rider],
      ['slot', item.slot],
      ['rarity', item.rarity],
      ['season', season],
    ] as [string, string][],
  }
  const size =
    space + 4 + pack(metadata).length + (group ? 4 + TOKEN_GROUP_SIZE : n ? 4 + TOKEN_GROUP_MEMBER_SIZE : 0)
  const lamports = await rent(size)
  const ix = [
    SystemProgram.createAccountWithSeed({
      fromPubkey: payer,
      basePubkey: auth,
      newAccountPubkey: mint,
      seed: seed(item.id, n),
      lamports,
      space,
      programId: token,
    }),
    createInitializeMetadataPointerInstruction(mint, null, mint, token),
    createInitializeTransferFeeConfigInstruction(mint, null, new PublicKey(cfg.treasury), 500, cap, token),
  ]
  if (item.bound) ix.push(createInitializeNonTransferableMintInstruction(mint, token))
  if (group) ix.push(createInitializeGroupPointerInstruction(mint, null, mint, token))
  if (n) ix.push(createInitializeGroupMemberPointerInstruction(mint, null, mint, token))
  ix.push(
    createInitializeMint2Instruction(mint, 6, auth, null, token),
    createInitializeInstruction({ ...metadata, programId: token, metadata: mint, mintAuthority: auth }),
    ...metadata.additionalMetadata.map(([field, value]) =>
      createUpdateFieldInstruction({ programId: token, metadata: mint, updateAuthority: auth, field, value }),
    ),
  )
  if (group)
    ix.push(
      createInitializeGroupInstruction({
        programId: token,
        group: mint,
        mint,
        mintAuthority: auth,
        updateAuthority: auth,
        maxSize: BigInt(editionSize),
      }),
    )
  if (n)
    ix.push(
      createInitializeMemberInstruction({
        programId: token,
        group: await address(auth, item.id),
        member: mint,
        memberMint: mint,
        memberMintAuthority: auth,
        groupUpdateAuthority: auth,
      }),
    )
  return { ix, mint, lamports, size }
}
export type Order = { id: string; currency: Currency; amount: number; serial?: number; heat?: string; host?: string }
export async function purchase(
  owner: PublicKey,
  cfg: Config,
  order: Order,
  rent: (bytes: number) => Promise<number>,
) {
  const treasury = new PublicKey(cfg.treasury),
    auth = new PublicKey(cfg.authority),
    usdc = new PublicKey(cfg.usdc)
  const tx = new Transaction()
  tx.feePayer = owner
  if (order.amount) {
    if (owner.equals(treasury)) throw Error('Choose a player wallet')
    const split = order.host && order.heat ? Math.floor(order.amount / 10) : 0
    const recipients: [PublicKey, number][] = [[treasury, order.amount - split]]
    if (split) recipients.push([new PublicKey(order.host!), split])
    for (const [recipient, amount] of recipients) {
      if (order.currency === 'SOL')
        tx.add(SystemProgram.transfer({ fromPubkey: owner, toPubkey: recipient, lamports: amount }))
      else
        tx.add(
          createAta(owner, ata(usdc, recipient), recipient, usdc),
          createTransferCheckedInstruction(ata(usdc, owner), usdc, ata(usdc, recipient), owner, amount, 6),
        )
    }
  }
  for (const item of offer(order.id).goods) {
    const n = item.rarity === 'Legendary' ? order.serial : 0
    if (item.rarity === 'Legendary' && !n) throw Error('Missing serial')
    const mint = await address(auth, item.id, n)
    if (n) tx.add(...(await prepare(item, cfg, owner, rent, n)).ix)
    const to = ata(mint, owner, false, token)
    // A bound account is also a one-shot claim guard against competing packets.
    const create = (item.bound ? createAssociatedTokenAccountInstruction : createAta)(
      owner,
      to,
      owner,
      mint,
      token,
    )
    tx.add(create, createMintToCheckedInstruction(mint, to, auth, one, 6, [], token))
    if (n) tx.add(createSetAuthorityInstruction(mint, auth, AuthorityType.MintTokens, null, [], token))
  }
  return tx
}
export function resale(seller: PublicKey, buyer: PublicKey, item: Inventory, lamports = 0) {
  if (seller.equals(buyer) || !PublicKey.isOnCurve(buyer.toBytes())) throw Error('Choose another wallet')
  const mint = new PublicKey(item.mint),
    to = ata(mint, buyer, false, token)
  const amount = BigInt(Math.min(item.amount, Number(one))),
    fee = (amount + 19n) / 20n
  if (amount - fee <= one / 2n) throw Error('Too little would remain to equip this item.')
  const ix: TransactionInstruction[] = [
    createAta(seller, to, buyer, mint, token),
    createTransferCheckedWithFeeInstruction(
      new PublicKey(item.account),
      mint,
      to,
      seller,
      amount,
      6,
      fee,
      [],
      token,
    ),
  ]
  if (lamports) {
    if (!Number.isSafeInteger(lamports) || lamports < 1) throw Error('Invalid asking price')
    ix.push(SystemProgram.transfer({ fromPubkey: buyer, toPubkey: seller, lamports }))
  }
  const tx = new Transaction().add(...ix)
  tx.feePayer = seller
  return tx
}
