import { chromium, type Browser } from 'playwright'
import nacl from 'tweetnacl'
import { Transaction, Ed25519Program } from '@solana/web3.js'
import { ASSOCIATED_TOKEN_PROGRAM_ID } from '@solana/spl-token'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { a, rider, dir, work, save, receipt, sleep } from './common.ts'
export const origin = 'http://127.0.0.1:5180'
export const chrome = () =>
  chromium.launch({
    channel: 'chrome',
    headless: true,
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  })
export async function prepare(browser: Browser, letter: string, mode = 0, film = '', multi = false) {
  const viewport = multi ? { width: 1024, height: 640 } : { width: 1280, height: 720 }
  const ctx = await browser.newContext({
    viewport,
    recordVideo: film ? { dir: work + '/video', size: viewport } : undefined,
  })
  const page = await ctx.newPage(),
    video = page.video(),
    start = Date.now()
  page.setDefaultTimeout(30000)
  const key = rider(letter),
    address = String(key.publicKey),
    errors: string[] = [],
    activity: any[] = []
  const shot = (name: string) => page.screenshot({ path: dir + '/' + name + '.jpg', quality: 89 })
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(letter, e.message)
  })
  page.on('response', async (r) => {
    if (!r.url().includes('/arena/')) return
    const action = r.url().split('/').at(-1)
    try {
      const data = await r.json()
      if (!r.ok) console.log(letter, action, data.error)
      const body = r.request().postDataJSON()
      if (action === 'record' || action === 'confirm' || action === 'register' || action === 'score')
        activity.push({
          action,
          ms: Date.now() - start,
          run: body.run ?? data.arena?.run,
          signature: body.signature,
          code: data.code,
          detail: data.detail,
        })
    } catch {}
  })
  await page.exposeBinding('padoForkSign', async ({ frame }, kind, bytes) => {
    assert(frame === page.mainFrame() && new URL(frame.url()).origin === origin)
    const raw = Buffer.from(bytes)
    if (kind === 'login') {
      assert(
        raw.toString().startsWith('127.0.0.1:5180 wants you to sign in with your Solana account:') &&
          raw.toString().includes(address) &&
          raw.toString().includes('solana:localnet'),
      )
      return [...nacl.sign.detached(raw, key.secretKey)]
    }
    const tx = Transaction.from(raw)
    assert(tx.feePayer?.equals(key.publicKey))
    for (const ix of tx.instructions) {
      if (ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID) || ix.programId.equals(Ed25519Program.programId))
        continue
      assert(ix.programId.equals(a.id))
      assert(
        [
          'initPlayer',
          'faucet',
          'deposit',
          'registerSession',
          'closePosition',
          'closeSession',
          'claimTrophy',
        ].includes((a.program.coder.instruction as any).decode(ix.data).name),
      )
    }
    tx.partialSign(key)
    return [...tx.serialize()]
  })
  await page.addInitScript(
    ({ address, film }) => {
      if (location.origin !== 'http://127.0.0.1:5180') return
      ;(window as any).padoForkAddress = address
      if (!film) return
      const original = AudioNode.prototype.connect
      AudioNode.prototype.connect = function (this: AudioNode, to: any, ...args: any[]) {
        const ret = (original as any).call(this, to, ...args)
        if (
          !(window as any).capture &&
          to === this.context.destination &&
          this.context instanceof AudioContext
        ) {
          const dest = this.context.createMediaStreamDestination()
          ;(original as any).call(this, dest)
          const rec = new MediaRecorder(dest.stream, { mimeType: 'audio/webm;codecs=opus' }),
            chunks: Blob[] = []
          rec.ondataavailable = (e) => chunks.push(e.data)
          ;(window as any).capture = { rec, start: Date.now(), chunks }
          rec.start(500)
        }
        return ret
      } as any
    },
    { address, film },
  )
  const click = async (sel: string) => page.locator(sel).first().click()
  const close = async () => {
    let audioOffset = 0
    if (film) {
      const audio = await page
        .evaluate(async () => {
          const capture = (window as any).capture
          if (!capture) return
          const { rec, start, chunks } = capture
          await new Promise((resolve) => {
            rec.onstop = resolve
            rec.stop()
          })
          const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer())
          let s = ''
          for (let i = 0; i < bytes.length; i += 16000)
            s += String.fromCharCode(...bytes.subarray(i, i + 16000))
          return { start, base64: btoa(s) }
        })
        .catch(() => null)
      if (audio) {
        writeFileSync(work + '/' + film + '.webm', Buffer.from(audio.base64, 'base64'))
        audioOffset = audio.start - start
      }
    }
    await ctx.close()
    if (video) saveFilm(film, { path: await video.path(), start, audioOffset })
  }
  try {
    await page.goto(origin + '/?qa' + (multi ? '' : '&quality=High'))
    await page.waitForSelector('#start:enabled')
    await page.locator('.card').nth(mode).click()
    await page.locator('#connectWallet').evaluate((b: any) => b.click())
    // A lazy clone can take longer than a profile read timeout. Retry sign-in
    // only before a transaction has been requested. Never retry a payment here.
    for (let attempt = 0; attempt < 4; attempt++) {
      await page.getByText('Local test wallet').click()
      try {
        await page.waitForSelector('#faucet', { timeout: 32000 })
        break
      } catch (error) {
        const body = await page.locator('body').innerText()
        if (attempt === 3 || !/RPC unreachable|fetch failed|timed out|429|timeout/i.test(body)) throw error
        console.log(letter, 'retrying initial profile read', attempt + 1)
        await sleep(1500 * 2 ** attempt)
        await page.reload()
        await page.waitForSelector('#start:enabled')
        await page.locator('.card').nth(mode).click()
        await page.locator('#connectWallet').evaluate((b: any) => b.click())
      }
    }
    assert.equal(await page.locator('.address').textContent(), address)
    if (await page.locator('#faucet').isEnabled()) {
      await click('#faucet')
      await page.waitForSelector('#faucet:disabled:has-text("Claimed")')
      await click('#deposit')
      await page.waitForFunction(
        () =>
          document.querySelector('.funds')?.textContent?.includes('Vault1,000') ||
          document.querySelector('#walletBody')?.textContent?.includes('Deposit ·'),
      )
      await page.waitForSelector('#modeWallet:enabled')
    }
    if (await page.locator('#recover').count()) {
      page.once('dialog', (d) => d.accept())
      await click('#recover')
      await page.waitForSelector('#recover', { state: 'detached' })
    }
    await click('#modeWallet')
    await click('#coins button:has-text("SOL")')
    await page.waitForSelector('#start:enabled')
    await sleep(1000)
    await page.locator('#amount').fill('10')
    return { page, activity, errors, letter, mode, address, click, shot, close, start }
  } catch (e) {
    console.log(letter, (await page.locator('body').innerText()).slice(-530))
    await shot('debug-' + letter)
    await close()
    throw e
  }
}
function saveFilm(id: string, data: any) {
  writeFileSync(work + '/' + id + '.json', JSON.stringify(data))
}
export type Driver = Awaited<ReturnType<typeof prepare>>
export async function drive(
  d: Driver,
  options: {
    gate?: boolean
    crash?: boolean
    seconds?: number
    short?: boolean
    leverage?: number
    challenge?: boolean
  } = {},
) {
  const { page, click } = d
  if (!options.challenge) {
    if (options.leverage)
      await page.locator('#lev').evaluate((el: any, value) => {
        el.value = value
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }, options.leverage)
    if (options.short || options.crash) await click('#sell')
    await click(options.gate ? '#start' : '#place')
  }
  await page.waitForFunction(
    () => (window as any).telemetry?.seq >= 0 || document.getElementById('startError'),
  )
  if (await page.locator('#startError').count()) throw Error(await page.locator('#startError').innerText())
  console.log('ride', d.letter, d.mode, new Date().toISOString())
  await page.evaluate(({ crash, seconds = 78, short, leverage }) => {
    const down = new Set<string>(),
      key = (code: string, v: boolean) => {
        if (v === down.has(code)) return
        window.dispatchEvent(new KeyboardEvent(v ? 'keydown' : 'keyup', { code }))
        if (v) down.add(code)
        else down.delete(code)
      }
    const drive = () => {
      const t = (window as any).telemetry
      if (!t || t.modal) return
      if (t.crash && !(window as any).firstCrash) (window as any).firstCrash = Date.now()
      if (crash) {
        key('ArrowRight', true)
        requestAnimationFrame(drive)
        return
      }
      const distance = t.gate?.d - t.d
      let aim = 0
      if (distance < Math.max(49, t.speed * 2.3)) {
        const choice = !t.pos
          ? short
            ? 'SHORT'
            : 'LONG'
          : t.time > Math.min(seconds - 2, 69)
            ? 'CASH OUT'
            : !t.passes.some((p: any) => p.kind === 'PROTECT')
              ? 'PROTECT'
              : t.pos.adds < 2
                ? 'ADD'
                : ''
        if (leverage !== 50 && t.choices.includes(choice)) aim = t.choices[0] === choice ? -3.55 : 3.55
      }
      const h = t.near.find((h: any) => h.r && h.d > t.d && h.d - t.d < Math.max(27, t.speed * 1.3))
      if (h) {
        if (
          Math.abs(h.x - aim) < h.r + 0.74 &&
          (!t.gate || h.d < t.gate.d - 24) &&
          !(distance < 34) &&
          h.d - t.d > 1.2
        )
          aim = h.x > 0 ? -0.8 : 0.8
        key(
          'Space',
          Math.abs(h.x - t.x) < h.r + 1.55 &&
            h.d - t.d < t.speed * 0.42 &&
            h.high < 1.65 &&
            !t.air &&
            h.kind !== 'sand',
        )
      } else key('Space', false)
      const e = aim - t.x - t.vx * (t.air ? 0.285 : 0.16)
      key('ArrowLeft', e < -0.18)
      key('ArrowRight', e > 0.18)
      key('ArrowUp', !t.air && t.gap < 28)
      if (t.time > seconds) {
        key('KeyX', true)
        return
      }
      requestAnimationFrame(drive)
    }
    requestAnimationFrame(drive)
  }, options)
}
export async function finish(d: Driver, id: string) {
  const { page, letter } = d
  await page.waitForSelector('#verifiedFilter,#settleError', { timeout: 165000 })
  if (await page.locator('#retrySettle').count()) {
    console.log('retry', letter, await page.locator('#settleError').innerText())
    await d.click('#retrySettle')
    await page.waitForSelector('#verifiedFilter', { timeout: 55000 })
  }
  await d.shot(id)
  const result = await page.evaluate(() => {
    const t = (window as any).telemetry
    return {
      time: t.time,
      track: t.track,
      passes: t.passes,
      crashTime: (window as any).firstCrash,
      trade: t.trades[0],
      outcome: document.querySelector('#outcome')?.textContent,
      transactions: [...document.querySelectorAll('#runTx .txRow')].map((el: any) => ({
        label: el.querySelector('span').textContent,
        signature: el.dataset.tx,
      })),
    }
  })
  const info = {
    ...result,
    address: d.address,
    started: d.start,
    activity: d.activity,
    errors: d.errors,
    code: d.activity.find((x) => x.code)?.code,
    run: d.activity.find((x) => x.run)?.run,
  }
  save(id, info)
  for (const t of result.transactions) receipt(id, t.label, t.signature)
  console.log(
    'finish',
    letter,
    result.time,
    result.outcome,
    result.transactions.map((t) => t.label),
  )
  assert.deepEqual(d.errors, [])
  assert(result.transactions.some((t) => t.label === 'Session refund'))
  return info
}
