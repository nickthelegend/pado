import assert from 'node:assert/strict'
import { PublicKey } from '@solana/web3.js'
import { a, tx, rpc, save, token } from './common.ts'
import type { finish } from './browser.ts'

export async function audit(id: string, info: Awaited<ReturnType<typeof finish>>, full = false) {
  const owner = new PublicKey(info.address)
  const keys = a.accounts(owner),
    s = a.session(owner, Buffer.from(info.run, 'hex'), owner)
  const events = [],
    receipts = []
  let stake = 0n,
    entry = 0n,
    leverage = 0n,
    net = 0n,
    vault = 0n,
    house = 0n,
    refund = 0,
    fees = 0,
    sol = 0
  const scale = 10n ** 18n
  for (const { label, signature } of info.transactions) {
    const t = await tx(signature),
      meta = t.meta!,
      msg = t.transaction.message
    const addresses = msg.staticAccountKeys.map(String)
    const delta = (account: PublicKey) => {
      const balance = (list: typeof meta.preTokenBalances) =>
        BigInt(list?.find((b) => addresses[b.accountIndex] === String(account))?.uiTokenAmount.amount ?? 0)
      return balance(meta.postTokenBalances) - balance(meta.preTokenBalances)
    }
    const lamports = (account: PublicKey) => {
      const n = addresses.indexOf(String(account))
      return n < 0 ? 0 : meta.postBalances[n] - meta.preBalances[n]
    }
    assert(addresses.includes(String(s.session)), label + ' belongs to another run')
    assert.equal(delta(keys.wallet), 0n)
    const change = delta(keys.vault),
      treasury = delta(a.house)
    assert.equal(change + treasury + delta(s.escrow), 0n)
    vault += change
    house += treasury
    fees += meta.fee
    sol += lamports(owner)
    if (label === 'Session refund') {
      refund = lamports(owner)
      assert(refund > 0)
      assert.equal(
        refund,
        -lamports(s.session) - lamports(s.escrow) - lamports(msg.staticAccountKeys[0]) - meta.fee,
      )
    }
    receipts.push({
      label,
      slot: t.slot,
      signature,
      vault: String(change),
      treasury: String(treasury),
      ownerLamports: lamports(owner),
      networkFee: meta.fee,
    })
    for (const ix of msg.compiledInstructions) {
      if (!msg.staticAccountKeys[ix.programIdIndex].equals(a.id)) continue
      const decoded = (a.program.coder.instruction as any).decode(Buffer.from(ix.data))
      if (decoded.name === 'openPosition') leverage = BigInt(decoded.data.leverage)
    }
    for (const line of meta.logMessages ?? []) {
      if (!line.startsWith('Program data: ')) continue
      const event = a.program.coder.events.decode(line.slice(14))
      if (!event) continue
      const v: any = event.data
      if (v.run) assert.equal(Buffer.from(v.run).toString('hex'), info.run)
      if (event.name === 'filled') {
        const price = BigInt(v.price.toString()),
          total = BigInt(v.stake.toString()),
          amount = total - stake
        assert.equal(change, -amount)
        entry = stake === 0n ? price : (total * scale) / ((stake * scale) / entry + (amount * scale) / price)
        assert.equal(BigInt(v.entry.toString()), entry)
        stake = total
        events.push({ price: String(price), entry: String(entry), stake: String(stake) })
      }
      if (event.name === 'closed') {
        assert.equal(String(v.owner), info.address)
        const exit = BigInt(v.exit.toString()),
          n = stake * leverage
        assert.equal(BigInt(v.entry.toString()), entry)
        const fee = v.status === 1 ? (n * 5n) / 10000n + (((n * exit) / entry) * 5n) / 10000n : 0n
        const profit = (n * (exit - entry) * (info.trade.side === 'Long' ? 1n : -1n)) / entry
        net = v.status === 1 ? profit - fee : -stake
        assert.equal(BigInt(v.net.toString()), net)
        assert.equal(BigInt(v.fees.toString()), fee)
        assert.equal(v.funding.toNumber(), 0)
        assert.equal(treasury, -net)
        assert.equal(change, stake + net)
        if (full) assert(v.hold)
        events.push({
          exit: String(exit),
          net: String(net),
          fee: String(fee),
          status: v.status,
          hold: v.hold,
        })
      }
    }
  }
  assert(stake > 0n && refund > 0 && events.some((e) => e.status))
  assert.equal(vault, net)
  assert.equal(house, -net)
  if (!info.outcome?.includes('LIQ_PRICE')) assert.equal(sol, -fees)
  assert.equal(await rpc.getAccountInfo(s.session), null)
  assert.equal(await rpc.getAccountInfo(s.escrow), null)
  const p = await a.player(owner)
  assert(p.active.equals(PublicKey.default) && p.margin.isZero())
  // Each test wallet deposited its single daily faucet claim. Its only other
  // pUSD changes are the program's cumulative realized net.
  const playerNet = BigInt(p.totalNet.toString())
  const vaultBalance = await token(keys.vault)
  assert.equal(vaultBalance, 1000000000n + playerNet)
  assert.equal(await token(keys.wallet), 0n)
  save(id + '-audit', {
    owner: info.address,
    playerNet: String(playerNet),
    vaultBalance: String(vaultBalance),
    run: info.run,
    events,
    receipts,
    refund,
    fees,
    sol,
    vaultDelta: String(vault),
    treasuryDelta: String(house),
  })
  if (full) {
    assert.equal(info.passes[0].kind, 'Open')
    assert.equal(info.passes[0].side, 'Long')
    assert(info.passes.some((p: any) => p.kind === 'PROTECT'))
    assert.equal(info.passes.filter((p: any) => p.kind === 'Add').length, 2)
    assert.equal(info.trade.reason, 'SURVIVED')
    assert(info.trade.end - info.trade.at >= 60000)
  }
}
