import bs58 from 'bs58'
import { SystemProgram } from '@solana/web3.js'
import {
  createTransferInstruction,
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
} from '@solana/spl-token'
import { PHX, USDC, pk, ata, txFor, IOC_LIMIT } from './phoenix.mjs'

// A gate uses half the selected exposure, leaving room for an add. A flip is a
// single all-or-nothing IOC across zero. Reduce-only never uses a mark to size.
export function sizeOrder(lane, position, m, price, margin, leverage) {
  if (lane === 'close') return -position.lots
  if (lane === 0) return 0
  if (
    ![-1, 1].includes(lane) ||
    ![10, 25, 50].includes(margin) ||
    !(price > 0) ||
    !Number.isInteger(leverage) ||
    leverage < 1 ||
    leverage > Math.max(...m.leverageTiers.map((t) => t.maxLeverage))
  )
    throw Error('Invalid gate, margin or leverage')
  const available = Math.min(margin, position.collateral / 1e6 + Math.min(0, position.unrealized ?? 0))
  const cap = Math.floor((available * leverage * 10 ** m.baseLotsDecimals) / price)
  const add = Math.max(1, Math.floor(cap / 2))
  const same = Math.max(0, lane * position.lots)
  if (same >= cap) throw Error('Exposure limit reached · hold')
  // At the venue ceiling an add sized from mark alone can exhaust collateral
  // before the matching engine deducts the taker fee. Reserve the worst IOC
  // price move and fee on the entire order, including lots crossed on a flip.
  const venue = Math.max(...m.leverageTiers.map((t) => t.maxLeverage))
  const budgetLots = (available * venue * 10 ** m.baseLotsDecimals) / price
  const cost = venue * (IOC_LIMIT + (m.takerFee ?? 0) * (1 + IOC_LIMIT))
  const aligned = lane * position.lots
  const affordable = Math.floor((budgetLots + cost * aligned) / (1 + cost))
  const target = Math.min(cap, same + add, affordable)
  if (target <= same) throw Error('Insufficient free margin for another gate · hold')
  return lane * target - position.lots
}

// Phoenix returns the net quote and base movements in its matching-engine
// response. Require agreement with a gross quote + fee in the inner fill
// summary. Quotes, limits and preflight output are never counted as trades.
export function decodeFill(receipt, expected, decimals) {
  const meta = receipt.meta,
    keys = receipt.transaction?.message.staticAccountKeys
  if (!meta || meta.err) throw Error('Transaction did not succeed')
  const log = meta.logMessages.findLast((s) => s.startsWith('Program return: ' + PHX + ' '))
  const b = Buffer.from(log?.split(' ').at(-1) ?? '', 'base64')
  if (b.length !== 64) throw Error('Missing Phoenix match response')
  const buy = expected > 0,
    base = b.readBigUInt64LE(buy ? 40 : 24),
    net = b.readBigUInt64LE(buy ? 16 : 32)
  if (!base || Number(base) !== Math.abs(expected)) throw Error('Unmatched IOC quantity')
  const matches = new Set()
  for (const group of meta.innerInstructions ?? [])
    for (const ix of group.instructions) {
      if (String(keys[ix.programIdIndex]) !== PHX) continue
      const raw = Buffer.from(bs58.decode(ix.data))
      const needle = Buffer.alloc(9)
      needle[0] = buy ? 0 : 1
      needle.writeBigUInt64LE(base, 1)
      for (let i = raw.indexOf(needle); i >= 0 && i + 25 <= raw.length; i = raw.indexOf(needle, i + 1)) {
        const gross = raw.readBigUInt64LE(i + 9),
          fee = raw.readBigUInt64LE(i + 17)
        if (gross > 0n && fee < gross && gross + (buy ? fee : -fee) === net) matches.add(String(gross))
      }
    }
  if (matches.size !== 1) throw Error('Could not reconcile Phoenix fill summary')
  const gross = Number([...matches][0]),
    size = Number(base) / 10 ** decimals
  return {
    side: buy ? 'BUY' : 'SHORT',
    price: gross / 1e6 / size,
    size,
    fee: Math.abs(Number(net) - gross) / 1e6,
    gross,
    netQuote: (buy ? -1 : 1) * Number(net),
  }
}
export const tokenUnits = (account) => Number(account?.data.readBigUInt64LE(64) ?? 0n)
export async function balances(c, authority) {
  const [wallet, usdc] = await c.getMultipleAccountsInfo([pk(authority), ata(authority)])
  return { lamports: wallet?.lamports ?? 0, units: tokenUnits(usdc) }
}
export function funding(player, ride, amount) {
  if (![10, 25, 50].includes(amount) || String(player) === String(ride))
    throw Error('Invalid funding parameters')
  return [
    SystemProgram.transfer({ fromPubkey: player, toPubkey: ride, lamports: 20000000 }),
    createAssociatedTokenAccountIdempotentInstruction(player, ata(ride), ride, USDC),
    createTransferInstruction(ata(player), ata(ride), player, amount * 1e6),
  ]
}
export async function sweep(c, authority, player, canonical) {
  const a = pk(authority)
  const [wallet, usd, ph] = await c.getMultipleAccountsInfo([a, ata(a), ata(a, pk(canonical))])
  if (tokenUnits(ph)) throw Error('PhUSD remains. Retry withdrawal before sweeping.')
  return buildSweep(c, authority, player, canonical, wallet?.lamports ?? 0, tokenUnits(usd), !!usd, !!ph)
}

// Pure transaction construction from an observed balance, or explicit amounts
// for an unsigned preview. Only sweep() reads and validates live accounts.
export async function buildSweep(c, authority, player, canonical, lamports, units, closeUsd, closePh) {
  const a = pk(authority),
    p = pk(player),
    ixs = []
  if (units) ixs.push(createTransferInstruction(ata(a), ata(p), a, units))
  if (closeUsd) ixs.push(createCloseAccountInstruction(ata(a), p, a))
  if (closePh) ixs.push(createCloseAccountInstruction(ata(a, pk(canonical)), p, a))
  const latest = await c.getLatestBlockhash()
  const build = (n) =>
    txFor(c, a, [...ixs, SystemProgram.transfer({ fromPubkey: a, toPubkey: p, lamports: n })], false, latest)
  const { value } = await c.getFeeForMessage((await build(1)).message)
  if (value === null || lamports < value) throw Error('Cannot cover sweep fee')
  return build(lamports - value)
}
