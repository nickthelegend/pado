import test from 'node:test'
import assert from 'node:assert/strict'
import { chrome, prepare, drive, finish, type Driver } from './browser.ts'
import { save, sleep, wait, register, rpc, receipt, tx } from './common.ts'
import { audit } from './audit.ts'
import Database from 'better-sqlite3'
import { leaderboard } from '../../server/keeper.ts'

test('A–E race concurrently, keep independent receipts, order scores and refund five expiries', async () => {
  const browser = await chrome(),
    drivers: Driver[] = [],
    letters = [...'ABCDE']
  const db = new Database(process.env.PADO_DB!, { readonly: true })
  try {
    await Promise.all(
      letters.map(async (letter, i) => {
        await sleep(i * 1300)
        drivers[i] = await prepare(browser, letter, i % 3, 'multi' + letter, true)
      }),
    )
    const start = Date.now()
    await Promise.all(
      drivers.map(async (d, i) => {
        await sleep(i * 850)
        await drive(d, { gate: true, seconds: 71 })
      }),
    )
    const scan = await wait(async () => {
      const info = await (await fetch('http://127.0.0.1:5183/healthz')).json()
      return info.scanned >= 5 ? info : null
    })
    const results = await Promise.all(drivers.map((d) => finish(d, 'multi' + d.letter)))
    assert.equal(new Set(results.map((r) => r.run)).size, 5)
    assert.equal(new Set(results.map((r) => r.address)).size, 5)
    assert.equal(
      new Set(results.flatMap((r) => r.transactions.map((t) => t.signature))).size,
      results.reduce((n, r) => n + r.transactions.length, 0),
    )
    for (const [i, r] of results.entries()) {
      assert.equal(r.passes[0].kind, 'Open')
      assert.equal(r.passes[0].side, 'Long')
      await audit('multi' + letters[i], r)
    }
    const board = await leaderboard()
    assert(board.every((r: any, i: number) => !i || board[i - 1].score >= r.score))
    for (const r of results) {
      const entry = board.find((b: any) => b.id === r.run)
      assert(
        entry &&
          entry.score === r.trade.score &&
          entry.signature === r.activity.find((x) => x.code).signature,
      )
    }
    save('board', { start, scan, board })
    // Five genuine short-lived grants, with no open stake, must all be reclaimed by the keeper.
    const grants = await Promise.all(letters.map((l) => register(l, 12)))
    for (const [i, g] of grants.entries())
      receipt('concurrency', letters[i] + ' expiry registration', g.signature)
    await wait(async () => (await Promise.all(grants.map((g) => g.session()))).every((s) => !s), 45000)
    for (const [i, g] of grants.entries()) {
      const jobs = db
        .prepare('SELECT signature,done FROM keeper_jobs WHERE id LIKE ?')
        .all(String(g.k.session) + ':%') as any[]
      assert.equal(jobs.length, 1)
      const closure = await tx(jobs[0].signature)
      const { preBalances, postBalances } = closure.meta!
      const keys = closure.transaction.message.staticAccountKeys.map(String)
      const delta = (account: unknown) => {
        const idx = keys.indexOf(String(account))
        assert(idx >= 0)
        return postBalances[idx] - preBalances[idx]
      }
      assert.equal(delta(g.owner), -delta(g.k.session) - delta(g.k.escrow) - delta(g.key.publicKey))
      assert(delta(g.owner) > 0)
      assert.equal(await rpc.getBalance(g.key.publicKey), 0)
      receipt('concurrency', letters[i] + ' keeper refund', jobs[0].signature)
    }
    await sleep(Math.max(0, drivers.at(-1)!.start + 121000 - Date.now()))
  } finally {
    db.close()
    await Promise.all(drivers.map((d) => d?.close()))
    await browser.close()
  }
})
