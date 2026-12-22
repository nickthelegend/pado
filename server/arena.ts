import { hasHermes, pullPacket } from './hermes.ts'
import { snapshot } from './shop.ts'
import type Database from 'better-sqlite3'
import { randomBytes, createHash } from 'node:crypto'
import { PublicKey, Transaction, SystemProgram, type TransactionInstruction } from '@solana/web3.js'
import { getAccount, TOKEN_2022_PROGRAM_ID, getTokenMetadata } from '@solana/spl-token'
import { arena, bn, clock, rpc, send } from '../chain/local.ts'
import { type Quote, type Track, type Upload, modes } from '../src/replay.ts'
import { scorePosition } from '../src/score.ts'
import { type Order, fee } from '../src/exchange.ts'
import { markets } from './prices.ts'
import { local, cluster, signer } from '../chain/cluster.ts'
import { readiness, teeUrl } from '../chain/readiness.ts'
import { Connection } from '@solana/web3.js'
const rollup = new Connection(local ? 'http://127.0.0.1:38297' : teeUrl, 'confirmed')
import { ledger } from './indexer.ts'
import bs58 from 'bs58'
import { verify } from './verify.ts'

const unit = 1_000_000
const micros = (n: number) => Math.round(n * unit)
const now = () => Math.floor(Date.now() / 1000)
const unsigned = async (owner: PublicKey, ...instructions: TransactionInstruction[]) => {
  const block = await rpc.getLatestBlockhash()
  const tx = new Transaction({ ...block, feePayer: owner }).add(...instructions)
  return {
    ...block,
    tx: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'),
  }
}
type Intent = {
  track: string
  mode: string
  order: Order
  arena: NonNullable<Track['arena']>
  time: number
  key: string
  market: number
  nonce: number
}
type Award = {
  category: number
  event: number
  name: string
  id: string
  nonce: number
}
export function service(
  db: Database.Database,
  read: (id: string) => Track,
  ticks: Map<string, Map<number, Quote>>,
  separate = false,
) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS identities(owner TEXT PRIMARY KEY,handle TEXT UNIQUE COLLATE NOCASE);
    CREATE TABLE IF NOT EXISTS intents(id TEXT PRIMARY KEY,owner TEXT,spec TEXT);
    CREATE TABLE IF NOT EXISTS verdicts(id TEXT PRIMARY KEY,owner TEXT,ix TEXT,spec TEXT);
    CREATE TABLE IF NOT EXISTS proofs(id TEXT PRIMARY KEY,owner TEXT,genesis TEXT,nonce INTEGER,signature TEXT UNIQUE,outcome TEXT,award TEXT);
    CREATE INDEX IF NOT EXISTS player_runs ON proofs(owner,genesis);
  `)
  const index = ledger(db)
  const handle = (address: string) =>
    (db.prepare('SELECT handle FROM identities WHERE owner=?').get(address) as any)?.handle ?? ''
  async function awards(owner: PublicKey, genesis: string) {
    const a = arena()
    const rows = db
      .prepare('SELECT * FROM proofs WHERE owner=? AND genesis=? AND award IS NOT NULL ORDER BY nonce DESC')
      .all(owner.toBase58(), genesis) as any[]
    const seen = new Set<string>()
    const prizes = []
    for (const row of rows) {
      const award: Award = JSON.parse(row.award)
      const keys = a.trophy(owner, award.category, award.event)
      if (seen.has(keys.trophy.toBase58())) continue
      const info = await rpc.getAccountInfo(keys.trophy)
      let claimed = false
      if (info?.owner.equals(TOKEN_2022_PROGRAM_ID)) {
        const metadata = await getTokenMetadata(rpc, keys.trophy, 'confirmed', TOKEN_2022_PROGRAM_ID)
        claimed =
          !!metadata &&
          (await getAccount(rpc, keys.recipient, 'confirmed', TOKEN_2022_PROGRAM_ID)).amount === 1n
        if (metadata) award.name = metadata.name
      }
      if (!claimed && award.category === 0) {
        const best = db
          .prepare(
            `SELECT p.id FROM proofs p JOIN runs r ON r.id=p.id
          WHERE p.genesis=? AND (track,mode)=(SELECT track,mode FROM runs WHERE id=?)
          ORDER BY score DESC,survival DESC,r.rowid LIMIT 10`,
          )
          .all(genesis, row.id) as any[]
        if (!best.some((x) => x.id === row.id)) continue
      }
      prizes.push({ ...award, mint: keys.trophy.toBase58(), claimed })
      seen.add(keys.trophy.toBase58())
    }
    return prizes
  }
  return async function request(action: string, owner: PublicKey, body: any) {
    const a = arena(),
      address = owner.toBase58(),
      keys = a.accounts(owner)
    const genesis = await rpc.getGenesisHash()
    async function oracles() {
      const settings = (await a.fetchState('config', a.config))?.settings
      const prices = await readiness(rpc, rollup, a.program, local)
      return prices.map((f) => ({
        ...f,
        pull: hasHermes(),
        fundingBps: settings.fundingBps,
        feeBps: settings.feeBps,
        spotBps: settings.spotBps,
        maintenanceBps: settings.maintenanceBps,
      }))
    }
    if (action === 'oracles') return oracles()
    if (action === 'history') return index.history(genesis, address)
    if (action === 'record') {
      const session = body.run ? a.session(owner, Buffer.from(body.run, 'hex'), owner).session : undefined
      await index.record(genesis, owner, body.signature, session)
      return {}
    }
    const p = await a.player(owner)
    const balance = async (key: PublicKey) =>
      Number((await rpc.getTokenAccountBalance(key)).value.amount) / unit
    if (action === 'profile' || action === 'handle') {
      if (action === 'handle') {
        const name = String(body.handle).trim().replace(/^@/, '')
        if (name && !/^[a-zA-Z0-9_]{2,15}$/.test(name))
          throw Error('Use 2–15 letters, numbers or underscores')
        try {
          db.prepare(
            'INSERT INTO identities VALUES (?,?) ON CONFLICT(owner) DO UPDATE SET handle=excluded.handle',
          ).run(address, name || null)
        } catch {
          throw Error('Handle already taken')
        }
      }
      const stats = db
        .prepare(
          'SELECT sum(max(r.score,0)) earned FROM runs r JOIN proofs p ON r.id=p.id WHERE p.owner=? AND p.genesis=?',
        )
        .get(address, genesis) as any
      return {
        address,
        cluster,
        genesis,
        sol: (await rpc.getBalance(owner)) / 1e9,
        active: !!p && !p.active.equals(PublicKey.default),
        handle: handle(address),
        initialized: !!p,
        wallet: p ? await balance(keys.wallet) : 0,
        vault: p ? await balance(keys.vault) : 0,
        locked: p ? p.margin.toNumber() / unit : 0,
        claimed: (Number(p?.lastDay ?? -1) >>> 0) === Math.floor((await clock()) / 86400),
        runs: p?.runs.toNumber() ?? 0,
        survived: p?.survived.toNumber() ?? 0,
        best: p ? p.bestR.toNumber() / unit : 0,
        shard: !!p?.shard,
        earned: stats.earned ?? 0,
        awards: await awards(owner, genesis),
      }
    }
    if (action === 'gas') {
      if (!local) {
        if (!body.recovery && (await rpc.getBalance(owner)) < 20000000)
          throw Error('Add devnet SOL at faucet.solana.com to ' + address)
        return {}
      }
      if ((await rpc.getBalance(owner)) >= 30000000) return {}
      const payer = signer('keys/admin.json')
      const signature = await send(
        payer,
        SystemProgram.transfer({
          fromPubkey: payer.publicKey,
          toPubkey: owner,
          lamports: 1000000000,
        }),
      )
      return { signature }
    }
    if (action === 'init') return unsigned(owner, ...(await a.init(owner)))
    if (!p) throw Error('Initialize your player first')

    if (action === 'faucet') return unsigned(owner, await a.ix('faucet', keys))
    if (action === 'deposit' || action === 'withdraw') {
      const amount = micros(body.amount)
      if (!Number.isSafeInteger(amount) || amount < 1) throw Error('Enter a positive pUSD amount')
      return unsigned(owner, await a.ix(action, keys, bn(amount)))
    }
    if (action === 'claim') {
      const award = (await awards(owner, genesis)).find((x) => x.id === body.id && !x.claimed)
      if (!award) throw Error('No eligible unclaimed trophy')
      const keys = a.trophy(owner, award.category, award.event)
      const claim = await a.ix('claimTrophy', keys, {
        ...award,
        nonce: bn(award.nonce),
        event: bn(award.event),
        expires: bn((await clock()) + 35),
        uri: 'urn:pado:run:' + award.id,
      })
      claim.keys.push({ pubkey: a.season(award.event + 1_000_000_000), isSigner: false, isWritable: false })
      return unsigned(owner, ...a.signed(owner, claim))
    }
    if (action === 'recover') {
      const s = await a.fetchState('session', p.active)
      if (!s) throw Error('No session to recover')
      const k = {
        ...a.session(owner, s.terms.run, s.key, s.terms.market),
        signer: owner,
      }
      const close =
        !s.status && !s.stake.isZero() ? [await a.ix('closePosition', k, s.terms.run, s.step)] : []
      return {
        ...(await unsigned(owner, ...close, await a.ix('closeSession', k))),
        feed: close.length ? (await oracles())[s.terms.market] : undefined,
      }
    }
    if (action === 'register') {
      const track = read(body.track),
        market = markets.indexOf(track.coin)
      if (
        track.featured ||
        track.tape ||
        !['daily', 'live', 'event'].includes(track.kind) ||
        market < 0 ||
        !modes.includes(body.mode) ||
        !p.active.equals(PublicKey.default)
      )
        throw Error('Choose a live course with no active session')
      const { product, side, leverage } = body.order
      const stake = Math.floor(body.order.stake * unit) / unit
      const vault = await balance(keys.vault)
      if (
        !['Isolated', 'Spot'].includes(product) ||
        !['Long', 'Short'].includes(side) ||
        !Number.isInteger(leverage) ||
        leverage < 1 ||
        leverage > 50 ||
        !(stake >= 1 && stake + fee(product, stake * leverage) <= vault) ||
        (product === 'Spot' && (leverage !== 1 || side !== 'Long'))
      )
        throw Error('Check margin, leverage and play pUSD available')
      const oracle = (await oracles())[market]
      if (!local && (await rpc.getBalance(owner)) < 20000000)
        throw Error('Add devnet SOL to ' + address + ' at faucet.solana.com')
      if (!oracle.enabled) throw Error(track.coin + ' disabled · ' + oracle.reason)
      const run = randomBytes(16),
        key = new PublicKey(body.key),
        k = a.session(owner, run, key, market)
      const stamp = await clock(),
        nonce = p.sessionNonce.toNumber() + 1
      const spec: Intent = {
        track: track.id,
        mode: body.mode,
        market,
        key: key.toBase58(),
        order: { product, side, leverage, stake },
        time: now(),
        nonce,
        arena: {
          gateEntry: body.gateEntry === true,
          entry: 0,
          balance: vault,
          shard: false,
          run: run.toString('hex'),
        },
      }
      const terms = {
        run: [...run],
        seed: bn(track.seed),
        market,
        kind: product === 'Spot' ? { spot: {} } : { perp: {} },
        maxStake: bn(Math.min(micros(vault), micros(stake) * 4)),
        maxLeverage: leverage,
        expires: bn(stamp + 890),
        nonce: bn(nonce),
      }
      db.prepare('INSERT INTO intents VALUES (?,?,?)').run(spec.arena.run, address, JSON.stringify(spec))
      return {
        ...(await unsigned(owner, await a.ix('registerSession', k, terms))),
        ...spec,
      }
    }
    const row = db.prepare('SELECT spec FROM intents WHERE owner=? AND id=?').get(address, body.run) as any
    if (!row) throw Error('Unknown session')
    const spec: Intent = JSON.parse(row.spec),
      run = [...Buffer.from(body.run, 'hex')],
      key = new PublicKey(spec.key)
    const k = a.session(owner, run, key, spec.market)
    const s = await a.fetchState('session', k.session)
    if (!s || s.terms.nonce.toNumber() !== spec.nonce || !s.key.equals(key))
      throw Error('Session ended or expired')
    const history = () => index.run(genesis, address, k.session)
    const { order } = spec
    const stake = bn(micros(order.stake))
    async function gate(label: string, step: number) {
      if (!step && label === 'Open')
        return a.ix(
          'openPosition',
          k,
          run,
          order.side === 'Long' ? { long: {} } : { short: {} },
          order.leverage,
          stake,
        )
      if (label === 'Add') return a.ix('addToPosition', k, run, step, stake)
      const choice = ['PROTECT', 'EARN SHARD', 'SHORTCUT', 'RISK FLOW', 'BANK FLOW', 'EXTEND'].indexOf(label)
      if (choice < 0) throw Error('Invalid gate decision')
      return a.ix('protect', k, run, step, choice)
    }
    async function previous(ix: TransactionInstruction) {
      const encoded = ix.data.toString('base64')
      const match = () => history().find((x) => x.data === encoded)?.signature
      if (!match())
        for (const tx of await rpc.getSignaturesForAddress(k.session, { limit: 32 }, 'confirmed')) {
          if (tx.err) continue
          await index.record(genesis, owner, tx.signature, k.session)
          if (match()) break
        }
      const signature = match()
      if (!signature) throw Error('Waiting for confirmed gate receipt')
      return { signature }
    }
    if (action === 'state')
      return {
        status: s.status,
        step: s.step,
        holdRemaining: s.opened.isZero() ? 60 : Math.max(0, s.opened.toNumber() + 60 - (await clock())),
        entry: s.entry.toNumber() / unit,
        exit: s.exit.toNumber() / unit,
        net: s.net.toNumber() / unit,
      }
    if (action === 'gate') {
      const ix = await gate(body.label, body.step)
      if (s.step > body.step) return previous(ix)
      if (body.label === 'Open' || body.label === 'Add') {
        const packet = await pullPacket(key, spec.market, ix)
        if (packet) return packet
      }
      return unsigned(key, ix)
    }
    if (action === 'end') return unsigned(key, await a.ix('closeSession', k))
    if (action === 'settle') {
      const log: Upload = body.upload
      const track = {
        ...read(spec.track),
        arena: spec.arena,
        preset: order,
        limit: 1800,
      }
      delete track.tape
      if (
        log.frames.length > 1800 ||
        log.track !== spec.track ||
        log.mode !== spec.mode ||
        track.featured ||
        JSON.stringify(log.frames[0]?.[3]) !== JSON.stringify(spec.arena.gateEntry ? null : order) ||
        log.frames.slice(1).some((f) => f[3] !== null && f[3] !== 'add') ||
        log.frames[0][2] < (spec.time - 12) * 1000 ||
        log.frames.length * 50 > Date.now() - spec.time * 1000 + 2000
      )
        throw Error('Ride does not match session')
      const samples = separate
        ? new Map(
            (
              db
                .prepare(
                  'SELECT stamp,data FROM market_ticks WHERE coin=? AND stamp>=? AND stamp<=? ORDER BY stamp',
                )
                .all(track.coin, log.frames[0][2], log.result.endTick) as { stamp: number; data: string }[]
            ).map((r) => [r.stamp, JSON.parse(r.data) as Quote]),
          )
        : ticks.get(track.coin)
      const replay = verify(track, log, samples),
        result = replay.result(),
        trade = result.trades[0]
      if (!trade || result.trades.length !== 1 || trade.voided) throw Error('Missing completed ride')
      if (spec.arena.gateEntry && (result.gates[0]?.kind !== 'Open' || result.gates[0].side !== order.side))
        throw Error('Ticket gate mismatch')
      const labels = [
        ...(spec.arena.gateEntry ? [] : ['Open']),
        ...result.gates
          .filter((x) => (track.scoreVersion ? x.kind === 'Add' : x.kind !== 'Cash-out'))
          .map((x) => x.kind),
      ]
      const receipts = history()
      // A keeper can land first while the browser is still queuing gates. Validate
      // only the confirmed prefix and drop any unconfirmed riding bonus on that race.
      const interrupted = s.status === 2 && labels.length > s.step
      if (interrupted) labels.length = s.step
      if (
        labels.length !== s.step ||
        s.terms.seed.toNumber() !== track.seed ||
        s.stake.toNumber() !== micros(order.stake) * (1 + labels.filter((x) => x === 'Add').length) ||
        (!interrupted && s.stake.toNumber() !== micros(trade.stake))
      )
        throw Error('Unconfirmed or mismatched position')
      for (const [step, label] of labels.entries()) {
        const data = (await gate(label, step)).data.toString('base64')
        if (!receipts.some((x) => x.data === data)) throw Error('Unconfirmed ' + label)
      }
      const crash = trade.lost
      if (crash && !replay.firstCrash) throw Error('No verified crash')
      const data = {
        ...spec,
        look: separate ? body.verifiedLook : snapshot(log.kit ?? '', spec.mode, address),
        genesis,
        rideEarned: replay.run.wallet.rideEarned,
        scoreVersion: track.scoreVersion,
        sigma: replay.run.wallet.sigma,
        trade,
        frames: replay.frames,
        tape: replay.tape,
        highlight: result.highlight,
        survival: result.survival,
        firstCrash: replay.firstCrash,
      }
      if (!s.scored)
        db.prepare('INSERT OR REPLACE INTO verdicts VALUES(?,?,?,?)').run(
          body.run,
          address,
          '',
          JSON.stringify(data),
        )
      if (s.status) {
        if ((s.status === 3) !== crash && s.status !== 2) throw Error('Close differs from verified ride')
        const settled = () =>
          history().find((x) => ['liquidateByCrash', 'liquidate', 'closePosition'].includes(x.label))
        if (!settled()) {
          for (const tx of await rpc.getSignaturesForAddress(k.session, { limit: 32 }, 'confirmed')) {
            if (tx.err) continue
            await index.record(genesis, owner, tx.signature, k.session)
            if (settled()) break
          }
        }
        const saved = settled()
        if (!saved) throw Error('Settlement receipt unavailable')
        return { signature: saved.signature }
      }
      const ixs = crash
        ? a.signed(
            owner,
            await a.ix('liquidateByCrash', k, run, {
              nonce: bn(spec.nonce),
              tapeHash: [
                ...createHash('sha256')
                  .update(JSON.stringify([replay.frames, replay.tape]))
                  .digest(),
              ],
              tick: Math.round(replay.firstCrash!.time * 120),
              expires: bn((await clock()) + 40),
            }),
          )
        : [await a.ix('closePosition', k, run, s.step)]
      if (!crash) {
        const packet = await pullPacket(key, spec.market, ixs[0])
        if (packet) return packet
      }
      return unsigned(key, ...ixs)
    }
    const verdict = db
      .prepare('SELECT spec FROM verdicts WHERE owner=? AND id=?')
      .get(address, body.run) as any
    if (!verdict || !s.status) throw Error('Missing confirmed settlement')
    const data = JSON.parse(verdict.spec)
    const settlement = history().find((x) =>
      ['liquidateByCrash', 'liquidate', 'closePosition'].includes(x.label),
    )
    if (!settlement || settlement.signature !== body.signature) throw Error('Settlement not indexed')
    const entry = s.entry.toNumber() / unit,
      exit = s.exit.toNumber() / unit,
      day = Math.floor(s.closed.toNumber() / 86400)
    const t = data.trade
    const earned = scorePosition(
      data.rideEarned ?? t.ridePoints ?? 0,
      { ...t, entry },
      exit || entry,
      Math.min(Math.round(t.held * 20), (Number(s.closed) - Number(s.opened)) * 20),
      s.status,
      Number(s.net), data.scoreVersion >= 12, data.sigma, data.scoreVersion >= 13,
    )
    const detail = {
      ...earned,
      entry,
      exit,
      displayEntry: t.entry,
      displayExit: t.exit,
      entryTime: s.opened.toNumber(),
      time: s.closed.toNumber(),
      outcome: ['', 'survived', 'liqPrice', 'liqCrash'][s.status],
      net: s.net.toNumber() / unit,
      fees: s.fees.toNumber() / unit,
      funding: s.funding.toNumber() / unit,
      bonus: 0,
      receipt: body.run,
    }
    const season = a.season(day + 1_000_000_000)
    if (action === 'score') {
      if (s.scored) {
        const confirmed = history().find((x) => x.label === 'submitScore')
        if (!confirmed) throw Error('Waiting for score receipt')
        return { detail, signature: confirmed.signature }
      }
      const ix = await a.ix(
        'submitScore',
        { ...k, season },
        {
          run,
          day: bn(day),
          nonce: bn(spec.nonce),
          score: earned.score,
          signature: [...bs58.decode(body.signature)],
          expires: bn((await clock()) + 40),
        },
      )
      return { ...(await unsigned(key, ...a.signed(owner, ix))), detail }
    }
    if (action === 'confirm' && s.scored) {
      const name = handle(address) ? '@' + handle(address) : address.slice(0, 5) + '…' + address.slice(-4)
      const award = {
        id: body.run,
        nonce: p.runs.toNumber(),
        category: 1,
        event: day,
        name:
          spec.mode +
          ' · ' +
          new Date(day * 86400000).toISOString().slice(0, 10) +
          ' · ' +
          earned.score +
          ' pts',
      }
      db.transaction(() => {
        if (db.prepare('SELECT 1 FROM proofs WHERE id=?').get(body.run)) return
        db.prepare('INSERT INTO proofs VALUES(?,?,?,?,?,?,?)').run(
          body.run,
          address,
          genesis,
          award.nonce,
          body.signature,
          detail.outcome,
          s.status === 1 && earned.score >= 400 ? JSON.stringify(award) : null,
        )
        db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?,?)').run(
          body.run,
          spec.track,
          spec.mode,
          name,
          earned.score,
          data.survival,
          JSON.stringify(data.frames),
          JSON.stringify(data.tape),
          data.highlight,
        )
        if (data.look)
          db.prepare('INSERT INTO run_looks VALUES (?,?)').run(body.run, JSON.stringify(data.look))
        if (data.firstCrash)
          db.prepare('INSERT INTO wrecks VALUES(?,?,?,?)').run(
            body.run,
            data.firstCrash.d,
            data.firstCrash.x,
            data.firstCrash.time,
          )
        db.prepare('INSERT INTO duels VALUES(?,?)').run(
          body.run,
          JSON.stringify({
            arena: spec.arena,
            preset: order,
            limit: data.frames.length,
          }),
        )
      })()
      return {
        id: body.run,
        day,
        track: spec.track,
        mode: spec.mode,
        score: earned.score,
        survival: data.survival,
      }
    }
    throw Error('Unknown wallet action')
  }
}
