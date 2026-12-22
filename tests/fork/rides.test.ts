import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chrome, prepare, drive, finish, origin } from './browser.ts'
import { dir, save, tx, a } from './common.ts'
import { audit } from './audit.ts'

for (const [mode, name] of ['Avalanche', 'Trail', 'Moto'].entries())
  test('A full right-gate LONG • ' + name, async () => {
    const browser = await chrome()
    try {
      // When the mark is below entry the game offers Shard/Shortcut instead. Never script a nonexistent ADD.
      for (let attempt = 1; attempt <= 4; attempt++) {
        const id = 'A' + mode + 'gate',
          d = await prepare(browser, 'A', mode, mode === 0 ? 'full' : '')
        try {
          await drive(d, { gate: true, seconds: 79 })
          const result = await finish(d, id)
          if (
            attempt < 4 &&
            (!result.passes.some((p: any) => p.kind === 'PROTECT') ||
              result.passes.filter((p: any) => p.kind === 'Add').length !== 2 ||
              result.trade.end - result.trade.at < 60000)
          ) {
            save(id + '-attempt-' + attempt, result)
            continue
          }
          await audit(id, result, true)
          return
        } finally {
          await d.close()
        }
      }
    } finally {
      await browser.close()
    }
  })
test('B crashes first, referee liquidates a short from the replay', async () => {
  const browser = await chrome()
  try {
    const d = await prepare(browser, 'B')
    try {
      await drive(d, { crash: true })
      const info = await finish(d, 'B0crash')
      assert.equal(info.trade.reason, 'LIQ_CRASH')
      assert.equal(info.trade.side, 'Short')
      assert(info.crashTime)
      const crash = info.transactions.find((t) => t.label === 'Crash')!
      const record = info.activity.find((x) => x.signature === crash.signature)
      assert(info.crashTime < info.started + record.ms)
      const t = await tx(crash.signature)
      assert(
        t.transaction.message.compiledInstructions.some(
          (ix) =>
            (a.program.coder.instruction as any).decode(Buffer.from(ix.data))?.name === 'liquidateByCrash',
        ),
      )
      await audit('B0crash', info)
    } finally {
      await d.close()
    }
  } finally {
    await browser.close()
  }
})
test('B rides A’s recorded challenge and the finish card identifies both', async () => {
  const source = JSON.parse(readFileSync(dir + '/A0gate.json', 'utf8'))
  const browser = await chrome()
  try {
    const d = await prepare(browser, 'B')
    try {
      const { page } = d
      const url = origin + '/c/' + source.code + '?qa&quality=High'
      await page.goto(url)
      await drive(d, { challenge: true, seconds: 75 })
      await page.waitForFunction(() => (window as any).telemetry?.ghosts === 1)
      await d.shot('ghost')
      await page.waitForSelector('.headToHead', { timeout: 150000 })
      const card = (await page.locator('.headToHead').textContent()) ?? ''
      const short = (key: string) => key.slice(0, 5) + '…' + key.slice(-4)
      assert(card.includes(short(source.address)) && card.includes(short(d.address)), card)
      await d.shot('challenge')
      save('challenge', {
        code: source.code,
        owner: source.address,
        challenger: d.address,
        card,
        sourceRun: source.run,
      })
    } finally {
      await d.close()
    }
  } finally {
    await browser.close()
  }
})
