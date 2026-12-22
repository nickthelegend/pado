import { readCap, difficulty } from './run-score'
import { comparison } from './wallet'
import { depthURL, readDepth } from './depth'
import {
  lines,
  preview,
  pnl,
  remaining,
  liquidation,
  fundingCost,
  type Order,
  type Product,
  type Side,
  type Run,
} from './logic'
import type { Feed } from './feed'
import type { Quote } from './replay'
const $ = (id: string) => document.getElementById(id)!
const input = (id: string) => $(id) as HTMLInputElement
const n = (x: number, d = 2) =>
  Number.isFinite(x) ? x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—'
export const price = (x: number) => (x > 0 ? n(x, x >= 10 ? 2 : x >= 0.01 ? 5 : 9) : '—')
const qty = (x: number) => x.toLocaleString('en-US', { maximumSignificantDigits: 7 })
const row = (k: string, v: string) => '<div class="row"><span>' + k + '</span><b>' + v + '</b></div>'
const button = (id: string) => $(id) as HTMLButtonElement
const utc = (t: number) => new Date(t).toISOString().slice(11, 19)
export class Ticket {
  vault?: number
  oracle?: {
    price?: number
    enabled: boolean
    reason?: string
    fundingBps?: number
    feeBps?: number
    spotBps?: number
    maintenanceBps?: number
  }
  spot = false
  side: Side = 'Long'
  coin = ''
  oi = 0
  depth?: WebSocket
  bids: number[][] = []
  asks: number[][] = []
  bookTime = 0
  run?: Run
  historical = false
  recordedTicks = false
  quote?: Quote
  feed: Feed
  percent = 0
  submit: (a: Order | number) => void = () => {}
  get leverage() {
    return this.spot ? 1 : +input('lev').value
  }
  get product(): Product {
    return this.spot ? 'Spot' : (input('margin').value as Product)
  }
  get mark() {
    return (
      (this.spot || this.vault !== undefined ? this.quote?.spot : this.quote?.mark) ?? this.feed.price ?? 0
    )
  }
  get reducing() {
    return this.spot ? this.side === 'Short' : input('reduce').checked
  }
  get unit() {
    return this.spot && input('unit').value === 'coin'
  }
  get max() {
    const a = this.run?.wallet
    if (this.reducing) return ((a?.pos?.qty ?? 0) * this.mark) / this.leverage
    return (a?.balance ?? this.vault ?? 10000) / (1 + this.leverage * (this.spot ? 0.001 : 0.0005))
  }
  get stake() {
    return this.percent
      ? (this.max * this.percent) / 100
      : +input('amount').value * (this.unit ? this.mark : 1)
  }
  order(side = this.side): Order {
    return {
      side,
      product: this.product,
      leverage: this.leverage,
      stake: this.stake,
      ...(this.spot && (this.unit || (this.reducing && this.percent)) && this.mark > 0
        ? { quantity: this.stake / this.mark }
        : {}),
      ...(!this.spot && input('tp').value ? { tp: +input('tp').value } : {}),
      ...(!this.spot && input('sl').value ? { sl: +input('sl').value } : {}),
      reduce: this.reducing,
    }
  }
  constructor(feed: Feed) {
    this.feed = feed
    $('ticket').innerHTML = `
    <div class="row"><small>Practice (unranked) · pUSD</small><button id="hideBook" title="Close ticket">×</button></div>
    <div class="row"><strong id="marketName"></strong><strong id="mark"></strong></div>
    <details open class="ticketMore"><summary>Market stats</summary><div id="marketStats"></div></details>
    <div class="switch"><button id="perps" class="active">Leveraged</button><button id="spot">Spot</button></div>
    <div class="switch side"><button id="sell">▼ DOWN <small>Short</small></button><button id="buy" class="active">▲ UP <small>Long</small></button></div>
    <div id="risk"><div class="row"><select id="margin" aria-label="Margin mode"><option value="Isolated">Stake only</option><option value="Cross">Whole balance</option></select><b id="level"></b></div>
    <small id="proCap"></small><input type="range" id="lev" aria-label="Leverage" min="1" max="50" value="10"></div>
    <div id="available" class="row"></div>
    <div class="row amount"><label for="amount" id="sizeLabel">Margin</label><input type="number" id="amount" min="0" step="any" value="1000"><select id="unit" aria-label="Size unit"><option>pUSD</option><option value="coin" id="coinUnit">BTC</option></select></div>
    <input type="range" id="size" aria-label="Balance percentage" min="0" max="100" value="10">
    <div class="row sizes">${[25, 50, 75, 100].map((v) => '<button>' + v + '%</button>').join('')}</div>
    <details open class="ticketMore" id="protect"><summary>Take profit, stop loss &amp; reduce <b id="riskCount"></b></summary><div class="row"><input id="tp" type="number" min="0" step="any" placeholder="Take profit" aria-label="Take profit"><input id="sl" type="number" min="0" step="any" placeholder="Stop loss" aria-label="Stop loss"></div>
    <label><input type="checkbox" id="reduce"> Only shrink position</label></details>
    <div id="preview"></div><button id="place"></button><div id="hint"></div>
    <div id="position"></div>
    <div class="row sizes" id="exits"><button>Close 25%</button><button>50%</button><button>100%</button></div>
    <div id="history"><small>Session PnL · pUSD</small><canvas width="560" height="96" id="equity"></canvas>
    <details><summary>Order history</summary><div id="orders"></div></details>
    <details><summary>Trade history</summary><div id="fills"></div></details></div>
    <details open class="ticketMore"><summary>Order book</summary><small id="depthLabel"></small><div id="depth"></div></details>`
    const phone = matchMedia('(max-width: 760px)')
    const fit = () => {
      for (const group of document.querySelectorAll<HTMLDetailsElement>('#ticket .ticketMore'))
        group.open =
          !phone.matches ||
          (group.id === 'protect' && !!(input('tp').value || input('sl').value || input('reduce').checked))
    }
    fit()
    phone.addEventListener('change', fit)
    $('perps').onclick = () => this.tab(false)
    $('spot').onclick = () => this.tab(true)
    $('buy').onclick = () => this.choose('Long')
    $('sell').onclick = () => this.choose('Short')
    $('ticket').oninput = (e) => {
      const el = e.target as HTMLInputElement
      if (el.id === 'amount') this.percent = 0
      if (el.id === 'size') {
        this.percent = +el.value
        if (!this.percent) input('amount').value = '0'
      }
      this.render()
    }
    $('unit').onchange = () => {
      if (!this.percent && this.mark)
        input('amount').value = String(+input('amount').value * (this.unit ? 1 / this.mark : this.mark))
      this.render()
    }
    document.querySelectorAll<HTMLButtonElement>('.sizes:not(#exits) button').forEach(
      (b) =>
        (b.onclick = () => {
          this.percent = parseInt(b.innerText)
          this.render()
        }),
    )
    document
      .querySelectorAll<HTMLButtonElement>('#exits button')
      .forEach((b, i) => (b.onclick = () => this.submit([0.25, 0.5, 1][i])))
    $('place').onclick = () => this.submit(this.order())
    this.tab(false)
  }
  tab(spot: boolean) {
    this.spot = spot
    $('perps').classList.toggle('active', !spot)
    $('spot').classList.toggle('active', spot)
    $('risk').hidden = $('protect').hidden = spot
    input('unit').disabled = !spot
    input('unit').value = 'pUSD'
    input('reduce').checked = false
    $('buy').innerHTML = spot ? 'Buy' : '▲ UP <small>Long</small>'
    $('sell').innerHTML = spot ? 'Sell' : '▼ DOWN <small>Short</small>'
    this.percent = 0
    input('amount').value = this.vault !== undefined ? '100' : '1000'
    this.choose('Long')
    if (this.coin) {
      this.book()
      this.render()
    }
  }
  choose(side: Side) {
    const returningToBuy = this.spot && this.side === 'Short' && side === 'Long'
    this.side = side
    $('buy').classList.toggle('active', side === 'Long')
    $('sell').classList.toggle('active', side === 'Short')
    if (this.spot && side === 'Short') this.percent = 100
    else if (returningToBuy || (this.spot && !+input('amount').value)) {
      this.percent = 0
      input('amount').value = this.unit ? String(1000 / this.mark) : '1000'
    }
    this.render()
  }
  market(coin: string) {
    if (coin === this.coin) return
    this.coin = coin
    this.oi = 0
    this.quote = undefined
    $('coinUnit').textContent = coin
    this.book()
    this.interest()
  }
  interest() {
    const coin = this.coin
    const mult = coin === 'PEPE' ? 1000 : 1
    fetch(
      'https://fapi.binance.com/fapi/v1/openInterest?symbol=' + (mult === 1 ? '' : '1000') + coin + 'USDT',
      { signal: AbortSignal.timeout(5500) },
    )
      .then((r) => r.json())
      .then((v) => {
        if (this.coin === coin) this.oi = +v.openInterest * mult
      })
      .catch(() => {
        if (this.coin === coin) this.oi = 0
      })
  }
  private bookStatus = ''
  private watchdog = 0
  book(attempt = 0) {
    clearTimeout(this.watchdog)
    const old = this.depth
    this.depth = undefined
    old?.close()
    this.bids = this.asks = []
    this.bookTime = 0
    if (!attempt) this.bookStatus = 'Connecting…'
    const mult = !this.spot && this.coin === 'PEPE' ? 1000 : 1
    const url = depthURL(this.coin, this.spot, attempt)
    const retry = (why: string) => {
      clearTimeout(this.watchdog)
      this.bookStatus = why + ' · Retrying'
      const socket = this.depth
      this.depth = undefined
      socket?.close()
      this.bids = this.asks = []
      this.watchdog = window.setTimeout(() => this.book(attempt + 1), Math.min(5000, 750 * (attempt + 1)))
    }
    let ws: WebSocket
    try {
      ws = this.depth = new WebSocket(url)
    } catch {
      retry('WebSocket blocked')
      return
    }
    this.watchdog = window.setTimeout(() => retry('Connection timed out'), 6500)
    ws.onmessage = (e) => {
      if (ws !== this.depth) return
      try {
        const book = readDepth(e.data, mult)
        this.bids = book.bids
        this.asks = book.asks
        this.bookTime = Date.now()
        $('depth').dataset.update = String(book.id)
        clearTimeout(this.watchdog)
        this.watchdog = window.setTimeout(() => retry('No update for 6s'), 6000)
      } catch (error) {
        retry(error instanceof Error ? error.message : 'Malformed book')
      }
    }
    ws.onerror = () => {
      if (ws === this.depth) retry('Connection failed · ' + new URL(url).hostname)
    }
    ws.onclose = (e) => {
      if (ws === this.depth) retry('Socket closed ' + e.code + ' ' + e.reason)
    }
  }
  equity: number[] = [0]
  chart() {
    const canvas = $('equity') as HTMLCanvasElement,
      g = canvas.getContext('2d')!
    const values = this.equity.length > 1 ? this.equity : [0, 0]
    const max = Math.max(...values, 1),
      min = Math.min(...values, -1)
    g.clearRect(0, 0, 560, 96)
    g.strokeStyle = values.at(-1)! >= 0 ? '#56efaf' : '#ff747d'
    g.lineWidth = 3
    g.beginPath()
    values.forEach((v, i) => g.lineTo((i * 560) / (values.length - 1), 5 + (86 * (max - v)) / (max - min)))
    g.stroke()
  }
  get runPrice() {
    return (this.run?.wallet.pos?.product === 'Spot' ? this.quote?.spot : this.quote?.mark) ?? this.mark
  }
  render() {
    const run = this.run,
      a = run?.wallet,
      p = a?.pos,
      coin = this.coin,
      mark = this.mark,
      q = this.quote,
      balance = a?.balance ?? this.vault ?? 10000
    const lev = this.leverage,
      order = this.order(),
      level = lines[difficulty(this.spot ? 0 : lev)]
    const reduce = this.reducing
    const arena = this.vault !== undefined
    $('ticket').querySelector('small')!.textContent = 'Practice (unranked) · pUSD'
    $('protect').hidden = arena || this.spot
    const active = [order.tp, order.sl, order.reduce].filter(Boolean).length
    $('riskCount').textContent = active ? ' · ' + active + ' on' : ''
    input('margin').disabled = arena
    input('unit').disabled = arena || !this.spot
    input('unit').firstElementChild!.textContent = 'pUSD'
    button('sell').disabled = arena && this.spot
    $('marketName').textContent = coin + ' / pUSD'
    $('mark').textContent = price(mark)
    $('marketStats').innerHTML = this.historical
      ? row('Chart replay', this.recordedTicks ? 'Recorded ticks · UTC' : 'Spot 1m closes · UTC')
      : row(
          '24h  ' + (this.feed.fresh ? (this.feed.change >= 0 ? '+' : '') + n(this.feed.change) + '%' : '—'),
          price(this.feed.high) + ' / ' + price(this.feed.low) + ' H/L',
        ) +
        (arena
          ? row('Holding cost · 8h', this.spot ? 'None' : n((this.oracle?.fundingBps ?? 0) / 100, 2) + '%')
          : row(
              'Next holding cost',
              q?.rate !== undefined
                ? n(q.rate * 100, 4) + '% · ' + utc(q.funding!)
                : 'Unavailable · spot proxy',
            )) +
        row('Open contracts', this.oi ? qty(this.oi) + ' ' + coin : 'Unavailable')
    $('proCap').textContent = 'Read up to ' + readCap(lev)
    $('level').textContent = lev + '× · ' + level.toUpperCase() + ' LINE'
    $('sizeLabel').textContent = this.spot ? 'Size' : 'Margin'
    $('available').textContent =
      'Available　' + (reduce ? qty(p?.qty ?? 0) + ' ' + coin : n(balance) + ' pUSD')
    if (this.percent)
      input('amount').value = String(+(this.stake / (this.unit ? mark || 1 : 1)).toPrecision(9))
    input('size').value = String(this.percent || (this.stake / this.max) * 100 || 0)
    const { p: est, liq, notional } = preview(order, mark, balance)
    const estimate =
      q?.rate === undefined
        ? '—'
        : n(q.funding! <= q.t + 60000 ? fundingCost(order.side, notional, q.rate) : 0, 4)
    $('preview').innerHTML = this.spot
      ? row('Forgiving · 1 stumble', 'Fee 0.1% · ' + n(est.fee))
      : row('Entry / liquidation', price(mark) + ' / ' + (reduce ? '—' : price(liq))) +
        row('Margin / fee 0.05%', n(order.stake) + ' / ' + n(est.fee)) +
        row('Exposure / 60s cost', n(notional) + ' / ' + estimate)
    const side =
      this.side === 'Long' ? (this.spot ? 'Buy' : '▲ UP (long)') : this.spot ? 'Sell' : '▼ DOWN (short)'
    const lock = p && remaining(p, run!.time) > 1e-7
    const invalid =
      !(mark > 0 && (reduce ? this.stake > 0 : this.stake >= 1) && this.stake <= this.max + 1e-8) ||
      (reduce
        ? !p || lock || p.side === order.side || p.product !== order.product
        : !!p && (!this.spot || p.product !== 'Spot')) ||
      (order.tp !== undefined && (order.tp - mark) * (order.side === 'Long' ? 1 : -1) <= 0) ||
      (order.sl !== undefined && (order.sl - mark) * (order.side === 'Long' ? 1 : -1) >= 0)
    if (arena) {
      const o = this.oracle,
        entry = o?.price ?? 0
      const direction = order.side === 'Long' ? 1 : -1
      const threshold =
        (entry * (1 - direction / lev)) / (1 - (direction * (o?.maintenanceBps ?? 50)) / 10000)
      const rate = this.spot ? (o?.spotBps ?? 10) : (o?.feeBps ?? 5)
      $('preview').innerHTML =
        row(
          'Est. Pyth entry / liquidation',
          o?.enabled ? price(entry) + ' / ' + (this.spot ? '—' : price(threshold)) : '—',
        ) +
        row('Margin / fee ' + rate / 100 + '%', n(order.stake) + ' / ' + n((notional * rate) / 10000)) +
        row(
          'Exposure / 60s cost',
          n(notional) + ' / ' + n(this.spot ? 0 : (direction * notional * (o?.fundingBps ?? 0)) / 4800000, 4),
        )
      $('preview').innerHTML +=
        '<div class="prices8">' +
        (this.oracle?.enabled && !this.oracle.reason
          ? comparison(this.oracle.price!, mark)
          : (this.oracle?.reason ?? 'Checking Pyth…')) +
        '</div>'
    }
    button('place').disabled = invalid || (arena && !this.oracle?.enabled)
    $('place').textContent = (run ? '' : 'Ride + ') + side + ' ' + coin
    $('place').style.background = this.side === 'Long' ? 'var(--green)' : 'var(--red)'
    $('hint').textContent = invalid
      ? reduce && lock
        ? 'Locked · ' + Math.ceil(remaining(p!, run!.time)) + 's left'
        : p && !reduce
          ? 'One position open'
          : 'Check size, price and holdings'
      : arena
        ? 'One signature · 0.01 SOL for fees · up to ' +
          n(Math.min(balance, 4 * order.stake)) +
          ' pUSD · ' +
          lev +
          '× · under 15 min'
        : 'Hold 60s · Crash liquidates stake'
    $('position').hidden = !p
    $('exits').hidden = !p
    $('history').hidden = !run
    $('hideBook').hidden = !run
    if (p && run) {
      const val = pnl(p, this.runPrice),
        left = remaining(p, run.time)
      $('position').innerHTML =
        '<small>' +
        p.product +
        ' · ' +
        p.side +
        ' · ' +
        p.leverage +
        '×</small>' +
        row(
          p.product === 'Spot' ? 'Avg entry / mark' : 'Entry / mark',
          price(p.entry) + ' / ' + price(this.runPrice),
        ) +
        row('Size / margin', qty(p.qty) + ' ' + coin + ' / ' + n(p.stake)) +
        row('PnL / ROE', n(val) + ' / ' + n((100 * val) / p.stake) + '%') +
        row('Liq / hold', price(liquidation(p, balance)) + ' / ' + (lock ? Math.ceil(left) + 's' : 'Ready')) +
        (p.product === 'Spot' ? '' : row('TP / SL', price(p.tp ?? 0) + ' / ' + price(p.sl ?? 0))) +
        row('Protected / current ride pts', Math.round(p.banked) + ' / ' + Math.round(p.bonus + p.banked))
      document.querySelectorAll<HTMLButtonElement>('#exits button').forEach((b) => (b.disabled = !!lock))
    }
    if (a) {
      this.chart()
      $('orders').innerHTML =
        a.orders
          .map((o) => row(utc(o.at) + ' ' + o.side, qty(o.qty) + ' @ ' + price(o.price)))
          .reverse()
          .join('') || 'No orders'
      $('fills').innerHTML =
        a.trades
          .map((t) => row(t.reason + ' · ' + n(t.net), 'Fee ' + n(t.fee)))
          .reverse()
          .join('') || 'No closes'
    }
    const ok = this.bids.length && Date.now() - this.bookTime < 7000
    $('depthLabel').textContent =
      'Live ' +
      (this.spot ? 'spot' : 'perp') +
      ' depth · ' +
      (ok ? Math.min(this.bids.length, this.asks.length) + ' levels' : this.bookStatus)
    const max = Math.max(...this.bids.concat(this.asks).map((b) => b[1]))
    $('depth').innerHTML = ok
      ? this.bids
          .map(([bid, b], i) => {
            const [ask, s] = this.asks[i] ?? [0, 0]
            return (
              '<div><span style="--w:' +
              (100 * b) / max +
              '%">' +
              price(bid) +
              '　' +
              qty(b) +
              '</span><span style="--w:' +
              (100 * s) / max +
              '%">' +
              qty(s) +
              '　' +
              price(ask) +
              '</span></div>'
            )
          })
          .join('')
      : ''
  }
}
