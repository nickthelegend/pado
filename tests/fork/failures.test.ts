import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { decodeFeed, feeds } from '../../chain/feeds.ts'
import { chrome, prepare, drive, finish } from './browser.ts'
import {
  a,
  clock,
  config,
  work,
  rpc,
  wait,
  sleep,
  register,
  tx,
  receipt,
  fresh,
  save,
  genesis,
  surf,
  rider,
} from './common.ts'
import { owned, start, stop, healthy } from './processes.ts'
import { audit } from './audit.ts'

// Scenario 3 only. Archive complete receiver bytes as they arrive on this fork.
// Pick a direction in which the previous genuine observation could liquidate
// if the next live publication does not cross. Never change a timestamp or price.
async function captureWindow() {
  const sol = feeds[1]
  async function read() {
    const { context, value } = await rpc.getAccountInfoAndContext(sol.address)
    const { micros, published } = decodeFeed(value, sol.id)
    return { slot: context.slot, bytes: value!.data, micros, published }
  }
  let earlier = await read()
  return wait(
    async () => {
      const current = await read()
      if (current.published <= earlier.published) return
      if (
        (await clock()) - earlier.published <= 38 &&
        Math.abs(current.micros - earlier.micros) * 10000 > 2 * current.micros
      )
        return { earlier, short: earlier.micros > current.micros }
      earlier = current
    },
    155000,
    750,
  )
}

test('C: 50× Pyth crossing, keeper killed after broadcast, no second send', async () => {
  const db = new Database(process.env.PADO_DB!, { readonly: true })
  const browser = await chrome()
  const before = await a.fetchState('config', a.config)
  const owner = rider('C').publicKey
  let stopped = false,
    fixture = false
  try {
    // Use the deployed program’s supported maintenance range on this fork only.
    receipt('price', 'set maintenance 199 bps', await config(false, 199))
    const d = await prepare(browser, 'C')
    await fresh()
    const { earlier, short } = await captureWindow()
    await drive(d, { leverage: 50, seconds: 85, short })
    const run = await wait(() => d.activity.find((x) => x.action === 'register')?.run)
    const session = a.session(owner, Buffer.from(run, 'hex'), owner).session
    const prefix = String(session) + ':'
    const job = () =>
      db
        .prepare('SELECT signature,done,sent FROM keeper_jobs WHERE genesis=? AND id LIKE ?')
        .get(genesis, prefix + '%:settle') as any
    const info = await wait(async () => {
      const s = await a.fetchState('session', session)
      return s?.step && s
    }, 12000)
    assert.equal(info.leverage, 50)
    const file = work + '/keeper.log'
    const broadcast = () =>
      readFileSync(file, 'utf8')
        .split('\n')
        .find((l) => l.includes(prefix) && l.includes('"broadcast"'))
    const threshold = info.liquidation.toNumber()
    const crossed = (mark: number) => (short ? mark >= threshold : mark <= threshold)
    const deadline = Date.now() + 18000
    let line
    while (!line && Date.now() < deadline) {
      line = broadcast()
      if (!line) await sleep(40)
    }
    if (!line && !job() && crossed(earlier.micros) && (await clock()) - earlier.published < 54) {
      // FORK-ONLY FIXTURE, scenario 3. Preserve Full verification and the exact signed publication.
      assert.equal(await rpc.getGenesisHash(), genesis)
      assert.equal(rpc.rpcEndpoint, 'http://127.0.0.1:8899')
      const address = String(feeds[1].address)
      fixture = true
      console.log('FORK-ONLY FIXTURE: replaying earlier SOL account from slot', earlier.slot)
      save('fork-only-price-fixture', {
        genesis,
        address,
        slot: earlier.slot,
        published: earlier.published,
        micros: earlier.micros,
        base64: earlier.bytes.toString('base64'),
      })
      // The sponsored stream may advance between checks. Hold the published bytes
      // only until the keeper sees them, within their original validity window.
      for (let i = 0; i < 18 && !line; i++) {
        if ((await clock()) - earlier.published >= 58) break
        if (!job()) await surf('surfnet_setAccount', address, { data: earlier.bytes.toString('hex') })
        await sleep(180)
        line = broadcast()
      }
    }
    line ??= await wait(broadcast, 57000, 40)
    assert.equal(job().done, 0)
    const old = owned(work, 'keeper')
    await stop(work, 'keeper', true)
    stopped = true
    const next = start(work, 'keeper')
    stopped = false
    await wait(() => healthy('keeper'))
    await wait(() => job()?.done)
    const settled = await finish(d, 'price')
    assert.match(settled.outcome!, /LIQ_PRICE/)
    assert.equal(job().signature, JSON.parse(line).signature)
    assert.equal(
      readFileSync(file, 'utf8')
        .split('\n')
        .filter((l) => l.includes(prefix) && l.includes('"broadcast"')).length,
      1,
    )
    const all = await rpc.getSignaturesForAddress(session, { limit: 32 })
    const liqs = []
    for (const { signature, err } of all) {
      if (err) continue
      const t = await tx(signature)
      if (
        t.transaction.message.compiledInstructions.some(
          (i) =>
            t.transaction.message.staticAccountKeys[i.programIdIndex].equals(a.id) &&
            (a.program.coder.instruction as any).decode(Buffer.from(i.data)).name === 'liquidate',
        )
      )
        liqs.push(signature)
    }
    assert.deepEqual(liqs, [job().signature])
    assert(crossed(Math.round(settled.trade.exit * 1e6)))
    save('keeper-restart', {
      old,
      next,
      run,
      session: String(session),
      maintenanceBps: 199,
      short,
      fixture,
      entry: info.entry.toNumber(),
      threshold: info.liquidation.toNumber(),
      exit: Math.round(settled.trade.exit * 1e6),
      liqs,
      broadcasts: 1,
    })
    await audit('price', settled)
    await d.close()
  } finally {
    if (stopped) start(work, 'keeper')
    if (fixture) await surf('surfnet_streamAccount', String(feeds[1].address))
    receipt('price', 'restore maintenance', await config(before.paused, before.settings.maintenanceBps))
    db.close()
    await browser.close()
  }
})
test('stop Surfpool for ten seconds mid-ride then retry on the finish card', async () => {
  const browser = await chrome(),
    pid = owned(work, 'surf')
  try {
    const d = await prepare(browser, 'E')
    await drive(d, { seconds: 17 })
    await d.page.waitForFunction(() => (window as any).telemetry?.time > 2)
    const elapsed = () => d.page.evaluate(() => (window as any).telemetry.time)
    const t0 = await elapsed(),
      start = Date.now()
    process.kill(pid, 'SIGSTOP')
    let t1
    try {
      await d.page.waitForFunction(
        () => document.querySelector('#gateChips')?.textContent?.includes('RPC unavailable'),
        null,
        { timeout: 9200 },
      )
      t1 = await elapsed()
      assert(t1 > t0 + 1)
      await d.shot('rpc-down')
    } finally {
      await sleep(Math.max(0, 10000 - (Date.now() - start)))
      process.kill(pid, 'SIGCONT')
    }
    const ms = Date.now() - start
    await d.page.waitForSelector('#retrySettle', { timeout: 50000 })
    await d.shot('unsettled')
    const error = await d.page.locator('#settleError').innerText()
    assert.match(error, /RPC|unreachable/i)
    await d.click('#retrySettle')
    await d.page.waitForSelector('#verifiedFilter', { timeout: 65000 })
    const r = await finish(d, 'recovered')
    await audit('recovered', r)
    assert.equal(r.transactions.filter((t) => t.label === 'Cash out').length, 1)
    save('outage', { pid, ms, t0, t1, error, run: r.run })
    await d.close()
  } finally {
    process.kill(pid, 'SIGCONT')
    await browser.close()
  }
})
test('indexer restarts and backfills transactions never posted to API', async () => {
  const db = new Database(process.env.PADO_DB!, { readonly: true })
  const cursor = () =>
    db.prepare('SELECT slot FROM index_cursor WHERE genesis=?').pluck().get(genesis) as number
  const old = cursor()
  await stop(work, 'indexer', true)
  const signatures: string[] = []
  try {
    const grant = await register('E')
    signatures.push(grant.signature)
    await sleep(800)
    signatures.push(await grant.end())
    assert.equal(old, cursor())
    for (const signature of signatures)
      assert(!db.prepare('SELECT 1 FROM program_tx WHERE signature=?').get(signature))
  } finally {
    start(work, 'indexer')
  }
  await wait(() => healthy('indexer'))
  const get = () =>
    db
      .prepare('SELECT signature,slot,logs FROM program_tx WHERE genesis=? AND signature IN (?,?)')
      .all(genesis, ...signatures) as any[]
  await wait(() => get().length === signatures.length && cursor() >= Math.max(...get().map((x) => x.slot)))
  assert(get().every((r) => r.slot > old && JSON.parse(r.logs).some((l: string) => l.includes(String(a.id)))))
  const expected = (await rpc.getSignaturesForAddress(a.id, { limit: 1000 })).filter(
    (t) => t.slot >= Number(process.env.PADO_INDEX_FROM_SLOT),
  )
  const missing = expected.filter(
    (t) => !db.prepare('SELECT 1 FROM program_tx WHERE genesis=? AND signature=?').get(genesis, t.signature),
  )
  assert.deepEqual(missing, [])
  save('indexer-restart', { old, cursor: cursor(), signatures, count: expected.length, missing })
  db.close()
})
