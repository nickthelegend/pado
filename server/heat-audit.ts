import { compareRank, unpackRank, tieReason } from '../src/ranking.ts'
import { runScore as priorScore } from '../src/v12-score.ts'
import { validSnapshot } from '../src/heat-rules.ts'
import { runScore, passes, scrapes, V12, V13 } from '../src/run-score.ts'
import { ridingPoints } from '../src/skills.ts'
import { ringSigma } from '../src/terrain.ts'
import { PublicKey } from '@solana/web3.js'
import { replayHeat } from '../src/heat-motion.ts'
import { arena } from '../chain/local.ts'
import { rpc } from '../chain/cluster.ts'

// Audit only. A failed replay is visible to the operator, never a second settlement authority.
export async function auditHeat(key: PublicKey) {
  const a = arena()
  const state = async (type: string, address: PublicKey) => {
    const info = await rpc.getAccountInfo(address)
    if (!info?.owner.equals(a.id)) throw Error('Awaiting base ownership of ' + address)
    return a.program.coder.accounts.decode(type, type === 'position' && info.data.length === (a.program.account as any).position.size - 24 ? Buffer.concat([info.data,Buffer.alloc(24)]) : info.data) as any
  }
  const h = await state('heat', key)
  if (h.state !== 3) throw Error('Heat has not settled')
  const rows = await Promise.all(
    h.rows.slice(0, h.count).map(async (row: any) => {
      const ride = PublicKey.findProgramAddressSync(
        [Buffer.from('ride'), key.toBuffer(), row.owner.toBuffer()],
        a.id,
      )[0]
      const position = PublicKey.findProgramAddressSync([Buffer.from('position'), ride.toBuffer()], a.id)[0]
      const [r, p] = await Promise.all([state('ride', ride), state('position', position)])
      const { pose: motion } = replayHeat(r, p, h)
      const { riding, finish, faults, leverage } = unpackRank(row.rank)
      const v13 = Boolean(motion[14] & V13)
      const result = (v13 ? runScore : priorScore)(
        Number(p.stake) ? ridingPoints(motion) : 0,
        r.status,
        Number(p.entry),
        Number(p.exit),
        p.side,
        ringSigma(r.moveSum, motion[13]),
        motion[7] - Math.max(0, Number(p.opened) - Number(h.start)) * 20,
        p.leverage,
        Number(p.net),
      )
      const current = Boolean(motion[14] & V12)
      const match =
        (current
          ? riding === result.riding &&
            row.score === result.score &&
            leverage === p.leverage &&
            finish === (v13 && r.status === 4 ? 1301 : motion[7]) &&
            faults === scrapes(motion[14]) + Number(v13 ? r.status >= 2 : r.status === 3)
          : !row.rank) &&
        (!v13 || validSnapshot(p)) &&
        r.verifiedBy === 1 &&
        r.status === row.status &&
        row.status === p.status &&
        String(p.net) === String(row.net) &&
        (r.status === 3) === !!motion[8] &&
        motion.every((v, i) => v === r.motion[i])
      return {
        ride: String(ride),
        rideKey: ride.toBytes(),
        rank: row.rank,
        score: row.score,
        riding: current ? riding : result.riding,
        read: row.score - (current ? riding : result.riding),
        leverage: p.leverage,
        owner: String(row.owner),
        verified_by: r.verifiedBy === 1 ? 'er' : 'unknown',
        match,
        frames: motion[7],
        crash: motion[8],
        gates: motion[13],
        passes: passes(motion[14]),
      }
    }),
  )
  if (rows.some((row) => row.rank)) rows.sort(compareRank)
  else rows.sort((a, b) => b.score - a.score) // archived awards
  return rows.map(({ rideKey, ...r }, i) => ({
    ...r,
    place: i + 1,
    tieBreak: r.rank ? tieReason(rows[i], rows[i + 1]) : '',
  }))
}
