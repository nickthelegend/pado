import { createHash } from 'node:crypto'
import { Connection, PublicKey, SYSVAR_CLOCK_PUBKEY, type AccountInfo } from '@solana/web3.js'

export const receiver = new PublicKey('rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ')
const push = new PublicKey('pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT')
export const feeds = [
  ['BTC', 'e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43'],
  ['SOL', 'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d'],
  ['ETH', 'ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace'],
].map(([coin, id]) => ({
  coin,
  id,
  // Pyth Core getPriceFeedAccountAddress: u16 little-endian shard, then feed id.
  address: PublicKey.findProgramAddressSync([Buffer.alloc(2), Buffer.from(id, 'hex')], push)[0],
}))
const discriminator = createHash('sha256').update('account:PriceUpdateV2').digest().subarray(0, 8)
export function decodeFeed(account: AccountInfo<Buffer> | null, id: string) {
  if (!account) throw Error('No sponsored account on this cluster')
  const d = account.data
  if (
    !account.owner.equals(receiver) ||
    d.length !== 134 ||
    !d.subarray(0, 8).equals(discriminator) ||
    d[40] !== 1 ||
    d.subarray(41, 73).toString('hex') !== id
  )
    throw Error('Invalid or unverified PriceUpdateV2')
  const scale = 10 ** d.readInt32LE(89)
  const price = Number(d.readBigInt64LE(73)) * scale,
    confidence = Number(d.readBigUInt64LE(81)) * scale
  const published = Number(d.readBigInt64LE(93))
  if (!(price > 0 && Number.isFinite(price))) throw Error('Invalid Pyth price')
  const exponent = d.readInt32LE(89) + 6
  if (exponent < -12 || exponent > 12) throw Error('Invalid Pyth exponent')
  const raw = d.readBigInt64LE(73),
    factor = 10n ** BigInt(Math.abs(exponent))
  const micros = Number(exponent < 0 ? raw / factor : raw * factor)
  if (!Number.isSafeInteger(micros) || micros < 1 || micros > 1e15) throw Error('Invalid Pyth price')
  return { price, confidence, published, micros }
}
export async function inspectFeeds(rpc: Connection, maxAge = 60, confidenceBps = 50) {
  const rows = await rpc.getMultipleAccountsInfo([...feeds.map((f) => f.address), SYSVAR_CLOCK_PUBKEY])
  const now = Number(rows.at(-1)!.data.readBigInt64LE(32))
  return feeds.map(({ coin, id, address }, i) => {
    const base = { coin, id, address: address.toBase58(), shard: 0 }
    try {
      const data = decodeFeed(rows[i], id)
      const age = now - data.published
      const reason =
        age > maxAge || age < -5
          ? 'Stale oracle (' + age + 's)'
          : data.confidence * 10000 > data.price * confidenceBps
            ? 'Pyth confidence exceeds ' + confidenceBps / 100 + '%'
            : null
      return { ...base, ...data, age, enabled: !reason, reason }
    } catch (e) {
      return { ...base, enabled: false, reason: (e as Error).message }
    }
  })
}
