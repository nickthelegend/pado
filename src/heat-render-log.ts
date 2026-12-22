// Offline playback of the returned v17 devnet account tapes. No connection or
// session key is created. Motion is checked against all eight returned accounts.
import './style.css'
import './live.css'
import './race.css'
import './heat.css'
import { World } from './world'
import { Course, Run, type Candle } from './logic'
import { Action, applyAction } from './action'
import { advance, initialMotion, rideSeed } from './heat-motion'
import { V12, V13, V14, difficulty } from './run-score'
import { ridingPoints } from './skills'
import { PublicKey } from '@solana/web3.js'

let world: World,
  run: Run,
  heat: any,
  data: any,
  rows: any[],
  current = 0,
  frame = -1
let poses: number[][], actions: Action[], seeds: number[], bars: Candle[]
const el = (id: string) => document.getElementById(id)!

async function load(payload: any) {
  document.body.className = 'live10'
  data = payload
  heat = data.heat
  rows = heat.rows
  current = data.seat ?? 0
  bars = [...new Map(data.candles.samples.map((r: any) => [r.bar[0], r.bar])).values()].map((b: any) => ({
    t: b[0] * 1000,
    o: b[1] / 1e6,
    h: b[2] / 1e6,
    l: b[3] / 1e6,
    c: b[4] / 1e6,
  }))
  if (bars.length < 2) throw Error('Missing recorded candle observations')
  poses = rows.map((r) => {
    const s = initialMotion()
    s[14] = r.motion[14] & (V12 | V13 | V14)
    return s
  })
  seeds = rows.map((r) => rideSeed(heat.seed, new PublicKey(r.owner).toBytes()))
  actions = rows.map(() => new Action('Avalanche'))
  const course = new Course(bars.slice(0, 2), 'Avalanche', seeds[current], 0)
  // The archived camera did not save the complete pre-start ring. We use only
  // its actual first two observations, then stamp the on-chain gate grades.
  // The film's main camera begins beyond the 480 m historical launch region.
  course.primeChart(bars.slice(0, 2))
  run = new Run(course)
  run.wallet.v14 =
    run.wallet.v13 =
    run.wallet.v12 =
    run.wallet.onChain =
    run.wallet.v6 =
    run.gates.modern =
      true
  run.gates.preset = { product: 'Isolated', leverage: rows[current].leverage, stake: 10, side: 'Long' }
  for (let i = 0; i < 12; i++)
    run.gates.sequence.push({
      t: (heat.start + i * 5) * 1000,
      time: i * 5,
      d: 0,
      long: 3.55,
      direction: 0,
      split: true,
      choices: ['SHORT', 'BUY'],
    })
  world = new World(el('world') as HTMLCanvasElement)
  await world.load(run, 'High')
  document.body.insertAdjacentHTML(
    'beforeend',
    `<div class="status10"><a href="/heats"><img src="/pado.svg" alt="PADO" style="width:100px"></a><b id="time10"></b><span id="quote10"></span><span id="sync10">MagicBlock devnet-tee</span></div><details class="rank10" open><summary class="mini10">Ride points · 8 bots</summary><div class="column10"><span>Rider</span><span>PnL</span><span>Ride</span></div><section id="order10"></section></details><div class="heatHud"><b id="place10" data-label="PLACE"></b><b id="clock10" data-label="TIME"></b><b id="points10" data-label="RIDE"></b></div><div class="control10"><div id="info10">Session keys · positions private until settlement</div></div>`,
  )
  await document.fonts.ready
  return { riders: rows.length, heat: heat.heat, duration: 60, seat: current }
}
async function render(n: number) {
  if (n !== frame + 1) throw Error('Render sequential frames, starting at zero')
  frame = n
  const seconds = n / 60,
    target = Math.floor(seconds * 20),
    s = poses[current],
    row = rows[current]
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i],
      p = poses[i]
    while (p[7] < Math.min(target, r.motion[7]) && !p[8]) {
      if (i === current) world.sample()
      const before = p[13],
        word = r.tape[p[7]]
      advance(p, 0, difficulty(r.leverage), seeds[i], word, 14, r.grades[before - 1] ?? 0)
      actions[i].observe(p, ((word & 2047) - 1000) / 1000, word >> 11)
      if (i === current) {
        applyAction(run, actions[i])
        run.d = p[0] / 1000
        run.x = p[1] / 1000
        run.speed = p[2] / 1000
        run.vx = p[3] / 1000
        run.y = run.course.height(run.d, run.x) + p[4] / 1000
        run.vy = p[5] / 1000
        run.skills = p[15]
        run.time = p[7] / 20
        run.lean = run.vx / 8
        run.gap = p[6] / 1000
        run.course.commit(run.d, run.speed, difficulty(r.leverage), 0)
        if (p[13] !== before) run.course.stamp(run.d + 8, r.grades[before] ?? 0)
        run.gates.next = p[13]
      }
    }
  }
  const sample = [...data.browser.tape].reverse().find((v: any) => v.elapsed <= seconds * 1000)
  const price = sample?.s[current]?.price
  if (price) {
    world.price = price
    run.gates.mark = price
  }
  world.market.signal.history = bars.filter((b) => b.t + 5000 <= (heat.start + seconds) * 1000)
  for (let i = 0; i < rows.length; i++) {
    if (i === current) continue
    const p = poses[i]
    // The same smooth interpolation used by the local rider at 60 Hz.
    const word = rows[i].tape[p[7]],
      next = [...p],
      a = (seconds * 20) % 1
    if (word !== undefined && !p[8])
      advance(next, 0, difficulty(rows[i].leverage), seeds[i], word, 14, rows[i].grades[p[13] - 1] ?? 0)
    const d = p[0] + (next[0] - p[0]) * a,
      x = p[1] + (next[1] - p[1]) * a,
      y = p[4] + (next[4] - p[4]) * a
    world.obstacles!.live.set(rows[i].owner, {
      name: 'BOT ' + String(i + 1).padStart(2, '0'),
      frame: [0, 0, 0, null, d, x, run.course.height(d / 1000, x / 1000) * 1000 + y, 0],
      time: performance.now(),
    })
  }
  if (run.gates.current)
    run.gates.current.d = run.d + Math.max(0, run.gates.current.time + 3 - run.time) * run.speed
  const disaster = 300 + (seeds[current] % 500)
  if (s[7] >= disaster && s[7] < disaster + 200) {
    if (!run.gates.event) {
      run.gates.eventStart = disaster / 20
      run.gates.eventPlane = run.d + 88
    }
    run.gates.event = -1
  } else run.gates.event = 0
  if (s[8]) run.crash = Math.max(0.01, 2.15 - (seconds - s[7] / 20))
  el('time10').textContent = Math.max(0, 60 - run.time).toFixed(1) + ' s · ' + Math.floor(run.d) + ' m'
  el('quote10').textContent = world.price ? 'SOL $' + world.price.toFixed(4) : 'SOL · observed prices'
  el('clock10').textContent = Math.max(0, 60 - run.time).toFixed(1) + 's'
  el('points10').textContent = String(ridingPoints(s))
  const ordered = poses.map((p, i) => ({ i, score: ridingPoints(p) })).sort((a, b) => b.score - a.score)
  el('place10').textContent = 'P' + (ordered.findIndex((r) => r.i === current) + 1) + ' / 8'
  el('order10').innerHTML = ordered
    .map(
      ({ i, score }, j) =>
        `<div class="${i === current ? 'focus10' : ''}"><b>${j + 1} BOT ${String(i + 1).padStart(2, '0')}</b><span>Hidden</span><span>${score}</span></div>`,
    )
    .join('')
  const stopped = target >= row.motion[7] || !!s[8]
  world.draw(1 / 60, stopped ? 1 : (seconds * 20) % 1)
  return { tick: s[7], distance: run.d }
}
function verify() {
  const results = rows.map((r, i) => ({
    owner: r.owner,
    ticks: poses[i][7],
    equal: JSON.stringify(poses[i]) === JSON.stringify(r.motion),
  }))
  if (results.some((r) => !r.equal)) throw Error('Devnet tape replay differs from returned accounts')
  return results
}
Object.assign(window, { renderLog18: { load, render, verify } })
