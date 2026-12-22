import { publicKit, shop, publicStock, snapshot } from './shop.ts'
import { featured, blind, reveal } from './drop.ts'
import { typical } from '../src/score.ts'
import { runDivision, week, standing } from '../src/season.ts'
import { createServer } from 'node:http'
import { service } from './arena.ts'
import { startKeeper, leaderboard } from './keeper.ts'
import { cluster } from '../chain/cluster.ts'
import { challenge as signIn, login, authenticate } from './auth.ts'
import { existsSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { bodyOf, database, role, host, log, health, checkedGenesis } from './runtime.ts'
import { allowedOrigin } from './auth.ts'
import { WebSocketServer, WebSocket } from 'ws'
import { coins, modes, type Track, type Quote, type Upload } from '../src/replay.ts'
import { verify } from './verify.ts'
import { priorDay, history, markets } from './market.ts'
const db = database()
const separate = role === 'api'
if (separate) {
  if (!process.env.PADO_REFEREE_URL || !process.env.PADO_SERVICE_TOKEN)
    throw Error('Set referee URL and service token')
  await checkedGenesis()
}
db.exec('CREATE TABLE IF NOT EXISTS market_ticks(coin TEXT,stamp INTEGER,data TEXT,PRIMARY KEY(coin,stamp))')
const cache = db.prepare('INSERT OR IGNORE INTO market_ticks VALUES(?,?,?)')
db.exec(`
CREATE TABLE IF NOT EXISTS run_looks(id TEXT PRIMARY KEY, kit TEXT);
CREATE TABLE IF NOT EXISTS courses(id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, track TEXT, mode TEXT, name TEXT, score REAL, survival REAL, frames TEXT, tape TEXT, highlight INTEGER);
CREATE INDEX IF NOT EXISTS board ON runs(track,mode,score DESC,survival DESC);
CREATE TABLE IF NOT EXISTS divisions(week INTEGER, rider TEXT, best REAL, runs INTEGER, PRIMARY KEY(week,rider));
CREATE TABLE IF NOT EXISTS competitors(rider TEXT PRIMARY KEY,name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS wrecks(id TEXT PRIMARY KEY, distance REAL, x REAL, stamp REAL);
CREATE TABLE IF NOT EXISTS attempts(day INTEGER,rider TEXT,token TEXT,submitted INTEGER DEFAULT 0,PRIMARY KEY(day,rider));
CREATE TABLE IF NOT EXISTS links(code TEXT PRIMARY KEY, id TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS duels(id TEXT PRIMARY KEY, spec TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS event_ticks(event TEXT, tick INTEGER, sample TEXT NOT NULL, PRIMARY KEY(event,tick));
CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY, coin TEXT, start INTEGER, ends INTEGER);
`)
const read = (id: string): Track => {
  const row = db.prepare('SELECT data FROM courses WHERE id=?').get(id) as {
    data: string
  }
  if (!row) throw Error('Unknown course')
  return JSON.parse(row.data)
}
const save = (track: Track) => {
  db.prepare('INSERT OR IGNORE INTO courses VALUES (?,?)').run(track.id, JSON.stringify(track))
  return read(track.id)
}
async function course(coin: string, kind: Track['kind'], count: number, day = '', line = 0) {
  const now = day && kind === 'daily' ? Date.parse(day + 'T00:00:00Z') : Date.now()
  if (!Number.isFinite(now) || now > Date.now() || now < Date.UTC(2025, 9, 11))
    throw Error('Invalid course date')
  const key = kind === 'daily' ? Math.floor(now / 86400000) : Math.floor(now / 60000)
  const id = ['v14', kind, coin, key, count].join('-') + (kind === 'live' ? '-ride' + line : '')
  if (db.prepare('SELECT 1 FROM courses WHERE id=?').get(id)) {
    return read(id)
  }
  const bars = await history(coin, kind, count, now)
  const prior = kind === 'daily' ? await priorDay(coin, bars[0].t) : undefined
  const baselines = prior && bars.map((k) => typical([...prior, ...bars], k.t + 59999))
  const label =
    kind === 'daily'
      ? 'Daily Candle · ' + new Date(bars[0].t).toISOString().slice(0, 13).replace('T', ' ') + ':00 UTC'
      : kind === 'event'
        ? 'Black Swan · ' + coin
        : 'Live · ' + coin
  return save({
    id,
    label,
    rules: 6,
    scoreVersion: 14,
    limit: 1200,
    median: baselines?.[0],
    baselines,
    seed: key * 7 + coins.indexOf(coin),
    coin,
    bars,
    kind,
    line: kind === 'daily' ? undefined : line,
  })
}
function leaders(track: string, mode: string, genesis: string | null) {
  return db
    .prepare(
      `SELECT r.id,name,score,survival,frames,(SELECT kit FROM run_looks WHERE id=r.id) as kit,p.signature,w.distance,w.x,w.stamp FROM runs r LEFT JOIN wrecks w ON r.id=w.id LEFT JOIN proofs p ON r.id=p.id WHERE track=? AND mode=? AND (? IS NULL OR p.genesis=?) ORDER BY score DESC,survival DESC,r.rowid LIMIT 10`,
    )
    .all(track, mode, genesis, genesis)
    .map((row: any) => ({ ...row, look: JSON.parse(row.kit ?? 'null'), frames: JSON.parse(row.frames) }))
}
function rank(id: string, track: string, mode: string, genesis: string | null = null) {
  const row = db
    .prepare(
      `SELECT n, place-1 AS ahead FROM (
        SELECT r.id, count(*) OVER () AS n,
               row_number() OVER (ORDER BY score DESC, survival DESC, r.rowid) AS place
        FROM runs r LEFT JOIN proofs p ON r.id=p.id
        WHERE track=? AND mode=? AND (? IS NULL OR p.genesis=?)
      ) WHERE id=?`,
    )
    .get(track, mode, genesis, genesis, id) as any
  return { ...standing(row.n, row.ahead ?? 0), place: (row.ahead ?? 0) + 1 }
}
function short(id: string) {
  const stored = db.prepare('SELECT code FROM links WHERE id=?').get(id) as { code: string } | undefined
  if (stored) return stored.code
  while (true) {
    const code = randomUUID().slice(0, 6).toUpperCase()
    if (db.prepare('INSERT OR IGNORE INTO links VALUES(?,?)').run(code, id).changes) return code
  }
}
function challenge(id: string) {
  if (id.length === 6)
    id = (
      db.prepare('SELECT id FROM links WHERE code=?').get(id.toUpperCase()) as {
        id: string
      }
    )?.id
  const row = db.prepare('SELECT * FROM runs WHERE id=?').get(id) as any
  if (!row) throw Error('Unknown challenge')
  const track = read(row.track)
  const ghost = {
    ...(db.prepare('SELECT distance,x,stamp FROM wrecks WHERE id=?').get(id) as object),
    id,
    look: JSON.parse((db.prepare('SELECT kit FROM run_looks WHERE id=?').get(id) as any)?.kit ?? 'null'),
    name: row.name,
    frames: JSON.parse(row.frames),
    score: row.score,
    survival: row.survival,
  }
  const offset = Math.max(0, Math.min(row.highlight - 130, ghost.frames.length - 200))
  if (row.tape) {
    const duel = db.prepare('SELECT spec FROM duels WHERE id=?').get(id) as { spec: string } | undefined
    if (duel) Object.assign(track, JSON.parse(duel.spec))
    track.tape = JSON.parse(row.tape)
    track.kind = 'challenge'
    if (track.featured === 'ranked') track.featured = 'duel'
    track.id = 'drop-' + id
    track.label = 'Beat This Drop · ' + track.coin
    save(track)
  }
  const proof = db.prepare('SELECT signature FROM proofs WHERE id=?').get(id) as any
  return {
    track,
    ghost,
    code: short(id),
    offset: !proof && track.line === undefined ? offset : 0,
    mode: row.mode,
    signature: proof?.signature,
  }
}
function season(rider: string, score: number) {
  const w = week(Date.now())
  const current = db.prepare('SELECT best,runs FROM divisions WHERE week=? AND rider=?').get(w, rider) as
    { best: number; runs: number } | undefined
  const runs = (current?.runs ?? 0) + 1,
    best = Math.max(current?.best ?? -Infinity, score)
  db.prepare('INSERT OR REPLACE INTO divisions VALUES (?,?,?,?)').run(w, rider, best, runs)
  return {
    runs,
    best,
    previous: runDivision(current?.best ?? 0, runs - 1),
    division: runDivision(best, runs),
  }
}
const today = () => Math.floor(Date.now() / 86400000)
const validRider = (r: unknown): r is string => typeof r === 'string' && /^[0-9a-f-]{36}$/.test(r)
const events = () => db.prepare('SELECT id,coin,start,ends FROM events ORDER BY start DESC LIMIT 10').all()
const ticks = new Map<string, Map<number, Quote>>(coins.map((c) => [c, new Map()]))
const wallet = service(db, read, ticks)
async function dispatch(action: string, owner: import('@solana/web3.js').PublicKey, body: any) {
  if (!separate) return wallet(action, owner, body)
  const verifiedLook =
    action === 'settle' ? snapshot(body.upload?.kit, body.upload?.mode, String(owner)) : undefined
  const resp = await fetch(process.env.PADO_REFEREE_URL + '/request', {
    method: 'POST',
    redirect: 'error',
    headers: { authorization: 'Bearer ' + process.env.PADO_SERVICE_TOKEN },
    body: JSON.stringify({ action, address: String(owner), body: { ...body, verifiedLook } }),
    signal: AbortSignal.timeout(28000),
  })
  const result = await resp.json()
  if (!resp.ok) throw Error(result.error)
  return result
}
const originOK = (s?: string) =>
  !s ||
  allowedOrigin(s) ||
  (!process.env.PADO_ORIGIN &&
    /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+):518[0-9]$/.test(s))
const http = createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json')
  if (!originOK(req.headers.origin)) {
    res.writeHead(403).end()
    return
  }
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin ?? 'http://localhost:5180')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (req.url?.startsWith('/arena/')) res.setHeader('Access-Control-Allow-Credentials', 'true')
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end()
    return
  }
  const send = (value: unknown) => res.end(JSON.stringify(value))
  try {
    const u = new URL(req.url!, 'http://localhost'),
      param = (k: string) => u.searchParams.get(k) ?? ''
    const id = param('id'),
      coin = param('coin'),
      mode = param('mode')
    if (u.pathname === '/cranks') {
      const file = 'server/data/cranks.json'
      const time = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).nextRenewal : null
      return void send({ nextRenewal: time })
    }
    if (u.pathname === '/healthz') {
      try {
        return void send(await health(db))
      } catch {
        res.statusCode = 503
        return void send({ ok: false })
      }
    }
    if (u.pathname === '/heat-kit') return void send(await publicKit(db, id, mode))
    if (u.pathname === '/store') return void send(await publicStock())
    if (u.pathname.startsWith('/arena/') && req.method === 'POST') {
      const origin = req.headers.origin ?? ''
      if (!allowedOrigin(origin)) throw Error('Untrusted wallet origin')
      res.setHeader('Access-Control-Allow-Credentials', 'true')
      res.setHeader('Cache-Control', 'no-store')
      const action = u.pathname.slice(7)
      const body = await bodyOf(req)
      if (body.cluster !== cluster)
        throw Error('Select ' + cluster + ' in Pado and in your wallet network settings.')
      if (action === 'nonce') return void send(signIn(body.address, origin))
      if (action === 'login') {
        const session = login(body.nonce, origin, body.signature)
        res.setHeader(
          'Set-Cookie',
          'pado_session=' +
            session.token +
            '; Path=/arena/; HttpOnly; SameSite=Strict; Max-Age=43200' +
            (origin.startsWith('https:') ? '; Secure' : ''),
        )
        return void send({ address: session.address })
      }
      const owner = authenticate(req.headers.cookie ?? '', origin, action === 'logout')
      if (action === 'identity') return void send({ address: String(owner) })
      if (action === 'logout') {
        res.setHeader('Set-Cookie', 'pado_session=; Path=/arena/; Max-Age=0; HttpOnly; SameSite=Strict')
        return void send({})
      }
      if (['buy', 'closet', 'wear', 'offer'].includes(action))
        return void send(await shop(db, action, owner, body))
      const result = await dispatch(action, owner, body)
      if (action === 'confirm') {
        const r = result as { id: string; day: number }
        const board = await leaderboard(r.day + 1_000_000_000)
        const place = board.findIndex((row: { id: string }) => row.id === r.id) + 1
        return void send({
          id: r.id,
          code: short(r.id),
          total: board.length,
          place: place || undefined,
        })
      }
      send(result)
    } else if (u.pathname === '/featured') {
      const day = today()
      const practice = param('practice') === '1'
      const slot =
        process.env.PADO_QA && practice && /^[012]$/.test(param('slot')) ? +param('slot') : undefined
      const taken = !!db.prepare('SELECT 1 FROM attempts WHERE day=? AND rider=?').get(day, param('rider'))

      if (practice) {
        const track = featured(day, true, slot)
        const side = param('side') === 'Short' ? 'Short' : 'Long'
        const leverage = Number(param('leverage') || 10)
        if (!Number.isInteger(leverage) || leverage<1 || leverage>50) throw Error('Choose leverage from 1× to 50×')
        return void send({
          track: save({
            ...track,
            id: 'v14-' + track.id + '-' + side + '-' + leverage,
            preset: { ...track.preset!, side, leverage, stake: 10 }, limit: 1200,
            scoreVersion: 14,
          }),
          taken,
        })
      }
      const id = 'v14-blind-' + day
      const ghost = leaders(id, 'Avalanche', null)[0]
      send({ id, taken, ghost: ghost?.name })
    } else if (u.pathname === '/ladder') {
      const w = week(Date.now())
      const rows = db
        .prepare(
          'SELECT d.rider,c.name,d.best,d.runs FROM divisions d LEFT JOIN competitors c ON c.rider=d.rider WHERE d.week=? ORDER BY best DESC,d.rowid',
        )
        .all(w) as {
        rider: string
        name: string
        best: number
        runs: number
      }[]
      send(
        rows.map(({ rider, name, best, runs }) => ({
          me: rider === param('rider'),
          name: name || 'Rider',
          best,
          runs,
          division: runDivision(best, runs),
        })),
      )
    } else if (u.pathname === '/attempt' && req.method === 'POST') {
      const { rider, track } = await bodyOf(req)
      if (!validRider(rider) || track !== 'blind-' + today()) throw Error('Refresh today’s drop')
      const token = randomUUID()
      if (
        !db
          .prepare('INSERT OR IGNORE INTO attempts(day,rider,token) VALUES (?,?,?)')
          .run(today(), rider, token).changes
      )
        throw Error('Blind practice used · choose unlimited Practice')
      const blindTrack = blind(today())
      send({
        token,
        track: save({ ...blindTrack, id: 'v14-' + blindTrack.id, scoreVersion: 14, limit: 1200, featured: 'practice' }),
      })
    } else if (u.pathname === '/course') {
      if (id) {
        const track = read(id)
        if (track.featured) throw Error('Use the Drop entry')
        const event = db.prepare('SELECT ends FROM events WHERE id=?').get(id) as any
        if (event && event.ends < Date.now() && !track.tape) throw Error('Event archive unavailable')
        send(track)
      } else {
        const count = +param('count')
        if (!coins.includes(coin) || ![15, 60, 240, 1440].includes(count)) throw Error('Invalid market')
        send(
          await course(
            coin,
            param('kind') === 'daily' ? 'daily' : 'live',
            param('kind') === 'daily' ? 60 : count,
            param('day'),
            param('line') === '1' ? 1 : 0,
          ),
        )
      }
    } else if (u.pathname === '/leaders')
      send(param('verified') === '1' ? await leaderboard(today() + 1_000_000_000) : leaders(id, mode, null))
    else if (u.pathname === '/challenge') send(challenge(id))
    else if (u.pathname === '/events') send(events())
    else if (u.pathname === '/runs' && req.method === 'POST') {
      const upload: Upload = await bodyOf(req)
      const track = read(upload.track)
      // A rider can finish a live event just after its archive was sealed.
      if (track.kind === 'event' && track.tape && upload.frames[0]?.[2] !== track.tape[0][1].t)
        delete track.tape
      const s = verify(track, upload, ticks.get(track.coin))
      const { score, survival, highlight } = s.result()
      if (track.featured === 'ranked' || /^v1[1234]-blind-/.test(track.id)) {
        if (
          upload.mode !== 'Avalanche' ||
          !validRider(upload.rider) ||
          typeof upload.attempt !== 'string' ||
          !db
            .prepare('UPDATE attempts SET submitted=1 WHERE day=? AND rider=? AND token=? AND submitted=0')
            .run(track.day!, upload.rider, upload.attempt).changes
        )
          throw Error('No unused official start')
      }
      const id = randomUUID()
      const name =
        String(upload.name)
          .replace(/[^a-z0-9 _-]/gi, '')
          .slice(0, 16) || 'Rider'
      db.prepare('INSERT INTO runs VALUES (?,?,?,?,?,?,?,?,?)').run(
        id,
        track.id,
        upload.mode,
        name,
        score,
        survival,
        JSON.stringify(s.frames),
        track.kind === 'daily' && !track.tape ? null : JSON.stringify(s.tape),
        highlight,
      )
      const look = snapshot(upload.kit ?? '', upload.mode)
      if (look) db.prepare('INSERT INTO run_looks VALUES (?,?)').run(id, JSON.stringify(look))
      if (s.firstCrash)
        db.prepare('INSERT INTO wrecks VALUES(?,?,?,?)').run(
          id,
          s.firstCrash.d,
          s.firstCrash.x,
          s.firstCrash.time,
        )
      if (track.line !== undefined)
        db.prepare('INSERT INTO duels VALUES (?,?)').run(
          id,
          JSON.stringify({
            rules: track.rules,
            gates: s.run.gates.sequence,
            preset: s.run.gates.preset,
            limit: s.frames.length,
          }),
        )
      const weekly =
        validRider(upload.rider) &&
        track.rules === 6 &&
        !track.featured &&
        track.kind !== 'challenge' &&
        track.kind !== 'daily' &&
        s.run.wallet.trades.some((t) => !t.voided)
          ? season(upload.rider, score)
          : undefined
      if (weekly) db.prepare('INSERT OR REPLACE INTO competitors VALUES (?,?)').run(upload.rider, name)
      send({
        id,
        code: short(id),
        weekly,
        reveal:
          track.featured === 'ranked' || /^v1[1234]-blind-/.test(track.id) ? reveal(track.day!) : undefined,
        ...rank(id, track.id, upload.mode),
      })
    } else {
      res.statusCode = 404
      send({ error: 'Not found' })
    }
  } catch (e) {
    res.statusCode = 400
    send({ error: e instanceof Error ? e.message : 'Invalid request' })
  }
})
const wss = new WebSocketServer({
  server: http,
  maxPayload: 2048,
  verifyClient: ({ origin }: { origin: string }) => originOK(origin),
})
function sendAll(body: object, skip?: WebSocket) {
  const text = JSON.stringify(body)
  for (const client of wss.clients)
    if (client !== skip && client.readyState === 1 && client.bufferedAmount < 128000) client.send(text)
}
wss.on('connection', (socket) => {
  const id = randomUUID()
  socket.send(
    JSON.stringify({
      events: events(),
      quotes: Object.fromEntries([...ticks].map(([c, m]) => [c, [...m.values()].at(-1)])),
    }),
  )
  socket.on('message', (data) => {
    try {
      const { track, name, mode, frame } = JSON.parse(data.toString())
      if (
        typeof track === 'string' &&
        track.startsWith('v6-event-') &&
        modes.includes(mode) &&
        Array.isArray(frame) &&
        frame.length === 4 &&
        frame.every(Number.isFinite)
      )
        sendAll(
          {
            rider: { id, track, name: String(name).slice(0, 16), mode, frame },
          },
          socket,
        )
    } catch {}
  })
})
const busy = new Set<string>()
const archives = new Map<string, { track: Track; start: number; end: number; tape: [number, Quote][] }>()
for (const row of events() as any[]) {
  const track = read(row.id)
  if (track.tape) continue
  const tape = db
    .prepare('SELECT sample FROM event_ticks WHERE event=? ORDER BY tick')
    .all(track.id)
    .map((entry) => JSON.parse((entry as { sample: string }).sample) as [number, Quote])
  if (row.ends > Date.now()) archives.set(row.coin, { track, start: row.start, end: row.ends, tape })
  else if (tape.length) sealEvent(track, tape)
}
function sealEvent(track: Track, tape: [number, Quote][]) {
  db.transaction(() => {
    db.prepare('UPDATE courses SET data=? WHERE id=?').run(JSON.stringify({ ...track, tape }), track.id)
    db.prepare('DELETE FROM event_ticks WHERE event=?').run(track.id)
  })()
}
markets(
  (coin, q) => {
    const map = ticks.get(coin)!
    map.set(q.t, q)
    if (separate) cache.run(coin, q.t, JSON.stringify(q))
    for (const key of map.keys()) {
      if (key > q.t - 3600000) break
      map.delete(key)
    }
    sendAll({ quotes: { [coin]: q } })
    const event = archives.get(coin)
    if (event) {
      const sample: [number, Quote] = [
        event.tape.length ? Math.max(0, Math.floor((q.t - event.start) / 50)) : 0,
        q,
      ]
      event.tape.push(sample)
      db.prepare('INSERT OR IGNORE INTO event_ticks VALUES (?,?,?)').run(
        event.track.id,
        q.t,
        JSON.stringify(sample),
      )
      if (q.t >= event.end) {
        sealEvent(event.track, event.tape)
        archives.delete(coin)
        sendAll({ events: events() })
      }
    }
  },
  async (coin) => {
    if (
      busy.has(coin) ||
      archives.has(coin) ||
      db.prepare('SELECT 1 FROM events WHERE coin=? AND ends>?').get(coin, Date.now() - 900000)
    )
      return
    busy.add(coin)
    try {
      const track = await course(coin, 'event', 60),
        start = Date.now(),
        end = start + 900000
      db.prepare('INSERT OR IGNORE INTO events VALUES (?,?,?,?)').run(track.id, coin, start, end)
      archives.set(coin, { track, start, end, tape: [] })
      sendAll({ events: events() })
    } catch (e) {
      log('event_history_unavailable', { coin })
    } finally {
      busy.delete(coin)
    }
  },
)
if (!separate && process.env.PADO_CLASSIC_KEEPER !== 'off') await startKeeper(db)
else
  setInterval(
    () => db.prepare('DELETE FROM market_ticks WHERE stamp<?').run(Date.now() - 3600000),
    60000,
  ).unref()
const apiPort = Number(process.env.PADO_API_PORT ?? 5181)
http.listen(apiPort, process.env.PADO_BIND ?? (separate ? host : '::'), () => log('ready', { port: apiPort }))
