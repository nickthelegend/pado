import { rideSeed } from '../../src/heat-motion.ts'
import { difficulty } from '../../src/run-score.ts'
import { validSnapshot } from '../../src/heat-rules.ts'
import { standings, validExit } from '../../src/ranking.ts'
import { drivePolicy } from '../../tools/v12-policies.mjs'
import { transaction } from './evidence.mjs'
import { chromium } from 'playwright'
import { Transaction, PublicKey } from '@solana/web3.js'
import {
  base,
  startHeat,
  er,
  wait,
  send,
  ix,
  extra,
  meta,
  ring,
  bn,
  budget,
  get,
  sleep,
  cross,
  stamp,
  assert,
  admin,
  payer,
  a,
  pda,
  num,
  market,
  id,
  program,
  common,tee,
  dir,
  record,
  writeFileSync,
  delegate,
  ComputeBudgetProgram,
} from './common.mjs'
import { prep, stream, commit } from './heat.mjs'
import { mkdirSync } from 'node:fs'
const origin = 'http://127.0.0.1:38180'
const money = async (key) => BigInt((await base.getTokenAccountBalance(key)).value.amount)
let film
const viewport = { width: 960, height: 540 }
export async function join(browser, player, i, heat, eightDir) {
  const size = eightDir ? (i ? { width: 720, height: 470 } : { width: 1920, height: 1080 }) : viewport
  const directory = eightDir ?? film
  const ctx = await browser.newContext({
    viewport: size,
    recordVideo: eightDir && i ? undefined : { dir: directory, size },
  })
  const time = Date.now(),
    page = await ctx.newPage(),
    video = page.video(),
    owner = player.publicKey
  page.on('pageerror', (err) => console.log(i, err.message.slice(0, 180)))
  await page.exposeBinding('padoForkSign', async ({ frame }, kind, bytes) => {
    assert.equal(new URL(frame.url()).origin, origin)
    assert.equal(kind, 'sign')
    const tx = Transaction.from(Buffer.from(bytes))
    assert(tx.feePayer.equals(owner))
    assert.equal(tx.instructions.length, 4)
    for (const [j, ins] of tx.instructions.entries()) {
      if (!j) {
        assert(ins.programId.equals(ComputeBudgetProgram.programId))
        continue
      }
      assert(ins.programId.equals(id))
      assert.equal(program.coder.instruction.decode(ins.data).name, j === 1 ? 'joinHeat' : 'delegateTarget')
      if (j === 1) assert(ins.keys.some((key) => key.pubkey.equals(heat)))
    }
    if (eightDir) {
      const ride = pda('ride', heat, owner)
      for (const [idx, target] of [pda('position', ride), ride].entries()) {
        const expected = await delegate(target, admin)
        assert(tx.instructions[idx + 2].data.equals(expected.data))
        assert.deepEqual(
          tx.instructions[idx + 2].keys.map((k) => String(k.pubkey)),
          expected.keys.map((k) => String(k.pubkey)),
        )
      }
      tx.partialSign(payer)
    }
    tx.partialSign(player)
    return [...tx.serialize()]
  })
  await page.addInitScript((address) => {
    if (location.origin !== 'http://127.0.0.1:38180') return
    window.padoForkAddress = address
    window.padoBotRace = true
    localStorage.setItem('pado.walkthrough14','1')
    window.receipts = []
    addEventListener('pado-transaction', (e) => window.receipts.push(e.detail))
    const original = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (to, ...args) {
      const result = original.call(this, to, ...args)
      if (!window.capture && to === this.context.destination && this.context instanceof AudioContext) {
        const dest = this.context.createMediaStreamDestination()
        original.call(this, dest)
        const rec = new MediaRecorder(dest.stream, { mimeType: 'audio/webm;codecs=opus' }),
          chunks = []
        rec.ondataavailable = (e) => chunks.push(e.data)
        window.capture = { rec, start: Date.now(), chunks }
        rec.start(500)
      }
      return result
    }
  }, String(owner))
  await page.goto(origin + '/heats?heat=' + heat + (eightDir ? '&delegator=' + admin : ''))
  await page.waitForSelector('#join10', { timeout: 10000 })
  if (eightDir ? i === 2 || i === 6 : i >= 2) await page.click('[data-field="lev10"][data-value="50"]')
  if (eightDir ? i >= 4 : i === 3) await page.click('[data-field="side10"][data-value="2"]')
  await sleep(2200)
  await page.click('#join10')
  const read = () =>
    page.evaluate(() => ({
      ...window.heatStats,
      error: document.querySelector('#error10')?.innerText ?? document.querySelector('#message10')?.innerText,
    }))
  await wait(
    'world ' + i,
    async () => {
      const s = await read()
      if (s.error) throw Error(s.error)
      return s.live
    },
    36000,
    300,
  )
  const ride = pda('ride', heat, owner),
    k = { ...a.accounts(owner), ride, position: pda('position', ride), owner }
  return {
    k,
    ctx,
    page,
    video,
    time,
    read,
    async close() {
      const receipts = await page.evaluate(() => window.receipts)
      for (const receipt of receipts) record({ chain: 'er', rider: i, ...receipt })
      const audio = await page.evaluate(async () => {
        const { rec, start, chunks } = window.capture
        await new Promise((resolve) => {
          rec.onstop = resolve
          rec.stop()
        })
        const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer())
        let s = ''
        for (let i = 0; i < bytes.length; i += 16000)
          s += String.fromCharCode(...bytes.subarray(i, i + 16000))
        return { start, data: btoa(s) }
      })
      writeFileSync(directory + '/audio' + i + '.webm', Buffer.from(audio.data, 'base64'))
      await ctx.close()
      return { path: await video.path(), time, delay: audio.start - time }
    },
  }
}
export async function browserHeat(heat, players, stress = false) {
  film = dir + '/film-' + Date.now()
  mkdirSync(film)
  const addresses = [a.house, ...players.map((k) => a.accounts(k.publicKey).vault)]
  const balances = () => Promise.all(addresses.map(money))
  const before = await balances()

  console.log('browser', String(heat), film)

  const signal = new AbortController(),
    task = stream(signal.signal,stress)
  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  })
  try {
    await wait(
      'two closed candles',
      async () => Number((await get(er, 'candleRing', ring)).count) >= 2,
      18000,
      500,
    )
    const seats = await Promise.all(players.map((k, i) => join(browser, k, i, heat)))
    console.log('joined')
    await send(base, 'delegate heat', [budget(400000), delegate(heat)])
    const h = await wait('delegated', () => get(er, 'heat', heat))
    const ordered = h.rows.slice(0, 4).map((row) => seats.find((s) => s.k.owner.equals(row.owner)))
    for (const { k } of ordered) {
      await wait('ride', () => get(er, 'ride', k.ride))
      await send(
        er,
        'schedule risk',
        extra(ix('scheduleTask', {}, true, bn(1500)), [
          meta(k.ride),
          meta(k.position),
          meta(ring, false),
          meta(heat,false), meta(common.oracle, false), meta(common.baseOracle,false),
        ]),
      )
    }
    // At 199 bp maintenance the cross-check band is about 0.1 bp.
    // Start near the next receiver heartbeat to exercise both live feeds.
    let previous, cadence
    if(stress) await wait('receiver heartbeat window',async()=>{
      const v=await tee.getAccountInfo(new PublicKey('7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE'))
      const published=Number(v.data.readBigInt64LE(93))
      if (previous && published>previous) cadence=published-previous
      previous=published
      const age=await stamp(er)-published
      return cadence && age>=Math.max(0,cadence-3) && age<=cadence-1
    },155000,1050)
    const live = await startHeat(heat)
    const start = Number((await get(er, 'heat', heat)).start)
    console.log('start',start)
    await Promise.all(seats.map((s) => s.page.keyboard.down('ArrowUp')))
    const at = async (seconds) => sleep(Math.max(1, (start + seconds) * 1000 - Date.now()))
    const stats = async () => {
      const values = await Promise.all(seats.map((s) => s.read()))
      console.log('state', values.map((s) => [s.tick, s.sent, s.x, s.status, s.updates, s.error]).join(' | '))
      return values
    }
    // Keep the two 50x stress tickets on opposite sides in the middle.
    // Steering both through the same gate now destroys the paired exposure.
    await at(3)
    await stats()
    await seats[0].page.screenshot({ path: film + '/race.png' })
    // Steer into the first gate and back using the rendered rider's tick.
    // Wall-clock key holds drift when four browser recordings compete for CPU.
    await Promise.all(
      [0,2,3].map((i) => drivePolicy(seats[i].page, stress && i ? 'middle' : 'expert-tuned', rideSeed(live.seed,seats[i].k.owner.toBytes()), h.world, difficulty(i ? 50 : 10), true)),
    )
    if (process.env.PADO_LAYOUT === '1') {
      const page = seats[0].page
      const initial = page.viewportSize()
      const checks = []
      await at(6)
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
        await sleep(340)
        const { extent, open } = await page.evaluate(() => ({
          extent: document.documentElement.scrollWidth,
          open: document.querySelector('.rank10').open,
        }))
        assert(extent <= width && open === (width === 1440))
        checks.push({ name: 'local-ride', width, extent, open })
        await page.screenshot({ path: 'qa/v11/local-ride-' + width + '.jpg', quality: 90 })
      }
      await page.setViewportSize(initial)
      writeFileSync('qa/v11/local-widths.json', JSON.stringify(checks, null, 2) + '\n')
    }
    await at(10)
    await stats()
    await at(11)
    await seats[1].page.keyboard.down('ArrowRight')
    await at(15)
    await stats()
    await at(18)
    await seats[0].ctx.setOffline(true)
    await sleep(1150)
    await seats[0].ctx.setOffline(false)
    for (const n of [22, 35, 48, 59]) {
      await at(n)
      await stats()
    }
    await at(59.25)
    await seats[0].page.keyboard.press('KeyX')
    await at(66)
    const values = await stats()
    const finished = await wait('all four resolutions',async()=>{
      const results=await Promise.all(seats.map((s) => get(er, 'ride', s.k.ride)))
      return results.every(r=>r.status) && results
    },13000,250)
    console.log(
      'outcomes',
      finished.map((r) => [r.status, r.motion[7], r.motion[13], r.motion[14]]),
    )
    assert(
      finished.every((r) => r.status !== 0),
      'unresolved rider',
    )
    assert(values.every((s) => s.updates > 20 && s.live === 4))
    assert.equal(finished[1].status, 3)
    if (stress)
      assert(
        finished.some((r) => r.status === 2),
        'No adverse move on the live feed. Run again.',
      )
    assert(finished[0].motion[13] >= 11, 'Failed to resume after network interruption')
    const locked = await balances()
    const positions = await Promise.all(seats.map(({ k }) => get(er, 'position', k.position)))
    const q = await cross()
    console.log('Pyth', q)
    const deviations = positions.filter(
      (p) =>
        p.status !== 4 &&
        Number(p.exit) &&
        !validExit(Number(p.exit), q.micros, Number(p.entry), Number(p.liquidation)),
    )
    console.log('Exits outside bound', deviations.length)
    await commit(heat, ordered)
    // A later disagreement must no longer wedge the entire settlement.
    for (const p of positions) {
      assert(validSnapshot(p), 'Unverified exit quote or age')
      if(p.status === 1 || p.status === 2) {
        assert(!validSnapshot({...p,exitQuote:Math.round(Number(p.exit)*1.02)}))
        assert(!validSnapshot({...p,published:Number(p.closed)-61}))
      }
    }
    assert.equal(locked.reduce((a,b)=>a+b,0n),before.reduce((a,b)=>a+b,0n))
    const state = await wait(
      'post-undelegate action',
      async () => {
        const v = await get(base, 'heat', heat)
        return v?.state === 3 && v
      },
      30000,
      500,
    )
    const best = standings(state.rows.slice(0, 4), (o) => pda('ride', heat, o).toBytes())[0]
    assert(best.score >= 400, 'Need an earned trophy on the full course: ' + best.score)
    for (const seat of seats) {
      const award = pda('winner', heat, seat.k.owner)
      assert.equal(await money(award), seat.k.owner.equals(best.owner) ? 1n : 0n)
    }
    const after = await balances(),
      sum = (arr) => arr.reduce((x, y) => x + y, 0n)
    assert.equal(sum(before), sum(after))
    for (const [i, s] of seats.entries())
      assert.equal(
        after[i + 1] - before[i + 1],
        BigInt(state.rows.find((r) => r.owner.equals(s.k.owner)).net.toString()),
      )
    const receipt = {
      heat: String(heat),
      start,
      film,
      before: before.map(String),
      after: after.map(String),
      values,
      rows: state.rows
        .slice(0, 4)
        .map((r) => ({ owner: String(r.owner), score: r.score, net: r.net.toString(), status: r.status })),
    }
    writeFileSync(film + '/result.json', JSON.stringify(receipt, null, 2))
    await Promise.all(seats.map((s) => s.page.waitForSelector('.finish10', { timeout: 12000 })))
    await sleep(7200)
    writeFileSync(film + '/clips.json', JSON.stringify(await Promise.all(seats.map((s) => s.close()))))
    console.log('conserved', String(sum(before)), film)
    return film
  } finally {
    signal.abort()
    await task
    await browser.close()
  }
}
