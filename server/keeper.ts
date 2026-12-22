import type Database from 'better-sqlite3'
import { SystemProgram, Transaction, type TransactionInstruction } from '@solana/web3.js'
import bs58 from 'bs58'
import { arena, bn, clock, rpc } from '../chain/local.ts'
import { checkCluster, keeper } from '../chain/cluster.ts'
import { ledger } from './indexer.ts'
import { log } from './runtime.ts'
import { inspectFeeds } from '../chain/feeds.ts'

export async function leaderboard(settledDay?: number) {
  const a = arena(),
    day = settledDay ?? Math.floor((await clock()) / 86400)
  const season = await a.fetchState('season', a.season(day))
  return (season?.top ?? []).map((x: any) => {
    const owner = x.owner.toBase58()
    return {
      name: owner.slice(0, 5) + '…' + owner.slice(-4),
      id: Buffer.from(x.run).toString('hex'),
      score: x.score,
      signature: bs58.encode(x.signature),
      frames: [],
      survival: 0,
    }
  })
}
type Job = {
  id: string
  signature: string
  wire: Buffer
  height: number
  attempts: number
  due: number
  sent: number
}
export async function startKeeper(db: Database.Database) {
  const genesis = await checkCluster(),
    a = arena(),
    payer = keeper(),
    signer = payer.publicKey
  const config = await a.fetchState('config', a.config)
  if (config?.version !== 8) throw Error('Expected initialized Pado v8')
  if ((await rpc.getBalance(signer)) < 1000000) throw Error('Keeper needs fee SOL')
  db.exec(`CREATE TABLE IF NOT EXISTS keeper_jobs(
    genesis TEXT,id TEXT,signature TEXT,wire BLOB,height INTEGER,attempts INTEGER DEFAULT 0,
    due INTEGER DEFAULT 0,sent INTEGER DEFAULT 0,done INTEGER DEFAULT 0,PRIMARY KEY(genesis,id))`)
  const index = ledger(db)
  const pending = () =>
    db
      .prepare('SELECT * FROM keeper_jobs WHERE genesis=? AND done=0 AND wire IS NOT NULL AND due<=?')
      .all(genesis, Date.now()) as Job[]
  const lookup = db.prepare(
    'SELECT 1 FROM keeper_jobs WHERE genesis=? AND id=? AND (done=1 OR wire IS NOT NULL OR due>?)',
  )
  const delay = (job: Job) => Date.now() + Math.min(30000, 1000 * 2 ** job.attempts)
  const rebuild = db.prepare(
    'UPDATE keeper_jobs SET wire=NULL,due=?,attempts=attempts+1 WHERE genesis=? AND id=? AND signature=? AND done=0',
  )
  const retry = db.prepare(
    'UPDATE keeper_jobs SET due=?,attempts=attempts+1 WHERE genesis=? AND id=? AND signature=?',
  )
  const done = db.prepare('UPDATE keeper_jobs SET done=1,wire=NULL WHERE genesis=? AND id=?')
  async function prepare(id: string, ixs: TransactionInstruction[]) {
    if (lookup.get(genesis, id, Date.now())) return
    const block = await rpc.getLatestBlockhash()
    const tx = new Transaction({ ...block, feePayer: signer }).add(...ixs)
    tx.sign(payer)
    // Commit the exact packet before sending. Recovery always checks the signature first.
    const signature = bs58.encode(tx.signature!)
    db.prepare(
      `INSERT INTO keeper_jobs(genesis,id,signature,wire,height) VALUES(?,?,?,?,?)
      ON CONFLICT(genesis,id) DO UPDATE SET signature=excluded.signature, wire=excluded.wire,
      height=excluded.height, sent=0 WHERE done=0 AND wire IS NULL AND due<=?`,
    ).run(genesis, id, signature, tx.serialize(), block.lastValidBlockHeight, Date.now())
  }
  async function deliver(job: Job) {
    const { id, signature } = job
    try {
      const result = (await rpc.getSignatureStatus(signature, { searchTransactionHistory: true })).value
      if (result?.err || (!result && (await rpc.getBlockHeight()) > job.height)) {
        // Rebuild only after definitive failure or expiry and another session scan.
        rebuild.run(delay(job), genesis, id, signature)
        log('expired_or_rejected', { id, signature })
        return
      }
      if (result?.confirmationStatus === 'confirmed' || result?.confirmationStatus === 'finalized') {
        await index.ingest(genesis, signature)
        done.run(genesis, id)
        log('confirmed', { id, signature })
        return
      }
      if (!result) {
        // A single writer claims the broadcast. An ambiguous response is reconciled by signature.
        const claimed = db
          .prepare('UPDATE keeper_jobs SET sent=1 WHERE genesis=? AND id=? AND sent=0 AND signature=?')
          .run(genesis, id, signature)
        if (claimed.changes) {
          await rpc.sendRawTransaction(job.wire, { maxRetries: 3, preflightCommitment: 'confirmed' })
          log('broadcast', { id, signature })
        }
      }
    } catch (e) {
      // Preflight failure cannot have landed. Transport failures may have landed.
      log('retry', { id, signature, error: (e as Error).name })
      if ((e as any).logs) {
        rebuild.run(delay(job), genesis, id, signature)
        return
      }
    }
    retry.run(delay(job), genesis, id, signature)
  }
  let failures = 0,
    scanned = 0,
    lastSweep = 0
  async function sweep() {
    for (const job of pending()) await deliver(job)
    const now = await clock(),
      day = Math.floor(now / 86400)
    for (const seasonDay of [day,day + 1_000_000_000]) if (!(await rpc.getAccountInfo(a.season(seasonDay))))
      await prepare('season:' + seasonDay, [
        await a.ix(
          'initSeason',
          { payer: signer, season: a.season(seasonDay), systemProgram: SystemProgram.programId },
          bn(seasonDay),
        ),
      ])
    const sessions = await (a.program.account as any).session.all()
    scanned = sessions.length
    if (sessions.length) {
      const { settings } = await a.fetchState('config', a.config)
      const prices = await inspectFeeds(rpc, settings.maxAge, settings.confidenceBps)
      for (const { account: s } of sessions) {
        const k = { ...a.session(s.owner, s.terms.run, s.key, s.terms.market), signer }
        const expired = now >= s.terms.expires.toNumber(),
          quote = prices[s.terms.market]
        const active = !s.status && !s.stake.isZero()
        const crossed =
          active &&
          quote.enabled &&
          'micros' in quote &&
          s.terms.kind.perp &&
          (s.side.long
            ? quote.micros! <= s.liquidation.toNumber()
            : quote.micros! >= s.liquidation.toNumber())
        if (!crossed && !expired) continue
        if (active && !quote.enabled) continue
        const id = String(k.session) + ':' + s.terms.nonce.toString()
        // Liquidation and refund are separate durable operations. Never race two closes.
        if (active)
          await prepare(id + ':settle', [
            crossed
              ? await a.ix('liquidate', k, s.terms.run)
              : await a.ix('closePosition', k, s.terms.run, s.step),
          ])
        else if (expired) await prepare(id + ':refund', [await a.ix('closeSession', k)])
      }
    }
    for (const job of pending()) await deliver(job)
    lastSweep = Date.now()
  }
  async function loop() {
    try {
      await sweep()
      failures = 0
    } catch (e) {
      failures++
      log('sweep_retry', { failures, error: (e as Error).name })
    }
    setTimeout(loop, Math.min(30000, Number(process.env.PADO_KEEPER_MS ?? 2000) * 2 ** failures)).unref()
  }
  void loop()
  return () => ({ ok: failures === 0 && lastSweep > 0, scanned, lastSweep, failures })
}
