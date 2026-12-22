import { guide, introduce } from './guide'
import { participant } from './participant'
import { compareRank } from './ranking'
import { rankedEligible, capLabel } from './heat-rules'
import { readCap } from './run-score'
import './finish.css'
import { grid, podium, shareHeat } from './heat-display'
import { todayHeats } from './heat-preview'
import { bindClicks, padMenu } from './interaction'
import './style.css'
import './live.css'
import './heat.css'
import { ComputeBudgetProgram, PublicKey, Keypair } from '@solana/web3.js'
import { cluster, rpc } from './wallet'
import {
  api,
  connect,
  currentHeat,
  delegate,
  er,
  esc,
  ix,
  link,
  markets,
  marketHealth,
  num,
  pda,
  read,
  short,
  signBase,
  writer,
  bn,
} from './rollup'
import { riders, sku } from './catalog'
import { Sound } from './audio'
import {
  getAssociatedTokenAddressSync as ata,
  createAssociatedTokenAccountIdempotentInstruction as createAta,
} from '@solana/spl-token'
document.body.className = 'live10'
document.body.innerHTML =
  '<canvas id="world" hidden></canvas><main id="live10"><nav><a href="/"><img width="32" src="/wave.svg" alt=""> PADO</a>' +
  ['Heats', 'Resale', 'Sponsor', 'Business', 'Chain']
    .map(
      (n) =>
        '<a href="/' +
        n.toLowerCase() +
        '" ' +
        (location.pathname === '/' + n.toLowerCase() ? 'aria-current="page"' : '') +
        '>' +
        (n==='Heats'?'Race':n) +
        '</a>',
    )
    .join('') +
  '<button id="guide10" aria-label="How to ride">?</button></nav><div id="body10"><p role="status">Loading race data…</p></div><div role="status" class="error10" id="message10"></div></main>'
document.getElementById('guide10')!.onclick=guide
if(location.pathname==='/heats' && !new URLSearchParams(location.search).has('heat')) introduce()
export const el = (s: string) => document.getElementById(s)!
const value = (s: string) => (el(s) as HTMLInputElement).value
const today = Math.floor(Date.now() / 86400000)
const body = el('body10')
const audio = new Sound()
bindClicks(audio)
let buttons = 0
function menu() {
  const pad = Array.from(navigator.getGamepads?.() ?? []).find(Boolean)
  if (pad && !el('live10').hidden) {
    const mask = pad.buttons.reduce((m, b, i) => (b.pressed ? m | (1 << i) : m), 0)
    if (mask & ~buttons) padMenu(el('live10'), mask & ~buttons, () => history.back())
    buttons = mask
  }
  requestAnimationFrame(menu)
}
menu()
export function action(id: string, fn: () => Promise<unknown>) {
  const btn = el(id) as HTMLButtonElement
  btn.onclick = async () => {
    btn.disabled = true
    el('message10').textContent = ''
    try {
      await fn()
    } catch (e) {
      el('message10').textContent = (e as Error).message.slice(0, 330)
      el('message10').scrollIntoView({ block: 'nearest' })
    } finally {
      btn.disabled = false
    }
  }
}
// Keep the native form value for gamepads and rematches. Only the labelled
// segmented controls participate in focus and pointer navigation.
function choices() {
  for (const field of body.querySelectorAll('select')) {
    const label = field.parentElement!
    const group = document.createElement('div')
    group.className = 'choice11'
    group.setAttribute('role', 'group')
    group.setAttribute('aria-label', label.firstChild!.textContent!)
    field.hidden = true
    field.style.display = 'none'
    label.after(group)
    group.append(label)
    const sync = () =>
      group
        .querySelectorAll('button')
        .forEach((b) => b.setAttribute('aria-pressed', String(field.value === b.dataset.value)))
    for (const option of field.options) {
      const b = document.createElement('button')
      b.dataset.field = field.id
      b.dataset.value = option.value
      b.textContent = option.text + (field.id === 'lev10' ? '×' : '')
      b.onclick = () => {
        field.value = option.value
        sync()
        field.dispatchEvent(new Event('change'))
      }
      group.append(b)
    }
    sync()
  }
}
function showWorld(index: number) {
  const hero = body.querySelector<HTMLElement>('.hero10')!
  hero.style.setProperty('--world14', 'url("/preview-' + riders[index] + '.jpg")')
}
async function daily() {
  body.innerHTML = `<div class="hero10"><small>Ranked / SOL · Avalanche</small><h1>Daily</h1>
  <div>Ride the same course alone once a day. Your score goes on the leaderboard. ${capLabel(10)}.</div></div>
  <div class="panel10"><h2>One rider · 60 seconds</h2><p>Claim pUSD at least one UTC day before entering. Practice is always open. Your cues unlock at the start. Opening uses today’s start. Join within two minutes. Free play with pUSD. Solana fees and rent apply.</p>
  <button id="daily11" class="main10">Open today’s start gate</button> <a href="/">Practice (unranked)</a></div>
  <div id="open10"><h2>Today’s results</h2><p>Reading settled runs…</p></div>`
  action('daily11', async () => {
    const host = await connect(),
      heat = pda('heat', host, num(today))
    if (!(await rpc.getAccountInfo(heat))) {
      const player = await read(rpc, 'player', pda('player', host))
      if (!rankedEligible(player?.lastDay, today))
        throw Error('Claim free pUSD in a heat lobby. Daily opens the next UTC day. Practice is open now.')
      const sol = (await marketHealth())[1]
      if (!sol.enabled) throw Error(sol.reason || 'SOL unavailable')
      const dropSeed = pda('drop', num(today))
      if (!Number((await read(rpc, 'dropSeed', dropSeed))?.slot))
        throw Error('Waiting for today’s course seed')
      await signBase([
        ix('openHeat', { host, heat, dropSeed, medal: pda('medal', heat) }, bn(today), 1, 0, 1),
      ])
    }
    location.href = '/heats?heat=' + heat
  })
  const rows = (await todayHeats())
    .filter(
      ({ account: h }) =>
        Number(h.nonce) === today &&
        h.state === 3 &&
        h.count === 1 &&
        h.capacity === 1 &&
        h.market === 1 &&
        h.world === 0 &&
        h.rows[0].status !== 4 &&
        h.rows[0].side > 0 &&
        h.host.equals(h.rows[0].owner),
    )
    .map((row) => ({
      ...row,
      ...row.account.rows[0],
      rideKey: pda('ride', row.publicKey, row.account.host).toBytes(),
    }))
    .sort(compareRank)
  el('open10').innerHTML =
    '<h2>Today’s results</h2>' +
    (rows
      .map(
        ({ account: h, publicKey: k }, i) =>
          `<div class="line10"><b>${i + 1}　${participant(h.host)}</b>${h.rows[0].score} pts<a href="/heats?heat=${k}">Receipt ↗</a></div>`,
      )
      .join('') || '<p>No settled runs yet today.</p>')
}
async function lobby() {
  if (new URLSearchParams(location.search).get('daily') === '1') return daily()
  const heatId = new URLSearchParams(location.search).get('heat')
  if (heatId) {
    const heat = new PublicKey(heatId)
    const h = (await read(rpc, 'heat', heat)) ?? (await read(er, 'heat', heat))
    if (!h) throw Error('Setup required: heat unavailable on this ledger')
    if (!h.state && Number(h.deadline)>Date.now()/1000) introduce()
    const label = Number(h.nonce) === Number(h.day) ? 'Daily' : esc(h.title || 'Race')
    body.innerHTML =
      '<div class="hero10"><small>' +
      cluster + (import.meta.env.DEV && (window as any).padoBotRace ? ' · BOT' : '') +
      ' / ' +
      markets[h.market] +
      ' · ' +
      riders[h.world] +
      '</small><h1>' +
      label +
      '</h1><p>60 seconds · <span id="scoreCap"></span> · Trophy from 400 pts</p></div><div class="lobby11"><div id="seats10">Reading the grid…</div><div class="tools10 panel10"><label>Direction<select id="side10"><option value="1">BUY ▲</option><option value="2">SHORT ▼</option></select></label><label>Leverage · <span id="cap10"></span><select id="lev10">' +
      [1, 5, 10, 20, 25, 30, 40, 50]
        .map((n) => '<option ' + (n === 10 ? 'selected' : '') + '>' + n + '</option>')
        .join('') +
      '</select></label><button id="join10" class="main10">Join race</button><button id="watch10">Spectate</button><button id="deposit10">Claim free pUSD</button><button id="copy10">Copy lobby link</button><p>10 pUSD per fill. Up to 40 pUSD reserved. Crash, liquidation or 10 seconds without inputs costs the open stake and half your Ride. Free play with no cash value.</p></div></div><p id="receipt10"></p>'
    showWorld(h.world)
    if (Number(h.nonce) === Number(h.day)) el('join10').textContent = 'Start Daily'
    choices()
    const updateCap = () => {
      el('scoreCap').textContent = capLabel(Number(value('lev10')))
      el('cap10').textContent = currentHeat
        ? 'Read up to ' + readCap(Number(value('lev10')))
        : 'v11 · Read up to 300'
    }
    el('lev10').onchange = updateCap
    updateCap()
    if (h.title) {
      const banner = sku(['a13', 't13', 'm13'][h.banner])
      body
        .querySelector('.lobby11')!
        .insertAdjacentHTML(
          'beforebegin',
          '<div class="banner10"><img src="/kit/' +
            banner.id +
            '.webp" alt="">' +
            esc(banner.name) +
            ' · Hosted by ' +
            participant(h.host) +
            '</div>',
        )
    }
    const hosted = new URLSearchParams(location.search).get('receipt')
    if (hosted && /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(hosted))
      el('receipt10').innerHTML = link(hosted, false, 'Hosting receipt')
    const status = async (initial?: any) => {
      const current = initial ?? (await read(rpc, 'heat', heat)) ?? (await read(er, 'heat', heat))
      if (!current) throw Error('Waiting for the heat account')
      if (current.state === 3) {
        if (!el('share10')) {
          const signature = (await rpc.getSignaturesForAddress(heat, { limit: 16 })).find(
            (r) => !r.err,
          )?.signature
          if (!signature) throw Error('Waiting for the settlement receipt')
          el('seats10').innerHTML = await podium(current, heat, signature)
          if (!current.title && Number(current.nonce) !== Number(current.day))
            body.querySelector('.hero10 h1')!.textContent = 'Results'
          shareHeat()
          el('join10').closest<HTMLElement>('.tools10')!.hidden = true
        }
      } else await grid(current, el('seats10'))
      const expired = current.state === 0 && Number(current.deadline) <= Date.now() / 1000
      if (expired || current.count >= h.capacity || current.state !== 0) el('join10').hidden = true
      if (expired && !current.count)
        el('receipt10').textContent =
          Number(current.nonce) === Number(current.day)
            ? 'Today’s entry window closed. Practice is still available on the home page.'
            : 'This lobby closed without any riders. Open a new heat to race.'
      if (current.state >= 2) el('watch10').hidden = true
      if (current.state !== 0) el('deposit10').hidden = true
    }
    await status(h)
    const timer = setInterval(
      () =>
        void status().catch(() => {
          el('receipt10').textContent = 'Reconnecting to the grid…'
        }),
      cluster === 'devnet' ? 5100 : 1000,
    )
    action('copy10', async () => {
      await navigator.clipboard.writeText(location.href)
      el('copy10').textContent = 'Copied'
    })
    action('deposit10', async () => {
      const owner = await connect(),
        mint = pda('pusd'),
        wallet = ata(mint, owner)
      const k = {
        owner,
        mint,
        wallet,
        player: pda('player', owner),
        vault: pda('vault', owner),
        faucet: pda('faucet'),
      }
      const initial = (await rpc.getAccountInfo(k.player)) ? [] : [ix('initPlayer', k)]
      const sig = await signBase([
        ...initial,
        createAta(owner, wallet, owner, mint),
        ix('faucet', k),
        ix('deposit', k, bn(1e9)),
      ])
      el('receipt10').innerHTML = link(sig, false, '1,000 play pUSD deposited')
    })

    async function play(join: boolean) {
      audio.start()
      let key: Keypair | undefined, owner: PublicKey | undefined
      if (join) {
        owner = await connect()
        key = Keypair.generate()
        await writer(key) // authenticate before reserving play funds
        const player = pda('player', owner)
        if (!(await rpc.getAccountInfo(player)))
          throw Error('Setup required: get free pUSD and deposit it in the arena before joining.')
        const ride = pda('ride', heat, owner),
          position = pda('position', ride)
        // A multisigner wallet can co-sign delegation rent. The player
        // still owns and signs the position and the ephemeral ride session.
        const sponsor = new URLSearchParams(location.search).get('delegator')
        const delegator = sponsor ? new PublicKey(sponsor) : owner
        const sig = await signBase(
          [
            ComputeBudgetProgram.setComputeUnitLimit({ units: 700000 }),
            ix(
              'joinHeat',
              {
                heat,
                owner,
                session: key.publicKey,
                player,
                ride,
                position,
                vault: pda('vault', owner),
                medal: pda('medal', heat),
                recipient: pda('winner', heat, owner),
              },
              bn(40000000),
              Number(value('lev10')),
            ),
            delegate(position, delegator),
            delegate(ride, delegator),
          ],
          key,
        )
        el('receipt10').innerHTML = 'Ride delegated · ' + link(sig) + ' · Loading course…'
      }
      clearInterval(timer)
      await (
        await import('./heat-ride')
      ).race(heat, h, owner, key, Number(value('lev10')), Number(value('side10')), audio)
    }
    action('join10', () => play(true))
    action('watch10', () => play(false))
    return
  }
  body.innerHTML =
    '<div class="hero10"><small>MagicBlock / ' +
    cluster +
    '</small><h1>Race</h1><div>Up to 8 players race live on the same chart. The winner earns the trophy from 400 points.</div><a href="/heats?daily=1">Ranked Daily ↗</a></div><div class="panel10"><h2>Open a lobby</h2><p id="feed10">Checking oracle accounts…</p><div class="grid10"><label>Market<select id="market10"><option value="1">SOL</option><option value="0">BTC</option><option value="2">ETH</option></select></label><label>World<select id="world10">' +
    riders.map((r, i) => '<option value="' + i + '">' + r + '</option>').join('') +
    '</select></label><label>Riders<select id="count10">' +
    [1, 2, 3, 4, 5, 6, 7, 8]
      .map(
        (n) =>
          '<option value="' +
          n +
          '" ' +
          (n === 4 ? 'selected' : '') +
          '>' +
          (n === 1 ? 'Solo' : n) +
          '</option>',
      )
      .join('') +
    '</select></label></div><div class="grid10"><label>Creator title · optional<input maxlength="36" id="title10" placeholder="Race"></label><label>Creator banner<select id="banner10"><option>Summit</option><option>Ridgeline</option><option>Holeshot</option></select></label></div><p>Leave the title blank to host free. A branded heat costs 1.99 test USDC and earns 10% of eligible gear sales from its results. Network fees and rent apply. No paid entry.</p><button class="main10" id="host10">Host race</button></div><div id="open10"></div>'
  const rematch = new URLSearchParams(location.search).get('rematch')
  if (rematch && /^[0-2]-[0-2]-[1-8]$/.test(rematch)) {
    rematch
      .split('-')
      .forEach((v, i) => ((el(['world10', 'market10', 'count10'][i]) as HTMLSelectElement).value = v))
    el('host10').textContent = 'Open rematch'
  }
  showWorld(Number(value('world10')))
  el('world10').addEventListener('change', () => showWorld(Number(value('world10'))))
  el('open10').innerHTML = '<p>Checking today’s heats…</p>'
  body.querySelector('.hero10')!.after(el('open10'))
  const branding = el('title10').parentElement!.parentElement!
  branding.classList.add('creatorFields')
  branding.insertAdjacentHTML('beforeend', '<div id="brandPreview"></div>')
  const preview = () => {
    const n = (el('banner10') as HTMLSelectElement).selectedIndex
    const custom = !!value('title10').trim()
    el('brandPreview').innerHTML =
      '<img src="/kit/' +
      ['a13', 't13', 'm13'][n] +
      '.webp" alt=""><div><b>' +
      esc(value('title10') || value('banner10')) +
      '</b><small>' +
      (custom ? 'Creator · 1.99 test USDC' : 'Free · no branding') +
      '</small></div>'
    el('host10').textContent = custom ? 'Host · 1.99 test USDC' : rematch ? 'Open rematch' : 'Host race'
  }
  el('title10').oninput = el('banner10').onchange = preview
  preview()
  choices()
  const showMarkets = async () => {
    const data = await marketHealth()
    el('feed10').innerHTML = data
      .map(
        (m) =>
          '<span class="' +
          (m.live && m.base ? 'ok' : 'stale') +
          '"><b>' +
          esc(m.label) +
          '</b>' +
          ' · ' +
          (m.live ? 'ER $' + m.teePrice.toFixed(3) : 'ER pending') +
          ' · ' +
          (m.base ? 'Pyth ready' : 'Race only · ' + m.reason) +
          '</span>',
      )
      .join('')
    return data
  }
  void showMarkets().catch(
    () => (el('feed10').textContent = 'Price check unavailable. Try again before opening a lobby.'),
  )
  action('host10', async () => {
    const market = Number(value('market10')),
      world = Number(value('world10')),
      count = Number(value('count10')),
      title = value('title10').trim()
    const ring = await read(er, 'candleRing', pda('ring', [market]))
    if (!ring || Math.abs(Date.now() / 1000 - Number(ring.published)) > 5)
      throw Error('Setup required: live ' + markets[market] + ' candle crank.')
    const check = (await showMarkets())[market]
    if (!check.base) throw Error(check.label + ' · ' + check.reason + '. Choose a market with Pyth ready.')
    const host = await connect(),
      nonce = Date.now(),
      heat = pda('heat', host, num(nonce))
    const list = [
      ix(
        'openHeat',
        { host, heat, dropSeed: pda('drop', num(today)), medal: pda('medal', heat) },
        bn(nonce),
        market,
        world,
        count,
      ),
    ]
    if (title) {
      const cfg = await read(rpc, 'shopPolicy', pda('shop'))
      if (!cfg) throw Error('Setup required: on-chain store policy')
      list.push(
        ix(
          'brandHeat',
          {
            heat,
            payment: {
              buyer: host,
              source: ata(cfg.usdc, host),
              shop: pda('shop'),
              treasury: ata(cfg.usdc, cfg.treasury),
              tokenProgram: (await import('@solana/spl-token')).TOKEN_PROGRAM_ID,
            },
          },
          title,
          (el('banner10') as HTMLSelectElement).selectedIndex,
        ),
      )
    }
    const sig = await signBase(list)
    location.href = '/heats?heat=' + heat + '&receipt=' + sig
  })
  const drop = await read(rpc, 'dropSeed', pda('drop', num(today)))
  if (!drop || !Number(drop.slot))
    throw Error('Setup required: today’s VRF Drop has not opened. The original arena is available from Home.')
  const dropKey = pda('drop', num(today)),
    proof = (await rpc.getSignaturesForAddress(dropKey, { limit: 10 })).find(
      (r) => r.slot === Number(drop.slot) && !r.err,
    )
  const seed = new DataView(Uint8Array.from(drop.random).buffer).getUint32(0, true)
  body
    .querySelector('.hero10')
    ?.insertAdjacentHTML(
      'beforeend',
      '<p>VRF Drop · Seed ' + (proof ? link(proof.signature, false, String(seed)) : String(seed)) + '</p>',
    )
  const found = await todayHeats()
  el('open10').innerHTML =
    '<h2>Today’s lobbies</h2>' +
    (found.length ? '' : '<p class="empty10">No heats yet today. Open the first grid below.</p>') +
    found
      .filter((x: any) => Number(x.account.day) === today)
      .map(
        ({ account: h, publicKey: k }: any) =>
          '<div class="line10"><b>' +
          (Number(h.nonce) === today ? 'Daily' : esc(h.title || 'Race')) +
          ' · ' +
          markets[h.market] +
          '</b>' +
          riders[h.world] +
          ' · ' +
          h.count +
          '/' +
          h.capacity +
          '<a href="/heats?heat=' +
          k +
          '">' +
          (h.state === 3 ? 'Results' : 'View') +
          ' ↗</a></div>',
      )
      .join('')
}
async function boot() {
  if (location.pathname === '/heats') return lobby()
  await (await import('./receipts')).pages(body)
}
void boot().catch((e) => {
  body.querySelectorAll('[role=status]').forEach((n) => n.remove())
  if (el('open10')) el('open10').textContent = 'Heat list unavailable.'
  el('message10').innerHTML =
    '<b>Setup required</b> ' +
    esc(
      String(e.message)
        .replace(/^Setup required: /, '')
        .slice(0, 260),
    ) +
    ' <a href="">Retry</a>'
})
