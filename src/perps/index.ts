import '../style.css'
import { walletGate, requireRider, riderAddress, connectedRider } from './rider-wallet'
import './perps.css'
import './game.css'
import {
  audio,
  canvas,
  world,
  roots,
  progress,
  title,
  mainMenu,
  mountain,
  stopMenu,
  reportMusic,
  startRideAudio,
  screen,
} from './front'
import { hud, countdown } from './hud'
import { Practice, historical, recorded } from './practice'
import { recordRide } from './ride-video'
import { garage } from '../progress'
import { Descent, modes } from './ride'
import { panel, chartHTML, fillTime } from './chart'
import {
  RideWallet,
  delay,
  savedRide,
  freshKey,
  request,
  connect,
  type Session,
  type Balance,
  type Tape,
  type Config,
  type Position,
  type Receipt,
  type Market,
  type MarkTick,
} from './wallet'

const el = (id: string) => document.getElementById(id)!
const cash = (n?: number, d = 4) =>
  n == null
    ? '—'
    : (n < 0 ? '−' : '') +
      '$' +
      Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
const short = (a: string) => a.slice(0, 6) + '…' + a.slice(-6)
const clock = (t: number) => new Date(t).toISOString().slice(11, 19)
const cls = (n: number) => (n < 0 ? 'sell15' : 'buy15')
const error = (e: unknown) => (e instanceof Error ? e.message : String(e))
const demo = import.meta.env.VITE_PADO_DEMO === '1'
let paper = demo,
  offline = false,
  serviceError = '',
  book: Practice | undefined
let stopToast: (() => void) | undefined
function lastFill(items: Receipt[]) {
  for (let i = items.length - 1; i >= 0; i--) if (items[i].fill) return items[i]
}
const logs = () => book?.log ?? wallet.log
// Feed updates can arrive between a fill confirmation and the account read.
// Keep the visible executions and cost basis on the same account snapshot.
let positionFills: Receipt[] = []
const tradeTime = () => (offline ? tape.five.at(-1)!.t : Date.now())
const marks: MarkTick[] = []
let stream: EventSource | undefined
const mark = () => marks.at(-1)?.price ?? tape.five.at(-1)!.c
let video: ReturnType<typeof recordRide> | undefined
const recordByDefault = new URLSearchParams(location.search).has('recordRide')
let wantsVideo = recordByDefault
const reportsKey = () => demo && riderAddress() ? 'pado.reports16.' + riderAddress() : 'pado.reports16'
function reset() {
  video?.finish()
  video = undefined
  Reflect.deleteProperty(window, 'padoProof')
  Reflect.deleteProperty(window, 'padoReplay')
  stream?.close()
  marks.length = 0
  stopToast?.()
  chart?.dispose()
  chart = undefined
  book = ride = undefined
  live = ending = withdrawRequested = confirmedLiquidation = real = false
  started = returned = 0
  position = lastOpen = { lots: 0, collateral: 0 }
  peak = -Infinity
  worst = Infinity
  failures = []
  samples.length = 0
  positionFills = []
  reason = ''
  revision++
}
let cfg: Config,
  worldIndex = 0,
  market: Market,
  margin = 10,
  leverage = 5,
  real = false
let ride: Descent | undefined, wallet: RideWallet, tape: Tape, chart: ReturnType<typeof panel> | undefined
let live = false,
  ending = false,
  withdrawRequested = false,
  busy: Promise<void> | undefined,
  polling: Descent | undefined
let position: Position = { lots: 0, collateral: 0 },
  lastOpen = position,
  startBalance: Balance | undefined,
  started = 0
let peak = -Infinity,
  worst = Infinity,
  reason = '',
  returned = 0,
  confirmedLiquidation = false
let failures: string[] = []
let revision = 0
const samples: { time: number; position: Position }[] = []
const badge = () =>
  paper
    ? '<span class="fork15">PRACTICE</span>'
    : cfg.fork
      ? '<span class="fork15">MAINNET FORK</span>'
      : real
        ? '<span class="warn15">REAL MONEY</span>'
        : '<span class="fork15">TRADING OFF</span>'
let openWallet: () => void
function mountArena(container: Element, result?: Result) {
  const adapter = connectedRider()
  if (!adapter) return
  void import('./arena-panel').then(({ arenaPanel }) => {
    if (container.isConnected && adapter === connectedRider()) arenaPanel(container as HTMLElement, adapter, result)
  }).catch(() => notice('Devnet panel unavailable. Reload to retry.'))
}
const riderChip = () => demo && riderAddress()
  ? `<button id="disconnect-rider" type="button" title="Disconnect wallet" aria-label="Disconnect wallet ${short(riderAddress())}">● ${riderAddress().slice(0,4)}…${riderAddress().slice(-4)}　⏻</button>`
  : ''
const nav = (step: string, chip = badge()) =>
  `<nav><a href="/" class="logo"><img src="/pado.svg" alt="PADO" class="word18"></a><b>PERPS　 /　${step}</b>${riderChip()}${chip}</nav>`
const notice = (message: string) => {
  const n = el('notice15')
  if (n) n.textContent = message
}
const explorer = (sig: string, fork = cfg.fork) =>
  'https://explorer.solana.com/tx/' +
  sig +
  (fork ? '?cluster=custom&customUrl=http%3A%2F%2F127.0.0.1%3A38870' : '')
const sigLink = (sig: string, fork = cfg.fork) =>
  `<a target="_blank" rel="noopener" href="${explorer(sig, fork)}" title="${sig}">${short(sig)} ↗</a>`
function menu() {
  paper = demo
  scrollTo(0, 0)
  mainMenu(
    nav('MAIN MENU'),
    (practice) => {
      paper = demo || practice
      landing()
    },
    records,
    menu,
  )
}
async function home(again = false) {
  const wasPaper = paper
  reset()
  await mountain()
  if (again) {
    paper = wasPaper
    landing()
  } else menu()
}
function landing() {
  if (demo && !requireRider()) return
  scrollTo(0, 0)
  roots.innerHTML =
    nav('01　WORLD') +
    `<section class="stage15"><button id="back15">← Menu</button><div class="kicker15">60 SECONDS　 /　 12 GATES</div>
 <h1>Pick your world<em>.</em></h1><p>Steer left to short, right to buy. Ride through the middle to hold.</p>
 <div class="worlds15">${modes.map((m, i) => `<button class="card" data-world="${i}"><span class="art"><img src="/preview-${m}.jpg" alt=""></span><div class="index">0${i + 1}</div><div><small>${['Snowboard', 'Mountain bike', 'Enduro'][i]}</small><h2>${m} ↗</h2></div></button>`).join('')}</div>
 <p>${demo ? (riderAddress() ? 'Simulated trades on recorded SOL prices' : 'Guest ride　 ·　 Simulated trades　 <button id="join-arena">Connect wallet ↗</button>') : paper ? 'Practice　 ·　 Simulated trades' : cfg.fork ? 'Local validator  ·  Throwaway player  ·  No real funds' : 'Mainnet orders require the REAL MONEY switch and a connected wallet.'}</p></section>`
  if (demo) {
    if (riderAddress()) mountArena(roots.querySelector('.stage15')!)
    else el('join-arena').onclick = openWallet
  }
  el('back15').onclick = menu
  roots.querySelectorAll<HTMLButtonElement>('[data-world]').forEach(
    (b) =>
      (b.onclick = () => {
        worldIndex = Number(b.dataset.world)
        void picker()
      }),
  )
}
function spark(nums: number[], change: number) {
  const min = Math.min(...nums),
    span = Math.max(1e-12, Math.max(...nums) - min)
  const points = nums.map(
    (v, i) => ((i * 130) / (nums.length - 1)).toFixed(2) + ',' + (34 - (31 * (v - min)) / span).toFixed(2),
  )
  return `<svg aria-label="24-hour Phoenix mark chart" viewBox="0 0 130 37" class="${cls(change)}"><polyline fill="none" stroke="currentColor" stroke-width="2.2" points="${points.join(' ')}"/></svg>`
}
async function picker() {
  if (demo && !requireRider()) return
  if (demo) {
    paper = offline = true
    market = historical
    return ticket()
  }
  scrollTo(0, 0)
  offline = false
  roots.innerHTML =
    nav('02　MARKET') +
    `<section class="stage15"><button id="back15">← ${modes[worldIndex]}</button><h1>Pick a market<em>.</em></h1>
 <p>24 h Phoenix marks　 /　 Choose a venue for its leverage limit and fees.</p>
 <div id="markets15">Connecting to Phoenix and Jupiter…</div><p id="notice15" role="status"></p></section>`
  el('back15').onclick = landing
  const dest = el('markets15')
  function fallback(msg: string) {
    dest.innerHTML = '<button id="archive16" class="cta15">Practice · Recorded SOL →</button>'
    notice('Venue unavailable · ' + msg + ' · Recorded practice makes no orders.')
    el('archive16').onclick = () => {
      paper = offline = true
      market = historical
      void ticket()
    }
  }
  if (serviceError) {
    fallback(serviceError)
    return
  }
  async function update() {
    if (!dest.isConnected) return
    try {
      const { rows, jup } = await request<{ rows: Market[]; jup: Market[] | { error: string } }>('markets')
      if (!dest.isConnected) return
      const venues: Market[] = []
      const button = (
        m: Market,
      ) => `<button data-venue="${venues.push(m) - 1}" aria-label="${m.symbol} ${m.venue}">
     <b>${m.venue} <i>↗</i></b><span>${m.max}× max　·　${+(100 * m.fee).toFixed(4)}% ${m.venue === 'Jupiter' ? 'base' : 'taker'}</span>
     ${m.venue === 'Jupiter' ? `<small>${cash(m.mark, 2)} · ${m.change.toFixed(2)}% ${cfg.fork ? ' · Simulation' : ''}</small>` : ''}</button>`
      const focused = dest.contains(document.activeElement)
        ? document.activeElement?.getAttribute('aria-label')
        : null
      dest.innerHTML = rows
        .map((m) => {
          const second = !paper && Array.isArray(jup) && jup.find((row) => row.symbol === m.symbol)
          return `<div class="market15"><strong>${m.symbol}<small>PERP</small></strong><div><b>${cash(m.mark, m.symbol === 'HYPE' ? 3 : 2)}</b><small class="${cls(m.change)}">${m.change >= 0 ? '+' : ''}${m.change.toFixed(2)}%</small></div>${spark(m.spark, m.change)}${button(m)}${second ? button(second) : ''}</div>`
        })
        .join('')
      dest.querySelectorAll<HTMLButtonElement>('[data-venue]').forEach(
        (b) =>
          (b.onclick = () => {
            market = venues[Number(b.dataset.venue)]
            void ticket()
          }),
      )
      if (focused)
        dest
          .querySelector<HTMLButtonElement>('[aria-label="' + CSS.escape(focused) + '"]')
          ?.focus({ preventScroll: true })
      notice(
        paper
          ? 'Practice uses Phoenix marks. No wallet, fees paid or signed orders.'
          : !Array.isArray(jup)
            ? jup.error
            : cfg.fork
              ? 'Jupiter’s execute relay is mainnet-only. The fork runs an unsigned SOL simulation.'
              : 'Jupiter adds price impact, borrowing and applicable swap fees.',
      )
    } catch (e) {
      if (dest.isConnected) fallback(error(e))
    }
    if (dest.isConnected && !el('archive16')) setTimeout(update, 6000)
  }
  await update()
}
async function ticket() {
  if (demo && !requireRider()) return
  scrollTo(0, 0)
  real = false
  const m = market,
    j = m.venue === 'Jupiter',
    sim = j && cfg.fork
  leverage = Math.min(leverage, Math.floor(m.max))
  roots.innerHTML =
    nav('03　MARGIN') +
    `<section class="stage15 ticket15"><button id="back15">← Markets</button>
 <h1>${m.symbol} <em>/</em> ${m.venue}</h1><p>${modes[worldIndex]}　·　${cash(m.mark, 3)}　·　${+(100 * m.fee).toFixed(4)}% open / ${+(100 * m.exitFee).toFixed(4)}% close${j ? ' + impact and borrowing' : ''}</p>
 ${
   sim
     ? `<p>Jupiter only accepts mainnet orders through its execute relay. ${cfg.jupiter ? 'SOL passed unsigned simulation on the fork and mainnet.' : 'The SOL simulation has no verified result.'} No order was submitted.</p>`
     : `
 <div class="field15"><strong>Margin · ${paper ? 'pUSD' : 'USDC'}</strong><div class="presets15">${[10, 25, 50].map((n) => `<button data-usd="${n}" aria-pressed="${margin === n}">$${n}</button>`).join('')}</div></div>
 <label class="field15"><strong>Leverage cap <output id="lev15">${leverage}×</output></strong><input id="slider15" type="range" min="1" max="${Math.floor(m.max)}" step="1" value="${leverage}"><span>1× <span style="float:right">${m.max}× venue max</span></span></label>
 <p id="exposure15"></p><div class="account15"><b>Ride wallet</b><code id="address15">Generating…</code><p>One signature funds margin and 0.02 SOL. ${j ? 'Jupiter needs at least $10 to open.' : 'Phoenix keeps trader rent of about 0.0084 SOL.'} The browser can trade this balance until withdrawal. Keep this tab open.</p></div>
 ${cfg.fork ? '' : `<div class="danger15"><b>REAL MONEY</b><p>Leveraged trading can lose your entire margin. Gates send orders automatically. Closing may fail. Only fund what you can lose.</p><label><input type="checkbox" id="real15" ${cfg.live ? '' : 'disabled'}> ${cfg.live ? 'Enable mainnet with Phantom' : 'Mainnet is disabled by the operator'}</label></div>`}
 <label class="recordRide"><input type="checkbox" id="recordRide" ${wantsVideo ? 'checked' : ''}> Save game video · local WebM + game audio</label>
 <button id="fund15" class="cta15" disabled>Fund ride wallet →</button>
 <div id="fundReceipt15" class="buy15" role="status"></div>
 <button id="withdraw15" hidden>Withdraw now</button><p id="notice15" role="status"></p>`
 }
 </section>`
  if (demo) el('back15').textContent = '← Worlds'
  el('back15').onclick = demo ? landing : () => void picker()
  if (paper) {
    roots.querySelector('.danger15')?.remove()
    roots.querySelector('.account15')!.innerHTML =
      '<b>Practice balance</b><p>' +
      (offline ? 'Recorded SOL · 21 Dec 2026 · No fees' : 'Live Phoenix marks · Estimated taker fees') +
      ' · No signing or transfers.</p>'
    el('fund15').textContent = demo ? 'Start ride →' : 'Start practice →'
  }
  if (sim) return
  const capture = el('recordRide') as HTMLInputElement
  capture.onchange = () => { wantsVideo = capture.checked }
  if (!paper && cfg.expectedPlayer) {
    const payer = document.createElement('p')
    payer.textContent = 'Required Phantom account · ' + short(cfg.expectedPlayer)
    el('address15').parentElement!.append(payer)
  }
  const fund = el('fund15') as HTMLButtonElement
  const update = () => {
    el('lev15').textContent = leverage + '×'
    el('exposure15').textContent =
      'Up to ' +
      cash(margin * leverage, 2) +
      ' exposure. ' +
      (j
        ? 'Each flip closes first. A new order needs enough free USDC.'
        : 'First gate targets half. Another gate can add up to the cap. Opposite gates flip.')
    fund.disabled = !paper && !cfg.fork && !real
  }
  roots.querySelectorAll<HTMLButtonElement>('[data-usd]').forEach(
    (b) =>
      (b.onclick = () => {
        margin = Number(b.dataset.usd)
        roots.querySelectorAll('[data-usd]').forEach((v) => v.setAttribute('aria-pressed', String(v === b)))
        update()
      }),
  )
  ;(el('slider15') as HTMLInputElement).oninput = (e) => {
    leverage = Number((e.target as HTMLInputElement).value)
    update()
  }
  if (!paper && !cfg.fork)
    el('real15').onchange = (e) => {
      real = (e.target as HTMLInputElement).checked
      roots.querySelector('nav')!.outerHTML = nav('03　MARGIN')
      update()
    }
  if (paper) {
    update()
    fund.onclick = () => void startPractice()
    return
  }
  try {
    const k = await freshKey()
    if (!fund.isConnected) return
    el('address15').textContent = k.authority
    update()
    fund.onclick = async () => {
      fund.disabled = true
      roots
        .querySelectorAll<HTMLInputElement | HTMLButtonElement>('input,button')
        .forEach((b) => (b.disabled = true))
      let saved = false
      try {
        if (!cfg.fork && !real) throw Error('Real money is off')
        const player = cfg.fork ? cfg.player : await connect()
        if (cfg.expectedPlayer && player !== cfg.expectedPlayer)
          throw Error('Wrong Phantom account. Select '+short(cfg.expectedPlayer)+' before funding. Nothing sent.')
        if (await savedRide()) throw Error('A ride is already open. Reload to withdraw.')
        const s: Session = {
          ...k,
          player,
          real,
          margin,
          leverage,
          genesis: cfg.genesis,
          symbol: m.symbol,
          venue: m.venue,
        }
        wallet = new RideWallet(cfg, s)
        notice('Loading the course and live prices…')
        await wallet.call('select')
        tape = await wallet.call<Tape>('tape')
        stopMenu()
        ride = new Descent(worldIndex, leverage, tape, m.symbol, margin, world, audio)
        ride.audio.start()
        canvas.hidden = false
        await ride.load()
        await savedRide(s, true)
        saved = true
        const withdraw = el('withdraw15') as HTMLButtonElement
        withdraw.disabled = false
        withdraw.hidden = false
        withdraw.onclick = () => {
          withdrawRequested = true
          notice('Withdrawing after the current transaction…')
        }
        notice('Funding ' + cash(margin, 2) + ' USDC and 0.02 SOL…')
        const funded = await wallet.transact('fund')
        startBalance = await wallet.balance()
        if (startBalance.units !== margin * 1e6 || startBalance.lamports !== 20000000)
          throw Error('Funding did not reconcile')
        el('fundReceipt15').innerHTML =
          `✓ Funding confirmed · ${cash(margin, 2)} USDC + 0.02 SOL　${sigLink(funded.sig)}`
        const confirmedAt = performance.now()
        if (!j && !withdrawRequested) {
          notice('Registering the Phoenix trader…')
          await wallet.transact('register')
        }
        if (!j && !withdrawRequested) {
          notice('Depositing USDC into Phoenix…')
          await wallet.transact('deposit')
        }
        if (!withdrawRequested) {
          notice('Checking the position and live prices…')
          await delay(Math.max(0, 2600 - (performance.now() - confirmedAt)))
        }
        position = await wallet.state()
        tape = await wallet.call<Tape>('tape')
        if (!j && !withdrawRequested && position.collateral !== margin * 1e6)
          throw Error('Deposit did not reconcile')
        if (withdrawRequested) {
          await finish('Withdrawal')
          return
        }
        await start()
      } catch (e) {
        notice(error(e))
        if (saved) {
          failures.push(error(e))
          await finish('Funding interrupted')
        } else {
          await wallet?.call('release').catch(() => {})
          const back = el('back15') as HTMLButtonElement
          back.disabled = false
          fund.textContent = 'Retry'
          fund.disabled = false
        }
      }
    }
  } catch (e) {
    notice(error(e))
  }
}
async function startPractice() {
  if (demo && !requireRider()) return
  stopMenu()
  audio.start()
  try {
    progress('Loading course', 18)
    tape = offline ? recorded() : await request<Tape>('tape', market)
    book = new Practice(market, margin, leverage)
    startBalance = { units: margin * 1e6, lamports: 0 }
    progress('Preparing ' + modes[worldIndex], 62)
    ride = new Descent(worldIndex, leverage, tape, market.symbol, margin, world, audio)
    await ride.load()
    position = book.state(mark())
    await start()
  } catch (e) {
    screen(
      nav('PRACTICE') +
        '<section class="stage15"><h1>Course unavailable</h1><p id="notice15"></p><button id="back15">← Menu</button></section>',
    )
    notice(error(e))
    el('back15').onclick = () => void home()
  }
}
function showPosition(p: Position) {
  position = p
  positionFills = logs().filter((row) => row.fill)
  if (p.lots) {
    lastOpen = p
    samples.push({ time: tradeTime(), position: p })
    if (p.unrealized != null) {
      peak = Math.max(peak, p.unrealized)
      worst = Math.min(worst, p.unrealized)
    }
  }
  if (!el('position15')) return
  const size = p.notional
    ? cash(p.notional, 2)
    : Math.abs(p.lots) / 10 ** market.decimals + ' ' + market.symbol
  el('position15').innerHTML =
    `<div><small>Position</small><b class="${cls(p.lots)}">${p.lots ? (p.lots > 0 ? 'LONG ' : 'SHORT ') + size : 'FLAT'}</b></div><div><small>Unrealised PnL</small><b class="${cls(p.unrealized ?? 0)}">${cash(p.unrealized)}</b></div><div><small>Initial margin</small><b>${cash(p.margin)}</b></div><div><small>Liquidation</small><b>${cash(p.liquidation, 3)}</b></div>`
  ride!.update(tape, p)
  chart?.update(tape, p, positionFills)
  if (!live) return
  if (
    p.liquidatable ||
    (market.venue === 'Jupiter' && p.mark && p.liquidation && (p.mark - p.liquidation) * p.lots <= 0)
  ) {
    confirmedLiquidation = true
    void finish('Liquidation threshold')
  }
}
function toast(row: Receipt) {
  const f = row.fill
  if (!f || !el('toast15')) return
  audio.chime('bank')
  el('toast15').innerHTML =
    `<strong class="${cls(f.side === 'BUY' ? 1 : -1)}">${row.op === 'close' ? 'CLOSE' : f.side} · ${+f.size.toFixed(6)} ${market.symbol} @ ${cash(f.price, 4)}</strong><span>Fee ${cash(f.fee, 6)} · ${row.ms} ms</span><span>${paper ? 'Play money' : '✓ Confirmed　' + sigLink(row.sig)}</span>`
}
async function refresh() {
  if (!live || polling === ride) return
  polling = ride
  const before = revision,
    active = ride
  try {
    if (book) {
      if (!offline) {
        const next = await request<Tape>('tape', market)
        if (!live || active !== ride) return
        tape = next
      }
      showPosition(book.state(mark()))
      notice('')
      return
    }
    const [next, p] = await Promise.all([wallet.call<Tape>('tape'), busy ? null : wallet.state()])
    if (!live || active !== ride) return
    tape = { ...next, marks }
    if (before === revision && p && !busy && position.lots && !p.lots) {
      failures.push(
        'Venue position closed externally. Check the venue history for liquidation or other action.',
      )
      void finish('Venue close')
      return
    }
    if (before === revision && p && !busy) showPosition(p)
    else {
      ride!.update(tape, position)
      chart?.update(tape, position, positionFills)
    }
    notice('')
  } catch (e) {
    if (live && active === ride) notice('Update delayed · ' + error(e))
  } finally {
    if (polling === active) polling = undefined
    if (live && active === ride)
      setTimeout(() => {
        if (active === ride) void refresh()
      }, 950)
  }
}
function gate(lane: number) {
  if (!live) return
  if (!lane) {
    el('toast15').textContent = 'Middle · Hold'
    return
  }
  if (book) {
    try {
      const row = book.trade(lane, mark(), tradeTime())
      if (row) toast(row)
      showPosition(book.state(mark()))
    } catch (e) {
      el('toast15').textContent = error(e)
    }
    return
  }
  if (market.venue === 'Phoenix') {
    const tick = [...marks].reverse().find(m => m.chartAt)
    const now = Date.now()
    if (!tick || tick.symbol !== market.symbol || !tick.chartAt ||
      [tick.observed,tick.time,...tick.received].some(t=>!Number.isFinite(t) || now-t>15000 || now-t < -2000)) {
      el('toast15').textContent = 'Waiting for a fresh Phoenix price · no new order'
      return
    }
  }
  if (wallet.session.pending || wallet.log.some((r) => !r.slot && !r.error)) {
    el('toast15').textContent = 'Awaiting confirmation · no new order'
    return
  }
  if (busy) {
    el('toast15').textContent = 'Previous gate still pending · no new order'
    return
  }
  el('toast15').textContent =
    (lane > 0 ? 'BUY' : 'SHORT') + (market.venue === 'Phoenix' ? ' · Sending IOC…' : ' · Sending to Jupiter…')
  revision++
  busy = (async () => {
    try {
      if (market.venue === 'Jupiter' && position.lots && Math.sign(position.lots) !== lane) {
        toast(await wallet.transact('close', lane))
        if (!live) return
      }
      const row = await wallet.transact('order', lane)
      toast(row)
      showPosition(await wallet.state())
    } catch (e) {
      failures.push(error(e))
      el('toast15').textContent = 'Order not verified · ' + error(e)
      try {
        showPosition(await wallet.state())
      } catch {
        notice('Reconnecting to the venue…')
      }
    }
  })().finally(() => {
    busy = undefined
  })
}
async function start() {
  if (demo && !requireRider()) return
  scrollTo(0, 0)
  const run = ride!
  run.update(tape, position)
  world.draw(0)
  await countdown(run, badge())
  if (demo && !requireRider()) return
  stopToast = hud(run, badge(), market.symbol, market.venue, paper, (why) => void finish(why))
  chart = panel(market.symbol)
  if (!paper && market.venue === 'Phoenix') {
    tape.marks = marks
    stream = new EventSource('/api/marks?symbol='+encodeURIComponent(market.symbol))
    stream.onmessage = event => {
      if (ride !== run || !chart) return
      const tick: MarkTick = JSON.parse(event.data)
      if(tick.symbol !== market.symbol || tick.time <= (marks.at(-1)?.time ?? 0)) return
      marks.push(tick)
      world.price = run.run.gates.mark = tick.price
      chart.update(tape, position, positionFills)
      requestAnimationFrame(() => { tick.chartAt = Date.now() })
    }
    stream.onerror = () => notice('Market stream interrupted · reconnecting…')
  }
  started = tradeTime()
  live = true
  run.onGate = gate
  run.onEnd = (why) => void finish(why)
  const tick = run.onTick
  run.onTick = () => {
    tick()
    if (offline && run.pose[7] % 100 === 0) {
      tape = recorded(run.run.time)
      showPosition(book!.state(mark()))
    }
  }
  startRideAudio()
  document.querySelector<HTMLButtonElement>('.dismissRideVideo')?.click()
  if (wantsVideo) {
    try {
      const clip = recordRide(paper ? 'PRACTICE' : cfg.fork ? 'LOCAL FORK' : 'MAINNET', market.symbol, market.venue, audio)
      video = clip
      const trick = run.onTrick
      let until = 0, event = ''
      run.onTrick = (name, points) => {
        trick(name, points)
        until = performance.now() + 1500
        event = name + (points ? '  +' + points : '')
      }
      run.onPicture = () => clip.frame(canvas, {
        seconds: run.run.time, speed: run.run.speed, gate: run.pose[13], price: mark(),
        lots: position.lots, entry: position.entry, pnl: position.unrealized, latest: lastFill(logs()),
        trick: performance.now() < until ? event : '',
      })
    } catch {
      notice('Video unavailable · ride controls remain active')
    }
  }
  run.start()
  showPosition(position)
  if (!offline) void refresh()
}
async function finish(why: string) {
  if (ending) return
  ending = true
  live = false
  reason = reason || why
  video?.close(reason)
  reportMusic()
  if (why === 'Cash out') audio.cashOut()
  if (ride) {
    ride.closed = true
    ride.input.stop()
  }
  el('pauseMenu16')?.remove()
  const hudRoot = roots.querySelector<HTMLElement>('.hud15')
  if (hudRoot) {
    hudRoot.inert = false
    for (const b of hudRoot.querySelectorAll<HTMLButtonElement>('.actions15 button')) b.hidden = true
    el('gate16').textContent = ''
    if (why === 'Crash' || confirmedLiquidation) {
      hudRoot.insertAdjacentHTML(
        'beforeend',
        '<section class="wreck16">' +
          (why === 'Crash' ? 'CRASH' : 'LIQUIDATED') +
          '<small>' +
          (why === 'Crash' ? 'Crash · Forced exit' : 'Venue threshold reached') +
          '</small></section>',
      )
    }
  }
  const progress = (msg: string) => {
    notice(msg)
    if (el('toast15')) el('toast15').textContent = msg
  }
  if (el('cash15')) el('cash15').hidden = true
  let closeShown = 0
  try {
    if (book) {
      const row = book.trade(0, mark(), tradeTime())
      if (row) toast(row)
      returned = Math.round((margin + book.net) * 1e6)
      if (reason === 'Crash') await delay(2650)
      await results({ units: 0, lamports: 0 }, 0)
      return
    }
    progress(reason + ' · Checking the position…')
    await busy
    await wallet.reconcile()
    if (wallet.log.some((r) => !r.slot && !r.error))
      throw Error('An order is awaiting confirmation. Reload to reconcile before withdrawing.')
    let p = await wallet.state()
    if (p.lots) {
      showPosition(p)
      progress(reason + ' · Closing the entire position…')
      const row = await wallet.transact('close', -Math.sign(p.lots))
      if (el('toast15')) {
        toast(row)
        closeShown = performance.now()
      }
      p = await wallet.state()
      if (p.lots) throw Error('Still open. Retry close and withdrawal.')
      if (started) showPosition(p)
    }
    if (p.queued) throw Error('Phoenix withdrawal queued. Wait for settlement and retry.')
    if (p.collateral > 0 && wallet.session.venue === 'Phoenix') {
      notice('Withdrawing Phoenix collateral…')
      await wallet.transact('withdraw')
      p = await wallet.state()
      if (p.collateral || p.queued) throw Error('Withdrawal pending. Retry when settled.')
    }
    const before = await wallet.balance()
    if (before.units || !returned) returned = before.units
    if (before.lamports || before.units) {
      notice('Sweeping back to ' + short(wallet.session.player) + '…')
      await wallet.transact('sweep')
    }
    const end = await wallet.balance()
    if (end.units || end.lamports) throw Error('Balance remains. Retry withdrawal.')
    await savedRide(null)
    stream?.close()
    await wallet.call('release').catch(() => {})
    if (started && ride) {
      tape = { ...await wallet.call<Tape>('tape').catch(() => tape), marks }
      // Settlement always runs immediately. Keep the verified exit on screen
      // long enough to read even when the fork confirms the sweep in one slot.
      if (closeShown) {
        notice('Sweep confirmed · Ride wallet empty')
        await delay(Math.max(0, 2900 - (performance.now() - closeShown)))
      }
      if (reason === 'Crash' && !closeShown) await delay(2650)
      await results(end, p.rent ?? 0)
    } else {
      roots.innerHTML =
        nav('WITHDRAWAL') +
        '<section class="stage15"><h1>Wallet cleared</h1><p id="notice15"></p><a href="/perps">Return to landing ↗</a></section>'
      notice(
        failures.join(' · ') +
          '　' +
          cash(returned / 1e6, 6) +
          ' USDC returned. Ride wallet balance is zero.',
      )
    }
  } catch (e) {
    failures.push(error(e))
    video?.close('Settlement incomplete', lastFill(logs()))
    progress('Settlement incomplete · ' + error(e))
    const retry = el('withdraw15') as HTMLButtonElement
    retry.disabled = false
    retry.hidden = false
    retry.textContent = 'Withdraw now · Retry'
    retry.onclick = () => void finish(reason)
    ending = false
  }
}
function resultData(end: Balance, rent: number) {
  const log = logs()
  const fills = log.filter((r) => r.fill),
    net = (returned - startBalance!.units) / 1e6,
    pct = (net / margin) * 100
  const status = confirmedLiquidation ? 2 : reason === 'Crash' ? 3 : 1,
    exit = fills.filter((r) => r.op === 'close').at(-1)?.fill?.price ?? 0
  const score = ride!.score(status, net, lastOpen, exit)
  const funding =
    !paper &&
    market.venue === 'Phoenix' &&
    fills.length &&
    fills.length === log.filter((r) => !r.error && ['order', 'close'].includes(r.op)).length
      ? (fills.reduce((a, r) => a + r.fill!.netQuote!, 0) - (returned - startBalance!.units)) / 1e6
      : null
  const data = {
    paper,
    fork: cfg.fork,
    offline,
    style: ride!.action.style,
    best: ride!.bestName,
    reason,
    confirmedLiquidation,
    symbol: market.symbol,
    decimals: market.decimals,
    venue: market.venue,
    world: modes[worldIndex],
    player: paper ? 'Practice' : wallet.session.player,
    authority: paper ? 'Practice' : wallet.session.authority,
    genesis: cfg.genesis,
    startBalance: startBalance!,
    end,
    returned,
    rent,
    margin,
    leverage,
    started,
    finished: Date.now(),
    net,
    pct,
    peak,
    worst,
    lastOpen,
    exit,
    funding,
    score,
    samples: [...samples],
    log,
    failures,
    bars: tape.five.filter((b) => b.t >= started - 50000),
  }
  return data
}
type Result = ReturnType<typeof resultData>
type Stored = { result: Result; tape: Tape }
function historyRows(): Stored[] {
  try {
    return JSON.parse(localStorage.getItem(reportsKey()) ?? '[]')
  } catch {
    return []
  }
}
function records() {
  const rows = historyRows()
  screen(
    nav('RECORDS') +
      `<section class="stage15 sheet16"><button id="back15">← Menu</button><h1>Records<em>.</em></h1><p id="rider16"></p>
  ${rows.map(({ result: d }, i) => `<button class="record16" data-record="${i}"><span>${d.world}　/　${d.symbol}<small>${new Date(d.finished).toLocaleDateString()} · ${d.paper ? 'Practice' : d.fork ? 'Fork' : 'Real'} · ${d.reason}</small></span><b>${d.score.score} pts　${cash(d.net, 4)} ↗</b></button>`).join('') || '<p>Finish a ride to save your first report on this device.</p>'}</section>`,
  )
  el('rider16').textContent =
    garage.name +
    '　 /　 ' +
    rows.length +
    ' recent rides · Best ' +
    Math.max(0, ...rows.map((row) => row.result.score.score)) +
    ' pts'
  el('back15').onclick = menu
  roots.querySelectorAll<HTMLButtonElement>('[data-record]').forEach(
    (b) =>
      (b.onclick = () => {
        const row = rows[+b.dataset.record!]
        stopMenu()
        showReport(row.result, row.tape, true)
      }),
  )
}
async function results(end: Balance, rent: number) {
  chart?.dispose()
  chart = undefined
  const data = resultData(end, rent)
  video?.close(reason, lastFill(data.log), data.net)
  video = undefined
  stream?.close()
  const archive = { marks: tape.marks, five: tape.five.slice(-80), minute: tape.minute.slice(-48), source: tape.source }
  try {
    localStorage.setItem(
      reportsKey(),
      JSON.stringify([{ result: data, tape: archive }, ...historyRows()].slice(0, 30)),
    )
  } catch {
    failures.push('Local records storage full. This report is available until you leave.')
  }
  if (reason === 'Quit') {
    await home()
    return
  }
  if (reason === 'Restart') {
    reset()
    if (paper) await startPractice()
    else {
      await mountain()
      await ticket()
    }
    return
  }
  screen(
    `<section class="recap16">${badge()}<div class="kicker15">${ride!.bestName ? 'Best trick / ' + ride!.bestName : 'Ride complete'}</div><h1 id="score16"></h1><h2 id="net16"></h2></section>`,
  )
  await ride!.replay()
  audio.countUp()
  const start = performance.now()
  await new Promise<void>((done) => {
    const count = (t: number) => {
      const f = Math.min(1, (t - start) / 950)
      el('score16').textContent = Math.round(data.score.score * (1 - (1 - f) ** 3)) + ' pts'
      if (f < 1) requestAnimationFrame(count)
      else done()
    }
    requestAnimationFrame(count)
  })
  el('net16').textContent = cash(data.net, 6) + (paper ? ' pUSD' : ' USDC')
  el('net16').className = cls(data.net)
  await delay(1230)
  showReport(data, tape, false)
}
function showReport(data: Result, tape: Tape, past: boolean) {
  reportMusic()
  const {
    reason,
    score,
    net,
    pct,
    lastOpen,
    peak,
    worst,
    exit,
    confirmedLiquidation,
    margin,
    leverage,
    returned,
    startBalance,
    rent,
    started,
    failures,
    funding,
    log,
  } = data
  const market = data,
    fills = log.filter((r) => r.fill)
  paper = data.paper
  const network = data.paper ? 'PRACTICE' : data.fork ? 'MAINNET FORK' : 'REAL MONEY'
  canvas.hidden = true
  scrollTo(0, 0)
  const metric = (label: string, v: string) => `<div><small>${label}</small><b>${v}</b></div>`
  roots.innerHTML =
    nav(
      'RIDE REPORT',
      '<span class="' + (data.fork || data.paper ? 'fork15' : 'warn15') + '">' + network + '</span>',
    ) +
    `<section class="report15"><div class="title15"><div><div class="kicker15">${market.symbol} · ${market.venue}　 /　 ${reason === 'Crash' ? 'CRASH · FORCED CLOSE' : reason}</div>
 <h1 class="${cls(net)}">${net > 0 ? '+' : ''}${cash(net, 6)} <small>${pct.toFixed(3)}%</small></h1></div>
 <div><b>Realised PnL · ${paper ? 'pUSD' : 'USDC'}</b><p>Ride ${score.riding}　 /　 Read ${score.read}　 /　 ${data.world}　 /　 Style ${data.style}</p></div><div class="again16"><a href="/perps" id="again16">Ride again ↗</a><button id="menu16">Menu</button></div></div>
 <div class="results15"><div class="graph15">${chartHTML}</div>
 <div class="metrics15">${metric('Last entry', cash(lastOpen.entry, 4))}${metric('Exit', exit ? cash(exit, 4) : '—')}${metric(paper ? 'Practice margin' : 'Margin funded', cash(margin, 2))}${metric('Last exposure / cap', ((lastOpen.value ?? lastOpen.notional ?? 0) / margin).toFixed(2) + '× / ' + leverage + '×')}${metric('Peak unrealised', Number.isFinite(peak) ? cash(peak, 6) : '—')}${metric('Worst unrealised', Number.isFinite(worst) ? cash(worst, 6) : '—')}${metric('Last liquidation', cash(lastOpen.liquidation, 3))}${metric('Threshold hit', confirmedLiquidation ? 'Yes' : 'Not observed')}${metric('Funding paid', funding == null ? '—' : cash(funding, 6))}${metric(
   'Trading fees',
   cash(
     fills.reduce((s, r) => s + r.fill!.fee, 0),
     6,
   ),
 )}${metric('Last initial margin', cash(lastOpen.margin, 4))}${metric('Trader rent', rent / 1e9 + ' SOL')}</div></div>
 <h3>${paper ? 'Practice fills' : 'Confirmed fills'}　 /　 UTC${fills.some(r=>r.execution)?' · local submission time':''}</h3><div class="table15"><table><thead><tr><th>Time</th><th>Side</th><th>Price</th><th>${market.symbol}</th><th>Fee</th><th>Latency</th><th>Signature</th></tr></thead><tbody>
 ${fills.map((r, i) => `<tr><td>${i + 1}　${clock(fillTime(r))}${r.clock === 'confirmation' ? '*' : ''}</td><td class="${cls(r.fill!.side === 'BUY' ? 1 : -1)}">${r.op === 'close' ? 'CLOSE · ' : ''}${r.fill!.side}</td><td>${cash(r.fill!.price, 5)}</td><td>${r.fill!.size}</td><td>${cash(r.fill!.fee, 6)}</td><td>${r.ms} ms</td><td>${paper ? 'Practice' : sigLink(r.sig, data.fork)}</td></tr>`).join('')}
 </tbody></table></div>${fills.some((r) => r.clock === 'confirmation') ? '<small>* Observed confirmation time. Block time unavailable.</small>' : ''}<p id="notice15"></p>${
   paper
     ? '<p>Simulated positions. No exchange orders submitted.</p>'
     : `<h3>Ride wallet　 /　 ${short(data.authority)}</h3>
 <p>Start ${cash(startBalance!.units / 1e6, 2)} + ${startBalance!.lamports / 1e9} SOL　→　Returned ${cash(returned / 1e6, 6)} USDC to ${short(data.player)}　→　End $0 + 0 SOL</p>
 <div class="ledger15">${log.map((r) => `<span>${r.op} ${r.error ? 'failed ' : ''}${sigLink(r.sig, data.fork)}</span>`).join('')}</div>`
 }</section>`
  if (demo && data.paper && riderAddress()) {
    const slot = document.createElement('div')
    roots.querySelector('.title15')!.after(slot)
    mountArena(slot, data)
  }
  notice(failures.join(' · '))
  chart = panel(market.symbol, started)
  chart.update(tape, lastOpen, log)
  el('again16').onclick = (e) => {
    e.preventDefault()
    void home(true)
  }
  el('menu16').onclick = () => void home()
  // A film editor needs the actual prices, controls and execution clock
  // for a synchronized chart. Keep the optional export local and exclude
  // the browser session, funding addresses, wallet balances and errors.
  if (!past && wantsVideo && ride?.capture && ride.inputs.length) {
    const run = ride
    const save = document.createElement('button')
    save.id = 'saveReplay18'
    save.textContent = 'Save replay data'
    save.title = 'Local JSON with gameplay, positions, market prices and public fill signatures'
    save.onclick = () => {
      const capture = {
        inputs: run.inputs, frames: run.frames, grades: run.grades, history: run.history,
        final: run.pose, marks: tape.marks ?? [], quality: run.world.quality,
      }
      const report = {
        paper: data.paper, fork: data.fork, genesis: data.genesis, venue: data.venue,
        world: data.world, symbol: data.symbol, decimals: data.decimals, leverage, margin,
        started, finished: data.finished, reason, lastOpen, samples: data.samples, bars: data.bars,
        log: fills.map(({ sig, op, slot, time, confirmedAt, ms, fill, execution }) =>
          ({ sig, op, slot, time, confirmedAt, ms, fill, execution })),
      }
      const file = new Blob([JSON.stringify({ capture, report })], { type: 'application/json' })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(file)
      link.download = 'pado-' + (paper ? 'practice' : data.fork ? 'local-fork' : 'mainnet') +
        '-' + data.symbol + '-' + started + '-replay.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    }
    el('menu16').parentElement!.style.flexWrap = 'wrap'
    el('menu16').before(save)
  }
  if (cfg.fork && !paper && !past) Object.assign(window, { padoProof: data,
    ...(ride?.capture ? { padoReplay: {inputs:ride.inputs,frames:ride.frames,grades:ride.grades,
      history:ride.history,final:ride.pose,marks,quality:ride.world.quality} } : {}) })
}
async function init() {
  if (demo) {
    cfg = { fork: false, live: false, genesis: '', player: '', jupiter: false }
    await mountain()
    openWallet = walletGate(landing)
    title(openWallet, badge(), landing)
    return
  }
  progress('Checking ride wallet', 8)
  try {
    cfg = await request<Config>('info')
  } catch (e) {
    serviceError = error(e)
    cfg = { fork: false, live: false, genesis: '', player: '', jupiter: false }
  }
  const prev = await savedRide()
  if (!prev) {
    await mountain()
    title(menu, badge())
    return
  }
  if (serviceError) throw Error('Reconnect the trading service to recover your open wallet. ' + serviceError)
  if (prev.genesis !== cfg.genesis && cfg.fork && !prev.real) {
    await savedRide(null)
    await mountain()
    title(menu, badge())
    return
  }
  real = prev.real
  roots.innerHTML =
    nav('RECOVERY') +
    '<section class="stage15"><h1>Open ride wallet</h1><code id="address15"></code><p id="notice15"></p><button id="withdraw15" class="cta15">Withdraw now</button></section>'
  el('address15').textContent = prev.authority
  wallet = new RideWallet(cfg, prev)
  if (prev.pending)
    el('notice15').innerHTML = 'Awaiting ' + prev.pending.op + ' · ' + sigLink(prev.pending.sig)
  el('withdraw15').onclick = () => void finish('Recovery')
}
init().catch((e) => {
  roots.innerHTML =
    '<section class="stage15"><h1>Trading unavailable</h1><p id="notice15"></p><a href="/">Return home</a></section>'
  notice(error(e))
})
