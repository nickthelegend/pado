import bs58 from 'bs58'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import {
  dir,
  base,
  er,
  genesis,
  get,
  dropSeed,
  PublicKey,
  pda,
  ring,
  id,
  program,
  assert,
} from './common.mjs'
export async function transaction(conn, sig) {
  const response = await fetch(conn.rpcEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id: 1,
      jsonrpc: '2.0',
      method: 'getTransaction',
      params: [sig, { maxSupportedTransactionVersion: 1, commitment: 'confirmed' }],
    }),
  })
  const { result, error } = await response.json()
  if (error) throw Error(error.message)
  return result
}
export async function collect(film, dest = film + '/proof') {
  mkdirSync(dest, { recursive: true })
  const result = JSON.parse(readFileSync(film + '/result.json'))
  delete result.film
  const heat = new PublicKey(result.heat)
  const receipts = readFileSync(dir + '/receipts.jsonl', 'utf8')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  const seen = new Set(receipts.map((r) => r.sig))
  const accounts = [
    dropSeed,
    heat,
    ring,
    ...result.rows.map((r) => pda('ride', heat, new PublicKey(r.owner))),
  ]
  for (const [i, addr] of accounts.entries()) {
    for (const chain of i === 0 ? ['base'] : ['base', 'er']) {
      const conn = chain === 'er' ? er : base
      let before
      for (;;) {
        const rows = await conn.getSignaturesForAddress(addr, { limit: 500, before })
        for (const row of rows) {
          if (seen.has(row.signature)) continue
          receipts.push({
            chain,
            sig: row.signature,
            name: i === 0 ? 'VRF callback' : i === 1 ? 'heat' : i === 2 ? 'candle' : 'risk',
            slot: row.slot,
            err: row.err,
          })
          seen.add(row.signature)
        }
        if (rows.length < 500 || before === rows.at(-1).signature) break
        before = rows.at(-1).signature
      }
    }
  }
  const marked = []
  const rows = receipts.filter((r) => !r.cu || r.name === 'failed action')
  for (let j = 0; j < rows.length; j += 10)
    await Promise.all(
      rows.slice(j, j + 10).map(async (r) => {
        const tx = await transaction(r.chain === 'base' ? base : er, r.sig)
        if (!tx?.meta) return
        const logs = tx.meta.logMessages ?? []
        r.cu = tx.meta.computeUnitsConsumed
        r.fee = tx.meta.fee
        if (
          r.chain === 'base' &&
          tx.version === 1 &&
          logs.some((s) => s.includes(id.toString() + ' invoke')) &&
          !tx.meta.err &&
          tx.transaction.message.accountKeys.includes(result.heat)
        ) {
          r.name = 'Magic Action'
          result.action = r.sig
          writeFileSync(dest + '/action.json', JSON.stringify(tx, null, 2))
        }
        const msg = tx.transaction.message
        const pado = msg.instructions
          .filter((ix) => String(msg.accountKeys[ix.programIdIndex]) === String(id))
          .map((ix) => program.coder.instruction.decode(Buffer.from(bs58.decode(ix.data)))?.name)
        const ops = logs
          .filter((l) => l.startsWith('Program data: '))
          .map((l) => program.coder.events.decode(l.slice(14))?.data?.operation)
          .filter(Boolean)
        if (['candle', 'risk', 'heat'].includes(r.name)) {
          r.name = pado[0] ?? (r.chain === 'er' ? 'ER system' : 'base return')
          if (pado[0] === 'joinHeat') r.name = 'join + delegate'
        }
        if (r.name === 'failed action')
          writeFileSync(dest + '/failed-action.json', JSON.stringify(tx, null, 2))
        if (
          ops.some((o) =>
            ['gate', 'fill', 'priceLiquidation', 'crash', 'cashOut', 'revealed', 'candle'].includes(o),
          )
        )
          marked.push({ sig: r.sig, slot: r.slot, chain: r.chain, name: r.name, ops, cu: r.cu })
      }),
    )
  writeFileSync(
    dest + '/decisions.json',
    JSON.stringify(
      marked.sort((a, b) => a.slot - b.slot),
      null,
      2,
    ) + '\n',
  )
  assert(result.action, 'Missing Solana v1 action')
  assert(marked.some((r) => r.ops.includes('candle')) && marked.some((r) => r.ops.includes('crash')))
  assert(
    receipts.filter((r) => r.rider !== undefined).every((r) => r.fee === 0),
    'Unexpected rider fee',
  )
  const metrics = []
  for (const name of new Set(receipts.map((row) => row.name))) {
    const all = receipts.filter((r) => r.name === name && !r.err)
    if (!all.length) continue
    const times = all
      .map((r) => r.ms)
      .filter(Number.isFinite)
      .sort((a, b) => a - b)
    const q = (f) => times[Math.ceil(times.length * f) - 1]
    const bounds = [10, 20, 50, 100, 250, Infinity]
    metrics.push({
      name,
      count: all.length,
      p50: q(0.5),
      p95: q(0.95),
      maxCU: Math.max(...all.map((r) => r.cu ?? 0)),
      bins: bounds.map((b, i) => times.filter((t) => t > (bounds[i - 1] ?? -1) && t <= b).length),
    })
  }
  writeFileSync(dest + '/receipts.jsonl', receipts.map((r) => JSON.stringify(r)).join('\n') + '\n')
  writeFileSync(dest + '/summary.json', JSON.stringify({ genesis, ...result, metrics }, null, 2) + '\n')
  console.log(dest, receipts.length, result.action)
}
