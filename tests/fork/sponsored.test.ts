import test from 'node:test'
import assert from 'node:assert/strict'
import { rpc, save, wait } from './common.ts'
import { inspectFeeds } from '../../chain/feeds.ts'
import { waitForPrice } from '../../src/sponsored.ts'

test('stale sponsored feed waits for a verified update or times out without sending', async () => {
  const quote = async () => {
    const row = (await inspectFeeds(rpc))[0]
    assert('age' in row, row.reason ?? 'Missing BTC feed')
    return row
  }
  const btc = await wait(
    async () => {
      const row = await quote()
      return row.age > 60 ? row : undefined
    },
    155000,
    1800,
  )
  const start = Date.now()
  let waiting = false,
    outcome = 'fresh'
  let accepted
  try {
    accepted = await waitForPrice(rpc, { ...btc, maxAge: 60, confidenceBps: 50 }, () => {
      waiting = true
    })
  } catch (error) {
    assert.match((error as Error).message, /still stale after 20 s/)
    assert(Date.now() - start >= 19990)
    outcome = 'timed out'
  }
  assert(waiting, 'BTC refreshed between the test probe and subscription')
  // A second RPC read could cross the 60-second boundary. Check the actual accepted sample.
  if (accepted) {
    assert(accepted.age <= 60 && accepted.age >= -5)
    assert(accepted.published > btc.published)
  }
  save('sponsored', {
    start,
    initialAge: btc.age,
    elapsed: Date.now() - start,
    outcome,
    initialPublished: btc.published,
    finalPublished: accepted?.published,
    finalAge: accepted?.age ?? (await quote()).age,
  })
})
