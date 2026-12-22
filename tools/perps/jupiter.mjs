// Port of xorrpad's desk/main/chains/jupperps.mjs. See XORRPAD-LICENSE.
import { BorshAccountsCoder } from '@coral-xyz/anchor'
import { VersionedTransaction } from '@solana/web3.js'
import { HAWKEYE_SIMULATION_FEE_PAYER } from '@ellipsis-labs/rise'
import { pk, json } from './phoenix.mjs'
import idl from './jupperps-accounts.json' with { type: 'json' }
const coder = new BorshAccountsCoder(idl)
const pool = '5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq'
const assets = {
  SOL: ['So11111111111111111111111111111111111111112', '7xS2gz2bTp3fwCC7knJvUWTEU9Tycczu6VhJYKgi1wdz'],
  ETH: ['7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs', 'AQCGyheWPLeo6Qp9WpYS9m3Qj479t7R636N9ey1rEjEn'],
  BTC: ['3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh', '5Pv3gM9JrFFH883SWAhvJC9RPYmo8UNxuFtv5bMMALkm'],
}
export const jupKeys = [
  idl.address,
  pool,
  ...Object.values(assets).map((a) => a[1]),
  'G18jKKXQwBbrHeiK3C9MRXhkHsLHf7XgCSisykV46EZa',
]
const api = (path, body) => json('https://perps-api.jup.ag/v2/' + path, body)
export async function markets(c) {
  const rows = await c.getMultipleAccountsInfo(jupKeys.slice(2).map(pk))
  return Promise.all(
    Object.entries(assets).map(async ([symbol, [mint]], i) => {
      const account = rows[i]
      if (String(account?.owner) !== idl.address) throw Error('Jupiter custody unavailable')
      const a = coder.decode('custody', account.data)
      if (String(a.pool) !== pool || String(a.mint) !== mint) throw Error('Unexpected Jupiter pool')
      const stat = await api('market-stats?mint=' + mint)
      return {
        symbol,
        venue: 'Jupiter',
        mark: Number(stat.price),
        change: Number(stat.priceChange24H),
        max: Number(a.pricing.maxLeverage) / 10000,
        fee: Number(a.increasePositionBps) / 10000,
        exitFee: Number(a.decreasePositionBps) / 10000,
      }
    }),
  )
}
export const positions = async (owner) => {
  const j = await api('positions?walletAddress=' + pk(owner))
  if (!Array.isArray(j.dataList)) throw Error('Jupiter position snapshot unavailable')
  return j.dataList.filter((p) => BigInt(p.sizeUsd) > 0n)
}
export async function build(walletAddress, asset, side, usd, leverage, close) {
  if (!assets[asset]) throw Error('Unsupported Jupiter market')
  const result = close
    ? await api('positions/decrease', {
        positionPubkey: close,
        receiveToken: 'USDC',
        entirePosition: true,
        maxSlippageBps: '100',
      })
    : await api('positions/increase', {
        asset,
        inputToken: 'USDC',
        inputTokenAmount: String(Math.floor(usd * 1e6)),
        side,
        leverage: String(leverage),
        maxSlippageBps: '100',
        walletAddress,
      })
  const tx = VersionedTransaction.deserialize(Buffer.from(result.serializedTxBase64, 'base64'))
  const ids = tx.message.compiledInstructions.map((ix) =>
    String(tx.message.staticAccountKeys[ix.programIdIndex]),
  )
  if (
    String(tx.message.staticAccountKeys[0]) !== walletAddress ||
    tx.signatures[0].some(Boolean) ||
    !ids.includes(idl.address) ||
    ids.some(
      (id) =>
        ![
          idl.address,
          'ComputeBudget111111111111111111111111111111',
          'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
          'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
          '11111111111111111111111111111111',
        ].includes(id),
    )
  )
    throw Error('Unexpected Jupiter transaction')
  return { tx, quote: result.quote, action: close ? 'decrease-position' : 'increase-position' }
}
// The API checks mainnet balances even when the caller only wants unsigned bytes.
// Use the Rise public simulation address. No private key, signing or relay call.
export async function rehearse(c, fork) {
  const { tx, quote } = await build(HAWKEYE_SIMULATION_FEE_PAYER, 'SOL', 'long', 10, 5)
  const alts = await Promise.all(
    tx.message.addressTableLookups.map(async (x) => (await c.getAddressLookupTable(x.accountKey)).value),
  )
  const keys = tx.message.getAccountKeys({ addressLookupTableAccounts: alts }).keySegments().flat()
  await fork.getMultipleAccountsInfo([...alts.map((a) => a.key), ...keys])
  const simulate = async (conn) => {
    const { context, value } = await conn.simulateTransaction(tx, {
      sigVerify: false,
      replaceRecentBlockhash: true,
      commitment: 'confirmed',
    })
    return { slot: context.slot, error: value.err, cu: value.unitsConsumed, logs: value.logs }
  }
  return {
    owner: HAWKEYE_SIMULATION_FEE_PAYER,
    quote,
    accounts: keys.length,
    requiredSignatures: tx.signatures.length,
    mainnet: await simulate(c),
    fork: await simulate(fork),
  }
}
export async function position(owner, symbol) {
  const p = (await positions(owner)).find((p) => p.asset === symbol)
  if (!p) return { lots: 0, collateral: 0 }
  if (!['long', 'short'].includes(p.side) || !p.positionPubkey) throw Error('Invalid Jupiter position')
  const usd = (v) => {
    // Missing telemetry must never prevent a reduce-only close.
    if (!/^-?\d+$/.test(v) || !Number.isSafeInteger(Number(v))) return null
    return Number(v) / 1e6
  }
  return {
    lots: p.side === 'long' ? 1 : -1,
    position: p.positionPubkey,
    collateral: p.collateralUsd == null ? null : Number(p.collateralUsd),
    entry: usd(p.entryPriceUsd),
    mark: usd(p.markPriceUsd),
    margin: usd(p.collateralUsd),
    unrealized: usd(p.pnlAfterFeesUsd),
    liquidation: usd(p.liquidationPriceUsd),
    notional: usd(p.sizeUsd),
  }
}
export async function fill(sig) {
  const { dataList } = await api('trades?txid=' + encodeURIComponent(sig))
  const t = dataList?.find((row) => row.txHash === sig)
  if (!t) return null
  // The v2 trades endpoint returns decimal dollars (as in @jup-ag/cli),
  // unlike the integer micro-dollar fields on the positions endpoint.
  const price = Number(t.price),
    fee = Number(t.fee),
    size = Number(t.size) / price
  if (t.fee == null || !(price > 0 && fee >= 0 && size > 0))
    throw Error('Jupiter trade receipt unavailable. Check the venue history.')
  return { price, size, fee }
}
