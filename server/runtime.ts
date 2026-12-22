import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { createServer, type IncomingMessage } from 'node:http'
import { checkCluster, cluster, rpc } from '../chain/cluster.ts'

export const role = process.env.PADO_ROLE ?? 'standalone'
export const host = process.env.PADO_BIND ?? '127.0.0.1'
export function log(event: string, fields: object = {}) {
  console.log(JSON.stringify({ time: new Date().toISOString(), role, cluster, event, ...fields }))
}
export function database() {
  const file =
    process.env.PADO_DB ?? (process.env.PADO_QA ? 'server/data/qa.sqlite' : 'server/data/pado.sqlite')
  mkdirSync(dirname(file), { recursive: true })
  const db = new Database(file, { timeout: 5000 })
  db.pragma('journal_mode = WAL')
  return db
}
export async function bodyOf(req: IncomingMessage) {
  const data: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 2500000) throw Error('Run too large')
    data.push(chunk)
  }
  return JSON.parse(Buffer.concat(data).toString())
}
export async function health(db: Database.Database) {
  db.prepare('SELECT 1').get()
  const slot = await rpc.getSlot()
  return { ok: true, role, cluster, slot }
}
export function worker(
  db: Database.Database,
  port: number,
  status: () => object,
  handle?: (r: IncomingMessage) => Promise<unknown>,
) {
  const http = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    const probe = req.url === '/healthz'
    try {
      if (probe) {
        const info = { ...(await health(db)), ...status() }
        if (!info.ok) res.statusCode = 503
        return void res.end(JSON.stringify(info))
      }
      if (
        !handle ||
        req.method !== 'POST' ||
        req.url !== '/request' ||
        !process.env.PADO_SERVICE_TOKEN ||
        req.headers.authorization !== 'Bearer ' + process.env.PADO_SERVICE_TOKEN
      ) {
        res.writeHead(403).end()
        return
      }
      res.end(JSON.stringify(await handle(req)))
    } catch (e) {
      res
        .writeHead(probe ? 503 : 400)
        .end(JSON.stringify({ ok: false, error: probe ? 'RPC unavailable' : (e as Error).message }))
    }
  })
  http.listen(Number(process.env.HEALTH_PORT ?? port), host, () => log('ready', { port: Number(process.env.HEALTH_PORT ?? port) }))
}
export async function checkedGenesis() {
  if (role !== 'standalone' && (!process.env.PADO_CLUSTER || !process.env.PADO_RPC_URL))
    throw Error('Set PADO_CLUSTER and PADO_RPC_URL explicitly')
  return checkCluster()
}
