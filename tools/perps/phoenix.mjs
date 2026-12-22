// Adapted from xorrpad desk/main/chains/phoenix{,-trade}.mjs (see XORRPAD-LICENSE).
import * as R from '@ellipsis-labs/rise'
import {
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
  ComputeBudgetProgram,
} from '@solana/web3.js'
import { getAssociatedTokenAddressSync } from '@solana/spl-token'
export const PHX = 'EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih'
export const USDC = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')
export const pk = (k) => new PublicKey(k),
  ata = (key, mint = USDC) => getAssociatedTokenAddressSync(mint, pk(key))
export const IOC_LIMIT = 0.01
export const symbols = ['BTC', 'SOL', 'ETH', 'HYPE', 'BNB']
const apiUrl = 'https://perp-api.phoenix.trade'
const client = R.createPhoenixClient({
  apiUrl,
  phoenixEnv: 'prod',
  programAddress: PHX,
  auth: false,
  ws: false,
  exchangeMetadata: { stream: false, rpc: { enabled: false } },
  timeout: 12000,
  rateLimitRetry: false,
})
export async function json(url, body) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
    ...(body
      ? { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }
      : {}),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok)
    throw Error(
      new URL(url).hostname +
        ' HTTP ' +
        r.status +
        ' ' +
        String(j.message || j.code || 'request failed').slice(0, 200),
    )
  return j
}
export async function snapshot() {
  const s = await json(apiUrl + '/v1/exchange/snapshot')
  if (s.exchange.programId !== PHX || s.exchange.usdcMint !== String(USDC))
    throw Error('Unexpected Phoenix deployment')
  return { ...s, markets: symbols.map((name) => s.markets.find((m) => m.symbol === name)) }
}
export const trader = (authority) =>
  R.getPhoenixTraderSubaccountAddress({
    authority,
    traderPdaIndex: 0,
    subaccountIndex: 0,
    phoenixProgramAddress: PHX,
  })
const allowed = new Set([
  PHX,
  R.HAWKEYE_PROGRAM_ADDRESS,
  'EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy',
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  '11111111111111111111111111111111',
  'ComputeBudget111111111111111111111111111111',
])
export function web3(ix) {
  const id = ix.programAddress ?? ix.programId
  if (!allowed.has(id)) throw Error('Unexpected Phoenix program')
  return new TransactionInstruction({
    programId: pk(id),
    data: Buffer.from(ix.data),
    keys: ix.keys
      ? ix.keys.map((k) => ({ ...k, pubkey: pk(k.pubkey) }))
      : ix.accounts.map((a) => ({
          pubkey: pk(a.address),
          isSigner: !!(a.role & 2),
          isWritable: !!(a.role & 1),
        })),
  })
}
export async function register(authority) {
  const j = await json(apiUrl + '/v1/exchange/build-register-ixs', {
    traderAuthority: authority,
    txFeePayer: authority,
    maxPositions: 32,
  })
  if (j.traderPda !== (await trader(authority))) throw Error('Wrong Phoenix registration PDA')
  return { ...j, instructions: j.instructions.map(web3) }
}
export async function collateral(authority, amount, withdraw = false) {
  await client.exchange.ready()
  return (
    await client.ixs[withdraw ? 'buildWithdrawIxs' : 'buildDepositIxs']({
      authority,
      amount: BigInt(amount),
      traderPdaIndex: 0,
    })
  ).instructions.map(web3)
}
export async function order(authority, m, signedLots, reduceOnly, mark) {
  if (
    !Number.isSafeInteger(signedLots) ||
    !signedLots ||
    !(mark > 0) ||
    m.marketStatus !== 'active' ||
    m.isolatedOnly
  )
    throw Error('Invalid lots or inactive Phoenix market')
  await client.exchange.ready()
  const symbol = m.symbol,
    baseUnits = R.baseLotsToBaseUnits(BigInt(Math.abs(signedLots)), m.baseLotsDecimals).toFixed(
      m.baseLotsDecimals,
    )
  const orderPacket = await client.orderPackets.buildMarketOrderPacket({
    symbol,
    side: signedLots > 0 ? R.Side.Bid : R.Side.Ask,
    baseUnits,
    priceLimitUsd: String(mark * (1 + Math.sign(signedLots) * IOC_LIMIT)),
    orderFlags: reduceOnly ? R.OrderFlags.ReduceOnly : R.OrderFlags.None,
  })
  if (BigInt(orderPacket.numBaseLotsToFill ?? orderPacket.numBaseLots ?? 0) !== BigInt(Math.abs(signedLots)))
    throw Error('Phoenix lot conversion failed')
  return web3(
    await client.ixs.buildPlaceMarketOrder({
      authority,
      symbol,
      traderPdaIndex: 0,
      traderSubaccountIndex: 0,
      orderPacket,
    }),
  )
}
export async function txFor(c, owner, ixs, budget = true, latest) {
  const { blockhash } = latest ?? (await c.getLatestBlockhash('confirmed'))
  const instructions = budget ? [ComputeBudgetProgram.setComputeUnitLimit({ units: 1400000 }), ...ixs] : ixs
  return new VersionedTransaction(
    new TransactionMessage({
      payerKey: pk(owner),
      recentBlockhash: blockhash,
      instructions,
    }).compileToV0Message(),
  )
}
export async function state(c, authority, m) {
  const addr = pk(await trader(authority)),
    a = await c.getAccountInfo(addr)
  if (!a) return { registered: false, lots: 0, collateral: 0 }
  if (String(a.owner) !== PHX) throw Error('Wrong trader owner')
  const t = R.decodeTrader(a.data)
  const lots = Number(
    t.positions.entries.find((e) => Number(e.key) === m.assetId)?.value.baseLotPosition ?? 0n,
  )
  const base = {
    registered: true,
    lots,
    collateral: Number(t.state.quoteLotCollateral),
    queued: t.withdrawQueueNode != null,
    rent: a.lamports,
  }
  if (!lots) return base
  await client.exchange.ready()
  const latest = await c.getLatestBlockhash()
  const view = async (kind) => {
    const ix = await client.ixs['buildHawkeyeView' + kind]({ authority, symbol: m.symbol })
    const tx = await txFor(c, authority, [web3(ix)], true, latest)
    const { value } = await c.simulateTransaction(tx, {
      sigVerify: false,
      commitment: 'confirmed',
      replaceRecentBlockhash: true,
    })
    if (value.err || value.returnData?.programId !== R.HAWKEYE_PROGRAM_ADDRESS)
      throw Error('Hawkeye ' + kind + ' unavailable ' + JSON.stringify(value.err))
    return R.decodeHawkeyeReturnData(Buffer.from(value.returnData.data[0], 'base64'))
  }
  const [asset, liq, margin] = await Promise.all(['MarginForAsset', 'LiquidationPrice', 'Margin'].map(view))
  const scale = 10 ** m.baseLotsDecimals / 1e6
  if (Number(asset.baseLots) !== lots) throw Error('Position changed while reading Hawkeye')
  return {
    ...base,
    entry: Number(asset.entryPriceQuoteLotsPerBaseLot) * scale,
    mark: Number(asset.markPriceTicks) * m.tickSize * scale,
    liquidation: liq.status.label === 'found' ? Number(liq.liquidationPriceTicks) * m.tickSize * scale : null,
    liquidatable: margin.isLiquidatable,
    unrealized: Number(margin.unrealizedPnlQuoteLots) / 1e6,
    margin: Number(margin.initialMarginQuoteLots) / 1e6,
    funding: Number(margin.unsettledFundingQuoteLots) / 1e6,
    quote: Number(asset.virtualQuoteLots),
    value: Math.abs(Number(asset.positionValueQuoteLots)) / 1e6,
  }
}
export async function stats() {
  return (await client.api.markets().getLatestMarketsStats()).markets.filter((s) =>
    symbols.includes(s.symbol),
  )
}
export const candles = async (symbol, timeframe, span) => {
  const to = Date.now(),
    from = to - span
  const { bars } = await client.api
    .candles()
    .getCandlesV2(symbol, { timeframe, from, to, includePartial: true })
  return bars.map((b) => ({ t: b.time, o: b.markOpen, h: b.markHigh, l: b.markLow, c: b.markClose }))
}
