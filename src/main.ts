import {guide,introduce,outcome} from './guide'
import { readCap as priorCap } from './v12-score'
import { readCap } from './run-score'
import { skillHud } from './skill-ui'
import { RHYTHM, SKILLS, TRICK } from './skills'
import { motion } from './director'
import { bindClicks, padMenu, soundControls } from './interaction'
import { Shop } from './shop'
import { readSale } from './checkout'
import type { Look } from './catalog'
import { split } from './rival'
import { breakdown, points, percent, scoreLines } from './score'
import { runDivision, type Weekly } from './season'
import './race.css'
import './shop.css'
import './finish.css'
import { linesByWorld } from './courses/lines'
import { FrameGraph } from './perf'
import { defaultOrder, clamp } from './logic'
import { choices, gateTone } from './gates'
import { Lesson } from './lesson'
import {
  createIcons,
  Gamepad2,
  Trophy,
  Volume2,
  VolumeX,
  Settings,
  Wallet,
  ArrowRight,
  MountainSnow,
  Trees,
  Motorbike,
  Pause,
  Camera,
  Check,
  X,
} from 'lucide'
import { Run, remaining, pnl, type Mode, type Side, type Order } from './logic'
import { Feed, periods, type Period } from './feed'
import { plot } from './charts'
import { World } from './world'
import { tiers, type Quality } from './atmosphere'
import { Ticket, price } from './ticket'
import { Network, api, type Drop } from './network'
import { Session, historic, coins, modes, type Action, type Ghost, type Track, type Quote } from './replay'
import { Clip } from './clip'
import { garage, rank, ranks, skins, promote, saveGarage, shareCard, personal } from './progress'
import { ArenaWallet, post, txLink, networkName, comparison } from './wallet'
import { Sound } from './audio'
const $ = (id: string) => document.getElementById(id)!
const all = (query: string) => Array.from(document.querySelectorAll<HTMLElement>(query))
const icon = (name: string) => '<i data-icon="' + name + '"></i>'
function icons() {
  createIcons({
    icons: {
      Gamepad2,
      Trophy,
      Volume2,
      VolumeX,
      Settings,
      Wallet,
      ArrowRight,
      MountainSnow,
      Trees,
      Motorbike,
      Pause,
      Camera,
      Check,
      X,
    },
    nameAttr: 'data-icon',
  })
}
const windows = Object.keys(periods) as Period[]
const money = (n: number) =>
  n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
const signed = (n: number) => (n >= 0 ? '+' : '−') + money(Math.abs(n))
const clock = (t: number) => new Date(t).toISOString().slice(11, 19)
const duration = (t: number) => clock(t * 1000).slice(3)
const tint = (n: number) => (n >= 0 ? 'var(--green)' : 'var(--red)')
const feed = new Feed(refresh),
  audio = new Sound()
bindClicks(audio)
const wallet = new ArenaWallet()
$('connectWallet').insertAdjacentHTML('beforebegin', '<small id="clusterPill">' + networkName + '</small>')
setInterval(() => {
  if (wallet.active && !run)
    void wallet
      .quotes()
      .then(updateMarket)
      .catch(() => {})
}, 10000)
const ticket = new Ticket(feed),
  network = new Network()
let special: Track | undefined,
  challenge: Drop | undefined,
  session: Session | undefined,
  replay: Ghost | undefined,
  clip: Clip | undefined,
  pending: Action | null = null
let selected = 0,
  quality: Quality = 'Auto',
  world: World,
  run: Run | undefined,
  loading = false
let screen = 'home',
  modal = '',
  jump = false,
  acc = 0,
  last = 0,
  frames = 0,
  stamp = 0,
  fps = 0,
  tick = 0
const keys = new Set<string>()
const debug = new URLSearchParams(location.search)
if (debug.has('qa') && tiers.includes(debug.get('quality') as Quality)) quality = debug.get('quality') as Quality
$('guide14').onclick=guide
if (location.pathname==='/' && !debug.has('shop')) introduce()
// A direct challenge can start before Chrome has granted audio playback.
function resumeSound() {
  if (audio.ctx?.state === 'suspended') void audio.ctx.resume()
}
window.addEventListener('pointerdown', resumeSound)
window.addEventListener('keydown', resumeSound)
const riderId = localStorage.getItem('pado.rider') ?? crypto.randomUUID()
localStorage.setItem('pado.rider', riderId)
let attempt: string | undefined
let today: string | undefined
let rival: Ghost | undefined
let previousScore = 0,
  previousFlow = 1,
  deltaUntil = 0
const clean = debug.get('hud') === '0'
document.body.classList.toggle('noHud', clean)
function setAdvanced(on: boolean) {
  $('home').classList.toggle('advanced', on)
  $('advanced').setAttribute('aria-expanded', String(on))
  localStorage.setItem('pado.pro', on ? '1' : '0')
  $('advanced').textContent = 'Pro ' + (on ? '−' : '＋')
}
setAdvanced(localStorage.getItem('pado.pro') === '1')
$('advanced').onclick = () => setAdvanced(!$('home').classList.contains('advanced'))
void import('./heat-preview').then((m) => m.heatPreview($('preview10') as HTMLAnchorElement))
void import('./rollup')
  .then(async ({ pda, num, read, link }) => {
    const { rpc } = await import('./wallet')
    const key = pda('drop', num(Math.floor(Date.now() / 86400000)))
    const d = await read(rpc, 'dropSeed', key)
    if (!d?.slot || !Number(d.slot)) {
      $('drop10').textContent = 'VRF pending · Practice available'
      return
    }
    const sig = (await rpc.getSignaturesForAddress(key, { limit: 10 })).find(
      (r) => !r.err && r.slot === Number(d.slot),
    )
    const seed = new DataView(Uint8Array.from(d.random).buffer).getUint32(0, true)
    $('drop10').innerHTML =
      'Heat seed ' + (sig ? link(sig.signature, false, String(seed)) : String(seed)) + ' · Program verified'
  })
  .catch(() => {
    $('drop10').textContent = 'VRF unavailable · Practice only'
  })
const rideNow = $('rideNow') as HTMLButtonElement,
  practice = $('practice') as HTMLButtonElement
async function refreshDrop() {
  today = 'blind-' + Math.floor(Date.now() / 86400000)
  rideNow.disabled = practice.hidden = practice.disabled = false

  $('attemptText').textContent = ''
  const blind = $('blind11') as HTMLButtonElement
  $('rival').hidden = true
  try {
    const { taken, ghost } = await api<{ taken: boolean; ghost?: string }>('/featured?rider=' + riderId)
    blind.disabled = taken
    blind.textContent = taken ? 'Blind practice used today' : 'Blind practice (unranked)'
    $('rival').hidden = !ghost
    $('rival').textContent = ghost ? ghost + ' · Blind practice ghost' : ''
  } catch {
    blind.disabled = true
    blind.textContent = 'Blind practice unavailable'
  }
}
async function enterDrop(training: boolean) {
  if (loading || run || modal) return
  if (!today) return refreshDrop()
  try {
    rideNow.disabled = practice.disabled = true
    const data = training
      ? await api<{ track: Track; token?: string }>(
          '/featured?practice=1&side=' + simpleSide + '&leverage=' + ($('simpleLev') as HTMLInputElement).value + (debug.has('qa') && debug.has('slot') ? '&slot=' + debug.get('slot') : '') + '&rider=' + riderId,
        )
      : await api<{ track: Track; token: string }>('/attempt', {
          rider: riderId,
          track: today,
        })
    const track = data.track
    if (feed.symbol !== 'SOL' || special) market('SOL', '1h')
    if (!training) choose(0)
    attempt = data.token
    await begin(undefined, track)
    if (!run) void refreshDrop()
  } catch (error) {
    void refreshDrop()
    $('attemptText').textContent = (error as Error).message
  }
}
rideNow.onclick = () => location.assign('/heats?daily=1')
practice.onclick = () => document.querySelector('.desk')!.scrollIntoView({behavior:'smooth'})
$('blind11').onclick = () => void enterDrop(false)
void refreshDrop()
const graph = debug.get('perf') === '1' ? new FrameGraph() : undefined
let countdown = 0,
  slowUntil = 0,
  lastPass = -10,
  lastLoss = -10,
  lastChart = 0
let lesson: Lesson | undefined
const legend = $('legend') as HTMLSelectElement
const route = $('route') as HTMLSelectElement
const routeIndex = [0, 0, 0]
route.onchange = () => {
  routeIndex[selected] = +route.value
  updateMarket()
}
const start = $('start') as HTMLButtonElement
let simpleSide: Side = 'Long'
for (const btn of all('#call11 button'))
  btn.onclick = () => {
    simpleSide = btn.dataset.side as Side
    for (const b of all('#call11 button')) b.setAttribute('aria-pressed', String(btn === b))
  }
$('simpleLev').oninput = () => {
  const lev = Number(($('simpleLev') as HTMLInputElement).value)
  $('levLabel').textContent = lev + '× · Read up to ' + readCap(lev)
}
$('add11').onclick = () => {
  if (pending === null && run?.wallet.pos && !replay && !challenge && !session?.track.featured)
    pending = 'add'
}

const cards = $('cards'),
  shade = $('shade'),
  dialog = $('dialog')
const line = (label: string, value: string) =>
  '<div class="line"><b>' + label + '</b><span>' + value + '</span></div>'
function options(id: string, list: string[], value: string, fn: (i: number) => void) {
  $(id).innerHTML = list
    .map((k) => '<button class="' + (k === value ? 'active' : '') + '">' + k + '</button>')
    .join('')
  all('#' + id + ' button').forEach((b, i) => (b.onclick = () => fn(i)))
}
function choose(i: number) {
  if (loading) return
  selected = (i + 3) % 3
  route.innerHTML = linesByWorld[modes[selected]]
    .map(
      (line, i) =>
        '<option value="' +
        i +
        '">' +
        line.name +
        ' · ' +
        (line.stations.at(-1)![0] / 1000).toFixed(2) +
        ' km</option>',
    )
    .join('')
  route.value = String(routeIndex[selected])
  all('.card').forEach((a, n) => {
    a.classList.toggle('active', selected === n)
    a.setAttribute('aria-pressed', String(n === selected))
  })
  refresh()
}
function market(coin: string, period: Period) {
  if (loading) return
  if (wallet.active && coins.indexOf(coin) > 2) coin = 'BTC'
  const daily = special?.kind === 'daily'
  const historical = !legend.hidden
  special = undefined
  choice++
  choosing = false
  ticket.market(coin)
  options('coins', coins, coin, (i) => market(coins[i], period))
  options('periods', windows, period, (i) => market(coin, windows[i]))
  void feed.connect(coin, period)
  void selectTrack(historical ? 'legend' : daily ? 'daily' : 'live')
}
function refresh() {
  const archive = isArchive(session?.track ?? special) && (!wallet.active || !!session?.track.tape)
  $('error').hidden = feed.state !== 'error' || archive || (!!session && fresh(liveQuote()))
  start.disabled = loading || ($('home').classList.contains('advanced') && (choosing || (!feed.fresh && !archive)))
  if (run) return
  const bars = special?.bars ?? feed.candles.slice(-periods[feed.period])
  $('pair').textContent = feed.symbol + '/pUSD'
  const status = feed.fresh ? 'LIVE' : feed.state === 'loading' ? 'SYNC' : 'OFFLINE'
  all('.live')[0].innerHTML = '<b></b>' + status
  all('#home .price')[0].textContent = archive
    ? '$' + price(bars[0]?.c)
    : feed.fresh
      ? '$' + price(feed.price!)
      : '—'
  if (archive) all('.live')[0].textContent = 'REPLAY'
  for (const el of [$('change')]) {
    el.textContent = feed.fresh ? signed(feed.change) + '%  24h' : ''
    el.style.color = tint(feed.change)
  }
  $('source').textContent =
    'Binance market data  ·  1m candles  ·  ' +
    (feed.fresh
      ? 'Updated ' + clock(feed.updated) + ' UTC'
      : feed.state === 'loading'
        ? 'Connecting…'
        : 'Feed unavailable')
  if (wallet.active && special?.kind === 'daily') {
    $('source').textContent = 'Daily practice · Binance candles'
  }
  if (archive) {
    $('source').textContent = special?.label ?? 'Recorded Binance candles'
    $('change').textContent = ''
  }
  if (!feed.fresh && !archive) {
    audio.mute()
    if (!run) for (const el of all('.card canvas')) (el as HTMLCanvasElement).width = 0
    return
  }
  if (!run) {
    all('.card canvas').forEach((a, i) =>
      plot(a as HTMLCanvasElement, bars, i === selected ? '#c2ff46' : '#f2f7ff'),
    )
  }
}
cards.innerHTML = modes
  .map(
    (m, i) =>
      `<button class="card" aria-label="${m}"><span class="art" style="--idx:${i}"><img src="/preview-${m}.jpg" alt=""></span><div class="row"><span class="index">0${i + 1}</span><span class="check">${icon('check')}</span></div><div><div class="sport">${icon(['mountain-snow', 'trees', 'motorbike'][i])}${['Snowboard', 'Mountain bike', 'Enduro'][i]}</div><h2>${m}</h2><canvas></canvas></div></button>`,
  )
  .join('')
all('.card').forEach((a, i) => {
  a.onclick = () => choose(i)
  a.ondblclick = () => start.click()
})
function soundUI() {
  all('[data-audio]').forEach((a) => {
    a.innerHTML = icon(audio.muted ? 'volume-x' : 'volume-2')
    a.onclick = () => {
      audio.muted = !audio.muted
      soundUI()
    }
  })
  icons()
}
$('retry').onclick = () => feed.connect(feed.symbol, feed.period)
window.addEventListener('resize', refresh)
let previousFocus: HTMLElement | null = null
function popup(id: string, title: string, body: string, closable = true) {
  if (!modal) previousFocus = document.activeElement as HTMLElement
  modal = id
  shade.hidden = false
  audio.mute()
  keys.clear()
  jump = false
  dialog.innerHTML =
    (closable ? '<button class="close" title="Close">' + icon('x') + '</button>' : '') +
    '<h3>' +
    title +
    '</h3>' +
    body
  icons()
  const closeBtn = dialog.querySelector<HTMLButtonElement>('.close')
  if (closeBtn) closeBtn.onclick = back
  dialog.scrollTop = 0
  $('home').inert = $('hud').inert = true
  dialog.tabIndex = -1
  dialog.setAttribute('aria-label', dialog.querySelector('h3')?.textContent ?? 'Pado')
  dialog.focus({ preventScroll: true })
}
function close() {
  modal = ''
  shade.hidden = true
  $('hud').inert = false
  $('home').inert = shop.active
  if (shop.active) void shop.open(shop.page)
  if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
  last = performance.now()
}
function back() {
  if (modal === 'settling') return
  if (modal === 'results') home()
  else if (run && modal !== 'pause') pause()
  else close()
}
function walletMenu() {
  if (!loading && !run) void wallet.show(popup, close)
}
$('connectWallet').onclick = $('modeTag').onclick = walletMenu
wallet.changed = () => {
  const p = wallet.profile
  const enabled = wallet.active
  document.body.classList.toggle('arena', enabled)
  const chip = $('connectWallet')
  chip.querySelector('b')!.textContent = p
    ? p.handle
      ? '@' + p.handle
      : p.address.slice(0, 5) + '…' + p.address.slice(-4)
    : 'Connect wallet'
  chip.setAttribute('aria-label', p ? 'Wallet profile' : 'Connect wallet')
  $('modeTag').classList.toggle('enabled', enabled)
  $('modeTag').textContent = enabled
    ? 'Practice (unranked) · ' + networkName + ' · pUSD play money, no value'
    : 'Practice · 10,000 pUSD'
  if (enabled && ticket.vault === undefined) {
    ticket.percent = 0
    ;($('amount') as HTMLInputElement).value = '100'
  }
  ticket.vault = enabled ? p?.vault : undefined
  if (enabled) {
    // Keep the rider’s Pro preference when connecting a wallet.
    for (const id of ['tp', 'sl']) ($(id) as HTMLInputElement).value = ''
    ;($('margin') as HTMLSelectElement).value = 'Isolated'
    ;($('reduce') as HTMLInputElement).checked = false
    ;($('unit') as HTMLSelectElement).selectedIndex = 0
    if (ticket.spot && ticket.side === 'Short') ticket.choose('Long')
    if (!run && coins.indexOf(feed.symbol) > 2) market('SOL', feed.period)
    else if (!run && !legend.hidden) void selectTrack('daily')
  }
  if (!run) {
    start.textContent = 'RIDE'
    refresh()
    updateMarket()
  }
}
function help() {
  guide()
}
function settings() {
  popup(
    'options',
    'Settings',
    '<small>Render quality</small><div id="quality" class="switch"></div><p>Auto adjusts resolution and effects as you ride. Ultra increases detail and shadow resolution. Phone reduces draw distance and effects.</p>' +
      line('Volume', '<input type="range" min="0" max="100" id="volume10" aria-label="Game volume">') +
      line('Sound', '<button data-audio aria-label="Toggle sound"></button>'),
  )
  soundControls(audio)
  options('quality', [...tiers], quality, (i) => {
    quality = tiers[i]
    if (world) {
      world.chooseQuality(quality)
    }
    settings()
  })
  soundUI()
}
function pause() {
  if (!run || screen !== 'ride') return
  popup(
    'pause',
    'Run paused',
    '<small>' +
      run.course.mode +
      ' · ' +
      (session?.track.featured === 'ranked' ? 'Blind descent' : feed.symbol + ' / ' + feed.period) +
      '</small><p>Ride time is frozen. Live market prices continue to update.</p><button id="resume" class="primary">Resume</button><button data-help class="secondary">Controls</button><button data-options class="secondary">Settings</button><button id="end" class="secondary">End run' +
      (run.wallet.pos && remaining(run.wallet.pos, run.time) > 1e-7 ? ' · forfeit stake' : '') +
      '</button>',
  )
  $('resume').onclick = close
  $('end').onclick = () => finish()
  if (session?.track.arena && !replay && !challenge) {
    $('end').textContent = 'Cash out at Pyth · no early hold bonus'
    $('end').onclick = () => {
      close()
      finish()
    }
  }
}
document.addEventListener('click', (e) => {
  const el = e.target as Element
  if (el.closest('[data-help]')) help()
  if (el.closest('[data-options]')) settings()
  if (el === shade) back()
})
$('pause').onclick = pause
$('camera').onclick = () => {
  if (!world) return
  if (world.run.course.mode === 'Avalanche') {
    world.director.shot =
      world.director.shot === 'chase' ? 'reverse' : world.director.shot === 'reverse' ? 'helmet' : 'chase'
    world.first = world.director.shot === 'reverse'
  } else world.first = !world.first
}
$('ladder').onclick = async () => {
  popup('ladder', 'Weekly ladder', '<p>Loading weekly results…</p>')
  try {
    const rows = await api<
      {
        me: boolean
        name: string
        best: number
        runs: number
        division: string
      }[]
    >('/ladder?rider=' + riderId)
    if (modal !== 'ladder') return
    const mine = rows.find((r) => r.me)
    const divisions = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond'],
      cuts = [-Infinity, 350, 600, 800, 1000]
    const reference = mine ? runDivision(mine.best, 5) : undefined
    const current = reference ? divisions.indexOf(reference) : -1
    const zones = divisions
      .map((name, i) => {
        const zone =
          current < 0 ? 'Unplaced' : i > current ? 'Promotion' : i < current ? 'Relegation' : 'Hold'
        const band = (i ? cuts[i] : 'Below 350') + (i === 4 ? '+' : i ? '–' + (cuts[i + 1] - 1) : '')
        return (
          '<div class="zone ' +
          zone +
          '"><b>' +
          name +
          '</b><span>' +
          band +
          '</span><small>' +
          zone +
          '</small></div>'
        )
      })
      .reverse()
      .join('')
    popup(
      'ladder',
      'Weekly ladder',
      '<p>Monday to Sunday · Best practice score · Five finishes to place</p>' +
        '<h4>' +
        (mine
          ? mine.division +
            '  /  ' +
            mine.runs +
            (mine.runs === 1 ? ' finish' : ' finishes') +
            (mine.runs < 5 ? ' · On track for ' + reference : '')
          : 'Unplaced · 0 of 5 finishes') +
        '</h4>' +
        '<progress aria-label="Finishes toward placement" max="5" value="' +
        Math.min(5, mine?.runs ?? 0) +
        '"></progress>' +
        zones +
        '<p>Zones are relative to your division. During placement the bands use your current best.</p>' +
        (rows
          .map((r, i) =>
            line('#' + (i + 1) + '  ' + r.name + (r.me ? ' · You' : ''), r.division + '  ' + points(r.best)),
          )
          .join('') ||
          '<p>No practice finishes yet this week.</p><button class="primary" id="findDrop">View today’s Drop</button>'),
    )
    if ($('findDrop'))
      $('findDrop').onclick = () => {
        close()
        rideNow.focus()
      }
  } catch {
    if (modal === 'ladder') popup('ladder', 'Weekly ladder', '<p>The local board is unavailable.</p>')
  }
}
function records() {
  try {
    return JSON.parse(localStorage.getItem('pado.runs.v6') || '[]') as {
      mode: Mode
      coin: string
      distance: number
      score: number
      survival: number
      balance: number
      date: number
    }[]
  } catch {
    return []
  }
}
$('records').onclick = () => {
  const rows = records()
  popup(
    'records',
    'Ride records',
    '<small>Best Run Score</small><div class="summary">' +
      points(rows.length ? Math.max(...rows.map((r) => r.score ?? 0)) : 0) +
      ' pts' +
      '</div>' +
      (rows.length
        ? rows
            .map((r) =>
              line(
                r.mode + ' · ' + r.coin,
                points(r.score ?? 0) + ' pts · ' + Math.floor(r.survival ?? 0) + 's · ' + money(r.balance),
              ),
            )
            .join('')
        : '<p>Finish a run to save your first result.</p>') +
      (wallet.profile ? '<div id="chainHistory">Loading confirmed transactions…</div>' : ''),
  )
  if (wallet.profile)
    void wallet
      .records()
      .then((html) => {
        if (modal === 'records')
          $('chainHistory').innerHTML =
            '<p>Confirmed · ' + networkName + '</p>' + (html || 'No transactions yet.')
      })
      .catch(() => {
        if (modal === 'records') $('chainHistory').textContent = 'History unavailable'
      })
}
function toggleBook(show: boolean) {
  if (!run || (show && (run.wallet.v14 || challenge || session?.track.featured))) return
  $('ticket').hidden = !show
  if (show) {
    updateMarket()
    $('ticket').scrollTop = run.wallet.pos ? $('position').offsetTop - 135 : 0
  } else (document.activeElement as HTMLElement)?.blur()
}
$('book').onclick = () => toggleBook(!!$('ticket').hidden)
$('hideBook').onclick = () => toggleBook(false)
function place(a: Action) {
  if (replay || modal || lesson || challenge || (session?.track.featured && !(run?.wallet.v14 && a === 1))) return
  if(run?.wallet.v14 && a!==1) return
  if (session?.track.arena) {
    if (a === 1 && run?.wallet.pos && run.time > 0) finish()
    return
  }
  if (!run) {
    if (typeof a === 'object') void begin(a)
    return
  }
  if (pending === null) {
    pending = a
    audio.pulse(a === 'bank' ? 860 : 620, 0.19, 0.19)
    toggleBook(false)
  }
}
ticket.submit = place
$('cash14').onclick = $('exit8').onclick = $('quickClose').onclick = () => place(1)
const shop = new Shop(
  wallet,
  walletMenu,
  classicGarage,
  async (mode, look) => {
    choose(modes.indexOf(mode))
    try {
      const track = await api<Track>('/course?kind=daily&coin=SOL&count=60')
      await begin(undefined, { ...track, id: 'local', label: 'Kit practice' }, look)
    } catch {
      popup('trial', 'Practice unavailable', '<p>Check the course service and try again.</p>')
    }
  },
  (mode) => {
    choose(modes.indexOf(mode))
    void begin()
  },
)
$('shopOpen').onclick = () => {
  if (!loading && !modal) void shop.open()
}
$('garage').onclick = () => {
  if (!loading && !modal) {
    shop.mode = modes[selected]
    void shop.open('garage')
  }
}
function openOffer() {
  if (run || modal || loading || shop.busy) return
  shop.sale = readSale()
  if (shop.sale) {
    void shop.open()
    shop.detail(shop.sale.id)
  } else if (shop.active) void shop.open()
}
window.addEventListener('hashchange', openOffer)
openOffer()
if (new URLSearchParams(location.search).has('shop') && !shop.active) void shop.open()
function classicGarage() {
  if (wallet.active) return walletMenu()
  popup(
    'garage',
    'Garage',
    line('Rider rank', rank() + ' · ' + money(garage.earned) + ' pts earned') +
      '<p>Boards, bikes & suits · Colourways only</p><input id="nickname" maxlength="16" aria-label="Ghost name"><label>Enduro number <input id="raceNumber" type="number" min="1" max="999"></label>' +
      skins
        .map(
          (skin, i) =>
            '<button data-skin="' +
            i +
            '" class="secondary" ' +
            (i < ranks.length && rank() <= i ? 'disabled' : '') +
            '>' +
            skin +
            (i === garage.skin ? ' ✓' : i < ranks.length && rank() <= i ? ' · ' + ranks[i] + ' pts' : '') +
            '</button>',
        )
        .join('') +
      '<p>Trophies</p>' +
      garage.trophies.map((t) => line('◆', t)).join('') +
      (garage.trophies.length
        ? ''
        : '<p>Finish a Daily Candle or Black Swan with a settled hold and no crashes.</p>'),
  )
  const name = $('nickname') as HTMLInputElement
  const num = $('raceNumber') as HTMLInputElement
  num.value = String(garage.number ?? 27)
  num.onchange = () => {
    garage.number = clamp(Math.round(+num.value || 27), 1, 999)
    num.value = String(garage.number)
    saveGarage()
  }
  name.value = garage.name
  name.oninput = () => {
    garage.name = name.value.replace(/[^a-z0-9 _-]/gi, '').trim() || 'Rider'
    saveGarage()
  }
  all('[data-skin]').forEach(
    (el, i) =>
      (el.onclick = () => {
        garage.skin = i
        saveGarage()
        classicGarage()
      }),
  )
}
function home() {
  close()
  screen = 'home'
  run = undefined
  session = undefined
  replay = undefined
  clip?.stop()
  clip = undefined
  attempt = undefined
  void refreshDrop()
  lesson = undefined
  $('lesson').hidden = true
  $('challengeProof').hidden = true
  $('arenaBadge').hidden = true
  $('book').hidden = false
  start.textContent = 'RIDE'
  $('hud').classList.remove('loss', 'training')
  $('countdown').hidden = true
  ticket.run = undefined
  ticket.historical = false
  world?.clear()
  $('dock').append($('ticket'))
  $('ticket').hidden = false
  $('ticket').scrollTop = 0
  $('home').hidden = false
  $('hud').hidden = true
  if (challenge) {
    challenge = undefined
    const url = new URL(location.href)
    url.pathname = '/'
    url.searchParams.delete('challenge')
    history.replaceState(null, '', url)
  }
  refresh()
  updateMarket()
}
type Receipt = Awaited<ReturnType<ArenaWallet['settle']>>
async function victory(s: Session) {
  world.first = false
  world.director.shot = 'orbit'
  const start = performance.now()
  let sampled = -100
  shade.style.visibility = 'hidden'
  $('hud').classList.add('victory9')
  if (!audio.muted) audio.pulse(330, 0.1, 0.55, 0, 2)
  try {
    while (performance.now() - start < 1650) {
      await new Promise(requestAnimationFrame)
      const now = performance.now()
      world.victory = Math.min(1, (now - start) / 1650)
      world.director.progress = world.victory
      world.draw(0.016)
      if (now - sampled >= 48) {
        clip?.capture($('world') as HTMLCanvasElement, s, true)
        sampled = now
      }
    }
  } finally {
    world.victory = -1
    world.director.shot = 'chase'
    shade.style.visibility = ''
    $('hud').classList.remove('victory9')
  }
}
function finish() {
  if (!run || screen !== 'ride' || !session) return
  const s = session
  const ledger = s.result()
  if (!replay && !challenge && s.track.featured === 'ranked') localStorage.setItem('pado.coached', '1')
  $('runScore').textContent = points(ledger.score)
  const celebrate =
    !replay && !motion.matches && !run.crash && !wallet.liquidated && !ledger.trades.at(-1)?.lost
  screen = 'settling'
  const animation = celebrate ? victory(s) : Promise.resolve()
  void animation.then(() => clip?.stop())
  if (!s.track.arena || replay || challenge) {
    void animation.then(() => results())
    return
  }
  const submit = async (retry = false) => {
    const lost = ledger.trades[0]?.lost
    popup(
      'settling',
      lost ? 'Checking crash<em>.</em>' : 'Cashing out<em>.</em>',
      '<div class="walletMeta"><i></i> Solana · ' +
        networkName +
        '</div><p>Checking the ride and waiting for confirmation.</p><div class="prices8" id="cashPrices">Entry · ' +
        comparison(wallet.entry, ledger.trades[0]?.entry ?? 0) +
        '<br>Exit · Waiting for confirmation</div><small>pUSD · Play money, no value</small>' +
        wallet.ledger,
      false,
    )
    try {
      if (!ledger.trades.length && s.track.arena?.gateEntry) {
        await wallet.cancelEmpty()
        home()
        return
      }
      const receipt = await wallet.settle(
        {
          kit: kitToken,
          track: s.track.id,
          mode: s.run.course.mode,
          preset: s.track.preset,
          frames: s.frames,
          result: ledger,
          name: garage.name,
        },
        retry,
      )
      await animation
      const { detail } = receipt
      const account = s.run.wallet
      account.balance = wallet.profile!.vault
      account.score = detail.score
      const trade = account.trades[0]
      Object.assign(trade, {
        basePoints: detail.basePoints,
        marketPoints: detail.marketPoints,
        ridePoints: detail.ridePoints,
        change: detail.change,
        net: detail.net,
        score: detail.score,
        entry: detail.entry,
        exit: detail.exit,
        funding: detail.funding,
        move: detail.net + detail.fees + detail.funding,
        lost: detail.outcome !== 'survived',
        reason:
          detail.outcome === 'liqPrice'
            ? 'LIQ_PRICE'
            : detail.outcome === 'liqCrash'
              ? 'LIQ_CRASH'
              : 'SURVIVED',
        bonus: detail.bonus,
        fee: detail.fees,
        at: detail.entryTime * 1000,
        end: detail.time * 1000,
      })
      results(receipt)
    } catch (e) {
      await animation
      popup(
        'settling',
        'Unsettled<em>.</em>',
        '<p id="settleError"></p><button id="retrySettle" class="primary">Retry settlement</button><button class="secondary" id="leaveLocked">Return to profile</button>',
        false,
      )
      $('settleError').textContent = e instanceof Error ? e.message : 'Check the RPC connection'
      $('retrySettle').onclick = () => void submit(true)
      $('leaveLocked').onclick = async () => {
        await wallet.refresh().catch(() => {})
        home()
        walletMenu()
      }
    }
  }
  void submit()
}
function results(receipt?: Receipt) {
  if (!run || !session) return
  if (lesson) {
    home()
    return
  }
  const s = session,
    r = run,
    a = r.wallet,
    result = s.result()
  screen = 'results'
  clip?.stop()
  if (replay) {
    popup(
      'results',
      'Replay complete',
      line('Run Score', points(result.score) + ' pts') +
        '<button class="primary" id="menu">Mode select</button>',
      false,
    )
    $('menu').onclick = home
    return
  }
  if (!receipt && !trying) promote(s)
  const saved = {
    mode: r.course.mode,
    coin: s.track.coin,
    distance: r.d,
    balance: a.balance,
    date: Date.now(),
    score: result.score,
    survival: result.survival,
  }
  try {
    localStorage.setItem(
      'pado.runs.v6',
      JSON.stringify(
        [saved, ...records()]
          .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || b.survival - a.survival)
          .slice(0, 15),
      ),
    )
  } catch {}
  const survived = Math.max(0, result.survival)
  const grid =
    shareCard(s) +
    (receipt ? '\nVerified run · tx ' + receipt.signature + '\npUSD · play money, no value' : '')
  const base = s.track.arena?.balance ?? 10000
  const pb = personal(s.track.id, r.course.mode)
  const practiceBoard = s.track.featured === 'practice'
  const total = scoreLines(a.trades, practiceBoard ? result.score : undefined)
  if (a.v11) {
    const last = a.trades.at(-1)
    total.market = last?.marketPoints ?? 0
    total.riding = result.score - total.market
    total.total = result.score
    total.flow = total.deductions = 0
  }
  const compare = rival
    ? '<div class="headToHead"><div><small>' +
      (challenge && duelRider ? duelRider : 'YOU') +
      '</small><b>' +
      points(result.score) +
      '</b></div><div><small>' +
      rival.name +
      '</small><b>' +
      points(rival.score) +
      '</b></div><div><small>GAP</small><b>' +
      points(result.score - rival.score) +
      ' pts</b></div></div>'
    : ''
  const pbText = pb ? points(result.score - pb.score) + ' vs PB' : 'First finish'
  const ledger = a.trades
    .map((t) =>
      line(
        t.side + ' ' + t.leverage + '× · ' + t.reason + '<br>' + signed(t.net) + ' pUSD',
        price(t.entry) +
          ' → ' +
          price(t.exit) +
          '<br>' +
          clock(t.at) +
          ' → ' +
          clock(t.end) +
          '<br>Market ' +
          signed(t.move) +
          ' · Fees ' +
          money(t.fee) +
          ' · Funding ' +
          signed(t.funding) +
          '<br>' +
          points(t.marketPoints ?? 0) +
          ' market pts · ' +
          points(t.ridePoints ?? 0) +
          ' ride pts',
      ),
    )
    .join('')
  const timeline = result.gates
    .map(
      (g) =>
        '<li><time>' +
        duration(g.time) +
        '</time><b>' +
        (g.kind === 'Open'
          ? g.side === 'Long'
            ? 'BUY ▲'
            : 'SHORT ▼'
          : g.kind === 'Cash-out'
            ? 'BANK'
            : g.kind === 'PROTECT'
              ? 'CARVE'
              : g.kind) +
        '</b><span>' +
        price(g.price) +
        '</span></li>',
    )
    .join('')
  popup(
    'results',
    'Finish',
    `
   <section class="finish">
    <div id="freeze"></div>
    <div class="finishCopy">
      ${a.v14 && a.trades.length ? '<p class="summary14">'+outcome(s.track.coin, a.trades.at(-1)!.side==='Long'?1:2,a.trades.at(-1)!.entry,a.trades.at(-1)!.exit,a.trades.reduce((n,t)=>n+t.net,0),total.riding,total.market,r.crashes?3:r.liquidated>=0?2:1)+'</p>':''}
      <div id="reveal" hidden></div>
      <div class="eyebrow"><b></b>${r.course.mode} &nbsp; / &nbsp; <span id="finishCoin">${s.track.coin === '?' ? 'BLIND' : s.track.coin}</span> &nbsp; / &nbsp; ${practiceBoard ? 'PRACTICE' : 'RUN SCORE'}</div>
      <div class="total">${result.score.toLocaleString('en-US')} <em>PTS</em></div>
      <div class="pb">${pbText} &nbsp; · &nbsp; ${Math.floor(r.d)} m &nbsp; · &nbsp; ${duration(survived)} clean</div>
      <div id="weekly">${practiceBoard ? 'Practice (unranked)' : receipt ? 'Practice (unranked) · ' + networkName + ' · pUSD' : challenge ? 'Friend challenge' : 'Checking division…'}</div>
      <div id="scoreLines">
      ${line(a.v11 ? 'Ride · max 700' : 'Riding', points(total.riding))}
      ${line(a.v11 ? 'Read · max ' + (a.v12 ? (a.v13 ? readCap : priorCap)(a.trades.at(-1)?.leverage ?? 1) : 300) : 'Read bonus', points(total.market))}
      ${a.v11 ? '' : line('Gate Flow ×' + Math.max(1, ...a.trades.map((t) => t.flow ?? 1)).toFixed(2), points(total.flow))}
      ${a.v11 ? '' : line('Deductions' + (total.cause ? ' · ' + total.cause : ''), total.deductions ? points(total.deductions) : '0')}
      ${line('Total', points(total.total) + ' pts')}
      </div>
      <div class="balance">Wallet &nbsp; ${signed(a.balance - base)} pUSD &nbsp; · &nbsp; ${money(a.balance)} available</div>
      ${receipt ? '<div id="outcome" class="walletMeta">' + a.trades[0].reason + ' · Solana ' + networkName + '</div>' : ''}
      ${compare}
    </div>
   </section>
   <div class="finishBody">
    <ol id="timeline">${timeline || '<li><b>' + r.clean + ' landings · ' + r.misses + ' near misses · ' + r.saves + ' saves</b></li>'}</ol>
    <div class="finishActions">
       <button class="primary" id="again">Ride again</button>
       <button id="share" disabled>Challenge friend</button>
       <button id="clip" disabled>Share clip</button>
    </div>
    <div class="challengeTarget"><span>CHALLENGE FRIENDS</span> Score to beat &nbsp; <b>${result.score.toLocaleString('en-US')} pts</b></div>
    <div class="finishInfo"><span id="verified">Checking replay…</span>
     <input id="link" aria-label="Challenge link" readonly hidden>
     <button id="watch">Replay</button><button id="menu">Mode select</button>
    </div>
    <details class="receipts"><summary>Trade history · ${s.track.coin === '?' ? 'Drop clock' : 'UTC'}</summary>${practiceBoard ? '<p>Run Score ' + points(a.score) + '</p>' : ''}${ledger || '<p>No trades opened.</p>'}<div id="shareGrid"></div></details>
    ${receipt ? '<div class="prices8">Entry · ' + comparison(receipt.detail.entry, receipt.detail.displayEntry) + '<br>Exit · ' + comparison(receipt.detail.exit, receipt.detail.displayExit) + '</div><p>Wallet transactions · ' + networkName + '</p><div id="runTx">' + wallet.ledger + '</div>' : ''}
    <div id="leaders"></div>
   </div>`,
    false,
  )
  $('runScore').textContent = points(result.score)
  if (!motion.matches) {
    const lines = all('#scoreLines .line')
    const amounts = [total.riding, total.market, total.flow, total.deductions]
    let sum = 0
    const score = dialog.querySelector<HTMLElement>('.total')!
    const diff = result.score - previousScore
    if (diff)
      score.insertAdjacentHTML(
        'afterend',
        '<div class="settleDelta">Final change ' + points(diff) + ' pts</div>',
      )
    lines.forEach((item, i) => {
      item.animate(
        [
          { opacity: 0, translate: '0 5px' },
          { opacity: 1, translate: '0 0' },
        ],
        { duration: 190, delay: i * 145, fill: 'backwards', easing: 'ease-out' },
      )
      sum += amounts[i] ?? 0
      const value = i === lines.length - 1 ? result.score : sum
      if (diff)
        setTimeout(() => {
          if (score.isConnected) score.firstChild!.textContent = value.toLocaleString('en-US') + ' '
        }, i * 145)
    })
  }
  if (clip) $('freeze').append(clip.freeze)
  $('shareGrid').textContent = grid
  const mode = r.course.mode
  const ghost: Ghost = {
    id: 'personal',
    look: world.look,
    name: garage.name,
    frames: s.frames,
    score: result.score,
    survival: survived,
  }
  const copy = $('share') as HTMLButtonElement
  const status = $('verified')
  const share = (link = '') => {
    copy.disabled = false
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(($('shareGrid').textContent || grid) + (link ? '\n' + link : ''))
        copy.textContent = 'Copied ✓'
      } catch {
        ;($('link') as HTMLInputElement).select()
      }
    }
  }
  const recording = clip
  let ready!: (value: string) => void
  const codeReady = new Promise<string>((resolve) => (ready = resolve))
  const board = $('leaders')
  if (s.track.id !== 'local') {
    const rider = localStorage.getItem('pado.rider') ?? crypto.randomUUID()
    localStorage.setItem('pado.rider', rider)
    const verified: Promise<{
      id: string
      reveal?: { coin: string; label: string; date: string }
      weekly?: Weekly
      code: string
      place?: number
      total: number
      percentile?: number
    }> = receipt
      ? Promise.resolve(receipt.ranking)
      : api('/runs', {
          kit: kitToken,
          rider,
          attempt,
          preset: s.run.gates.preset,
          track: s.track.id,
          frames: s.frames,
          mode,
          result,
          name: garage.name,
        })
    void verified
      .then((data) => {
        ready(data.code)
        personal(s.track.id, mode, { ...ghost, id: data.id })
        if (s !== session || screen !== 'results') return
        if (data.reveal) {
          const event = data.reveal
          $('reveal').hidden = false
          $('reveal').textContent = 'You just rode ' + event.date + ' · ' + event.label
          $('finishCoin').textContent = event.coin
          s.track.label = event.label
          s.track.coin = event.coin
          saved.coin = event.coin
          const rows = records()
          const record = rows.find((x) => x.date === saved.date)
          if (record) {
            record.coin = event.coin
            localStorage.setItem('pado.runs.v6', JSON.stringify(rows))
          }
          $('shareGrid').textContent = shareCard(s)
        }
        const w = data.weekly
        if (w)
          $('weekly').textContent =
            w.runs < 5
              ? 'Placement   ' + w.runs + '/5 · Weekly best ' + points(w.best)
              : w.division + ' · Weekly best ' + points(w.best)
        else if (!practiceBoard && !receipt && !challenge)
          $('weekly').textContent = 'Unplaced · Finish a full hold'
        status.textContent =
          (receipt ? 'Verified on-chain' : 'Local run') +
          (data.place === 1 && s.track.featured === 'ranked'
            ? ' · You’re first today'
            : data.place
              ? ' · #' + data.place + ' of ' + data.total
              : receipt
                ? ' · Outside the daily top 50'
                : ' · ' + data.total + ' finishes')
        const path = '/c/' + data.code
        const el = $('link') as HTMLInputElement
        el.hidden = false
        el.value = path
        el.onclick = () => el.select()
        share(location.origin + path)
        const renderBoard = (onChain: boolean) =>
          void getLeaders(s.track, mode, onChain).then((leaders) => {
            board.innerHTML =
              '<button id="verifiedFilter" aria-pressed="' +
              onChain +
              '">On-chain only ' +
              (onChain ? '✓' : '') +
              '</button><p>' +
              (onChain
                ? 'Practice (unranked) · On-chain receipt'
                : practiceBoard
                  ? 'Practice (unranked)'
                  : 'Run Score') +
              '</p>' +
              leaders
                .map((g, i) =>
                  line(
                    i + 1 + ' · ' + g.name + (g.signature ? ' · ' + txLink(g.signature) : ''),
                    points(g.score) + ' pts' + (onChain ? '' : ' · ' + Math.floor(g.survival) + 's'),
                  ),
                )
                .join('')
            board.querySelector<HTMLButtonElement>('#verifiedFilter')!.onclick = () => renderBoard(!onChain)
          })
        renderBoard(!!receipt)
      })
      .catch((e) => {
        ready('')
        $('weekly').textContent = 'Unranked'
        status.textContent = 'Unranked · ' + e.message
        copy.textContent = 'Copy result'
        share()
      })
  } else {
    ready('')
    $('weekly').textContent = 'Local practice'
    status.textContent = 'Local run · practice'
    copy.textContent = 'Copy result'
    share()
  }
  const download = $('clip') as HTMLButtonElement
  if (recording)
    void codeReady
      .then((code) => recording.encode(s, code, receipt?.signature))
      .then((blob) => {
        download.disabled = false
        download.textContent = 'Share clip'
        download.onclick = async () => {
          const a = document.createElement('a')
          a.href = URL.createObjectURL(blob)
          a.download = 'pado-' + mode + '.webm'
          a.click()
          setTimeout(() => URL.revokeObjectURL(a.href), 30000)
        }
      })
      .catch(() => (download.textContent = 'Clip unavailable'))
  if (trying) {
    $('watch').hidden = true
    $('again').textContent = 'Back to item'
  }
  $('watch').onclick = () => {
    const track = { ...s.track, preset: r.gates.preset, tape: s.tape }
    home()
    replay = ghost
    void begin(undefined, track)
  }
  $('again').onclick = () => {
    if (trying) {
      home()
      void shop.open('detail')
    } else retryRun(s)
  }
  $('menu').onclick = home
}
const getLeaders = (track: Track, mode: Mode, onChain = false) =>
  api<Ghost[]>(
    '/leaders?id=' + encodeURIComponent(track.id) + '&mode=' + mode + (onChain ? '&verified=1' : ''),
  ).catch(() => [])
function fresh(q?: Quote) {
  return !!q && Date.now() - q.t < 15500
}
function isArchive(track?: Track) {
  return (track?.kind === 'daily' && !track.arena) || !!track?.tape
}
function liveQuote() {
  if (session?.track.id === 'local')
    return feed.fresh
      ? {
          t: feed.updated,
          spot: feed.price!,
          mark: feed.price!,
          bar: feed.candles.at(-1),
          micro: feed.micro.closed,
          forming: feed.micro.forming,
          tradeTime: feed.micro.time,
          median: feed.median,
        }
      : undefined
  return network.quotes[feed.symbol]
}
function updateMarket() {
  const track = session?.track ?? special
  const q = network.quotes[feed.symbol]
  ticket.historical = isArchive(track) && (!wallet.active || !!track?.tape)
  ticket.recordedTicks = !!track?.tape && track.kind !== 'daily'
  ticket.quote = ticket.historical
    ? (session?.quote() ?? track?.tape?.[0][1] ?? historic(track!, 0))
    : fresh(liveQuote())
      ? liveQuote()
      : undefined
  ticket.oracle = wallet.active ? wallet.oracles.find((x) => x.coin === feed.symbol) : undefined
  for (const [i, b] of all('#coins button').entries()) {
    const info = wallet.oracles.find((x) => x.coin === coins[i])
    ;(b as HTMLButtonElement).disabled = !!(wallet.active && info && !info.enabled)
    b.title = wallet.active && info && !info.enabled ? (info.reason ?? 'Market disabled') : ''
  }
  if (!$('ticket').hidden) ticket.render()
  const event = network.events.find((e) => e.coin === feed.symbol && e.ends > Date.now()) ?? network.events[0]
  $('event').hidden =
    !event || (wallet.active && (event.ends <= Date.now() || !coins.slice(0, 3).includes(event.coin)))
  if (event) {
    const live = event.ends > Date.now()
    $('event').classList.toggle('pulse', live)
    $('event').textContent = event.coin + (live ? ' · AVALANCHE ALERT · LIVE' : ' · Replay Black Swan')
    $('event').onclick = () => {
      market(event.coin, '1h')
      void selectTrack('event', event.id)
    }
  }
  if (!track && !loading && !choosing)
    $('courseLabel').textContent =
      network.connected && fresh(q) ? 'Practice · 5s gates' : 'Practice · Binance candles'
}
let choosing = false,
  choice = 0
async function selectTrack(kind: 'daily' | 'legend' | 'event' | 'live', id = '') {
  if (loading) return
  legend.hidden = kind !== 'legend'
  $('legends').classList.toggle('active', kind === 'legend')
  const token = ++choice
  special = undefined
  route.hidden = kind !== 'live'
  $('daily').classList.toggle('active', kind === 'daily')
  $('liveRun').classList.toggle('active', kind === 'live')
  choosing = kind !== 'live'
  if (kind === 'live') {
    refresh()
    updateMarket()
    return
  }
  $('courseLabel').textContent = 'Loading chart history…'
  refresh()
  try {
    const track = await api<Track>(
      id
        ? '/course?id=' + encodeURIComponent(id)
        : '/course?kind=daily&count=60&coin=' +
            feed.symbol +
            '&day=' +
            encodeURIComponent(kind === 'legend' ? legendDay(+legend.value) : (debug.get('daily') ?? '')),
    )
    if (token !== choice) return
    special = track
    $('courseLabel').textContent =
      kind === 'legend'
        ? 'Chart Run · ' + track.coin
        : track.line === undefined
          ? 'Chart Run · ' + track.label
          : track.label
    if (kind === 'legend') track.label = 'Legends · ' + track.label.split(' · ')[1]
  } catch {
    if (token !== choice) return
    $('courseLabel').textContent = 'History unavailable · Retry Daily Candle'
    route.hidden = false
    legend.hidden = true
    $('legends').classList.remove('active')
    $('daily').classList.remove('active')
    $('liveRun').classList.add('active')
  } finally {
    if (token === choice) {
      choosing = false
      refresh()
      updateMarket()
    }
  }
}
// Reuse the canonical first rotation of each Daily after all four events.
function legendDay(slot: number) {
  const first = Math.floor(Date.UTC(2025, 9, 11) / 86400000)
  return new Date((first + ((slot + 4 - (first % 4)) % 4)) * 86400000).toISOString().slice(0, 10)
}
legend.onchange = $('legends').onclick = () => void selectTrack('legend')
$('daily').onclick = () => void selectTrack('daily')
$('liveRun').onclick = () => void selectTrack('live')
let kitToken: string | undefined,
  trying = false,
  celebrated = 0,
  celebrateAt = -10
async function begin(order?: Order, override?: Track, trial?: Look) {
  if (
    screen !== 'home' ||
    modal ||
    loading ||
    choosing ||
    (!override && !challenge && !special && !feed.fresh)
  )
    return
  loading = true
  start.disabled = true
  start.textContent = 'Loading…'
  audio.start()
  try {
    const mode = modes[selected]
    const count = periods[feed.period],
      line = routeIndex[selected]
    let track = override ?? challenge?.track ?? special
    if (!track && network.connected && fresh(network.quotes[feed.symbol])) {
      track = await api<Track>('/course?coin=' + feed.symbol + '&count=' + count + '&kind=live&line=' + line)
    }
    track ??= {
      id: 'local',
      rules: 6,
      scoreVersion: 14,
      limit:1200,
      coin: feed.symbol,
      kind: 'live',
      seed: feed.candles[0].t % 1000000,
      bars: feed.candles.slice(-count),
      label: 'Practice',
      line,
    }
    const onChain = wallet.active && !challenge && !override
    const requestedOrder = !!order
    if (track.scoreVersion && !order && !challenge && !track.featured) {
      order = $('home').classList.contains('advanced')
        ? ticket.order()
        : {
            side: simpleSide,
            product: 'Isolated',
            stake: wallet.active ? 10 : 100,
            leverage: Number(($('simpleLev') as HTMLInputElement).value),
          }
    }
    const wearing =
      trial || replay
        ? { look: trial ?? replay?.look ?? {}, token: undefined }
        : await shop.wear(mode).catch(() => ({ look: {}, token: undefined }))
    kitToken = wearing.token
    trying = !!trial
    if (onChain || (!track.tape && track.kind !== 'daily')) {
      const sigma = track.id === 'local' ? feed.median : network.quotes[track.coin]?.median
      if (!sigma) throw Error('Waiting for 24 hours of chart history. Try again in a moment.')
    }
    const gateEntry = false
    if (onChain) {
      if (!network.connected || !fresh(network.quotes[track.coin]))
        throw Error('Wait for the Binance candles before opening.')
      if (track.id === 'local' || track.tape)
        throw Error('Use a live or Daily Candle course from the local service.')
      order ??= ticket.order()
    }
    const train = track.scoreVersion !== 14 &&
      !onChain &&
      !override &&
      !challenge &&
      !special &&
      !requestedOrder &&
      line === 0 &&
      selected === 0 &&
      !localStorage.getItem('pado.lesson.v3b')
    let preset =
      track.preset ?? order ?? (train ? { ...defaultOrder('Long'), leverage: 10 } : ticket.order('Long'))
    if (track.line !== undefined && !Number.isFinite(preset.stake)) throw Error('Invalid gate size')
    if (onChain) {
      start.textContent = 'Approve session…'
      const opened = await wallet.open(track, mode, order!, gateEntry)
      track = opened.track
      order = preset = opened.order
    }
    const s = new Session(track, mode, preset)
    lesson = train ? new Lesson(s.run) : undefined
    if (challenge && !replay) {
      for (const frame of challenge.ghost.frames.slice(0, challenge.offset))
        s.step(frame[0], frame[1], frame[3])
      s.run.note(
        'Beat ' + challenge.ghost.name + '|' + challenge.ghost.score.toLocaleString('en-US') + ' pts to beat',
        4,
      )
    }
    const leaders = track.scoreVersion === 14 || track.id === 'local' || replay || train ? Promise.resolve([]) : getLeaders(track, mode)
    world ??= new World($('world') as HTMLCanvasElement)
    world.number = garage.number ?? 27
    world.skin = onChain ? wallet.skin : garage.skin
    const ghosts: Ghost[] = challenge && !replay ? [challenge.ghost] : []
    for (const g of await leaders) if (!ghosts.some((b) => b.id === g.id)) ghosts.push(g)
    rival = ghosts[0]
    await world.load(
      s.run,
      quality,
      ghosts.slice(0, 3),
      wearing.look,
      track.day ?? (track.kind === 'daily' ? Math.floor(Date.now() / 86400000) : undefined),
    )
    celebrated = 0
    celebrateAt = -10
    previousScore = deltaUntil = 0
    previousFlow = 1
    session = s
    run = s.run
    world.director.shot = 'chase'
    world.first = false
    world.director.replay = !!replay
    run.coach = !replay && !lesson && !localStorage.getItem('pado.coached')
    $('skillCue').hidden = true
    $('skillCue').dataset.paid = '0'
    $('skillCue').dataset.pts = '0'
    screen = 'ride'
    ticket.run = run
    ticket.equity = s.equity
    $('hud').append($('ticket'))
    $('ticket').hidden = true
    $('home').hidden = true
    $('hud').hidden = false
    $('gateChips').hidden = !onChain
    $('arenaBadge').hidden = !track.arena && !trial
    $('arenaBadge').textContent = (onChain ? networkName : 'REPLAY') + ' · pUSD · PLAY MONEY, NO VALUE'
    $('book').hidden = !!track.arena || !!track.featured || !!challenge
    document.querySelector('.account span')!.textContent = track.arena ? 'FREE pUSD' : 'pUSD'
    if (trial) $('arenaBadge').textContent = 'TRY-ON · ONE PRACTICE RIDE'
    if (challenge?.signature) {
      $('challengeProof').innerHTML = 'Verified run · tx ' + txLink(challenge.signature)
      $('challengeProof').hidden = false
    }
    ;(document.activeElement as HTMLElement)?.blur()
    keys.clear()
    jump = false
    pending = track.arena?.gateEntry
      ? null
      : (order ?? (challenge?.track.arena && !replay ? (track.preset ?? null) : null))
    if (!replay && !lesson) clip = new Clip(audio, world)
    $('lesson').hidden = !lesson
    $('hud').classList.toggle('training', !!lesson)
    if (lesson) localStorage.setItem('pado.lesson.v3b', '1')
    countdown = 2
    $('countdown').hidden = false
    $('countdown').textContent = '2'
    lastPass = lastLoss = -10
    slowUntil = 0
    dragTurn = 0
    last = stamp = performance.now()
    frames = acc = tick = 0
    refresh()
    updateMarket()
    hud(run)
  } catch (e) {
    if (wallet.active) void wallet.refresh().catch(() => {})
    popup(
      'load',
      'Unable to start',
      '<p id="startError">Check chart history, the local service and WebGL2 support, then retry.</p>',
    )
    if (e instanceof Error) $('startError').textContent = e.message
  } finally {
    loading = false
    start.innerHTML = 'RIDE ' + icon('arrow-right')
    icons()
    refresh()
  }
}
start.onclick = () => $('home').classList.contains('advanced') ? void begin() : void enterDrop(true)
function retryRun(s: Session) {
  if (s.track.featured === 'ranked' && !challenge) {
    home()
    void enterDrop(true)
    return
  }
  const old = challenge,
    track = s.track,
    preset = s.run.gates.preset
  if (track.arena && !old) {
    // Reopening must still go through the wallet confirmation flow.
    home()
    special = { ...track, arena: undefined, preset: undefined }
    void begin(preset)
    return
  }
  home()
  challenge = old
  void begin(undefined, { ...track, preset })
}
$('retrySeed').onclick = () => {
  if (session && !session.track.arena && !trying) retryRun(session)
}
function startRide() {
  home()
  void begin()
}
$('skip').onclick = startRide
function open(side: Side) {
  if (!run || modal || run.crash || replay || challenge || session?.track.featured) return
  updateMarket()
  ticket.choose(side)
  if (ticket.spot && side === 'Short' && !run.wallet.pos) {
    toggleBook(true)
    return
  }
  place(ticket.order(side))
}
$('long').onclick = () => open('Long')
$('short').onclick = () => open('Short')
function hud(r: Run) {
  const a = r.wallet,
    p = a.pos,
    s = session!,
    track = s.track
  const mark = s.price || ticket.mark
  const gates = r.gates
  if (!lesson && !countdown) skillHud($('skillCue'), r)
  if (lesson) $('lesson').firstElementChild!.textContent = lesson.prompt(r)
  $('hud').classList.toggle('loss', r.time - r.liquidated < 1.6)
  $('cash').textContent = money(a.balance)
  $('speed').textContent = String(Math.round(r.speed * 3.6))
  const shard = $('insurance')
  shard.classList.toggle('ready', r.shard || !!p?.stumble)
  shard.title = r.shard
    ? 'Insurance ready'
    : p?.stumble
      ? 'Spot stumble ready'
      : 'Insurance in ' + Math.ceil(30 - r.cleanTime) + 's'
  shard.setAttribute('aria-label', shard.title)
  const pass = gates.passes.at(-1)
  const edge =
    '#' +
    gateTone(
      pass?.kind === 'Open' ? pass.side.toUpperCase() : (pass?.kind.toUpperCase().replace('-', ' ') ?? ''),
    )
      .toString(16)
      .padStart(6, '0')
  const flash = motion.matches ? 0 : clamp(1 - (r.time - gates.lastPass) / 0.43, 0, 1)
  $('hud').style.boxShadow =
    flash > 0
      ? 'inset 0 0 ' + Math.round(110 * flash) + 'px ' + edge + 'ad'
      : r.gap < 10
        ? 'inset 0 0 84px #ff283f55'
        : ''
  if (!p && !replay && ticket.reducing && $('ticket').hidden) {
    if (ticket.spot) ticket.choose('Long')
    else {
      ;($('reduce') as HTMLInputElement).checked = false
      ticket.percent = 0
    }
  }
  const riding = !!track.arena?.run && !replay && !challenge
  $('exit8').hidden = !riding || !p || !r.time
  $('gap8').hidden = !riding || !wallet.entry
  if (riding && wallet.entry)
    $('gap8').textContent = 'Entry · ' + comparison(wallet.entry, p?.entry ?? a.trades[0]?.entry ?? mark)
  $('flat').hidden = !!p
  $('trade').hidden = !p
  const gatePreset = gates.preset
  const panel = document.querySelector<HTMLElement>('#hud .panel')!
  const current = p ? (a.v11 ? s.points() : breakdown(p, mark, a.flow, false, a.scoreFraction)) : undefined
  const practiceOnly = track.featured === 'practice'
  const score = a.v11 ? a.score : practiceOnly ? r.practicePoints : a.score + (current?.score ?? 0)
  const delta = score - previousScore
  if (delta < 0 && r.time > 0) {
    const why = r.crash
      ? 'Crash'
      : r.time - r.lastHit < 0.15
        ? 'Insurance save'
        : a.flow < previousFlow
          ? 'Flow reset'
          : pass?.kind === 'Add' && r.time - pass.time < 0.15
            ? 'New entry'
            : 'Market move'
    $('scoreDelta').textContent = why + '  ' + points(delta) + ' pts'
    deltaUntil = r.time + 1.45
  }
  previousScore = score
  previousFlow = a.flow
  $('scoreDelta').hidden = r.time >= deltaUntil
  $('stance').textContent = p ? (p.side === 'Long' ? 'BUY ▲ ' : 'SHORT ▼ ') + p.leverage + '×' : 'FLAT'
  $('stance').style.color = p ? (p.side === 'Long' ? '#52efad' : '#ff7b86') : '#fff'
  const seconds = a.v14 ? 60-r.time : p
    ? riding
      ? wallet.holdRemaining
      : remaining(p, r.time)
    : Math.max(0, (track.limit ?? 12000) / 20 - r.time)
  $('remaining').textContent = p && !a.v14 && seconds < 1e-7 ? 'OPEN' : Math.ceil(seconds) + 's'
  $('remaining').dataset.label = p && !a.v14 ? (track.arena ? 'TO HOLD' : 'TO EXIT') : 'LEFT'
  const chip = $('splitChip'),
    gap = rival ? split(rival, r.d, r.time) : undefined
  chip.hidden = gap === undefined || r.time < 0.3 || !!r.crash
  if (gap !== undefined)
    chip.textContent = (gap < 0 ? '−' : '+') + Math.abs(gap).toFixed(2) + ' s vs ' + rival!.name
  const show = !!(
    p &&
    current &&
    gates.current &&
    gates.current.d - r.d < 84 &&
    (gates.current.choices ?? choices(r, mark))[0] === 'EXTEND'
  )
  $('choiceValue').hidden = !show
  if (show && current && p) {
    $('choiceValue').textContent =
      'Ride ' + current.ridePoints + ' / 700 · Read ' + current.marketPoints + ' / ' + (a.v12 ? (a.v13 ? readCap : priorCap)(p?.leverage ?? 1) : 300)
  }
  $('runScore').textContent = points(score)
  $('runScore').dataset.label = 'RUN SCORE'
  $('cash14').hidden = !a.v14 || !p || !!replay || !!challenge || !!countdown
  $('add11').hidden = a.v14 || !a.v11 || !p || !!replay || !!challenge || !!track.featured || p.adds >= 3
  $('terms').textContent = ''
  $('long').lastChild!.textContent = gatePreset.product === 'Spot' ? ' ▲ Buy' : ' BUY ▲'
  $('short').lastChild!.textContent = gatePreset.product === 'Spot' ? ' ▼ Sell' : ' SHORT ▼'
  panel.style.setProperty('--signal', current ? tint(current.change) : '#ffffff42')
  panel.classList.toggle('holding', !!p)
  panel.classList.toggle('approach', !!gates.current && gates.current.d - r.d < 29)
  panel.classList.toggle(
    'quiet',
    !!r.crash ||
      !!countdown ||
      r.time - gates.lastCash < 3.35 ||
      (gates.event < 0 && r.time - gates.eventStart > 1.85 && r.time - gates.eventStart < 5.3),
  )
  const fixed = !!challenge || !!track.featured || !!replay
  panel.classList.toggle('gatesOnly', fixed)
  if (p && current) {
    const left = remaining(p, r.time)
    $('timer').dataset.sec = left < 1e-7 ? '✓' : Math.ceil(left) + 's'
    $('timer').style.background = 'conic-gradient(var(--signal) ' + (60 - left) * 6 + 'deg,#ffffff29 0deg)'
    $('dir').textContent =
      (p.side === 'Long' ? 'BUY ▲' : 'SHORT ▼') +
      '  ' +
      p.leverage +
      '×' +
      (a.v11 ? '  ·  Ride ' + current.ridePoints : '  ·  FLOW ×' + current.flow.toFixed(2))
    $('pnl').textContent = 'Read ' + current.marketPoints + '  ·  ' + signed(pnl(p, mark)) + ' pUSD'
    $('needle').style.left = 50 + clamp(current.ratio, -1, 1) * 49 + '%'
    $('needle').title = current.ratio.toFixed(2) + 'σ · Typical ' + ((p.sigma ?? 0) * 100).toFixed(3) + '%'
    $('quickClose').hidden = a.v14 || !!track.arena || left > 1e-7 || !!replay || fixed
    $('quickClose').textContent = 'CASH OUT'
  }
  const [label, detail] = r.message.split('|')
  const since = r.time - r.liquidated
  const loss = label === 'LIQUIDATED' && since >= 0.86 && since < 2.15
  const cash = r.time - gates.lastCash >= 0.36 && r.time - gates.lastCash < 3.35 && !loss
  const toast = $('toast')
  toast.hidden =
    !!countdown ||
    (!!lesson && !r.crash) ||
    (!cash && !loss && (r.time > r.until || !label || !!r.crash || label === 'LIQUIDATED'))
  toast.className = loss ? 'hit' : cash ? 'payout' : ''
  $('retrySeed').hidden = trying || !loss || !!track.arena || !!replay || !!lesson
  $('feedback').classList.toggle('liquidated', loss)
  if (cash || loss) {
    const trade = a.trades.at(-1)!
    const key = trade.end + '-' + loss
    if (toast.dataset.message !== key) {
      toast.dataset.message = key
      toast.innerHTML =
        '<strong>' +
        (track.arena && !replay ? 'Confirming…' : loss ? 'Liquidated' : 'Trade closed') +
        '</strong>' +
        (loss ? '<small>' + trade.reason + ' · ' + trade.side + ' ' + trade.leverage + '×</small>' : '') +
        line(
          a.v11 ? 'Read bonus' : loss ? 'Deduction · ' + trade.reason : 'Market incl. Flow',
          points(trade.marketPoints ?? 0) + ' pts',
        ) +
        line('Ride', points(trade.ridePoints ?? 0) + ' pts') +
        line('Flow', '×' + (trade.flow ?? 1).toFixed(2)) +
        (track.arena && !replay ? line('Pyth', 'Pending') : line('Wallet', signed(trade.net) + ' pUSD'))
      if (!motion.matches)
        toast.animate(
          [
            { opacity: 0, translate: '0 12px' },
            { opacity: 1, translate: '0 0' },
          ],
          { duration: 220 },
        )
    }
  } else if (toast.dataset.message !== r.message) {
    toast.dataset.message = r.message
    toast.textContent = label
    if (detail) {
      const el = document.createElement('small')
      el.textContent = detail
      toast.append(el)
    }
  }
  let danger = r.gap,
    cause: string = r.edge
  for (let i = r.next; i < r.course.hazards.length; i++) {
    const h = r.course.hazards[i],
      distance = h.d - r.d
    if (distance > Math.min(27, danger)) break
    if (
      distance < 0 ||
      !r.course.active(h) ||
      h.kind === 'fork' ||
      h.kind === 'funding flip' ||
      (!h.dynamic && Math.abs(r.x - h.x) > h.r + 1.4)
    )
      continue
    danger = distance
    cause = h.kind
    break
  }
  const warning = $('warning')
  warning.hidden = danger > 26 || !!r.crash || !!countdown
  warning.classList.toggle('urgent', danger < 10)
  warning.textContent = cause.toUpperCase() + '  ' + Math.max(0, Math.floor(danger)) + ' m'
  const minor = !gates.event && r.time - gates.tremorStart < 4.5
  const sinceSignal = r.time - (minor ? gates.tremorStart : gates.eventStart)
  if ((minor || gates.event) && sinceSignal < (minor ? 4.5 : 2.45) && !r.crash) {
    const sig = gates.signal
    warning.hidden = false
    warning.classList.toggle('urgent', sig.move < 0)
    warning.textContent =
      (minor ? 'Tremor' : gates.event > 0 ? 'Kicker' : r.edge) +
      ' · ' +
      (track.coin === '?' ? 'Market' : track.coin) +
      ' ' +
      (sig.move < 0 ? '−' : '+') +
      Math.abs(sig.move * 100).toFixed(2) +
      '% in ' +
      Number(sig.seconds.toFixed(1)) +
      ' s'
  }
  // Keep trade feedback, hazards and input reachable when space is tight.
  const compact = matchMedia('(pointer:coarse), (max-width:760px), (max-height:520px)').matches
  if (compact && !warning.hidden && !toast.hidden && !cash && !r.crash) toast.hidden = true
  if (compact && !warning.hidden && (cash || !!lesson)) $('chart').hidden = true
  else $('chart').hidden = false
  if (lesson && countdown) $('lesson').hidden = true
  else if (lesson) $('lesson').hidden = false
  const bars = r.course.candles
  const k = r.course.route ? bars.at(-1)! : bars[Math.min(bars.length - 1, Math.floor(r.d / r.course.step))]
  $('symbol').textContent =
    track.coin +
    '/pUSD · ' +
    (track.featured==='practice' ? 'Practice' : track.kind === 'daily'
      ? track.label.startsWith('Legends')
        ? 'Legends'
        : 'Daily'
      : track.kind === 'challenge'
        ? 'Practice'
        : track.kind === 'event'
          ? 'Swan'
          : feed.period)
  $('pct').textContent = isArchive(track) ? 'REPLAY' : signed(feed.change) + '% 24h'
  $('pct').style.color = isArchive(track) ? 'var(--lime)' : tint(feed.change)
  all('#chart .price')[0].textContent =
    (a.v14 ? track.coin+' $' : track.arena
      ? 'Index '
      : isArchive(track)
        ? 'Close '
        : (p?.product ?? gatePreset.product) === 'Spot'
          ? 'Spot '
          : ticket.quote?.rate === undefined
            ? 'Proxy '
            : 'Mark now ') + price(mark)
  const micro = !!r.course.route && (!track.arena || !!track.arena.run)
  const forming = s.forming
  const left = forming
    ? Math.max(0, Math.min(5, (forming.t + 5000 - (track.tape ? s.now : Date.now())) / 1000))
    : 0
  $('stamp').textContent = micro
    ? '◆ Gate  ·  5s ' + (forming ? left.toFixed(1) + 's left' : 'waiting') + '  ·  ' + clock(s.now || k.t)
    : '1m  ·  ' + clock(k.t) + ' UTC'
  if (track.coin === '?') {
    $('symbol').textContent = 'BLIND  /  RANKED'
    $('stamp').textContent = '5s gates · ' + Math.ceil(90 - r.time) + 's left'
  }
  if (!r.time || performance.now() - lastChart > 220) {
    lastChart = performance.now()
    plot(
      $('candles') as HTMLCanvasElement,
      bars,
      '#c2ff46',
      r.course.route ? 1 : r.d / r.course.length,
      p?.entry,
      micro ? { gates: gates.sequence, forming, recent: s.microBars } : undefined,
    )
  }
}
function command(k: string) {
  if (shop.active && !modal) {
    if (k === 'Escape' && !shop.busy) shop.close()
    return
  }
  if (modal) {
    if (k === 'Escape') back()
    return
  }
  if (!run) {
    if (k === 'ArrowLeft' || k === 'ArrowRight') {
      choose(selected + (k === 'ArrowLeft' ? -1 : 1))
      ;(document.activeElement as HTMLElement)?.blur()
    }
    if (!route.hidden && (k === 'ArrowUp' || k === 'ArrowDown')) {
      route.selectedIndex = (route.selectedIndex + (k === 'ArrowUp' ? -1 : 1) + route.length) % route.length
      route.dispatchEvent(new Event('change'))
    }
    if (k === 'Enter') start.click()
    return
  }
  if (lesson && k === 'KeyK') {
    startRide()
    return
  }
  if (k === 'Escape' && !$('ticket').hidden) {
    toggleBook(false)
    return
  }
  if (k === 'Escape' || k === 'KeyP') pause()
  if (k === 'Tab' && !lesson && !session?.track.arena) toggleBook(!!$('ticket').hidden)
  if (k === 'KeyX' && run.wallet.pos) place(1)
  if (k === 'Space') jump = true
  if (k === 'KeyT') trickTap = true
  if (k === 'KeyC') $('camera').click()
  if (!lesson && (k === 'KeyL' || k === 'KeyS')) open(k === 'KeyL' ? 'Long' : 'Short')
}
const kIsGameKey = (code: string) => code === 'Space' && !!run
window.addEventListener('keydown', (e) => {
  if (e.code === 'Tab' && run && !modal && $('ticket').hidden && !$('book').hidden && !e.shiftKey)
    e.preventDefault()
  else if (e.code === 'Tab') return
  if (
    (e.target instanceof HTMLAnchorElement ||
      e.target instanceof HTMLButtonElement ||
      (e.target as HTMLElement)?.tagName === 'SUMMARY') &&
    ['Space', 'Enter'].includes(e.code)
  )
    return
  if (
    (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) &&
    !['Escape', 'Tab'].includes(e.code)
  )
    return
  if (
    !modal &&
    (kIsGameKey(e.code) ||
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.code) ||
      (e.code === 'Enter' && document.activeElement === document.body))
  )
    e.preventDefault()
  if (e.code === 'Enter' && document.activeElement instanceof HTMLButtonElement && !run) return
  if (!e.repeat) {
    keys.add(e.code)
    command(e.code)
  }
})
window.addEventListener('keyup', (e) => keys.delete(e.code))
window.addEventListener('blur', () => {
  keys.clear()
  if (!modal) pause()
})
all('[data-key]').forEach((b) => {
  const k = b.dataset.key!
  b.onpointerdown = (e) => {
    e.preventDefault()
    b.setPointerCapture(e.pointerId)
    keys.add(k)
    command(k)
  }
  b.onlostpointercapture = () => keys.delete(k)
})
let dragTurn = 0,
  dragId = -1,
  dragStart = 0
const surface = $('hud')
surface.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' || dragId !== -1 || (e.target as Element).closest('button,aside,.panel'))
    return
  dragId = e.pointerId
  dragStart = e.clientX
  surface.setPointerCapture(dragId)
})
surface.addEventListener('pointermove', (e) => {
  if (e.pointerId === dragId)
    dragTurn = clamp((e.clientX - dragStart) / Math.min(90, innerWidth * 0.18), -1, 1)
})
surface.addEventListener('lostpointercapture', (e) => {
  if (e.pointerId === dragId) {
    dragId = -1
    dragTurn = 0
  }
})
const heldButtons = new Uint8Array(16)
let pressedButtons = 0
const fire = (i: number) => Boolean(pressedButtons & (1 << i))
let padTurn = 0,
  rt = false,
  lt = false
function controller() {
  const pads = navigator.getGamepads?.()
  const pad = pads?.[0] ?? pads?.[1] ?? pads?.[2] ?? pads?.[3]
  padTurn = 0
  rt = lt = false
  if (!pad) {
    heldButtons.fill(0)
    return
  }
  pressedButtons = 0
  for (let i = 0; i < heldButtons.length; i++) {
    const active = Number(Boolean(pad.buttons[i]?.pressed))
    if (active && !heldButtons[i]) pressedButtons |= 1 << i
    heldButtons[i] = active
  }
  if (shop.active && !modal)
    return (
      pressedButtons &&
      padMenu($('shop9'), pressedButtons, () => {
        if (!shop.busy) shop.close()
      })
    )
  if (modal) {
    if (fire(0) && document.activeElement === dialog && dialog.querySelector<HTMLButtonElement>('.primary'))
      dialog.querySelector<HTMLButtonElement>('.primary')!.click()
    else if (pressedButtons) padMenu(dialog, pressedButtons, back)
  } else if (!run) {
    if (fire(10)) $('rideNow').focus()
    if (document.activeElement !== document.body)
      return (
        pressedButtons &&
        padMenu($('home'), pressedButtons, () => {
          ;(document.activeElement as HTMLElement).blur()
        })
      )
    if (fire(14) || fire(15)) choose(selected + (fire(14) ? -1 : 1))
    if (fire(12) || fire(13)) command(fire(12) ? 'ArrowUp' : 'ArrowDown')
    if (fire(4)) market(coins[(coins.indexOf(feed.symbol) + 1) % coins.length], feed.period)
    if (fire(5)) market(feed.symbol, windows[(windows.indexOf(feed.period) + 1) % 4])
    if (fire(0) || fire(9)) start.click()
    if (fire(3)) help()
    if (fire(2)) settings()
    if (fire(8)) $('records').click()
  } else {
    padTurn = Math.abs(pad.axes[0]) > 0.14 ? pad.axes[0] : heldButtons[15] - heldButtons[14]
    rt = !!heldButtons[7]
    lt = !!heldButtons[6]
    if (fire(0)) command('Space')
    if (fire(1)) command('KeyT')
    if (fire(8)) command('Tab')
    if (fire(2)) command('KeyX')
    if (fire(3)) command('KeyC')
    if (fire(4)) command('KeyS')
    if (fire(5)) command('KeyL')
    if (fire(9)) command('Escape')
  }
}
let trickTap = false
const input = { turn: 0, up: false, down: false, jump: false }
function loop(t: number) {
  requestAnimationFrame(loop)
  controller()
  const dt = Math.max(0, Math.min((t - last) / 1000, 0.25))
  last = t
  if (!run || modal || screen !== 'ride' || !session) return
  const live = liveQuote()
  const archived = isArchive(session.track)
  if (
    !archived &&
    (!fresh(live) || (run.course.route && (!live?.tradeTime || Date.now() - live.tradeTime > 15000)))
  ) {
    $('error').hidden = false
    audio.mute()
    return
  }
  $('error').hidden = true
  const confirmed = run.wallet.onChain && !replay && !challenge
  world.market.ribbon.confirmedEntry = confirmed ? wallet.entry : 0
  world.market.ribbon.liquidated = confirmed && wallet.liquidated
  if (countdown > 0) {
    countdown = Math.max(0, countdown - dt)
    $('countdown').textContent = String(Math.ceil(countdown))
    $('countdown').hidden = !countdown
    // Auto counts riding frames below. Including the two-second countdown
    // in that window made the first sample report nearly zero fps.
    if (!countdown) stamp = t
    world.draw(dt)
    return
  }
  graph?.tick(dt * 1000)
  input.turn =
    Number(keys.has('ArrowRight') || keys.has('KeyD')) - Number(keys.has('ArrowLeft') || keys.has('KeyA')) ||
    dragTurn ||
    padTurn
  input.up = keys.has('ArrowUp') || keys.has('KeyW') || rt
  input.down = keys.has('ArrowDown') || lt
  input.jump = jump
  // Let the recorded camera linger on the moving front in HUD-free playback.
  const release = run.time - run.gates.eventStart
  const cinematic = clean && replay && run.gates.event < 0 && release >= 1.92 && release < 4.25
  acc += dt * (motion.matches ? 1 : cinematic ? 0.29 : t < slowUntil ? 0.36 : 1)
  while (acc >= 0.05) {
    const i = session.frames.length,
      frame = replay?.frames[i]
    if (session.ended || (replay && !frame)) {
      finish()
      return
    }
    world.sample()
    if (lesson) lesson.update(run, input, session)
    const out = frame
      ? session.step(frame[0], frame[1], frame[3])
      : session.step(
          Math.round(input.turn * 1000),
          Number(input.up) +
            2 * Number(input.down) +
            4 * Number(input.jump) +
            (session.track.rules === 6
              ? SKILLS | RHYTHM | (trickTap || keys.has('KeyT') || heldButtons[1] ? TRICK : 0)
              : 0),
          pending,
          live,
        )
    trickTap = false
    if (session.track.kind === 'event' && !isArchive(session.track))
      network.send(session.track.id, run.course.mode, garage.name, out)
    if (
      !replay &&
      !challenge &&
      session.track.arena?.run &&
      pending === 'add' &&
      run.gates.passes.at(-1)?.kind === 'Add' &&
      Math.abs(run.gates.passes.at(-1)!.time - run.time) < 0.051
    )
      wallet.enqueue('Add')
    if (run.gates.lastPass > lastPass) {
      lastPass = run.gates.lastPass
      const cash = run.gates.passes.at(-1)?.kind === 'Cash-out'
      if (cash || run.gates.passes.at(-1)?.kind === 'Flip') slowUntil = t + (replay ? 420 : 155)
      if (!run.wallet.v11 && !cash && session.track.arena?.run && !replay && !challenge)
        wallet.enqueue(run.gates.passes.at(-1)!.kind)
      if (!replay) navigator.vibrate?.(cash ? [40, 35, 80] : 28)
      if (!motion.matches)
        $('pnl').animate([{ transform: 'translateY(5px) scale(1.15)' }, { transform: 'none' }], {
          duration: 200,
        })
    }
    if (run.liquidated > lastLoss) {
      lastLoss = run.liquidated
      slowUntil = t + 500
      if (!replay) navigator.vibrate?.([95, 40, 110])
    }
    if (lesson && run.time >= 45) {
      startRide()
      return
    }
    pending = null
    input.jump = jump = false
    acc -= 0.05
    const settling =
      wallet.liquidated ||
      (run.wallet.trades[0]?.lost ? run.time - run.liquidated >= 1.05 : !!run.wallet.trades.length)
    if (session.track.arena && !replay && !challenge && settling) {
      world.draw(dt)
      hud(run)
      clip?.capture($('world') as HTMLCanvasElement, session)
      finish()
      return
    }
    if (session.ended) {
      finish()
      return
    }
  }
  if (!session.track.arena && world.look.Victory && !replay) {
    const trade = run.wallet.trades.at(-1)
    if (trade && !trade.lost && !trade.voided && run.wallet.trades.length > celebrated) {
      celebrated = run.wallet.trades.length
      celebrateAt = run.time
    }
    world.victory = run.time - celebrateAt < 1.65 && !run.crash ? (run.time - celebrateAt) / 1.65 : -1
  }
  world.market.observe(session)
  world.symbol = session.track.coin
  world.price = session.price
  world.draw(dt, acc / 0.05)
  world.pulse(run, clean)
  clip?.capture($('world') as HTMLCanvasElement, session)
  frames++
  if (t - tick > 65) {
    hud(run)
    if (!$('ticket').hidden) updateMarket()
    audio.tick(run, world.surge.waterSound, world.surge.contact, world.market.signal.wind)
    tick = t
  }
  if (t - stamp > 1800) {
    fps = Math.round((frames * 1000) / (t - stamp))
    stamp = t
    frames = 0
    world.adjust(fps)
    if (debug.has('dev')) $('dev').textContent = fps + ' fps · ' + world.effective.toFixed(2) + '×'
  }
}
if (debug.has('qa'))
  Object.defineProperty(window, 'telemetry', {
    get: () =>
      run && {
        weather: world.market.signal.momentum,
        wind: world.market.signal.wind,
        close: world.market.signal.history.at(-1),
        splash: world.surge.contact,
        rules: session?.track.rules,
        risk: {
          realised: run.wallet.vol,
          median: run.wallet.median,
          score: run.wallet.score,
        },
        cameraZ: world.camera.position.z,
        banners: world.gates?.signs
          .filter((s) => s.group.visible)
          .map((s) => -s.group.position.z + world.camera.position.z),
        forming: session?.forming,
        time: run.time,
        line: run.course.route?.design.name,
        gates: run.gates.sequence,
        passes: run.gates.passes,
        gate: run.gates.current,
        choices: run.gates.current?.choices ?? choices(run, session?.price ?? 0),
        event: run.gates.event,
        flow: run.gates.flow,
        lesson: !!lesson,
        message: run.message,
        liquidated: run.liquidated,
        d: run.d,
        x: run.x,
        vx: run.vx,
        speed: run.speed,
        fps,
        crash: run.crash,
        air: run.air,
        near: run.course.hazards
          .slice(run.next)
          .filter((h) => run!.course.active(h))
          .slice(0, 8),
        mark: session?.price,
        seq: session?.frames.length,
        seed: session?.track.seed,
        force: run.force,
        charge: run.charge,
        shard: run.shard,
        saves: run.saves,
        gap: run.gap,
        warning: run.warning,
        checkpoint: run.checkpoint,
        ghosts: world.obstacles?.ghosts.length,
        kind: session?.track.kind,
        depth: ticket.bids.length,
        track: session?.track.id,
        trades: run.wallet.trades,
        pos: run.wallet.pos,
        source: feed.streaming ? 'WebSocket' : 'REST',
        modal,
        quality: world.effective,
        backend: world.backend,
        preset: world.quality,
        shot: world.director.select(run, world.first),
        skills: run.skills,
        camera: world.first ? (run.course.mode === 'Avalanche' ? 'reverse' : 'cockpit') : 'chase',
      },
  })
soundUI()
network.changed = () => {
  const q = liveQuote()
  if (session && screen === 'ride' && session.frames.length && !isArchive(session.track) && q && fresh(q)) {
    session.observe(q)
  }
  if (!run || !$('ticket').hidden) updateMarket()
  else if (q && !isArchive(session?.track)) ticket.quote = q
}
network.rider = ({ track, mode, id, frame, name }) => {
  if (session?.track.id === track && run?.course.mode === mode)
    world.obstacles?.live.set(id, {
      name,
      time: performance.now(),
      frame: [0, 0, 0, null, frame[0], frame[1], frame[2], frame[3]],
    })
}
network.connect()
setInterval(() => ticket.interest(), 30000)
setInterval(() => {
  if (!$('ticket').hidden) updateMarket()
}, 500)
market('SOL', '1h')
choose(0)
let duelRider = ''
const duelCode = location.pathname.match(/^\/c\/([A-Z0-9]{6})$/i)?.[1] ?? debug.get('challenge')
if (duelCode) {
  start.disabled = true
  void post<{ address: string }>('identity')
    .then(({ address }) => {
      duelRider = address.slice(0, 5) + '…' + address.slice(-4)
    })
    .catch(() => {})
  void api<Drop>('/challenge?id=' + encodeURIComponent(duelCode))
    .then((drop) => {
      challenge = drop
      // QA can inspect a saved tape with the same playback path as the results screen.
      if (debug.has('qa') && debug.has('watch')) replay = drop.ghost
      if (coins.includes(drop.track.coin)) market(drop.track.coin, '1h')
      choose(modes.indexOf(drop.mode))
      void begin()
    })
    .catch(() =>
      popup('missing', 'Drop unavailable', '<p>Check the challenge link or <a href="">try again</a>.</p>'),
    )
}
requestAnimationFrame(loop)
