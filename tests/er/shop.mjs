import {
  base,
  admin,
  payer,
  pda,
  ix,
  send,
  day,
  sleep,
  num,
  market,
  bn,
  get,
  signer,
  Keypair,
  assert,
  dir,
  writeFileSync,
  SystemProgram,
} from './common.mjs'
import {
  createInitializeMint2Instruction,
  createAssociatedTokenAccountIdempotentInstruction as createAta,
  getAssociatedTokenAddressSync as ata,
  createMintToCheckedInstruction,
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID as gearProgram,
  MINT_SIZE,
} from '@solana/spl-token'
import { prepare, seed, purchase } from '../../chain/wardrobe.ts'
import { sku } from '../../src/catalog.ts'
export async function commerce(runHeat) {
  const shop = pda('shop'),
    sellerKey = signer('keys/fork/A.json'),
    buyerKey = signer('keys/fork/B.json'),
    seller = sellerKey.publicKey,
    buyer = buyerKey.publicKey
  const mintKey = Keypair.generate(),
    usdc = mintKey.publicKey,
    issuer = Keypair.generate(),
    hostKey = signer('keys/fork/C.json'),
    host = hostKey.publicKey
  const rent = (n) => base.getMinimumBalanceForRentExemption(n)
  const cfg = {
    authority: String(issuer.publicKey),
    treasury: String(admin),
    usdc: String(usdc),
    site: 'http://127.0.0.1:38180',
  }
  await send(
    base,
    'test USDC',
    [
      SystemProgram.createAccount({
        fromPubkey: admin,
        newAccountPubkey: usdc,
        lamports: await rent(MINT_SIZE),
        space: MINT_SIZE,
        programId: TOKEN_PROGRAM_ID,
      }),
      createInitializeMint2Instruction(usdc, 6, admin, null),
      ...[admin, seller, buyer, host].map((key) => createAta(admin, ata(usdc, key), key, usdc)),
      ...[seller, buyer, host].map((key) =>
        createMintToCheckedInstruction(usdc, ata(usdc, key), admin, 100000000, 6),
      ),
    ],
    [payer, mintKey],
  )
  await send(base, 'initShop', ix('initShop', { shop, usdc }, issuer.publicKey, admin))
  const balance = async (key) => Number((await base.getTokenAccountBalance(key)).value.amount)
  const treasury = ata(usdc, admin)
  const pay = (buyer) => ({ buyer, source: ata(usdc, buyer), shop, treasury, tokenProgram: TOKEN_PROGRAM_ID })
  const day1 = day + 1,
    booking = pda('booking', num(day1), [0])
  const book = () =>
    send(base, 'bookSlot', ix('bookSlot', { buyer, booking, payment: pay(buyer) }, bn(day1), 0), [buyerKey])
  await book()
  await assert.rejects(book, /already in use|custom program error/)
  assert.equal(await balance(treasury), 25000000)
  const nonce = Date.now(),
    heat = pda('heat', host, num(nonce))
  await send(
    base,
    'creator heat',
    [
      ix('openHeat', { host, heat, medal: pda('medal', heat) }, bn(nonce), market, 0, 4),
      ix('brandHeat', { heat, payment: pay(host) }, 'Summit Sprint', 0),
    ],
    [hostKey],
  )
  assert.equal(await balance(treasury), 26990000)
  const film = await runHeat(heat)
  const finished = await get(base, 'heat', heat)
  assert(
    finished.host.equals(host) &&
      finished.title &&
      finished.state === 3 &&
      finished.rows.some((r) => r.owner.equals(seller)),
  )
  const item = sku('a8'),
    { ix: instructions, mint } = await prepare(item, cfg, admin, rent)
  await send(base, 'gear mint', instructions, [payer, issuer])
  const amount = item.cents * 10000
  const hostBefore = await balance(ata(usdc, host))
  const primary = await purchase(
    seller,
    cfg,
    { id: item.id, currency: 'USDC', amount, host: String(host), heat: String(heat) },
    rent,
  )
  await send(base, 'co-signed split', primary.instructions, [sellerKey, issuer])
  assert.equal((await balance(ata(usdc, host))) - hostBefore, amount / 10)
  const source = ata(mint, seller, false, gearProgram),
    listing = pda('listing', seller, num(nonce)),
    custody = pda('custody', listing)
  await send(
    base,
    'listGear',
    ix(
      'listGear',
      { seller, source, shop, listing, custody, mint, gearProgram },
      bn(nonce),
      seed('a8'),
      bn(4000000),
    ),
    [sellerKey],
  )
  assert.equal(await balance(custody), 950000)
  const sell = async () =>
    send(
      base,
      'buyGear',
      ix('buyGear', { listing, payment: pay(buyer), proceeds: ata(usdc, seller) }, bn(1), bn(4000000)),
      [buyerKey],
    )
  const prior = await balance(ata(usdc, seller))
  await sell()
  assert.equal((await balance(ata(usdc, seller))) - prior, 3800000)
  assert.equal(await balance(treasury), 26990000 + amount * 0.9 + 200000)
  assert((await get(base, 'listing', listing)).owner.equals(buyer))
  await assert.rejects(sell, /Nonce|custom program error/)
  await send(base, 'reprice', ix('reprice', { owner: buyer, listing }, bn(8000000)), [buyerKey])
  const destination = ata(mint, buyer, false, gearProgram)
  await send(
    base,
    'redeemGear',
    [
      createAta(buyer, destination, buyer, mint, gearProgram),
      ix('redeemGear', { owner: buyer, listing, custody, mint, destination, gearProgram }),
    ],
    [buyerKey],
  )
  assert.equal(await balance(destination), 902500)
  assert.equal(await balance(custody), 0)
  const proof = {
    denomination: 'local test USDC (6 decimals)',
    booking: String(booking),
    heat: String(heat),
    listing: String(listing),
    treasury: await balance(treasury),
    sellerProceeds: 3800000,
    fee: 200000,
    referral: amount / 10,
    redeemed: 902500,
  }
  writeFileSync(dir + '/commerce.json', JSON.stringify(proof, null, 2))
  console.log(proof)
  return film
}
