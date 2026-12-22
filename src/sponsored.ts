import { Buffer } from 'buffer'
import { Connection, PublicKey, SYSVAR_CLOCK_PUBKEY, type AccountInfo } from '@solana/web3.js'

export const receiverId = 'rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ'
export const pushId = 'pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT'
export type Feed = { address: string; id: string; maxAge: number; confidenceBps: number }
export function validPrice(account: AccountInfo<Buffer> | null, feed: Feed, now: number) {
  if (!account || String(account.owner) !== receiverId) return false
  const d = Buffer.from(account.data)
  if (
    d.length !== 134 ||
    d.subarray(0, 8).toString('hex') !== '22f123639d7ef4cd' ||
    d[40] !== 1 ||
    d.subarray(41, 73).toString('hex') !== feed.id
  )
    return false
  const age = now - Number(d.readBigInt64LE(93)),
    price = d.readBigInt64LE(73)
  return (
    age >= -5 &&
    age <= feed.maxAge &&
    price > 0 &&
    d.readInt32LE(89) >= -18 &&
    d.readInt32LE(89) <= 6 &&
    d.readBigUInt64LE(81) * 10000n <= price * BigInt(feed.confidenceBps)
  )
}
export async function waitForPrice(rpc: Connection, feed: Feed, waiting: () => void) {
  const address = new PublicKey(feed.address)
  async function check() {
    const [row, clock] = await rpc.getMultipleAccountsInfo([address, SYSVAR_CLOCK_PUBKEY])
    if (!row || !clock) return
    const now = Number(Buffer.from(clock.data).readBigInt64LE(32))
    if (!validPrice(row, feed, now)) return
    const published = Number(Buffer.from(row.data).readBigInt64LE(93))
    return { published, age: now - published }
  }
  const current = await check()
  if (current) return current
  waiting()
  let stopped = false,
    checking = false
  let sub: number | undefined,
    poll: ReturnType<typeof setInterval> | undefined,
    timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<{ published: number; age: number }>((resolve, reject) => {
      const refresh = async () => {
        if (stopped || checking) return
        checking = true
        try {
          const sample = await check()
          if (sample) resolve(sample)
        } catch {
          /* reconnect or poll until deadline */
        } finally {
          checking = false
        }
      }
      timer = setTimeout(() => reject(Error('Pyth price still stale after 20 s. Retry settlement.')), 20000)
      sub = rpc.onAccountChange(address, refresh, 'confirmed')
      // Close the read/subscribe race and cover missed notifications during reconnects.
      poll = setInterval(refresh, 1500)
      void refresh()
    })
  } finally {
    stopped = true
    clearTimeout(timer)
    clearInterval(poll)
    if (sub !== undefined) void rpc.removeAccountChangeListener(sub).catch(() => {})
  }
}
