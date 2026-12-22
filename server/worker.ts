import { PublicKey } from '@solana/web3.js'
import { arena, referee } from '../chain/local.ts'
import { bodyOf, checkedGenesis, database, role, worker } from './runtime.ts'
import { startIndexer } from './indexer.ts'
import { startKeeper } from './keeper.ts'
import { service } from './arena.ts'
const db = database(),
  genesis = await checkedGenesis()
if (role === 'referee') {
  const a = arena(),
    config = await a.fetchState('config', a.config)
  if (config?.version !== 8 || !config.referee.equals(referee().publicKey) || !process.env.PADO_SERVICE_TOKEN)
    throw Error('Check referee configuration')
  const wallet = service(
    db,
    (id) => {
      const row = db.prepare('SELECT data FROM courses WHERE id=?').get(id) as { data: string } | undefined
      if (!row) throw Error('Unknown course')
      return JSON.parse(row.data)
    },
    new Map(),
    true,
  )
  worker(
    db,
    5182,
    () => ({}),
    async (req) => {
      const { action, address, body } = await bodyOf(req)
      return wallet(action, new PublicKey(address), body)
    },
  )
} else if (role === 'keeper') worker(db, 5183, await startKeeper(db))
else if (role === 'indexer') worker(db, 5184, startIndexer(db, genesis))
else throw Error('Unknown service role')
