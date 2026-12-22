import test from 'node:test'
import assert from 'node:assert/strict'
import { Keypair } from '@solana/web3.js'
import bs58 from 'bs58'
import nacl from 'tweetnacl'
import { challenge, login, authenticate } from '../server/auth.ts'
import { breached, parseSeconds } from '../server/prices.ts'
import { preview, defaultOrder, liquidation } from '../src/exchange.ts'
const origin = 'http://localhost:5180'
test('SIWS checks domain, address, nonce consumption, signature and logout', () => {
  const owner = Keypair.generate(),
    address = owner.publicKey.toBase58()
  const signed = (key = owner) => {
    const { nonce, message } = challenge(address, origin)
    assert(message.includes(nonce) && message.includes(address) && message.startsWith('localhost:5180'))
    return { nonce, sig: bs58.encode(nacl.sign.detached(Buffer.from(message), key.secretKey)) }
  }
  const bad = signed(Keypair.generate())
  assert.throws(() => login(bad.nonce, origin, bad.sig))
  const other = signed()
  assert.throws(() => login(other.nonce, 'http://localhost:5182', other.sig))
  const { nonce, sig } = signed()
  const cookie = 'pado_session=' + login(nonce, origin, sig).token
  assert.throws(() => login(nonce, origin, sig))
  assert.throws(() => authenticate(cookie, 'http://127.0.0.1:5180'))
  assert(authenticate(cookie, origin, true).equals(owner.publicKey))
  assert.throws(() => authenticate(cookie, origin))
})
test('require complete ordered 1s candles and test wicks on both sides', () => {
  const rows = [
    [1000, 100, 135, 69, 100, 2, 1999],
    [2000, 100, 102, 99, 101, 2, 2999],
  ]
  const [wick, flat] = parseSeconds(rows, 1, 2)
  assert.throws(() => parseSeconds(rows, 1, 3))
  assert.throws(() => parseSeconds(rows, 2, 2))
  for (const side of ['Long', 'Short'] as const) {
    const { p } = preview(defaultOrder(side), 100, 10000)
    assert(breached(p, wick))
    assert(!breached(p, flat))
    const limit = liquidation(p, 0)
    assert(breached(p, { ...flat, low: limit, high: limit }))
    assert(!breached({ ...p, product: 'Spot' }, wick))
  }
})

test('arena replays a live spot index over Daily terrain with a persisted shard and no gate fills', async () => {
  const { Session } = await import('../src/replay.ts')
  const { verify } = await import('../server/verify.ts')
  const order = defaultOrder('Short')
  const track = {
    id: 'daily-test',
    kind: 'daily' as const,
    coin: 'SOL',
    label: 'Daily',
    seed: 747,
    bars: Array.from({ length: 60 }, (_, i) => ({ o: 42, h: 44, l: 41, c: 43, t: i * 60000, v: 1 })),
    arena: { balance: 5000, entry: 101, shard: true },
    preset: order,
  }
  const s = new Session(track, 'Avalanche')
  const ticks = new Map()
  for (let i = 0; i < 160 && !s.run.wallet.trades.length; i++) {
    const q = { t: 1_800_000_000_000 + i * 50, spot: 100 + i / 100, mark: 500, micro: track.bars[i % 60] }
    ticks.set(q.t, q)
    s.step(1000, 0, i === 0 ? order : null, q)
  }
  const result = s.result(),
    trade = result.trades[0]
  assert.equal(trade.entry, 101)
  assert.equal(trade.side, 'Short')
  assert.equal(result.saves, 1)
  assert.equal(result.crashes, 1)
  assert.equal(trade.lost, true)
  assert.equal(s.run.shard, false)
  assert.equal(result.gates.length, 0)
  assert.equal(result.balance, 3997.5)
  const upload = { track: track.id, frames: s.frames, mode: s.run.course.mode, result, name: 'Local' }
  const replay = verify(track, JSON.parse(JSON.stringify(upload)), ticks)
  assert.deepEqual(replay.frames, s.frames)
  const duel = new Session({ ...track, tape: replay.tape }, upload.mode)
  for (const frame of replay.frames) duel.step(frame[0], frame[1], frame[3])
  assert.deepEqual(duel.result(), result)
  upload.frames[5][4]++
  assert.throws(() => verify(track, upload, ticks), /Replay mismatch/)
})
