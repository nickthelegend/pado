// Only three public data accounts can cross this bridge. The writer is bound
// to a validated local Surfpool instance, never to the upstream connection.
import { WebSocket } from 'ws'
import { zstdDecompressSync } from 'node:zlib'
import { decodePerpAssetMap } from '@ellipsis-labs/rise'
import { PHX } from './phoenix.mjs'

export function oracleMark(data, market) {
  const row = decodePerpAssetMap(data).metadata.entries.find((e) => e.key === market.symbol)?.value
  const params = row?.staticMarketParams
  if (
    params?.marketAccount !== market.marketPubkey ||
    params.assetId !== market.assetId ||
    Number(params.tickSize) !== market.tickSize ||
    params.baseLotDecimals !== market.baseLotsDecimals
  )
    throw Error('Phoenix market metadata changed')
  const mark = row.oraclePrice.markPrice
  const price = (Number(mark.price.ticks) * market.tickSize * 10 ** market.baseLotsDecimals) / 1e6
  const observed = Math.max(...mark.oracleLastUpdatedTimestamps.map(Number))
  if (!(price > 0 && Number.isFinite(price) && observed > 0)) throw Error('Invalid Phoenix mark')
  return { price, observed, markSlot: Number(mark.price.slot) }
}
export function fresh(tick, now = Date.now()) {
  return (
    !!tick &&
    Array.isArray(tick.received) &&
    tick.received.length === 3 &&
    [tick.time, tick.observed, ...tick.received].every(
      (t) => Number.isFinite(t) && now - t <= 15000 && now - t >= -2000,
    )
  )
}
function decode(a) {
  if (a?.owner !== PHX || a.executable || !Array.isArray(a.data)) throw Error('Unexpected Phoenix account')
  const [data, enc] = a.data
  if (!['base64+zstd', 'base64'].includes(enc)) throw Error('Unsupported Phoenix encoding')
  const b = Buffer.from(data, 'base64')
  return enc === 'base64' ? b : zstdDecompressSync(b, { maxOutputLength: 8 * 1024 * 1024 })
}
export function marketStream(url, read, snap, write, publish, backupSocket) {
  let endpoint = url.replace(/^http/, 'ws')
  const listeners = new Set()
  let current,
    generation = 0,
    tail = Promise.resolve(),
    stop = () => {}
  function exclusive(fn) {
    const task = tail.then(fn)
    tail = task.catch(() => {})
    return task
  }
  async function select(symbol) {
    stop()
    const id = ++generation
    current = undefined
    await tail
    if (!symbol || id !== generation) return
    const market = snap.markets.find((m) => m.symbol === symbol)
    if (!market) throw Error('Unknown Phoenix market')
    const ids = [snap.exchange.perpAssetMap, market.marketPubkey, market.splinePubkey]
    let rows = [],
      dirty = new Set(),
      flushTimer,
      pollTimer,
      reconnectTimer,
      socket
    let lastWrite = 0,
      backoff = 400,
      encoding = 'base64+zstd',
      lastWS = [0, 0, 0]
    const active = () => id === generation
    stop = () => {
      clearTimeout(flushTimer)
      clearTimeout(pollTimer)
      clearTimeout(reconnectTimer)
      socket?.terminate()
    }
    function update(i, slot, a, source, at) {
      if (!active()) return
      if (!Number.isSafeInteger(slot)) throw Error('Invalid Phoenix account slot')
      if (slot < (rows[i]?.slot ?? 0)) return
      const data = decode(a)
      if (rows[i] && rows[i].data.length !== data.length) throw Error('Phoenix account size changed')
      rows[i] = { slot, data, source, at }
      dirty.add(i)
    }
    async function flush() {
      flushTimer = undefined
      if (!active() || !dirty.size || rows.filter(Boolean).length !== 3) return
      const batch = rows.slice(),
        changed = [...dirty]
      dirty.clear()
      lastWrite = Date.now()
      await exclusive(async () => {
        if (!active()) return
        let mark
        try {
          mark = oracleMark(batch[0].data, market)
          if (write)
            await Promise.allSettled(changed.map((i) => write(ids[i], batch[i].data))).then((results) => {
              if (results.some((r) => r.status === 'rejected')) throw Error('Incomplete local market refresh')
            })
        } catch (e) {
          current = undefined
          for (const i of changed) dirty.add(i)
          throw e
        }
        if (!active()) return
        const tick = {
          symbol,
          ...mark,
          slot: batch[0].slot,
          slots: batch.map((r) => r.slot),
          received: batch.map((r) => r.at),
          time: Date.now(),
          source: batch[0].source,
        }
        current = tick
        if (changed.includes(0)) {
          publish(tick)
          for (const listener of listeners) listener(tick)
        }
      })
    }
    function schedule() {
      if (!flushTimer)
        flushTimer = setTimeout(
          () => flush().catch(() => console.error('Phoenix fork write failed')),
          Math.max(0, lastWrite + 250 - Date.now()),
        )
    }
    let inFlight = 0
    async function poll() {
      if (!active()) return
      const start = Date.now()
      // Allow for WAN transfer time without an unbounded RPC backlog.
      pollTimer = setTimeout(poll, backoff)
      if (inFlight >= 3) return
      inFlight++
      try {
        if (lastWS.some((t) => start - t > 4500)) {
          const res = await read('', {
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'getMultipleAccounts',
              params: [ids, { encoding, commitment: 'confirmed' }],
            }),
          })
          if (!res.ok) throw Error('Market read HTTP ' + res.status)
          const j = await res.json()
          if (!active()) return
          if (j.error || j.result?.value?.length !== 3) {
            encoding = 'base64'
            throw Error('Phoenix account read refused')
          }
          const at = Date.now()
          // Validate the whole response before installing any part of a poll.
          const slot = j.result.context.slot
          if (!Number.isSafeInteger(slot)) throw Error('Invalid Phoenix slot')
          const snapshot = j.result.value.map((a, i) => {
            const data = decode(a)
            if (rows[i] && rows[i].data.length !== data.length) throw Error('Phoenix account size changed')
            return { slot, data, source: 'poll', at }
          })
          snapshot.forEach((row, i) => {
            if (slot >= (rows[i]?.slot ?? 0)) {
              rows[i] = row
              dirty.add(i)
            }
          })
          if (!current) await flush()
          else schedule()
        }
        if (backoff === 400 || inFlight === 1) backoff = 400
      } catch (e) {
        if (!active()) return
        backoff = Math.min(6400, backoff * 2)
        if (backoff === 800) console.warn('Phoenix account snapshot delayed')
        if (!current && backoff === 6400) console.error('Phoenix stream unavailable. New risk disabled.')
      } finally {
        inFlight--
      }
    }
    function connect() {
      if (!active()) return
      const subs = new Map()
      let ws
      try {
        ws = socket = new WebSocket(endpoint, { handshakeTimeout: 8000, followRedirects: false })
      } catch {
        console.warn('Phoenix subscription endpoint unavailable. Using account polls.')
        return
      }
      ws.on('open', () =>
        ids.forEach((key, i) =>
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              id: i + 1,
              method: 'accountSubscribe',
              params: [key, { encoding, commitment: 'confirmed' }],
            }),
          ),
        ),
      )
      ws.on('message', (raw) => {
        if (!active() || ws !== socket) return
        try {
          const msg = JSON.parse(raw)
          if (msg.error) {
            console.warn('Phoenix subscription rejected', Number(msg.error.code))
            encoding = 'base64'
            ws.terminate()
            return
          }
          if (msg.id) {
            subs.set(msg.result, msg.id - 1)
            return
          }
          const i = subs.get(msg.params?.subscription)
          if (i === undefined || msg.method !== 'accountNotification') return
          const { context, value } = msg.params.result
          const at = Date.now()
          update(i, context.slot, value, 'ws', at)
          lastWS[i] = at
          if (rows.filter(Boolean).length === 3) schedule()
        } catch {
          console.warn('Invalid Phoenix account update')
          ws.terminate()
        }
      })
      let retry = 6000
      ws.on('error', (e) => {
        if (!active() || ws !== socket) return
        const status = e.message.match(/response: (\d+)/)?.[1]
        // A derived HTTP endpoint may not serve WebSockets. Never forward
        // its path, headers or query to the public fork-only fallback.
        if (status === '404' && backupSocket && endpoint !== backupSocket) {
          endpoint = backupSocket
          retry = 0
          console.warn('No socket at the read RPC. Trying public Solana account subscriptions for this fork.')
        } else console.warn('Phoenix WebSocket failed', e.code ?? status ?? 'unavailable')
        ws.terminate()
      })
      ws.on('close', () => {
        if (active() && ws === socket) {
          lastWS = [0, 0, 0]
          reconnectTimer = setTimeout(connect, retry)
        }
      })
    }
    connect()
    void poll()
    const end = Date.now() + 20000
    while (active() && !current && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 50))
    if (!active() || !current) {
      if (active()) {
        generation++
        stop()
      }
      throw Error('No verified Phoenix account snapshot. Retry selection.')
    }
  }
  return {
    select,
    exclusive,
    tick: () => current,
    wait: () => tail,
    close: () => {
      generation++
      stop()
      listeners.clear()
    },
    listen(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
}
