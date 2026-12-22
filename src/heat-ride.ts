import { Action, applyAction } from './action'
import { participant } from './participant'
import { passes, scrapes, V12, V13, V14, gateSide, difficulty } from './run-score'
import { compareRank } from './ranking'
import { grade, movePpm } from './terrain'
import { skillHud } from './skill-ui'
import { SKILLS, TRICK, ridingPoints } from './skills'
import { grid, kitFor, podium, projectedNet, heatScore, shareHeat } from './heat-display'
import { motion } from './director'
import { soundControls, padMenu } from './interaction'
import { PublicKey, type Keypair } from '@solana/web3.js'
import { World } from './world'
import { Course, Run, type Candle } from './logic'
import { advance, heatFrameTarget, initialMotion, packInput, rideSeed } from './heat-motion'
import {
  api,
  currentHeat,
  v13, v14,
  local,
  er,
  esc,
  ix,
  link,
  markets,
  oracles,
  pda,
  read,
  sendER,
  short,
  sleep,
  writer,
  bn,
} from './rollup'
import { feeds } from '../deployments/devnet.json'
import { rpc } from './wallet'
import { riders } from './catalog'
import type { Sound } from './audio'
const el = (s: string) => document.getElementById(s)!
const outcomes = ['Riding', 'Cashed out', 'Price liquidation', 'Crash · liquidated', 'Abandoned']
function candles(ring: any): Candle[] {
  return ring.bars
    .filter((b: any[]) => Number(b[0]))
    .map((raw: any[]) => {
      const [t, o, h, l, c] = raw.map(Number)
      return { t: t * 1000, o: o / 1e6, h: h / 1e6, l: l / 1e6, c: c / 1e6 }
    })
    .sort((a: Candle, b: Candle) => a.t - b.t)
}
export async function race(
  heat: PublicKey,
  h: any,
  owner: PublicKey | undefined,
  key: Keypair | undefined,
  lev: number,
  side: number,
  sound: Sound,
) {
  const ring = pda('ring', [h.market]),
    oracle = oracles[h.market],
    world = new World(el('world') as HTMLCanvasElement)
  const localRide = owner ? pda('ride', heat, owner) : undefined,
    position = localRide && pda('position', localRide)
  const conn = key ? await writer(key) : er
  let feed = await read(er, 'candleRing', ring)
  if (!feed) throw Error('Setup required: candle account missing')
  const listeners: number[] = []
  function subscribe(type: string, address: PublicKey, on: (a: any) => void) {
    listeners.push(
      er.onAccountChange(
        address,
        (info) => {
          if (info.owner.equals(api.programId) && info.data.length)
            on(api.coder.accounts.decode(type, info.data))
        },
        'confirmed',
      ),
    )
  }
  subscribe('candleRing', ring, (v) => (feed = v))
  while (candles(feed).length < 2) {
    el('receipt10').textContent = 'Waiting for two confirmed candles…'
    await sleep(500)
    feed = await read(er, 'candleRing', ring)
  }
  const course = new Course(candles(feed), riders[h.world], h.seed, 0),
    run = new Run(course)
  course.primeChart(candles(feed))
  if (h.seed & 1) for (const obstacle of course.hazards) obstacle.x *= -1
  run.wallet.v14 = v14
  run.wallet.v13 = v13
  run.wallet.v12 = currentHeat
  run.wallet.onChain = run.wallet.v6 = run.gates.modern = true
  run.wallet.balance = 1000
  run.gates.preset = { product: 'Isolated', stake: 10, leverage: lev, side: side === 1 ? 'Long' : 'Short' }
  el('world').hidden = false
  run.coach = !!owner && !localStorage.getItem('pado.coached')
  const kit = owner ? ((await kitFor(owner, h.world)) ?? {}) : {}
  await world.load(run, innerWidth < 1100 ? 'Phone' : 'High', [], kit, Number(h.day))
  const screen = el('live10')
  screen.hidden = true
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div class="status10"><a href="/heats">PADO</a><b id="time10">Waiting for race</b><span id="quote10"></span><canvas id="chart10" width="180" height="42" aria-label="Confirmed 5 second prices"></canvas><span id="sync10">ER · connected</span></div><details class="rank10"><summary class="mini10">' +
      esc(h.title || (h.capacity===1?'Daily':'Race · Live standings')) +
      '</summary><div class="column10"><span>Place</span><span>PnL</span><span>Ride</span></div><section id="order10"></section></details><div class="control10"><div id="info10">Waiting for other riders</div><div id="buttons10"></div><small id="error10" class="error10"></small></div>',
  )
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div class="heatHud"><b id="place10" data-label="PLACE"></b><b id="clock10" data-label="TIME"></b><b id="points10" data-label="SCORE"></b></div><div hidden id="overtake10"></div><div class="skillCue" id="skill10" hidden></div><details class="sound10"><summary>Sound</summary><button id="mute10">Mute</button><input id="volume10" aria-label="Game volume" type="range" min="0" max="100"></details>',
  )
  const standings = document.querySelector<HTMLDetailsElement>('.rank10')!
  const wide = matchMedia('(min-width: 961px) and (min-height: 560px)')
  const fitStandings = () => {
    standings.open = wide.matches
  }
  fitStandings()
  wide.addEventListener('change', fitStandings)
  soundControls(sound)
  const pressed = new Set<string>()
  let follow = '',
    free = false,
    padMask = 0,
    stick = 0,
    trickTap = false,
    jumpTap = false
  let previousStandings = '',
    lastPlace = 0,
    prevPass = 0,
    passUntil = 0,
    banked = false
  const positions = new Map<string, any>()
  const cycle = (dir: number) => {
    const names = [...live.keys()]
    if (!names.length) return
    follow = names[(names.indexOf(follow) + dir + names.length) % names.length]
    mine = live.get(follow)
    trade = positions.get(follow)
    world.obstacles?.live.delete(follow)
    next = -1
  }
  const toggleCam = () => {
    if (key) world.director.shot = world.director.shot === 'helmet' ? 'chase' : 'helmet'
    else {
      free = !free
      world.director.shot = free ? 'orbit' : 'chase'
      world.director.progress = 0.5
    }
  }
  function pollPad(done = false) {
    const pad = Array.from(navigator.getGamepads?.() ?? []).find(Boolean)
    if (!pad) {
      padMask = stick = 0
      return
    }
    const mask = pad.buttons.reduce((m, b, i) => (b.pressed ? m | (1 << i) : m), 0),
      edge = mask & ~padMask
    padMask = mask
    if (done) return padMenu(document.querySelector('.finish10')!, edge, () => location.assign('/heats'))
    stick = Math.abs(pad.axes[0]) > 0.15 ? pad.axes[0] : Number(!!(mask & 32768)) - Number(!!(mask & 16384))
    if (!key) {
      if (edge & (1 << 4)) cycle(-1)
      if (edge & (1 << 5)) cycle(1)
      if (edge & 1) toggleCam()
      if (free) world.director.azimuth += stick * 0.045
    } else
      for (const [i, k] of ['Space', 'KeyT', 'KeyX', 'KeyC'].entries()) if (edge & (1 << i)) down(k)
  }
  if (!key) {
    el('buttons10').innerHTML =
      '<button id="prev10">← Rider</button><button id="free10">Free cam</button><button id="next10">Rider →</button>'
    el('prev10').onclick = () => cycle(-1)
    el('next10').onclick = () => cycle(1)
    el('free10').onclick = toggleCam
    const canvas = el('world')
    canvas.style.touchAction = 'none'
    canvas.onpointerdown = (e) => canvas.setPointerCapture(e.pointerId)
    canvas.onpointermove = (e) => {
      if (free && canvas.hasPointerCapture(e.pointerId)) {
        world.director.azimuth -= e.movementX * 0.014
        world.director.elevation = Math.max(-1, Math.min(9, world.director.elevation + e.movementY * 0.03))
      }
    }
    canvas.onwheel = (e) => {
      if (free) world.director.radius = Math.max(3, Math.min(16, world.director.radius + e.deltaY * 0.02))
    }
    addEventListener('keydown', (e) => {
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') cycle(e.code === 'ArrowLeft' ? -1 : 1)
      if (e.code === 'KeyC') toggleCam()
      if (free) world.director.azimuth += (Number(e.code === 'KeyD') - Number(e.code === 'KeyA')) * 0.17
    })
  }
  const buttons = [
    ['ArrowLeft', '←'],
    ['ArrowUp', 'Tuck'],
    ['ArrowDown', 'Brake'],
    ['Space', 'Jump'],
    ['ArrowRight', '→'],
    ['KeyX', 'CASH OUT'],
    ['KeyT', 'Trick'],
    ['KeyC', 'Cam'],
  ]
  let request = 0
  function down(code: string) {
    if (code === 'Space') jumpTap = true
    if (code === 'KeyT') trickTap = true
    if (code === 'KeyC') toggleCam()
    if (code === 'KeyX') request = 4
  }
  if (key) {
    el('buttons10').innerHTML = buttons
      .map(([k, l]) => '<button data-k="' + k + '">' + l + '</button>')
      .join('')
    for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-k]')) {
      btn.onpointerdown = (e) => {
        btn.setPointerCapture(e.pointerId)
        pressed.add(btn.dataset.k!)
        down(btn.dataset.k!)
      }
      btn.onpointerup = btn.onpointercancel = () => pressed.delete(btn.dataset.k!)
    }
    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return
      if (['ArrowUp', 'ArrowLeft', 'ArrowRight', 'ArrowDown', 'Space'].includes(e.code)) e.preventDefault()
      if (!e.repeat) {
        pressed.add(e.code)
        down(e.code)
      }
    })
    addEventListener('keyup', (e) => pressed.delete(e.code))
    addEventListener('blur', () => pressed.clear())
  }
  const live = new Map<string, any>()
  let mine: any,
    trade: any,
    start = 0,
    total = 0,
    processing = false,
    settled = false,
    updates = 0
  const action = new Action(course.mode)
  const state = initialMotion(),
    level = v13 ? difficulty(lev) : lev >= 20 ? 3 : lev >= 10 ? 2 : 1
  const firstGate = v14 ? 60 : 160, duration = v14 ? 60 : 65
  const barStart = () => Math.floor(start / 5) * 5 - (v14 ? 5 : 0)
  state[14] = v14 ? V14 | V12 | V13 : v13 ? V12 | V13 : currentHeat ? V12 : 0
  const grades: number[] = [],
    moves: number[] = [],
    sampled: number[] = []
  const queue: number[] = []
  let currentSide = side
  let sent = 0,
    attempt = 0
  const keys = new Map<string, Uint8Array>()
  const rideReaders = new Map<PublicKey, (r: any) => void>()
  const watch = (pub: PublicKey) => {
    const ride = pda('ride', heat, pub),
      name = String(pub)
    keys.set(name, ride.toBytes())
    const posKey = pda('position', ride)
    const sync = (p: any) => {
      positions.set(name, p)
      if (name === String(owner) || name === follow) trade = p
    }
    if (local) subscribe('position', posKey, sync)
    if (local || pub.equals(owner ?? PublicKey.default))
      void read(conn, 'position', posKey)
        .then((p) => p && sync(p))
        .catch(() => {})
    const update = (r: any) => {
      if (live.get(name)?.motion[7] > r.motion[7]) return
      live.set(name, r)
      if (pub.equals(owner ?? PublicKey.default)) {
        mine = r
        run.wallet.v12 = Boolean(r.motion[14] & V12)
        if (!state[7]) state[14] = r.motion[14] & (V12 | V13 | V14)
        if (r.motion[7] > 0 && r.motion[7] <= state[7] && r.motion[7] >= sent && !r.status) {
          const reconciled = [...r.motion]
          for (const word of queue.slice(r.motion[7] - sent)) {
            advance(
              reconciled,
              h.world,
              level,
              h.seed,
              word,
              v14 ? 14 : v13 ? 13 : run.wallet.v12 ? 12 : 11,
              grades[reconciled[13] - 1] ?? 0,
              currentSide,
            )
          }
          if (reconciled[7] <= state[7]) state.splice(0, state.length, ...reconciled)
        }
        return
      }
      const [d, x, , , height] = r.motion
      if (!key && !follow) {
        follow = name
        trade = positions.get(name)
        mine = r
        world.obstacles?.live.delete(name)
      }
      if (!key && follow === name) mine = r
      if (!key && mine === r) return
      updates++
      world.obstacles?.live.set(name, {
        name: participant(pub),
        frame: [
          0,
          0,
          0,
          null,
          d,
          x,
          Math.round(course.height(d / 1000, x / 1000) * 1000) + height,
          positions.get(name)?.side === 2 ? -1 : positions.get(name)?.side === 1 ? 1 : 0,
        ],
        time: performance.now(),
      })
    }
    rideReaders.set(ride, update)
    subscribe('ride', ride, update)
    void read(er, 'ride', ride)
      .then((v) => v && update(v))
      .catch(() => {
        el('error10').textContent = 'Reconnecting to the heat…'
      })
  }
  const watched = new Set<string>()
  const lineUp = document.createElement('section')
  lineUp.id = 'lineUp'
  lineUp.hidden = true
  document.body.append(lineUp)
  const roster = (s: any) => {
    if (!s) return
    if (s.state === 1 && !start) {
      start = Number(s.start)
      const rider = owner ?? s.rows[0].owner
      const seed = v13 ? rideSeed(s.seed, rider.toBytes()) : s.seed
      if ((course.seed ^ seed) & 1) for (const obstacle of course.hazards) obstacle.x *= -1
      h.seed = course.seed = seed
    }
    lineUp.hidden = !!start || s.state !== 0
    if (!lineUp.hidden) void grid(s, lineUp)
    for (const row of s.rows.slice(0, s.count))
      if (!watched.has(String(row.owner))) {
        watched.add(String(row.owner))
        watch(row.owner)
      }
  }
  roster(h)
  subscribe('heat', heat, roster)

  let nextBase = 0
  const refresh = async () => {
    try {
      const pollBase = local || ((!start || mine?.status || !key) && Date.now() >= nextBase)
      if (pollBase) nextBase = Date.now() + (start ? 4800 : 8400)
      const s = pollBase ? await read(rpc, 'heat', heat) : null
      if (el('error10').textContent === 'Reconnecting to the heat…') el('error10').textContent = ''
      if (s?.state === 3) {
        const receipts = await rpc.getSignaturesForAddress(heat, { limit: 16 })
        const sig = receipts.find((r) => !r.err)?.signature
        if (!sig || settled) return
        settled = true
        clearInterval(timer)
        for (const sub of listeners) void er.removeAccountChangeListener(sub)
        if (owner) localStorage.setItem('pado.coached', '1')
        el('buttons10').innerHTML = ''
        el('error10').textContent = ''
        for (const n of document.querySelectorAll<HTMLElement>(
          '.control10,.rank10,.status10,.heatHud,.skillCue,#overtake10,#lineUp',
        ))
          n.hidden = true
        const node = document.createElement('div')
        node.className = 'finish10'
        node.innerHTML = await podium(s, heat, sig, owner)
        document.body.append(node)
        shareHeat()
        // The race draw loop has stopped. Keep volume and mute available
        // alongside the results and schedule the report score in the pad loop.
        const controls = document.querySelector<HTMLDetailsElement>('.sound10')!
        controls.open = false
        node.append(controls)
        sound.menu(true)
        sound.countUp()
        if (!motion.matches) {
          const begin = performance.now()
          world.director.shot = 'orbit'
          const orbit = (now: number) => {
            world.director.progress = Math.min(1, (now - begin) / 2200)
            world.draw(0.016)
            if (world.director.progress < 1) requestAnimationFrame(orbit)
          }
          requestAnimationFrame(orbit)
        }
        const pad = () => {
          sound.menu(true)
          pollPad(true)
          requestAnimationFrame(pad)
        }
        pad()
        return
      }
      if (s || !start) roster(s ?? (await read(er, 'heat', heat)))
      if (!local) {
        // A public socket may miss a handoff. Poll the public Rides and the
        // authenticated owner's Position without querying private rivals.
        const keys = [...rideReaders.keys()]
        const rows = await conn.getMultipleAccountsInfo([ring, ...keys, ...(position ? [position] : [])])
        const decode = (type: string, i: number) => {
          const info = rows[i]
          return info?.owner.equals(api.programId) && info.data.length
            ? api.coder.accounts.decode(type, info.data)
            : undefined
        }
        feed = decode('candleRing', 0) ?? feed
        keys.forEach((k, i) => {
          const r = decode('ride', i + 1)
          if (r) rideReaders.get(k)!(r)
        })
        if (position && owner) {
          const current = decode('position', keys.length + 1)
          if (current) {
            trade = current
            positions.set(String(owner), current)
          }
        }
      } else if (localRide) {
        const r = await read(er, 'ride', localRide)
        if (r && (!mine || r.motion[7] >= mine.motion[7])) mine = r
      }
    } catch {
      el('error10').textContent = 'Reconnecting to the heat…'
    }
  }
  const timer = setInterval(() => void refresh(), 1200)
  await refresh()
  async function flush() {
    if (
      !start ||
      !key ||
      !localRide ||
      !position ||
      processing ||
      mine?.status ||
      !queue.length ||
      Date.now() < attempt
    )
      return
    processing = true
    try {
      const offset = sent
      const boundary = offset < firstGate ? firstGate : firstGate + 100 * (1 + Math.floor((offset - firstGate) / 100))
      const words = queue.slice(
          0,
          Math.min(local || !offset || request ? 5 : 15, queue.length, boundary - offset),
        ),
        end = offset + words.length
      const gate = end >= firstGate && end % 100 === 60
      const bar = gate
        ? feed.bars.find((b: any[]) => Number(b[0]) === barStart() + 5 * Math.floor((end - firstGate) / 100))
        : undefined
      if (gate && !bar) {
        el('error10').textContent = 'Waiting for a confirmed gate candle'
        return
      }
      const order = !offset ? side : request
      // Catch up a delayed connection with up to three sequential, validated
      // chunks. Stop at the gate and attach the order only to the last chunk.
      const packet = []
      for (let at = 0; at < words.length; at += 5) {
        const final = at + 5 >= words.length
        packet.push(
          await ix(
            'rideChunk',
            { session: key.publicKey, heat, ride: localRide, position, ring, oracle, baseOracle: local ? pda('fork-pyth', [h.market]) : new PublicKey(feeds[h.market].address) },
            {
              offset: offset + at,
              words: words.slice(at, at + 5),
              order: final ? order : 0,
              stake: bn(10000000),
              gateSlot: final && bar ? bar[5] : bn(0),
              direction: final && bar ? Math.sign(Number(bar[4]) - Number(bar[1])) : 0,
            },
          ),
        )
      }
      const receipt = await sendER(conn, key, packet)
      const inputMs = Math.round((performance.now() - sampled[0]) * 10) / 10
      sampled.splice(0, words.length)
      sent = end
      queue.splice(0, words.length)
      if (request === order) request = 0
      el('sync10').innerHTML = link(receipt.sig, true, 'ER ' + ++total + ' tx · ' + receipt.ms + ' ms')
      el('error10').textContent = ''
      window.dispatchEvent(
        new CustomEvent('pado-transaction', {
          detail: {
            ...receipt,
            inputMs,
            count: words.length,
            name:
              order === 4
                ? 'cashOut'
                    : !offset
                      ? 'open'
                      : gate
                        ? 'gate'
                        : 'rideChunk',
            offset,
          },
        }),
      )
    } catch (e) {
      attempt = Date.now() + 450
      el('error10').textContent = 'Resyncing · ' + (e as Error).message.slice(0, 110)
      const remote = await read(er, 'ride', localRide).catch(() => null)
      if (remote) {
        if (remote.status) el('error10').textContent = ''
        mine = remote
        const offset = remote.motion[7]
        if (offset > sent) {
          sampled.splice(0, offset - sent)
          queue.splice(0, offset - sent)
          sent = offset
        }
      }
    } finally {
      processing = false
      if (queue.length && Date.now() >= attempt && !el('error10').textContent) setTimeout(flush, 0)
    }
  }
  const loadGrade = (index: number) => {
    if (grades[index] !== undefined) return true
    const bar = feed.bars.find((b: any[]) => Number(b[0]) === barStart() + 5 * index)
    if (!bar) return false
    moves[index] = movePpm(Number(bar[1]), Number(bar[4]))
    grades[index] = grade(Number(bar[1]), Number(bar[4]))
    return true
  }
  let next = 0,
    crashAt = 0,
    lastRender = 0,
    ui = 0
  function draw(ts: number) {
    if (settled) return

    pollPad()
    const elapsed = start ? Date.now() / 1000 - start : -1
    if (start && elapsed >= 0 && key && !mine?.status) {
      const target = heatFrameTarget(state[7], elapsed, duration)
      while (state[7] < target && !state[8]) {
        const turn =
          Number(pressed.has('ArrowRight') || pressed.has('KeyD')) -
            Number(pressed.has('ArrowLeft') || pressed.has('KeyA')) || stick
        const bits =
          SKILLS +
          Number(pressed.has('ArrowUp') || pressed.has('KeyW') || !!(padMask & 128)) +
          2 * Number(pressed.has('ArrowDown') || pressed.has('KeyS') || !!(padMask & 64)) +
          4 * Number(jumpTap || pressed.has('Space') || !!(padMask & 1)) +
          TRICK * Number(trickTap || pressed.has('KeyT') || !!(padMask & 2))
        jumpTap = trickTap = false
        const word = packInput(turn, bits)
        if (state[13] && !loadGrade(state[13] - 1)) break
        queue.push(word)
        sampled.push(performance.now())
        advance(
          state,
          h.world,
          level,
          h.seed,
          word,
          v14 ? 14 : v13 ? 13 : run.wallet.v12 ? 12 : 11,
          grades[state[13] - 1] ?? 0,
          currentSide,
        )
        action.observe(state, turn, bits)
        if (v14 && state[7] % 100 === 60 && !state[8]) currentSide = gateSide(currentSide, state[12])
        if (state[7] >= firstGate && state[7] % 100 === 60 && loadGrade(state[13] - 1))
          course.stamp(state[0] / 1000 + 8, grades[state[13] - 1])
      }

      void flush()
    }
    const pose = (!key || mine?.status) && mine ? mine.motion : state
    if (next !== pose[7]) {
      if (!key && pose[13] && loadGrade(pose[13] - 1) && pose[13] !== run.gates.next)
        course.stamp(pose[0] / 1000 + 8, grades[pose[13] - 1])
      world.sample()
      next = pose[7]
      run.d = pose[0] / 1000
      run.x = pose[1] / 1000
      run.speed = pose[2] / 1000
      run.vx = pose[3] / 1000
      run.y = course.height(run.d, run.x) + pose[4] / 1000
      run.vy = pose[5] / 1000
      if (pose !== state) action.observe(pose, run.vx / 8, 0)
      applyAction(run, action)
      run.skills = pose[15]
      run.time = next / 20
      run.lean = run.vx / 8
      run.gap = pose[6] / 1000
      course.commit(run.d, run.speed, level, 0)
      const disaster = 300 + (h.seed % 500)
      if (next >= disaster && next < disaster + 200) {
        if (!run.gates.event) {
          run.gates.eventStart = disaster / 20
          run.gates.eventPlane = run.d + 88
        }
        run.gates.event = -1
      } else run.gates.event = 0
      if (mine?.status === 2 || mine?.status === 3) run.liquidated = run.time
      if (pose[8] && !crashAt) crashAt = ts
    }
    if (crashAt) run.crash = Math.max(0.01, 2.15 - (ts - crashAt) / 1000)
    if (trade?.status) run.wallet.pos = undefined
    else if (trade?.side && Number(trade.entry)) {
      const side = trade.side === 1 ? 'Long' : 'Short'
      if (run.wallet.pos?.side !== side) {
        run.wallet.pos = undefined
        run.wallet.open(side, Number(trade.entry) / 1e6, run.time, Date.now(), { ...run.gates.preset, side })
      }
      if (run.wallet.pos) {
        run.wallet.pos.entry = Number(trade.entry) / 1e6
        run.wallet.pos.adds = trade.adds
      }
    }
    if (ts > ui) {
      ui = ts + 90
      const price = Number(feed.last) / 1e6
      world.symbol = markets[h.market]
      world.price = price
      run.gates.mark = price
      const bars = candles(feed)
      // A restarted crank can leave old sessions in the ring. Never connect
      // disjoint observations on the chart or discard them from the referee.
      let first = bars.length - 1
      while (first > 0 && bars[first].t - bars[first - 1].t === 5000) first--
      const continuous = bars.slice(first)
      world.market.signal.history = continuous
      if (continuous.length) {
        const points=continuous.slice(-24)
        const lo=Math.min(...points.map(b=>b.l)), hi=Math.max(...points.map(b=>b.h))
        const cy=(value:number)=>4+34*(hi-value)/Math.max(1e-7,hi-lo)
        const chart=el('chart10') as HTMLCanvasElement
        const ctx=chart.getContext('2d')!
        ctx.clearRect(0,0,180,42)
        ctx.beginPath()
        ctx.strokeStyle='#71efd0'
        ctx.lineWidth=2
        points.forEach((b,i)=>ctx.lineTo((i+.5)*180/points.length,cy(b.c)))
        ctx.stroke()
      }
      if (start) {
        // Schedule labels only. Fills and terrain still wait for confirmed bars.
        if (v14 && !run.gates.sequence.length) {
          for(let i=0;i<12;i++) run.gates.sequence.push({
            t:(barStart()+5*i)*1000, time:i*5, d:0, long:3.55, direction:0,
            split:true, choices:['SHORT','BUY'],
          })
        }
        if(!v14) for (const bar of bars) {
          const delta = bar.t / 1000 - barStart()
          if (delta < 0 || delta >= 60 || run.gates.sequence.some((g) => g.t === bar.t)) continue
          run.gates.sequence.push({
            t: bar.t,
            d: run.d + Math.max(0, delta + firstGate / 20 - run.time) * run.speed,
            long: 3.55,
            direction: Math.sign(bar.c - bar.o),
            time: delta + firstGate / 20 - 3,
            split: true,
            choices: ['SHORT', 'BUY'],
          })
        }
        run.gates.next = pose[13]
        if (run.gates.current)
          run.gates.current.d = run.d + Math.max(0, run.gates.current.time + 3 - run.time) * run.speed
      }
      el('time10').textContent = !start
        ? 'In lobby'
        : elapsed < 0
          ? 'Starts in ' + Math.ceil(-elapsed)
          : Math.max(0, duration - run.time).toFixed(1) + ' s · ' + (run.d | 0) + ' m'
      el('quote10').textContent =
        markets[h.market] +
        ' $' +
        price.toFixed(4) +
        ' · ' +
        (key ? ((trade?.side ?? side) === 2 ? 'SHORT' : 'BUY') + ' ' + lev + '×' : 'SPECTATOR')
      // Rival positions stay private until return. Rank the public Ride
      // projection using the same finish, fault and raw PDA tie-breaks.
      const provisional = ([id, r]: [string, any]) => ({
        score: ridingPoints(r.motion, r.status),
        rideKey: keys.get(id)!,
        rank:
          ((r.status && r.status !== 4 ? r.motion[7] : 1301) << 10) | ((scrapes(r.motion[14]) + Number(v13 ? r.status >= 2 : r.status === 3)) << 21),
      })
      const ordered = [...live].sort((a, b) => compareRank(provisional(a), provisional(b)))
      const name = owner ? String(owner) : follow
      const place = ordered.findIndex(([id]) => id === name) + 1
      const standings = ordered
        .map(([id, r], i) => {
          const p = positions.get(id),
            net = projectedNet(p, Number(feed.last), Date.now() / 1000)
          return (
            '<div class="' +
            (name === id ? 'focus10' : '') +
            '"><b>' +
            (i + 1) +
            ' ' +
            participant(id,id===String(owner)) +
            '</b><span class="' +
            (net === undefined ? '' : net < 0 ? 'down10' : 'up10') +
            '">' +
            (r.pad?.[0] & 1 && id !== String(owner)
              ? 'Position hidden'
              : net === undefined
                ? 'Waiting'
                : (net / 1e6).toFixed(3)) +
            '</span><span>' +
            ridingPoints(r.motion, r.status) +
            '</span></div>'
          )
        })
        .join('')
      if (standings !== previousStandings) {
        el('order10').innerHTML = standings
        previousStandings = standings
      }
      if (key && place && next > 45 && !mine?.status) {
        if (lastPlace > place && ts > passUntil) {
          passUntil = ts + 1150
          sound.chime('overtake')
          el('overtake10').textContent = 'OVERTAKE'
        }
        lastPlace = place
      }
      el('overtake10').hidden = ts >= passUntil
      el('place10').textContent = place ? 'P' + place + ' / ' + ordered.length : 'Grid'
      const active = positions.get(name),
        net = projectedNet(active, Number(feed.last), Date.now() / 1000)
      world.chart!.net = net === undefined ? undefined : net / 1e6
      world.chart!.threshold = Number(active?.liquidation) / 1e6 || undefined
      el('points10').textContent =
        net === undefined
          ? '0'
          : String(
              heatScore(
                pose,
                active,
                Number(feed.last),
                start,
                mine?.status ? mine.moveSum : moves.slice(0, pose[13]).reduce((sum, n) => sum + n, 0),
                grades,
              ),
            )
      el('clock10').textContent = !start
        ? 'GRID'
        : elapsed < 0
          ? '−' + Math.ceil(-elapsed)
          : Math.max(0, duration - run.time).toFixed(1) + 's'
      if (key && !mine?.status) skillHud(el('skill10'), run)
      else el('skill10').hidden = true
      if (key && passes(pose[14]) > prevPass) {
        prevPass = passes(pose[14])
        sound.chime('pass')
      }
      if(key && mine?.status) el('buttons10').hidden=true
      if (mine?.status === 1 && !banked) {
        sound.chime('bank')
        banked = true
      }
      if (!key) {
        el('info10').textContent =
          (follow ? participant(follow) : 'Waiting for a rider') + ' · ' + (free ? 'Drag to orbit' : 'Follow')
      } else
        el('info10').textContent = mine?.status
          ? outcomes[mine.status] + ' · Waiting for Solana'
          : !start
            ? 'Waiting for riders'
            : request === 4 ? 'Cashing out…' : '← SHORT  ·  Middle holds  ·  BUY →'
    }
    if (import.meta.env.DEV)
      (window as any).heatStats = {
        tick: pose[7],
        x: pose[1],
        vx: pose[3],
        speed: pose[2],
        d: pose[0],
        status: mine?.status,
        updates,
        sent,
        total,
        start,
        seed: h.seed,
        live: live.size,
        sealed: !!(mine?.pad?.[0] & 1),
        ownPosition: !!trade?.side,
        price: Number(feed.last) / 1e6,
      }
    // Preserve the 20 Hz input clock even when several views are recording.
    // Settled riders only need to follow the price, standings and mist.
    const interval = key && mine?.status ? 100 : world.quality === 'Phone' ? 1000 / 31 : 0
    if (ts - lastRender >= interval) {
      world.draw(Math.min(0.1, (ts - lastRender) / 1000))
      lastRender = ts
    }
    sound.tick(run, world.surge.waterSound, world.surge.contact, world.market.signal.wind)
    if (!settled) requestAnimationFrame(draw)
  }
  requestAnimationFrame(draw)
}
