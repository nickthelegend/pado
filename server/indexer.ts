import { auditHeat } from './heat-audit.ts'
import type Database from 'better-sqlite3'
import { PublicKey, Connection, type VersionedTransactionResponse } from '@solana/web3.js'
import { arena, rpc } from '../chain/local.ts'
import { log } from './runtime.ts'

type Row = { label: string; signature: string; data: string }
export function ledger(db: Database.Database, connection = rpc) {
  db.exec(`CREATE TABLE IF NOT EXISTS arena_events(
    genesis TEXT,signature TEXT,idx INTEGER,slot INTEGER,name TEXT,payload TEXT,
    PRIMARY KEY(genesis,signature,idx))`)
  db.exec(`CREATE TABLE IF NOT EXISTS chain_tx(genesis TEXT, signature TEXT,owner TEXT,session TEXT,slot INTEGER,label TEXT,data TEXT,PRIMARY KEY(genesis,signature,label));
  CREATE INDEX IF NOT EXISTS tx_history ON chain_tx(genesis,owner,slot);
  CREATE TABLE IF NOT EXISTS program_tx(genesis TEXT, signature TEXT,slot INTEGER,err TEXT,logs TEXT,instructions TEXT,PRIMARY KEY(genesis,signature));
  CREATE TABLE IF NOT EXISTS index_cursor(genesis TEXT PRIMARY KEY,slot INTEGER,signature TEXT);`)
  db.exec(
    'CREATE TABLE IF NOT EXISTS heat_audits(genesis TEXT,signature TEXT,heat TEXT,result TEXT,PRIMARY KEY(genesis,signature,heat))',
  )
  const event = db.prepare('INSERT OR IGNORE INTO arena_events VALUES(?,?,?,?,?,?)')
  const insert = db.prepare('INSERT OR IGNORE INTO chain_tx VALUES(?,?,?,?,?,?,?)')
  const seen = db.prepare('SELECT 1 FROM program_tx WHERE genesis=? AND signature=?')
  const find = db.prepare(
    'SELECT label,signature,slot,data FROM chain_tx WHERE genesis=? AND owner=? AND session=? ORDER BY slot,rowid',
  )
  const a = arena()
  const players = new Map<string, string>()
  async function decode(tx: VersionedTransactionResponse) {
    const msg = tx.transaction.message,
      keys = msg.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses })
    const rows = []
    for (const ix of msg.compiledInstructions) {
      if (!keys.get(ix.programIdIndex)?.equals(a.id)) continue
      const data = Buffer.from(ix.data),
        decoded = (a.program.coder.instruction as any).decode(data)
      const def = a.program.idl.instructions.find((i) => i.name === decoded?.name)
      const accounts = ix.accountKeyIndexes.map((i) => String(keys.get(i)))
      const account = (name: string) => accounts[def?.accounts.findIndex((k) => k.name === name) ?? -1]
      const player = account('player')
      let owner = account('owner') ?? players.get(player)
      if (player && !owner && !tx.meta?.err) {
        const state = await a.fetchState('player', new PublicKey(player))
        if (!state) throw Error('Player unavailable for confirmed instruction')
        owner = String(state.owner)
      }
      if (player && owner && !tx.meta?.err) {
        if (String(a.accounts(new PublicKey(owner)).player) !== player) throw Error('Player mismatch')
        players.set(player, owner)
      }
      rows.push({
        owner,
        player,
        session: account('session') ?? '',
        label: decoded?.name ?? 'unknown',
        data: data.toString('base64'),
        accounts,
      })
    }
    return rows
  }
  async function ingest(genesis: string, signature: string) {
    if (seen.get(genesis, signature)) return
    // Agave v1 commit transactions cannot be deserialized by web3.js 1.x.
    // They still carry Anchor event logs and a stable signature.
    let tx: VersionedTransactionResponse | null = null
    let receipt: Pick<VersionedTransactionResponse, 'slot' | 'meta'> | null = null
    try {
      tx = await connection.getTransaction(signature, {
        commitment: 'confirmed',
        maxSupportedTransactionVersion: 0,
      })
      receipt = tx
    } catch (err) {
      if ((err as any).code !== -32015 && !/version.*not supported/i.test(String(err))) throw err
      const response = await fetch(connection.rpcEndpoint, {
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'getTransaction',
          params: [signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 1 }],
        }),
      })
      const raw = await response.json()
      if (raw.error || raw.result?.version !== 1) throw Error('Unsupported transaction receipt')
      receipt = raw.result
    }
    if (!receipt?.meta) throw Error('Transaction not confirmed')
    const {
      slot,
      meta: { err, logMessages },
    } = receipt
    const rows = tx ? await decode(tx) : []
    // The committor invokes the arena via CPI. Decode only its own frames,
    // including when the same program is invoked more than once in a packet.
    const stack: string[] = [],
      events: { name: string; data: unknown }[] = []
    for (const line of err ? [] : (logMessages ?? [])) {
      const begin = /^Program (\w+) invoke \[(\d+)\]$/.exec(line)
      if (begin) {
        stack.length = Number(begin[2]) - 1
        stack.push(begin[1])
        continue
      }
      if (/^Program \w+ (success|failed:)/.test(line)) {
        stack.pop()
        continue
      }
      if (stack.at(-1) !== String(a.id) || !line.startsWith('Program data: ')) continue
      const decoded = a.program.coder.events.decode(line.slice(14))
      if (decoded) events.push(decoded)
    }
    const audits: { heat: string; result: unknown }[] = []
    if (connection === rpc)
      for (const { data } of events) {
        const change = data as { operation?: string; account: PublicKey }
        if (change.operation === 'settled')
          audits.push({ heat: String(change.account), result: await auditHeat(change.account) })
      }
    db.transaction(() => {
      for (const report of audits)
        db.prepare('INSERT OR REPLACE INTO heat_audits VALUES(?,?,?,?)').run(
          genesis,
          signature,
          report.heat,
          JSON.stringify(report.result),
        )
      events.forEach(({ name, data }, i) =>
        event.run(genesis, signature, i, slot, name, JSON.stringify(data)),
      )
      db.prepare('INSERT OR IGNORE INTO program_tx VALUES(?,?,?,?,?,?)').run(
        genesis,
        signature,
        slot,
        JSON.stringify(err),
        JSON.stringify(logMessages),
        JSON.stringify(rows),
      )
      if (!err)
        for (const row of rows)
          if (row.player && row.owner)
            insert.run(genesis, signature, row.owner, row.session, slot, row.label, row.data)
    })()
  }
  return {
    ingest,
    history: (genesis: string, owner: string) =>
      db
        .prepare(
          'SELECT label,signature,slot FROM chain_tx WHERE genesis=? AND owner=? ORDER BY slot DESC,rowid DESC LIMIT 100',
        )
        .all(genesis, owner),
    run: (genesis: string, owner: string, session: PublicKey) =>
      find.all(genesis, owner, String(session)) as Row[],
    async record(genesis: string, owner: PublicKey, signature: string, session?: PublicKey) {
      await ingest(genesis, signature)
      if (
        !db
          .prepare(
            'SELECT 1 FROM chain_tx WHERE genesis=? AND signature=? AND owner=? AND (? IS NULL OR session=?)',
          )
          .get(genesis, signature, String(owner), session?.toBase58() ?? null, session?.toBase58() ?? null)
      )
        throw Error('No confirmed Pado instruction for this player')
    },
  }
}

export function startIndexer(db: Database.Database, genesis: string) {
  const baseStatus = follow(db, genesis, rpc)
  const endpoint = process.env.PADO_ER_URL
  if (!endpoint) return baseStatus
  if (!['http://127.0.0.1:38297', 'https://devnet-tee.magicblock.app'].includes(endpoint))
    throw Error('Setup required: choose the Pado local ER or devnet TEE')
  const erStatus = follow(db, genesis + '@' + endpoint, new Connection(endpoint, 'confirmed'))
  return () => ({ ...baseStatus(), er: erStatus(), ok: baseStatus().ok && erStatus().ok })
}
function follow(db: Database.Database, genesis: string, connection: Connection) {
  const index = ledger(db, connection),
    id = arena().id
  const read = () =>
    db.prepare('SELECT slot,signature FROM index_cursor WHERE genesis=?').get(genesis) as
      { slot: number; signature: string } | undefined
  const save = db.prepare('INSERT OR REPLACE INTO index_cursor VALUES(?,?,?)')
  const floor = Number(process.env.PADO_INDEX_FROM_SLOT ?? 0)
  if (!Number.isSafeInteger(floor) || floor < 0) throw Error('Invalid index start slot')
  let busy = false,
    dirty = false,
    ok = false,
    errors = 0
  async function sync() {
    if (busy) {
      dirty = true
      return
    }
    busy = true
    try {
      const cursor = read(),
        batch = []
      let before: string | undefined
      // Include every signature at the cursor slot. A slot alone cannot disambiguate siblings.
      for (;;) {
        const page = await connection.getSignaturesForAddress(id, { before, limit: 200 }, 'confirmed')
        const eligible = page.filter((x) => x.slot >= (cursor?.slot ?? floor))
        batch.push(...eligible)
        if (page.length < 200 || eligible.length < page.length) break
        if (before === page.at(-1)?.signature) throw Error('RPC pagination stalled')
        before = page.at(-1)?.signature
      }
      for (const tx of batch.reverse()) {
        await index.ingest(genesis, tx.signature)
        save.run(genesis, tx.slot, tx.signature)
      }
      if (!ok || cursor?.signature !== read()?.signature)
        log('caught_up', { slot: read()?.slot, batch: batch.length })
      ok = true
      errors = 0
    } catch (e) {
      ok = false
      errors++
      log('index_retry', { errors, error: (e as Error).name })
    } finally {
      busy = false
      if (dirty && ok) {
        dirty = false
        void sync()
      }
    }
  }
  connection.onLogs(
    id,
    () => {
      if (!errors) void sync()
    },
    'confirmed',
  )
  async function poll() {
    await sync()
    setTimeout(poll, Math.min(30000, 3000 * 2 ** errors)).unref()
  }
  void poll()
  return () => ({ ok, cursor: read()?.slot ?? null, errors })
}
