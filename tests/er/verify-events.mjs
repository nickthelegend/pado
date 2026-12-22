import { er, base, assert } from './common.mjs'
import { ledger } from '../../server/indexer.ts'
import Database from 'better-sqlite3'
import { readFileSync } from 'node:fs'
export async function verifyEvents(destination) {
  const d = new Database(':memory:')
  for (const [layer, conn, label] of [
    ['base', base, 'Magic Action'],
    ['er', er, 'open'],
  ]) {
    const sig = readFileSync(destination + '/receipts.jsonl', 'utf8')
      .trim()
      .split('\n')
      .map((r) => JSON.parse(r))
      .find((r) => r.name === label).sig
    const l = ledger(d, conn)
    await l.ingest(layer, sig)
    const names = d.prepare('select name,payload from arena_events where genesis=?').all(layer)
    console.log(
      layer,
      names.map((n) => [n.name, JSON.parse(n.payload).operation]),
    )
    const operations = names.map((n) => JSON.parse(n.payload).operation)
    if (layer === 'base') {
      assert.equal(operations.filter((op) => op === 'payout').length, 4)
      assert(operations.includes('settled'))
      const { result } = d.prepare('select result from heat_audits where genesis=?').get(layer)
      const audits = JSON.parse(result)
      assert.equal(audits.length, 4)
      assert(audits.every((r) => r.match && r.verified_by === 'er'))
    } else assert(operations.includes('input') && operations.includes('fill'))
  }
  d.close()
}
