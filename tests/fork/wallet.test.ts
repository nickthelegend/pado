import test from 'node:test'
import assert from 'node:assert/strict'
import { chrome, prepare } from './browser.ts'
import { rider, save } from './common.ts'
test('Wallet Standard discovery, account change, disconnect, chain change and wrong cluster', async () => {
  const browser = await chrome()
  try {
    const d = await prepare(browser, 'B')
    const addresses = ['B', 'A'].map((l) => String(rider(l).publicKey))
    const events = await d.page.evaluate(async (addresses) => {
      const path = '/tests/fork/reference.ts'
      return (await import(path)).exercise(addresses)
    }, addresses)
    assert(events.includes('register QA reference'))
    assert(events.includes('connect ' + addresses[1]))
    assert(events.includes('disconnect'))
    assert(events.includes('wrong cluster rejected'))
    save('wallet-events', { events })
    await d.close()
  } finally {
    await browser.close()
  }
})
