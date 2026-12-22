import { participant } from './participant'
import { api, er, markets, short } from './rollup'
import { riders } from './catalog'

// The base program only lists undelegated accounts. Read the ER too so a
// full lobby doesn't disappear as soon as the operator starts the race.
export async function todayHeats() {
  const today = Math.floor(Date.now() / 86400000)
  const [base, remote] = await Promise.allSettled([
    (api.account as any).heat.all(),
    er.getProgramAccounts(api.programId, {
      filters: [{ memcmp: { offset: 0, bytes: api.coder.accounts.memcmp('heat').bytes } }],
    }),
  ])
  if (base.status === 'rejected' && remote.status === 'rejected') throw Error('Heat network unavailable')
  const all = new Map<string, { publicKey: any; account: any }>()
  if (remote.status === 'fulfilled')
    for (const row of remote.value) {
      if (row.account.data.length)
        all.set(String(row.pubkey), {
          publicKey: row.pubkey,
          account: api.coder.accounts.decode('heat', row.account.data),
        })
    }
  if (base.status === 'fulfilled') for (const row of base.value) all.set(String(row.publicKey), row)
  return [...all.values()]
    .filter(({ account: h }) => Number(h.day) === today)
    .sort((a, b) => Number(b.account.start) - Number(a.account.start))
}
export async function heatPreview(node: HTMLAnchorElement) {
  const title = node.querySelector('b')!,
    detail = node.querySelector('span')!
  async function update() {
    if (document.hidden || node.closest('[hidden]')) return
    try {
      const list = await todayHeats()
      const match =
        list.find(({ account: h }) => h.capacity > 1 && h.state === 1) ||
        list.find(({ account: h }) => h.capacity > 1 && !h.state && Number(h.deadline) > Date.now() / 1000)
      node.href = match ? '/heats?heat=' + match.publicKey : '/heats'
      const h = match?.account
      title.textContent = h
        ? (h.state === 1 ? 'Live now' : 'On the grid') + ' · ' + markets[h.market] + ' / ' + riders[h.world]
        : 'Race'
      detail.textContent = h
        ? h.count +
          '/' +
          h.capacity +
          ' ready · ' +
          (h.rows
            .slice(0, h.count)
            .map((r: any) => participant(r.owner))
            .slice(0, 3)
            .join('  ') || 'Join first')
        : 'Host a live race'
    } catch {
      title.textContent = 'Race'
      detail.textContent = 'Unable to refresh · View lobbies'
      node.href = '/heats'
    }
  }
  await update()
  setInterval(() => void update(), 10000)
}
