import { Buffer } from 'buffer'
import { Connection, PublicKey, SYSVAR_CLOCK_PUBKEY } from '@solana/web3.js'
import { validPrice } from '../src/sponsored.ts'
import deployment from '../deployments/devnet.json' with { type: 'json' }

export const nativeOracles = [
  '71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr',
  'ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu',
  '5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG',
].map((s) => new PublicKey(s))
export const teeUrl = 'https://devnet-tee.magicblock.app'
export function marketStatus(i: number, mask: number, paused: boolean, fresh: boolean, live: boolean) {
  const permitted = !!(mask & (1 << i))
  const reason = paused
    ? 'Settlement paused'
    : i === 2 && (!permitted || !fresh)
      ? 'ETH needs a Pyth API key and settlement approval'
      : !permitted
        ? 'Settlement disabled for this market'
        : !fresh
          ? 'Waiting for a fresh Pyth price'
          : !live
            ? 'Waiting for live TEE candles'
            : null
  return { permitted, fresh, live, enabled: !reason, base: !reason, reason }
}
// One Solana bank snapshot (including Clock) and one rollup snapshot per read.
// Never carry an enabled bit forward from a deployment file or a stale poll.
export async function readiness(rpc: Connection, er: Connection, program: any, local = false) {
  const id: PublicKey = program.programId
  const derive = (tag: string, i?: number) =>
    PublicKey.findProgramAddressSync(
      [Buffer.from(tag), ...(i === undefined ? [] : [Buffer.from([i])])],
      id,
    )[0]
  const [rows, ticks] = await Promise.all([
    rpc.getMultipleAccountsInfo([
      ...deployment.feeds.map((f) => new PublicKey(f.address)),
      SYSVAR_CLOCK_PUBKEY,
      derive('config'),
    ]),
    er.getMultipleAccountsInfo([...nativeOracles, ...nativeOracles.map((_, i) => derive('ring', i))]),
  ])
  if (!rows[3] || !rows[4]?.owner.equals(id)) throw Error('Arena configuration or clock unavailable')
  const now = Number(Buffer.from(rows[3].data).readBigInt64LE(32))
  const config = program.coder.accounts.decode('config', rows[4].data),
    { settings } = config
  return deployment.feeds.map(({ coin, id: feedId, address }, i) => {
    const row = rows[i],
      data = row && Buffer.from(row.data),
      native = ticks[i],
      bytes = native && Buffer.from(native.data)
    const raw = ticks[i + 3]
    const ring =
      raw?.owner.equals(id) && raw.data.length ? program.coder.accounts.decode('candleRing', raw.data) : null
    const maxAge = local ? settings.maxAge : Math.min(settings.maxAge, 60),
      confidenceBps = Math.min(50, settings.confidenceBps)
    const feed = { coin, id: feedId, address, shard: 0, maxAge, confidenceBps }
    const fresh = validPrice(row, feed, now)
    const validNative =
      bytes &&
      bytes.length === 144 &&
      String(native!.owner) === 'PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd' &&
      bytes.subarray(0, 8).toString('hex') === 'eaa10e24acef0fe8' &&
      bytes[40] === 1 &&
      bytes.readInt32LE(89) === 8 &&
      bytes.readBigInt64LE(73) >= 100n &&
      bytes.readBigUInt64LE(81) * 10000n <= bytes.readBigInt64LE(73) * 50n
    const validAge = (t: number) => now - t >= -2 && now - t <= 5
    const live =
      !!ring &&
      Number(ring.count) >= 2 &&
      validAge(Number(ring.published)) &&
      Number(ring.last) > 0 &&
      (local || (!!validNative && validAge(Number(bytes!.readBigInt64LE(93)))))
    const published = data?.length === 134 ? Number(data.readBigInt64LE(93)) : 0
    const scale = published ? 10 ** data!.readInt32LE(89) : 0
    const price = published ? Number(data!.readBigInt64LE(73)) * scale : 0
    return {
      ...feed,
      label: coin,
      observed: now,
      price,
      micros: Math.floor(price * 1e6),
      published,
      confidence: published ? Number(data!.readBigUInt64LE(81)) * scale : 0,
      age: now - published,
      teePrice: Number(ring?.last ?? 0) / 1e6,
      teePublished: Number(ring?.published ?? 0),
      closes: Number(ring?.count ?? 0),
      ...marketStatus(i, settings.enabled, config.paused, fresh, live),
    }
  })
}
