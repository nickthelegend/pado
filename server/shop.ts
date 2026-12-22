import { standings } from '../src/ranking.ts'
import type Database from 'better-sqlite3'
import { PublicKey } from '@solana/web3.js'
import { randomUUID } from 'node:crypto'
import { checkout, holdings, registry, stock } from '../chain/store.ts'
import { arena } from '../chain/local.ts'
import { rpc } from '../chain/cluster.ts'
import { getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID, unpackAccount } from '@solana/spl-token'
import { outfit, windowUTC, riders, type Look } from '../src/catalog.ts'
import type { Mode } from '../src/logic.ts'

export function throttle(limit: number) {
  const hits = new Map<string, number[]>()
  return (key: string, now = Date.now()) => {
    for (const [id, samples] of hits) if (samples.at(-1)! <= now - 60000) hits.delete(id)
    const recent = (hits.get(key) ?? []).filter((v) => v > now - 60000)
    if (recent.length >= limit) throw Error('Too many requests. Wait a minute and try again.')
    hits.set(key, [...recent, now])
  }
}
const signLimit = throttle(12),
  readLimit = throttle(60)
const snapshots = new Map<string, { expires: number; mode: Mode; look: Look; address: string }>()
export function snapshot(token: string, mode: Mode, owner?: string) {
  const s = snapshots.get(token)
  if (s && s.mode === mode && s.expires > Date.now() && (!owner || owner === s.address)) return s.look
}
async function progress(db: Database.Database, owner: PublicKey) {
  const genesis = await rpc.getGenesisHash()
  const rows = db
    .prepare(
      `SELECT r.score, p.award, json_extract(v.spec,'$.time') AS start
 FROM proofs p JOIN runs r ON p.id=r.id JOIN verdicts v ON v.id=p.id
 WHERE p.genesis=? AND p.owner=? AND start>=? AND start<?`,
    )
    .all(genesis, String(owner), windowUTC[0] / 1000, windowUTC[1] / 1000) as {
    score: number
    award: string | null
  }[]
  const days = new Set(rows.flatMap((r) => (r.award ? [JSON.parse(r.award).event as number] : [])))
  const a = arena()
  let heatXP = 0
  if (await rpc.getAccountInfo(PublicKey.findProgramAddressSync([Buffer.from('shop')], a.id)[0])) {
    const heats = await (a.program.account as any).heat.all()
    for (const { account: h, publicKey } of heats) {
      const date = Number(h.day) * 86400000
      if (date < windowUTC[0] || date >= windowUTC[1] || h.state !== 3) continue
      const ranked = standings<any>(
        h.rows.slice(0, h.count).filter((r: any) => r.side && r.status === 1),
        (o) =>
          PublicKey.findProgramAddressSync(
            [Buffer.from('ride'), publicKey.toBuffer(), o.toBuffer()],
            a.id,
          )[0].toBytes(),
      )
      const rank = ranked.findIndex((r: any) => r.owner.equals(owner))
      if (rank >= 0) heatXP += [150, 100, 75][rank] ?? 50
    }
  }
  const keys = [...days].map((day) =>
    getAssociatedTokenAddressSync(a.trophy(owner, 1, day).trophy, owner, false, TOKEN_2022_PROGRAM_ID),
  )
  const trophies = keys.length
    ? (await rpc.getMultipleAccountsInfo(keys)).filter(
        (row, i) => row && unpackAccount(keys[i], row, TOKEN_2022_PROGRAM_ID).amount === 1n,
      ).length
    : 0
  return {
    xp: rows.reduce((sum, r) => sum + 50 + Math.floor(Math.max(0, r.score)), trophies * 100 + heatXP),
    heatXP,
    trophies,
  }
}
export async function shop(db: Database.Database, action: string, owner: PublicKey, body: any) {
  readLimit(String(owner))
  if (action === 'buy') {
    signLimit(String(owner))
    if (
      Object.keys(body).some(
        (k) => !['id', 'currency', 'amount', 'serial', 'cluster', 'heat', 'host'].includes(k),
      ) ||
      !['USDC', 'SOL'].includes(body.currency)
    )
      throw Error('Unexpected purchase fields')
    return checkout(owner, body, await progress(db, owner))
  }
  const cfg = registry()
  if (cfg.genesis !== (await rpc.getGenesisHash())) throw Error('Wrong season ledger')
  if (action === 'offer') {
    const item = (await holdings(new PublicKey(body.seller), cfg)).find((row) => row.mint === body.mint)
    if (!item) throw Error('This item has changed hands')
    return item
  }
  const owned = await holdings(owner, cfg)
  if (action === 'closet') return { owned, ...(await progress(db, owner)) }
  if (action !== 'wear' || !riders.includes(body.mode) || !Array.isArray(body.ids))
    throw Error('Invalid loadout')
  const equipped = owned.filter((row) => body.ids.includes(row.id))
  const look = outfit(
    equipped.map((i) => i.id),
    body.mode,
    equipped.find((i) => i.serial && i.id[0] === body.mode.toLowerCase()[0])?.serial,
  )
  if (!db.readonly) {
    db.exec('CREATE TABLE IF NOT EXISTS heat_kit(owner TEXT, mode TEXT, look TEXT, PRIMARY KEY(owner,mode))')
    db.prepare('INSERT OR REPLACE INTO heat_kit VALUES(?,?,?)').run(
      String(owner),
      body.mode,
      JSON.stringify(look),
    )
  }
  const token = randomUUID()
  for (const [id, row] of snapshots) if (row.expires < Date.now()) snapshots.delete(id)
  snapshots.set(token, { mode: body.mode, look, expires: Date.now() + 3600000, address: String(owner) })
  return { look, token }
}
let request: ReturnType<typeof stock> | undefined,
  expires = 0
export function publicStock() {
  if (!request || Date.now() > expires) {
    expires = Date.now() + 2000
    request = stock()
  }
  return request
}

export async function publicKit(db: Database.Database, id: string, mode: string) {
  if (!riders.includes(mode as Mode) || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(id))
    throw Error('Invalid rider')
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='heat_kit'").get()) return {}
  const saved = db.prepare('SELECT look FROM heat_kit WHERE owner=? AND mode=?').get(id, mode) as
    { look: string } | undefined
  if (!saved) return {}
  const ids = Object.values(JSON.parse(saved.look))
  const cfg = registry()
  if (cfg.genesis !== (await rpc.getGenesisHash())) throw Error('Wrong season ledger')
  const owned = (await holdings(new PublicKey(id), cfg)).filter((row) => ids.includes(row.id))
  return outfit(
    owned.map((i) => i.id),
    mode as Mode,
    owned.find((i) => i.serial)?.serial,
  )
}
