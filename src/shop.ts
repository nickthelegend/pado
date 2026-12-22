import { Studio } from './studio'
import { garage } from './progress'
import { post, networkName, cluster, txLink, type ArenaWallet } from './wallet'
import { buy, fetchStock, inventory, sendItem, accept, offeredItem, readSale } from './checkout'
import { cost, type Currency } from '../chain/wardrobe'
import {
  items,
  riders,
  slots,
  sku,
  rarity,
  offer,
  rotation,
  serialLabel,
  outfit,
  editionSize,
  type Item,
  type Look,
  type Closet,
  type Inventory,
  type Stock,
} from './catalog'
import type { Mode } from './logic'
const day = () => Math.floor(Date.now() / 86400000)
const money = (n: number) => (n / 100).toFixed(2) + ' USDC'
const img = (id: string) => '<img src="/kit/' + id + '.webp" alt="">'
const blank = (): Closet => ({ owned: [], xp: 0, trophies: 0 })
const title = (i: Item) =>
  i.slot === 'Skin' ? (i.rider === 'Avalanche' ? 'Board' : 'Bike') + ' skin' : i.slot
const description = (i: Item) =>
  ({
    Outfit:
      i.variant === 3
        ? i.rider === 'Avalanche'
          ? 'A high collar, oversized down chambers and a numbered back patch.'
          : 'A numbered race suit with layered shoulder armour and reflective piping.'
        : 'A new colourway with contrast cuffs and stitched sleeve stripes.',
    Helmet: i.variant
      ? 'A wraparound chrome visor that mirrors the skyline.'
      : 'A tinted shield with a matching brow and titanium fasteners.',
    Skin:
      i.variant === 2
        ? 'Moving pulses of light run through the livery.'
        : 'A graphic laminate cut to fit your ride.',
    Trail: i.variant
      ? 'Twin ribbons follow your ride’s price changes.'
      : 'Throw a fan of gold sparks behind every turn.',
    Victory: i.variant
      ? 'Tuck into a full backflip at cash-out.'
      : i.rider === 'Avalanche'
        ? 'Twist the board sideways and salute at cash-out.'
        : 'Lift the front wheel and salute at cash-out.',
    Banner: 'Your name rides above your challenge ghost in a signature lime gate banner.',
    Pass: 'Ride to collect ten premium rewards across all three riders. Includes every tier you have already reached.',
  })[i.slot]
const errorText = (e: unknown) => {
  const text = e instanceof Error ? e.message : 'Could not reach the store.'
  if (/insufficient|0x1\b/i.test(text))
    return 'Not enough ' + cluster + ' SOL for the price, account rent and fees.'
  if (/invalid public key/i.test(text)) return 'Enter a valid Solana wallet address.'
  if (/block height|blockhash|expired/i.test(text)) return 'The quote expired. Refresh and try again.'
  if (/reject|declin/i.test(text)) return 'Wallet request cancelled.'
  return text.slice(0, 175)
}
type Page = 'shop' | 'garage' | 'pass' | 'detail'
export class Shop {
  root = document.createElement('section')
  studio?: Studio
  page: Page = 'shop'
  backTo: Page = 'shop'
  featured = 0
  mode: Mode = 'Avalanche'
  currency: Currency = cluster === 'localnet' ? 'SOL' : 'USDC'
  id = 'a3'
  currentDay = day()
  stock?: Stock
  closet = blank()
  notice = ''
  lastTx = ''
  loading = false
  busy = false
  generation = 0
  sale?: ReturnType<typeof readSale>
  offered?: Inventory
  constructor(
    private wallet: ArenaWallet,
    private connect: () => void,
    private classic: () => void,
    private tryRide: (mode: Mode, look: Look) => void,
    private ride: (mode: Mode) => void,
  ) {
    this.root.id = 'shop9'
    this.root.hidden = true
    this.root.setAttribute('aria-label', 'Pado shop and Garage')
    document.body.append(this.root)
    this.root.onclick = (e) => {
      const b = (e.target as HTMLElement).closest('button')
      if (!b || this.busy) return
      const { action, id, mode, currency, slot, feature } = b.dataset
      if (id) return this.detail(id)
      if (mode) {
        this.mode = mode as Mode
        this.render()
        return
      }
      if (feature) {
        this.featured = +feature
        this.render()
        return
      }
      if (slot) {
        const found = this.look(this.mode)[slot as keyof Look]
        if (typeof found === 'string') this.detail(found)
        else this.root.querySelector('[data-group="' + slot + '"]')?.scrollIntoView({ block: 'center' })
        return
      }
      if (currency) {
        this.currency = currency as Currency
        this.render()
        return
      }
      if (action === 'exit') this.close()
      if (action === 'back') this.open(this.backTo)
      if (action === 'refresh') this.open(this.page)
      if (action === 'classic') {
        this.close()
        this.classic()
      }
      if (action === 'connect') this.connect()
      if (action === 'buy') void this.purchase()
      if (action === 'send') void this.transfer()
      if (action === 'trade') {
        const form = this.get('trade9')
        form.hidden = !form.hidden
      }
      if (action === 'equip') this.equip()
      if (action === 'ride') {
        this.close()
        this.ride(this.mode)
      }
      if (action === 'try') {
        const look = this.preview()
        this.close()
        this.tryRide(this.mode, look)
      }
      if (action === 'accept') void this.purchase(true)
      if (action === 'shop' || action === 'pass' || action === 'garage') void this.open(action)
    }
    setInterval(() => {
      if (this.root.hidden) return
      if (day() !== this.currentDay && !this.busy) {
        this.currentDay = day()
        this.render()
      }
      this.tick()
    }, 1000)
  }
  get active() {
    return !this.root.hidden
  }
  get(key: string) {
    return this.root.querySelector<HTMLElement>('#' + key)!
  }
  key(mode: Mode) {
    return 'pado.v9.' + cluster + '.' + this.wallet.profile?.address + '.' + mode
  }
  saved(mode: Mode): Look {
    try {
      return JSON.parse(localStorage.getItem(this.key(mode)) ?? '{}') ?? {}
    } catch {
      return {}
    }
  }
  has(id: string) {
    return this.closet.owned.find((i) => i.id === id)
  }
  look(mode: Mode) {
    const saved = this.saved(mode)
    const ids = slots.flatMap((slot) => (saved[slot] && this.has(saved[slot]!) ? [saved[slot]!] : []))
    return outfit(ids, mode, this.has(saved.Outfit ?? '')?.serial)
  }
  async wear(mode: Mode) {
    const ids = Object.values(this.saved(mode)).filter((v) => typeof v === 'string')
    if (!this.wallet.profile || !ids.length) return { look: {} as Look, token: undefined }
    return post<{ look: Look; token: string }>('wear', { mode, ids })
  }
  tick() {
    const el = this.get('remaining9')
    if (el)
      el.textContent = new Date((this.currentDay + 1) * 86400000 - Date.now()).toISOString().slice(11, 19)
  }
  async open(page: Page = 'shop') {
    const id = ++this.generation
    this.root.hidden = false
    document.getElementById('home')!.inert = true
    document.body.classList.add('shopping')
    this.page = page
    this.notice = this.lastTx = ''
    this.root.scrollTop = 0
    this.loading = true
    this.stock = undefined
    this.closet = blank()
    this.offered = undefined
    this.render()
    try {
      const [s, c, offer] = await Promise.allSettled([
        fetchStock(),
        this.wallet.profile ? inventory() : Promise.resolve(blank()),
        this.sale && this.wallet.profile ? offeredItem(this.sale) : Promise.resolve(undefined),
      ])
      if (id !== this.generation) return
      this.stock = s.status === 'fulfilled' ? s.value : undefined
      if (c.status === 'fulfilled') this.closet = c.value
      if (offer.status === 'fulfilled') this.offered = offer.value
      else this.notice = errorText(offer.reason)
      if (s.status === 'rejected' || c.status === 'rejected')
        this.notice = 'Chain data unavailable. Refresh to try again.'
    } finally {
      if (id === this.generation) {
        this.loading = false
        this.render()
      }
    }
  }
  close() {
    this.generation++
    this.root.hidden = true
    document.body.classList.remove('shopping')
    document.getElementById('home')!.inert = false
    this.studio?.stop()
  }
  detail(id: string) {
    if (this.page !== 'detail') this.backTo = this.page
    this.id = id
    this.mode = offer(id).goods[0].rider
    this.page = 'detail'
    this.notice = this.lastTx = ''
    this.root.scrollTop = 0
    this.render()
  }
  get hero() {
    return sku(['a3', 't3', 'm3'][this.featured])
  }
  serial(i: Item) {
    if (this.sale?.id === i.id) return this.offered?.serial
    return (
      this.has(i.id)?.serial ??
      (this.stock && this.stock.sold[i.id] < editionSize ? this.stock.sold[i.id] + 1 : undefined)
    )
  }
  preview(): Look {
    const look = this.look(this.mode)
    for (const i of offer(this.id).goods)
      if (i.slot !== 'Pass') {
        look[i.slot] = i.id
        if (i.slot === 'Outfit') look.serial = i.rarity === 'Legendary' ? this.serial(i) : undefined
      }
    return this.id === 'pass' ? outfit(['a2', 'a5', 'a8'], this.mode) : look
  }
  equip() {
    const look = this.look(this.mode)
    const goods = offer(this.id).goods
    const remove = goods.every((i) => i.slot !== 'Pass' && look[i.slot] === i.id)
    for (const i of goods)
      if (i.slot !== 'Pass' && this.has(i.id)) {
        if (remove) delete look[i.slot]
        else look[i.slot] = i.id
      }
    delete look.serial
    localStorage.setItem(this.key(this.mode), JSON.stringify(look))
    if (this.wallet.profile)
      void post('wear', { mode: this.mode, ids: Object.values(look) }).catch(() => {
        this.notice = 'Kit saved here. Reconnect to sync with Live Heats.'
        if (this.active) this.render()
      })
    void this.open('garage')
  }
  step = (text: string) => {
    this.get('status9').textContent = text
  }
  async transact(fn: () => Promise<{ signature?: string; url?: string }>, sale = false) {
    this.lastTx = ''
    this.busy = true
    this.root.setAttribute('aria-busy', 'true')
    this.step('Checking on-chain inventory…')
    try {
      const result = await fn()
      if (result.url) {
        const input = this.get('link9') as HTMLInputElement
        input.hidden = false
        input.value = result.url
        input.select()
        this.step('Share this private offer now. It expires with the blockhash.')
        return
      }
      this.lastTx = result.signature!
      this.notice = sale ? 'Sent to another Garage' : 'Added to your Garage'
      this.step('Confirmed. Reading your token accounts…')
      this.closet = await inventory()
      if (this.stock && !sale && !this.sale && this.has(this.id)?.serial)
        this.stock.sold[this.id] = this.has(this.id)!.serial!
      if (this.sale) {
        this.sale = undefined
        history.replaceState(null, '', '/')
      }
      this.render()
    } catch (e) {
      const message = errorText(e)
      if (!this.lastTx && /price changed|edition changed/i.test(message)) {
        await this.open('detail')
        this.step('Quote updated. Review the new offer before buying.')
      } else this.step(this.lastTx ? 'Confirmed. Refresh to see your Garage.' : message)
    } finally {
      this.busy = false
      this.root.removeAttribute('aria-busy')
    }
  }
  async purchase(peer = false) {
    if (!this.stock) return
    const { goods, cents } = offer(this.id),
      i = goods[0],
      stock = this.stock
    await this.transact(async () => ({
      signature:
        peer && this.sale
          ? await accept(this.wallet, this.sale, stock, this.step)
          : await buy(
              this.wallet,
              stock,
              {
                id: this.id,
                currency: this.currency,
                amount: cents ? cost(cents, this.currency, stock.price) : 0,
                serial: i.rarity === 'Legendary' ? this.serial(i) : undefined,
              },
              this.step,
            ),
    }))
  }
  async transfer() {
    const to = (this.get('to9') as HTMLInputElement).value.trim(),
      ask = this.get('ask9') as HTMLInputElement,
      amount = Number(ask.value)
    if (!ask.reportValidity()) return
    if (!Number.isFinite(amount) || amount < 0 || (amount > 0 && amount < 1e-9)) {
      this.step('Enter a positive price or zero to send.')
      return
    }
    await this.transact(
      () => sendItem(this.wallet, this.has(this.id)!, to, Math.round(amount * 1e9), this.step),
      true,
    )
  }
  stage(extra = '') {
    return (
      '<div class="stage9" id="stage9">' + extra + '<span class="spin9">↔ &nbsp; DRAG TO ROTATE</span></div>'
    )
  }
  card(i: Item, number = '') {
    const owns = this.has(i.id),
      equipped = Object.values(this.look(i.rider)).includes(i.id)
    return `<button data-id="${i.id}" class="product9" style="--tone:${i.color};--grade:${rarity[i.rarity]}">
    <div class="art9">${img(i.id)}<small>${number || i.rarity}</small></div><div class="caption9"><strong>${i.name}</strong><span>${i.rider} · ${title(i)}</span>
    <b>${equipped ? '✓ Equipped' : owns ? '✓ Owned' : i.cents ? money(i.cents) : this.closet.xp >= i.xp && (!i.tier || this.has('pass')) ? 'Claim reward' : i.xp + ' XP'}</b></div></button>`
  }
  storefront() {
    const i = this.hero
    return `<div class="splash9"><section class="hero9" style="--tone:${i.color}">
    <div class="copy9"><small class="flag9">◆ &nbsp; FEATURED &nbsp; / &nbsp; LEGENDARY</small>
    <h1>${i.name.replace(' ', '<br>')}</h1><p>${i.rider} outfit &nbsp; · &nbsp; 100 numbered pieces</p>
    <button class="lime9" data-id="${i.id}">View item <b>↗</b></button>
    <div class="pips9">${riders.map((m, j) => `<button aria-label="Feature ${m}" data-feature="${j}" aria-pressed="${this.featured === j}"></button>`).join('')}</div></div>
    ${this.stage()}</section>
    <div class="promos9">
    <button data-id="starter" class="bundle9"><small>3-PIECE BUNDLE &nbsp; / &nbsp; −20%</small><strong>Avalanche<br>Starter</strong><b>9.58 USDC ↗</b>${img('a1')}</button>
    <button data-action="pass" class="season9"><small>SEASON 01</small><strong>Ride Pass</strong><b>${this.has('pass') ? 'View rewards' : '7.99 USDC'} ↗</b><i>01</i></button>
    </div></div>
    <div class="section9"><h2>Daily rotation</h2><span>Resets in <b id="remaining9"></b></span></div>
    <div class="grid9">${rotation(this.currentDay)
      .map((i) => this.card(i))
      .join('')}</div>
    <div class="section9"><h2>All gear</h2>${this.modes()}</div>
    <div class="grid9">${items
      .filter((i) => i.rider === this.mode)
      .map((i) => this.card(i))
      .join('')}</div>`
  }
  modes() {
    return (
      '<div class="tabs9">' +
      riders.map((m) => `<button data-mode="${m}" aria-pressed="${this.mode === m}">${m}</button>`).join('') +
      '</div>'
    )
  }
  rewards() {
    const xp = this.closet.xp
    return `<section class="pass9 season9"><i>01</i><small>SEASON 01 &nbsp; / &nbsp; ENDS 28 FEB 2027 UTC</small><h1>Ride Pass</h1>
   <p>Earn 50 XP per verified ride, plus positive Run Score and 100 XP per claimed daily trophy. Live Heat finishers earn 150, 100 and 75 XP for the podium, then 50 XP per finish.</p>
   <button class="lime9" data-id="pass">${this.has('pass') ? 'Pass active ✓' : 'Get Ride Pass · 7.99 USDC ↗'}</button></section>
   <div class="section9"><h2>Premium track</h2><span>${xp} XP &nbsp; / &nbsp; ${this.closet.trophies} ${this.closet.trophies === 1 ? 'trophy' : 'trophies'}</span></div>
   <progress value="${xp}" max="1000"></progress>
   <div class="grid9 track9">${items
     .filter((i) => i.tier)
     .sort((a, b) => a.tier - b.tier)
     .map((i) => this.card(i, 'Tier ' + i.tier))
     .join('')}</div>
   <div class="section9"><h2>Free track</h2><span>Keep what you earn</span></div>
   <div class="grid9">${items
     .filter((i) => i.bound && !i.tier)
     .map((i) => this.card(i))
     .join('')}</div>`
  }
  garage() {
    const look = this.look(this.mode)
    return `<div class="section9"><h2>Garage</h2>${this.modes()}</div>
    <div class="inspect9 garage9">${this.stage()}<section><small>${this.mode.toUpperCase()} &nbsp; / &nbsp; LOADOUT</small>
    <div class="slots9">${slots
      .map((slot) => {
        const id = look[slot]
        return `<button data-slot="${slot}">${id ? img(id) : '<i>＋</i>'}<span>${slot}<strong>${id ? sku(id).name : 'Standard'}</strong></span></button>`
      })
      .join('')}</div>
    <button class="lime9" data-action="ride">Ride ${this.mode} →</button>
    <button class="plain9" data-action="classic">Rider name, number &amp; classic colours</button></section></div>
    <div class="section9"><h2>Collection</h2><span>${this.wallet.profile ? this.closet.owned.length + ' owned · Token-2022' : 'Connect your wallet to equip owned gear'}</span></div>
    <div class="grid9">${slots
      .map((slot) =>
        items
          .filter((i) => i.rider === this.mode && i.slot === slot)
          .sort((a, b) => Number(!!this.has(b.id)) - Number(!!this.has(a.id)))
          .map((i) => this.card(i).replace('<button ', '<button data-group="' + slot + '" '))
          .join(''),
      )
      .join('')}</div>`
  }
  item() {
    const { goods, cents } = offer(this.id),
      i = goods[0],
      bundle = this.id === 'starter',
      pass = this.id === 'pass',
      legend = i.rarity === 'Legendary'
    const owned = goods.every((x) => this.has(x.id)),
      equipped = goods.every((x) => Object.values(this.look(i.rider)).includes(x.id))
    const sold = this.stock?.sold[i.id],
      serial = this.serial(i),
      ready = this.stock && !this.loading && (!legend || !!serial)
    const price =
      this.currency === 'USDC'
        ? money(cents)
        : this.stock?.price
          ? (cost(cents, 'SOL', this.stock.price) / 1e9).toFixed(9) + ' SOL'
          : 'Waiting for Pyth'
    const hasPass = this.has('pass')
    const partial = bundle && !owned && goods.some((x) => this.has(x.id))
    const locked = partial
      ? 'View remaining pieces'
      : i.tier && !hasPass
        ? 'Ride Pass required'
        : this.closet.xp < i.xp
          ? i.xp + ' XP required'
          : ''
    const sale = this.sale?.id === this.id ? this.sale : undefined
    const unavailable = legend && sold === editionSize && !owned && !sale
    const cta = unavailable
      ? 'Sold out'
      : owned
        ? pass
          ? 'View rewards'
          : equipped
            ? 'Unequip'
            : 'Equip now'
        : !this.wallet.profile
          ? 'Connect wallet'
          : locked || (cents ? 'Buy · ' + price : 'Claim free')
    const action = owned
      ? pass
        ? 'pass'
        : 'equip'
      : !this.wallet.profile
        ? 'connect'
        : partial
          ? 'garage'
          : locked
            ? 'pass'
            : 'buy'
    const trade = owned && !bundle && !i.bound && !this.has(i.id)?.listing
    const disabled =
      unavailable ||
      (sale && this.wallet.profile
        ? !this.offered || this.loading || !this.stock
        : action === 'buy' && (!ready || (cents && this.currency === 'SOL' && !this.stock?.price)))
    return `<button class="return9" data-action="back">← &nbsp; Back to ${this.backTo === 'pass' ? 'Ride Pass' : this.backTo}</button>
   <div class="inspect9" style="--tone:${i.color};--grade:${rarity[i.rarity]}">
    ${this.stage(i.slot === 'Banner' ? '<b class="banner9">' + i.name.toUpperCase() + ' / <span id="name9"></span></b>' : '')}
    <section><small style="color:var(--grade)">◆ &nbsp; ${bundle ? 'EPIC &nbsp; / &nbsp; 3-PIECE BUNDLE' : i.rarity + ' &nbsp; / &nbsp; ' + (pass ? 'SEASON 01' : i.rider + ' ' + title(i))}</small>
    <h1>${bundle ? 'Avalanche Starter' : i.name}</h1>
    ${legend ? `<div class="serial9">${serial ? serialLabel(serial) : sale ? 'Private edition' : sold === editionSize ? 'Sold out' : 'Reading edition…'} <span>${sold !== undefined ? editionSize - sold + ' left' : ''}</span></div>` : ''}
    <p>${bundle ? 'Hot Sakura outfit, Red Shift board and Gold Rush trail. Save 20% on all three.' + (partial ? ' You already own part of this set. The discount applies to a complete new set.' : '') : description(i)}</p>
    ${i.xp ? '<p>' + this.closet.xp + ' / ' + i.xp + ' XP · ' + (i.tier ? 'Premium tier ' + i.tier : 'Free track') + '</p>' : ''}
    ${!owned && cents && !sale ? `<div class="tabs9">${['USDC', 'SOL'].map((c) => `<button data-currency="${c}" aria-pressed="${this.currency === c}">${c}</button>`).join('')}</div><div class="price9">${price} <span>+ network fees &amp; rent</span></div>` : ''}
    ${sale ? '<p>Private sale · ' + sale.lamports / 1e9 + ' SOL to ' + sale.seller.slice(0, 8) + '… · 5% withheld in gear</p>' : ''}
    <button id="buy9" class="lime9" data-action="${sale && this.wallet.profile ? 'accept' : action}" ${disabled ? 'disabled' : ''}>${sale && this.wallet.profile ? 'Accept private sale' : cta}</button>
    ${!pass && !owned ? '<button class="plain9" data-action="try">Try it on a ride →</button>' : ''}
    ${owned && !i.bound && !bundle ? '<a class="plain9" href="/resale">USDC resale · manage escrow</a>' : ''}
    ${trade ? '<button class="plain9" data-action="trade">Send / sell</button><div id="trade9" hidden><p>Trade on any Solana wallet. Send the full balance. The receiver needs over 0.5 to equip.</p><input id="to9" placeholder="Recipient wallet" aria-label="Recipient wallet"><input id="ask9" type="number" min="0" step="0.000000001" placeholder="Ask in SOL · zero to send" aria-label="Ask in SOL"><button class="lime9" data-action="send">Send or create offer</button><input id="link9" readonly hidden aria-label="Private offer link"></div>' : ''}
    <p id="status9" role="status"></p>
    ${this.lastTx ? '<div class="receipt9">✓ Confirmed &nbsp; ' + txLink(this.lastTx) + '</div>' : ''}
    <div class="fine9">${i.bound ? 'Non-transferable' : '5% transfer fee in gear'} · Cosmetic only</div></section></div>`
  }
  render() {
    if (!this.active) return
    const p = this.wallet.profile,
      active = this.page === 'detail' ? this.backTo : this.page
    this.root.innerHTML = `<div class="nav9"><div class="shell9"><button class="logo" data-action="exit"><img src="/wave.svg" alt="">PADO</button><nav>${['shop', 'garage', 'pass'].map((t, j) => `<button data-action="${t}" aria-pressed="${active === t}">${['Shop', 'Garage', 'Ride Pass'][j]}</button>`).join('')}</nav>
   <button data-action="connect" class="account9">${p ? p.address.slice(0, 5) + '…' + p.address.slice(-4) : 'Connect wallet'}</button>
   <button class="x9" data-action="exit" aria-label="Close shop">×</button></div></div>
   <div class="shell9 content9"><div class="info9"><small>${this.loading ? 'Checking inventory…' : 'SEASON 01 &nbsp; / &nbsp; FIRST LIGHT'}</small><span><b>● ${networkName}</b> &nbsp; TEST MONEY &nbsp; <button data-action="refresh" aria-label="Refresh chain data">${this.loading ? '…' : '↻'}</button></span></div>
   ${this.notice && !this.lastTx ? '<p id="alert9"></p>' : ''}
   ${this.page === 'detail' ? this.item() : this.page === 'pass' ? this.rewards() : this.page === 'garage' ? this.garage() : this.storefront()}
   <div class="end9">PADO &nbsp; / &nbsp; SEASON 01 &nbsp; · &nbsp; Cosmetics only. All riders compete on equal terms.</div></div>`
    if (this.get('name9')) this.get('name9').textContent = p?.handle || garage.name
    if (this.get('alert9')) this.get('alert9').textContent = this.notice
    if (this.get('status9')) this.step(this.notice)
    this.tick()
    const el = this.get('stage9')
    if (!el) {
      this.studio?.stop()
      return
    }
    const shop = this.page === 'shop',
      mode = shop ? this.hero.rider : this.mode
    const look = shop
      ? outfit([this.hero.id], mode, this.serial(this.hero))
      : this.page === 'detail'
        ? this.preview()
        : this.look(mode)
    const studio = (this.studio ??= new Studio())
    void studio
      .show(el, mode, look, this.page === 'detail' ? offer(this.id).goods[0].slot : undefined)
      .then(() => {
        if (el.isConnected && this.lastTx && this.notice.startsWith('Added')) studio.cheer = performance.now()
      })
      .catch(() => {
        el.textContent = '3D preview unavailable. Refresh to retry.'
      })
  }
}
