import test from 'node:test'
import assert from 'node:assert/strict'
import { featured } from '../server/drop.ts'
import { Session } from '../src/replay.ts'
import { choices } from '../src/gates.ts'
import { verify } from '../server/verify.ts'
import { gateSide } from '../src/run-score.ts'

const track = { ...featured(20100, true, 1), scoreVersion: 14 as const, limit: 1200 }
test('both trading lanes, middle and repeated side agree with the ER without adding exposure', () => {
  const s = new Session(track, 'Avalanche')
  s.step(0, 48, null)
  const {wallet, gates} = s.run
  assert.deepEqual(choices(s.run,s.price), ['SHORT','BUY'])
  for (const lane of [-1,0,-1,1,0,1,-1,1]) {
    const before = wallet.pos!, start = wallet.trades.length
    const expected = gateSide(before.side === 'Long' ? 1 : 2, lane)
    s.run.x = lane * 3.55
    if (lane) gates.decide(s.run, gates.current, s.price, s.now)
    assert.equal(wallet.pos!.side, expected === 1 ? 'Long' : 'Short')
    assert.equal(wallet.trades.length, start + Number(wallet.pos!.side !== before.side))
    assert.equal(wallet.pos!.adds, 0)
    assert.equal(wallet.pos!.stake, track.preset!.stake)
  }
})
test('early cash out is terminal and replays with fees, no extra order or subsequent frame', () => {
  const s = new Session(track, 'Trail')
  for (let i=0;i<30;i++) s.step(0,48,null)
  s.step(0,48,1)
  assert(s.ended)
  assert.throws(()=>s.step(0,48,null),/ended/)
  const result = s.result()
  assert(!result.trades[0].voided && result.trades[0].fee > 0)
  verify(track, {track:track.id,mode:'Trail',name:'BOT',frames:s.frames,result})
  const other = new Session(track,'Trail')
  other.step(0,48,null)
  assert.throws(()=>other.step(0,48,'add'),/gates/)
})
test('clock reaches the first pair at 3 seconds and a central path holds the opening position', () => {
  const s = new Session(track,'Avalanche')
  for(let i=0;i<59;i++)s.step(0,49,null)
  assert.equal(s.run.gates.next,0)
  s.step(0,49,null)
  assert.equal(s.run.gates.next,1)
  assert.equal(s.run.wallet.trades.length,0)
  assert.equal(s.run.wallet.pos!.side,'Long')
  assert(s.microBars.every(b => b.t + 4999 <= s.now))
})
test('cash out on a gate tick resolves after the lane and cannot reopen the position', () => {
  const s = new Session(track, 'Avalanche')
  for (let i = 0; i < 59; i++) s.step(i<22 ? -400: 0, 49, null)
  s.step(0,49,1)
  assert.equal(s.run.gates.next,1)
  assert.equal(s.run.wallet.pos,undefined)
  assert(s.ended)
  assert.equal(s.run.wallet.trades.at(-1)?.side,'Short')
  verify(track,{track:track.id,mode:'Avalanche',name:'BOT',frames:s.frames,result:s.result()})
})
