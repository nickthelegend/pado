import test from 'node:test'
import assert from 'node:assert/strict'
import { initialMotion, advance, packInput, rideSeed } from '../src/heat-motion.ts'
import { difficulty, runScore, readCap, V13, V12 } from '../src/run-score.ts'
import { capLabel, rankedEligible, validSnapshot } from '../src/heat-rules.ts'
import { rhythm, ridingPoints } from '../src/skills.ts'
import { validExit } from '../src/ranking.ts'

test('the same tape earns the same Ride on both sides across all tiers and worlds', () => {
  for (const l of [1,5,10,20,25,30,40,50]) for (const world of [0,1,2]) {
    const a=initialMotion(), b=initialMotion()
    for(let i=0;i<1300 && !a[8];i++){
      const word=packInput(Math.abs(a[1])>450 ? -Math.sign(a[1]) : 0, i%100===78 ? 21 : 17)
      const bank = [-3,2,1,-1,3,-2][Math.floor(i/100)%6]
      advance(a,world,difficulty(l),112,word,13,bank,1)
      advance(b,world,difficulty(l),112,word,13,bank,2)
      assert.deepEqual(a,b)
    }
    assert.equal(ridingPoints(a),ridingPoints(b))
  }
})
test('withholding before a crash and price liquidation never improve Run Score',()=>{
  for (let n=0;n<=700;n++) {
    const score=(status:number)=>runScore(n,status,100,103,1,150,1200,50,100)
    for(const status of [2,3,4]) assert.deepEqual(score(status),{riding:n>>1,read:0,score:n>>1})
  }
  const s=initialMotion()
  s[14]=V12|V13
  s[7]=920
  assert.equal(ridingPoints(s,4),ridingPoints(s,3))
  assert.equal(ridingPoints(s,2),ridingPoints(s,3))
})
test('exit validates against the captured receiver update through a 2% settlement move',()=>{
  const p={status:1,entry:1000000,liquidation:984924,exit:1000010,exitQuote:1000000,published:100,closed:160,settings:{maxAge:60}}
  assert(!validExit(p.exit,1020000,p.entry,p.liquidation))
  assert(validSnapshot(p))
  assert(validSnapshot({...p,status:2}))
  for (const change of [{published:99},{published:166},{exitQuote:1020000},{exitQuote:0}])
    assert(!validSnapshot({...p,...change}))
})
test('ranked requires prior UTC history and the cap follows the ticket',()=>{
  for(const raw of [-1,undefined,20807,20808]) assert(!rankedEligible(raw,20807))
  for(const raw of [20806,20806*2**32+20807]) assert(rankedEligible(raw,20807))
  assert.deepEqual([10,20,25,30,40,50].map(difficulty),[2,3,4,5,6,7])
  assert.deepEqual([1,5,10,25,50].map(readCap),[130,138,226,275,300])
  assert.equal(capLabel(10),'Ride 700 + Read up to 226 at 10×')
})
test('start draw and seat both vary the cue schedule while preserving the shared line',()=>{
  const cues=(draw:number,id:number)=>{
    const seed=rideSeed(draw,new Uint8Array(32).fill(id))
    assert.equal(draw&1,seed&1)
    return Array.from({length:13},(_,i)=>rhythm(seed,i*100,true))
  }
  assert.deepEqual(cues(723,1),cues(723,1))
  assert.notDeepEqual(cues(723,1),cues(723,2))
  assert.notDeepEqual(cues(723,1),cues(724,1))
})
