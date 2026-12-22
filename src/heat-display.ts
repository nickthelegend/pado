import { outcome } from './guide'
import { participant } from './participant'
import { Buffer } from 'buffer'
import { standings, tieReason, unpackRank } from './ranking'
import { readCap, runScore, TROPHY_SCORE } from './run-score'
import { runScore as priorScore } from './v11-score'
import { readCap as priorCap } from './v12-score'
import { V12, V13 } from './run-score'
import { ringSigma, terrainSigma } from './terrain'
import { PublicKey } from '@solana/web3.js'
import { riders, sku, slots, type Look } from './catalog'
import { api as request } from './network'
import { esc, link, markets, pda, api, short } from './rollup'
import { cluster, rpc } from './wallet'
import deployment from '../deployments/devnet.json'
import { replayHeat } from './heat-motion'
import { ridingPoints, skillFlow } from './skills'

const looks = new Map<string, Promise<Look | undefined>>()
export function kitFor(owner: PublicKey, world: number) {
  const key = String(owner) + world
  if (!looks.has(key))
    looks.set(
      key,
      Promise.race([
        request<Look>('/heat-kit?id=' + owner + '&mode=' + riders[world]).catch(() => undefined),
        new Promise<undefined>((resolve) => setTimeout(resolve, 1800)),
      ]),
    )
  return looks.get(key)!
}
export async function grid(h: any, target: HTMLElement) {
  const rows = h.rows.slice(0, h.count)
  const cards = await Promise.all(
    rows.map(async (r: any, i: number) => {
      const look = await kitFor(r.owner, h.world)
      const gear = slots.flatMap((slot) => (look?.[slot] ? [sku(look[slot]!)] : []))
      const kit = gear.map((x) => x.name).join(' · ') || (look ? 'Standard kit' : 'Kit unavailable')
      return `<article class="seat ready"><span>0${i + 1}</span>
      ${gear.length ? '<img alt="" src="/kit/' + gear[0].id + '.webp">' : '<i class="raceArt" style="background-image:url(/preview-' + riders[h.world] + '.jpg)"></i>'}
      <div><strong>${participant(r.owner)}</strong><small>${kit}</small></div><b>${h.state === 2 ? 'Finished' : h.state ? 'On course' : 'Ready'}</b></article>`
    }),
  )
  for (let i = h.count; i < h.capacity; i++)
    cards.push(`<article class="seat empty"><span>0${i + 1}</span>Waiting for player</article>`)
  const html = `<div class="gridTitle"><h2>${riders[h.world]} · ${markets[h.market]}</h2><small>${h.count} / ${h.capacity} riders</small><b id="heatClock"></b></div><div class="seatGrid">${cards.join('')}</div>`
  const version = [h.state, h.count, ...rows.map((r: any) => String(r.owner))].join('/')
  if (target.dataset.version !== version) {
    target.innerHTML = html
    target.dataset.version = version
  }
  const clock = target.querySelector<HTMLElement>('#heatClock')!
  const seconds = Math.ceil(Number(h.start || 0) - Date.now() / 1000),
    left = Math.ceil(Number(h.deadline) - Date.now() / 1000)
  clock.textContent =
    h.state === 1
      ? seconds > 0
        ? 'Starts in ' + seconds + 's'
        : 'Live'
      : h.state === 2
        ? 'Settling'
        : left <= 0
          ? 'Closed'
          : h.count === h.capacity
            ? 'Grid full · preparing start'
            : 'Join within ' + left + 's'
}
// Project the same signed integer fee and funding operations as Position::realize.
export function projectedNet(p: any, q: number, now: number) {
  if (!p || !Number(p.entry) || !Number(p.stake)) return undefined
  if (p.status) return Number(p.net)
  const n = BigInt(p.stake) * BigInt(p.leverage),
    price = BigInt(q),
    entry = BigInt(p.entry)
  const dir = p.side === 1 ? 1n : -1n,
    rate = BigInt(p.settings.feeBps)
  const fees = (n * rate) / 10000n + (((n * price) / entry) * rate) / 10000n
  const funding =
    (dir *
      (n * BigInt(Math.max(0, Math.floor(now) - Number(p.opened))) -
        BigInt(p.deferred) * BigInt(p.leverage)) *
      BigInt(p.settings.fundingBps)) /
    288000000n
  const change = (dir * n * (price - entry)) / entry - fees - funding
  return Number(BigInt(p.net) + (change < -BigInt(p.stake) ? -BigInt(p.stake) : change))
}
export function heatScore(
  s: number[],
  p: any,
  mark: number,
  start: number,
  sumPpm: number,
  grades: number[],
) {
  if (!p || !Number(p.stake)) return 0
  const current = s[14] & V12
  return (current ? runScore : priorScore)(
    ridingPoints(s),
    p.status || 1,
    Number(p.entry),
    Number(p.exit) || mark,
    p.side,
    current ? ringSigma(sumPpm, s[13]) : terrainSigma(grades.slice(0, s[13])),
    s[7] - Math.max(0, Number(p.opened) - start) * 20,
    p.leverage,
    projectedNet(p, mark, Date.now() / 1000) ?? 0,
  ).score
}
export function qaRun(heat: PublicKey) {
  if (cluster !== 'devnet') return
  return [deployment.v14?.heat, deployment.v12?.heat, deployment.v12?.daily].find((proof) => proof?.address === String(heat))
}

export async function podium(h: any, heat: PublicKey, sig: string, owner?: PublicKey) {
  const recorded = h.rows.slice(0, h.count)
  // Archived v11 heats have no rank word. Keep their original trophy recipient.
  const rows = recorded.every((r: any) => !r.rank)
    ? recorded.sort((a: any, b: any) => b.score - a.score)
    : standings<any>(recorded, (who) => pda('ride', heat, who).toBytes())
  const qa = qaRun(heat)
  const ranked = rows.length > 1 && rows.every((row: any) => row.rank)
  const points = rows.map((r: any) => unpackRank(r.rank).riding)
  const tie = ranked ? rows.findIndex((row: any, i: number) => tieReason(row, rows[i + 1])) : -1
  const decision =
    tie >= 0 && ranked
      ? 'Tie-break · ' + (tie + 1) + ' vs ' + (tie + 2) + ' · ' + tieReason(rows[tie], rows[tie + 1])
      : 'No tied scores'
  const spread = ranked
    ? '<div class="spread12"><b>Ride spread · ' +
      Math.min(...points) +
      '–' +
      Math.max(...points) +
      '</b><span>' +
      decision +
      '</span></div>'
    : ''
  const keys = rows.flatMap((r: any) => {
    const key = pda('ride', heat, r.owner)
    return [key, pda('position', key)]
  })
  const data = await rpc.getMultipleAccountsInfo(keys).catch(() => [])
  function decode(index: number, name: string) {
    const account = data[index]
    return account?.owner.equals(api.programId)
      ? (api.coder.accounts.decode(name, name === 'position' && account.data.length === (api.account as any).position.size - 24 ? Buffer.concat([account.data, Buffer.alloc(24)]) : account.data) as any)
      : undefined
  }
  let summary = ''
  const cards = await Promise.all(
    rows.map(async (r: any, i: number) => {
      const ride = decode(2 * i, 'ride'),
        p = decode(2 * i + 1, 'position')
      const gates =
        ride && p ? replayHeat(ride, p, h).gates.map((x) => (!x ? 'Hold' : x > 0 ? 'BUY' : 'SHORT')) : []
      const timeline = gates
        .map(
          (g, j) =>
            `<i class="${g==='BUY'?'Right':g==='SHORT'?'Left':'Skip'}" title="Gate ${j + 1} · ${g}">${g === 'BUY' ? '↗' : g === 'SHORT' ? '↖' : '○'}</i>`,
        )
        .join('')
      const me = r.owner.equals(owner ?? PublicKey.default)
      const rank = unpackRank(r.rank)
      const ridePts = r.rank
        ? rank.riding
        : ride && p && Number(p.stake)
          ? ridingPoints(ride.motion, r.status)
          : 0
      if(me && p && Number(p.entry)) summary=outcome(markets[h.market],p.side,Number(p.entry)/1e6,Number(p.exit)/1e6,Number(r.net)/1e6,ridePts,Math.max(0,r.score-ridePts),r.status,i+1,rows.length)
      const reason = r.rank && tieReason(r, rows[i + 1])
      const lev = rank.leverage || p?.leverage
      const policy = qa?.riders.find((entry) => entry.owner === String(r.owner))?.policy
      const label = policy && qa !== deployment.v14.heat ? ' · ' + esc(policy.replaceAll('-', ' ')) : ''
      return `<article class="place10 ${me ? 'mine' : ''}"><em>${i + 1}</em><div><strong>${participant(r.owner,me)}${label}</strong> <span>${['', 'Banked', 'Liquidated', 'Crash', 'Abandoned'][r.status]}</span>${p && Number(p.stake) ? `<span class="reveal10">${p.side === 1 ? 'BUY' : 'SHORT'} · ${Number(p.stake) / 1e6} pUSD · ${lev}×</span>` : lev ? `<span>${lev}×</span>` : ''}<div class="timeline10" aria-label="${gates.join(', ')}">${timeline || (ride ? 'No gates reached' : 'Tape unavailable')}</div></div><div><b class="${r.score < 0 ? 'down10' : r.score > 0 ? 'up10' : ''}">${r.score} pts</b><span class="${Number(r.net) < 0 ? 'down10' : 'up10'}">${(Number(r.net) / 1e6).toFixed(6)} pUSD</span></div>
    ${r.rank || (ride && p) ? `<div class="score10"><span>Ride ${ridePts}/700</span><span>Read ${Math.max(0, r.score - ridePts)}/${r.rank ? (ride && !(ride.motion[14] & V13) ? priorCap : readCap)(lev) : 300}</span>${ride ? `<span>Flow ×${skillFlow(ride.motion[15]).toFixed(1)}</span>` : ''}${reason ? `<span>Tie-break · ${reason}</span>` : ''}${(r.status === 3 || (ride?.motion[14] & V13 && r.status >= 2)) ? '<span>Half Ride kept</span>' : ''}</div>` : ''}</article>`
    }),
  )
  const award = pda('winner', heat, rows[0].owner)
  const trophy = await rpc.getTokenAccountBalance(award).catch(() => undefined)
  const prize =
    rows[0].score >= TROPHY_SCORE && trophy?.value.amount === '1'
      ? '<p class="trophy10">Race trophy · ' +
        participant(rows[0].owner,rows[0].owner.equals(owner ?? PublicKey.default)) +
        '</p>'
      : ''
  const shareUrl = location.origin + '/heats?heat=' + heat
  const extra = h.title && owner && !h.host.equals(owner) ? '&heat=' + heat + '&host=' + h.host : ''
  return `${summary ? '<p class="summary14">'+summary+'</p>' : ''}<small class="mini10">${qa ? (rows.length === 1 ? 'Daily · BOT' : 'Race · ' + rows.length + ' BOTs') : esc(h.title || (h.capacity===1?'Daily':'Race'))} · ${markets[h.market]} / ${riders[h.world]}</small><h2>Final standings</h2>${spread}${prize}
   ${cards.join('')}<div class="receiptChip">${link(sig, false, 'Settled on Solana')} · Free play</div>
   <div class="tools10"><a class="main10" href="/heats?rematch=${h.world}-${h.market}-${h.capacity}">Rematch</a><button id="share10" data-url="${shareUrl}">Share</button>
   <a class="cta10" href="/?shop=1${extra}">Shop this heat</a><a href="/chain">Receipts</a></div>`
}
export function shareHeat() {
  const share = document.querySelector<HTMLButtonElement>('#share10')
  if (share)
    share.onclick = async () => {
      try {
        await navigator.clipboard.writeText(share.dataset.url!)
        share.textContent = 'Copied'
      } catch {
        share.insertAdjacentHTML(
          'afterend',
          '<input readonly aria-label="Results link" value="' + esc(share.dataset.url) + '">',
        )
        share.disabled = true
      }
    }
}
