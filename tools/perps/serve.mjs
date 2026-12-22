import { fresh } from './stream.mjs'
import { createServer } from 'vite'
import { createServer as httpServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { VersionedTransaction } from '@solana/web3.js'
import { startFork, reader, shutdown, genesisMain } from './fork.mjs'
import { funding, sweep, balances, sizeOrder, decodeFill } from './orders.mjs'
import { latest, markets, tape, sampleWhileActive } from './feed.mjs'
import * as P from './phoenix.mjs'
import * as J from './jupiter.mjs'

const fork = process.argv.includes('--fork')
const live = !fork && process.env.PADO_REAL_MONEY === 'YES'
const origin = 'http://127.0.0.1:38875'
const safe = (e) =>
  String(e.message)
    .replace(/https?:\S+/g, '[endpoint]')
    .slice(0, 300)
const wire = (tx) => Buffer.from(tx.serialize()).toString('base64')
const dir = '.tmp/v15/receipts'
async function serve() {
  if (spawnSync('lsof', ['-nP', '-i:38875']).status !== 1) throw Error('Port 38875 unavailable')
  const f = fork ? await startFork() : null
  const upstream = f ? null : await reader()
  const main = f?.main ?? upstream.main,
    c = f?.c ?? main,
    snap = f?.snap ?? (await P.snapshot())
  const genesis = await c.getGenesisHash()
  if (fork ? genesis !== f.genesis || genesis === genesisMain : genesis !== genesisMain)
    throw Error('Unexpected cluster')
  if (fork) mkdirSync(dir, { recursive: true })
  const info = {
    fork,
    live,
    genesis,
    player: f?.meta.player,
    expectedPlayer: live && process.env.PADO_RECORD_PLAYER ? String(P.pk(process.env.PADO_RECORD_PLAYER)) : undefined,
    jupiter: f?.meta.jupiter?.fork?.error === null && f?.meta.jupiter?.mainnet?.error === null,
  }
  // A real-money session can read the same stream. Its orders still follow
  // the existing opt-in Phantom path and never pass through the fork writer.
  const history = f?.meta.refresh ?? []
  const feed = f ?? upstream.stream(snap, null, tick => {
    history.push(tick)
    if(history.length > 400) history.shift()
  })
  const executions = new Map()
  async function action(q) {
    if (q.op === 'info') {
      sampleWhileActive()
      return info
    }
    if (q.op === 'markets') return markets(main)
    if (q.op === 'tape') return tape(q.symbol, q.venue)
    if (!fork && (!live || !q.real)) throw Error('Real money is off')
    if (q.genesis !== genesis || (await c.getGenesisHash()) !== genesis)
      throw Error('Cluster changed. Refusing transaction.')
    const m = snap.markets.find((m) => m.symbol === q.symbol)
    if (!m || !['Jupiter', 'Phoenix'].includes(q.venue)) throw Error('Invalid market or venue')
    const authority = String(P.pk(q.authority)),
      player = f?.meta.player ?? String(P.pk(q.player))
    const jup = q.venue === 'Jupiter'
    if (jup && fork)
      throw Error('Jupiter relay only executes on mainnet. This fork supports unsigned simulation only.')
    if (q.op === 'select') {
      if(!jup) await feed.select(q.symbol)
      return true
    }
    if (q.op === 'release') {
      if(!jup) await feed.select(null)
      return true
    }
    if (q.op === 'balance') return balances(c, authority)
    if (q.op === 'state') return jup ? J.position(authority, m.symbol) : P.state(c, authority, m)
    if (q.op === 'jupFill' && jup) return J.fill(q.sig)
    if (q.op === 'submit' && fork) {
      const tx = VersionedTransaction.deserialize(Buffer.from(q.bytes, 'base64'))
      if (String(tx.message.staticAccountKeys[0]) !== authority) throw Error('Ride signer mismatch')
      return f.exclusive(async () => {
        const tick = f.tick()
        if (q.intent === 'order' && (!fresh(tick) || tick.symbol !== q.symbol))
          throw Error('Stale Phoenix stream. No new risk.')
        const submitted = Date.now()
        const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 0 })
        executions.set(sig, { submitted, tick })
        if (executions.size > 1000) executions.delete(executions.keys().next().value)
        // Keep the local book fixed until this transaction has executed. A send
        // acknowledgement alone would let the next stream write race the fill.
        const until = Date.now() + 8000
        while (Date.now() < until) {
          const status = await c.getSignatureStatuses([sig]).then(r=>r.value[0]).catch(()=>null)
          if (status) {
            executions.get(sig).observedAt = Date.now()
            break
          }
          await sleep(25)
        }
        return sig
      })
    }
    if (q.op === 'receipt') {
      if (!/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(q.sig)) throw Error('Invalid signature')
      const t = fork ? await c.getTransaction(q.sig, { maxSupportedTransactionVersion: 0 }) : q.confirmed
      if (!t) return null
      if (!fork) t.transaction.message.staticAccountKeys = t.transaction.message.staticAccountKeys.map(P.pk)
      if (fork) writeFileSync(dir + '/' + q.sig + '.json', JSON.stringify(t, null, 1))
      const error = t.meta?.err
        ? t.meta.logMessages?.findLast((s) => s.startsWith('Program log: ')) || JSON.stringify(t.meta.err)
        : null
      let fill, notice
      if (!error && q.expected && !jup)
        try {
          fill = decodeFill(t, q.expected, m.baseLotsDecimals)
        } catch (e) {
          notice = safe(e)
        }
      return {
        sig: q.sig,
        execution: fill ? executions.get(q.sig) : undefined,
        slot: t.slot,
        time: t.blockTime ? t.blockTime * 1000 : Date.now(),
        clock: t.blockTime ? 'block' : 'confirmation',
        fee: t.meta.fee,
        cu: t.meta.computeUnitsConsumed,
        error,
        fill,
        notice,
      }
    }
    if (![10, 25, 50].includes(q.margin)) throw Error('Invalid margin')
    let tx, expected, action
    if (q.op === 'fund') {
      if (!fork) throw Error('Use wallet to fund on mainnet')
      tx = await P.txFor(c, player, funding(P.pk(player), P.pk(authority), q.margin))
      tx.sign([f.player])
      return { sig: await c.sendTransaction(tx) }
    }
    if (q.op === 'register' && !jup) {
      const reg = await P.register(authority)
      tx = await P.txFor(c, authority, fork ? f.patch(reg) : reg.instructions, fork)
      if (fork) tx.sign([f.onb])
    } else if (q.op === 'sweep') {
      const pos = jup ? await J.position(authority, m.symbol) : await P.state(c, authority, m)
      if (pos.lots || pos.collateral || pos.queued) throw Error('Position or collateral still pending')
      tx = await sweep(c, authority, player, snap.exchange.canonicalMint)
    } else if (jup && ['close', 'order'].includes(q.op)) {
      const pos = await J.position(authority, m.symbol)
      const cash = (await balances(c, authority)).units / 1e6
      const closing = q.op === 'close'
      if (closing && !pos.lots) throw Error('No Jupiter position to close')
      if (!closing && pos.lots && pos.lots !== q.lane)
        throw Error('Close Jupiter position before switching direction')
      if (!closing && cash <= 0) throw Error('No free USDC to add')
      const max = (await J.markets(main)).find((r) => r.symbol === m.symbol)?.max
      if (!Number.isInteger(q.leverage) || q.leverage < 1 || q.leverage > max) throw Error('Invalid leverage')
      const built = await J.build(
        authority,
        m.symbol,
        q.lane > 0 ? 'long' : 'short',
        Math.min(cash, q.margin >= 25 ? q.margin / 2 : q.margin),
        q.leverage,
        closing ? pos.position : null,
      )
      tx = built.tx
      action = built.action
    } else if (!jup) {
      await f?.wait()
      const pos = await P.state(c, authority, m)
      if (q.op === 'deposit' || q.op === 'withdraw') {
        const out = q.op === 'withdraw'
        if (pos.lots || pos.queued || (!out && pos.collateral))
          throw Error('Trader is busy or withdrawal queued')
        tx = await P.txFor(
          c,
          authority,
          await P.collateral(authority, out ? pos.collateral : q.margin * 1e6, out),
        )
      } else if (q.op === 'order' || q.op === 'close') {
        const tick = feed.tick()
        const s = tick?.symbol === m.symbol
          ? { mark_price: tick.price, timestamp_ms: tick.observed }
          : (await latest()).find((s) => s.symbol === m.symbol)
        const close = q.op === 'close'
        if (!close && (Date.now() - Number(s.timestamp_ms) > 15000 || pos.liquidatable))
          throw Error('Stale mark or liquidatable position. No new risk.')
        if (
          !close &&
          (!fresh(tick) || tick.symbol !== m.symbol)
        )
          throw Error('Phoenix stream overdue. New orders paused.')
        expected = sizeOrder(close ? 'close' : q.lane, pos, m, s.mark_price, q.margin, q.leverage)
        if (!expected) throw Error('No order to place')
        tx = await P.txFor(c, authority, [await P.order(authority, m, expected, close, s.mark_price)])
      }
    }
    if (!tx) throw Error('Unsupported operation')
    return { bytes: wire(tx), expected, action }
  }
  const server = await createServer({
    cacheDir: '.tmp/v16/perps-cache',
    server: { middlewareMode: true, hmr: false, watch: process.argv.includes('--watch-ui') ? {} : null },
    plugins: [
      {
        name: 'pado-perps',
        configureServer(v) {
          v.middlewares.use('/api/marks', (req, res) => {
            const symbol = new URL(req.url, origin).searchParams.get('symbol')
            if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:38875' ||
                (req.headers.origin && req.headers.origin !== origin) || !P.symbols.includes(symbol)) {
              res.writeHead(403).end()
              return
            }
            res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
            const send = tick => {
              if (tick.symbol === symbol && !res.destroyed) res.write('data: ' + JSON.stringify(tick) + '\n\n')
            }
            for (const tick of history.slice(-400)) if (tick.time >= Date.now()-90000) send(tick)
            const off = feed.listen(send)
            res.once('close',off)
          })
          v.middlewares.use('/api/perps', async (req, res) => {
            res.setHeader('Content-Type', 'application/json')
            res.setHeader('Cache-Control', 'no-store')
            try {
              if (
                req.method !== 'POST' ||
                req.headers.origin !== origin ||
                req.headers.host !== '127.0.0.1:38875' ||
                req.headers['content-type'] !== 'application/json'
              )
                throw Error('Local Pado browser required')
              let raw = ''
              for await (const chunk of req) {
                raw += chunk
                if (raw.length > 100000) throw Error('Request too large')
              }
              res.end(JSON.stringify({ value: await action(JSON.parse(raw)) }))
            } catch (e) {
              res.statusCode = 400
              res.end(JSON.stringify({ error: safe(e) }))
            }
          })
        },
      },
    ],
  })
  const http = httpServer(server.middlewares)
  http.listen(38875, '127.0.0.1')
  await once(http, 'listening')
  console.log(
    fork ? 'MAINNET FORK' : live ? 'REAL MONEY · browser confirmation required' : 'Trading disabled',
    origin + '/perps',
  )
}
try {
  await serve()
} catch (e) {
  console.error(safe(e))
  await shutdown()
  process.exit(1)
}
