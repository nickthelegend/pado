import type { Mode } from './logic.ts'
export const season = '01'
export const windowUTC = [Date.UTC(2026, 11, 19), Date.UTC(2027, 2, 1)]
export const editionSize = 100
export const riders: Mode[] = ['Avalanche', 'Trail', 'Moto']
export const slots = ['Outfit', 'Helmet', 'Skin', 'Trail', 'Victory', 'Banner'] as const
export type Slot = (typeof slots)[number]
export type Look = Partial<Record<Slot, string>> & { serial?: number }
export const rarity = { Common: '#b2c5d0', Rare: '#5bcaff', Epic: '#cc97ff', Legendary: '#ffbc58' }
export type Item = {
  id: string
  name: string
  rider: Mode
  slot: Slot | 'Pass'
  variant: number
  rarity: keyof typeof rarity
  cents: number
  xp: number
  tier: number
  bound: boolean
  color: string
}
export const pass: Item = {
  id: 'pass',
  name: 'Ride Pass',
  rider: 'Avalanche',
  slot: 'Pass',
  rarity: 'Epic',
  variant: 0,
  cents: 799,
  xp: 0,
  tier: 0,
  bound: true,
  color: '#c2ff46',
}
const names = [
  [
    'Frostline',
    'Hot Sakura',
    'Glacier Club',
    'Solar Flare',
    'Bluebird',
    'Chrome Halo',
    'Drift',
    'Red Shift',
    'Aurora',
    'Gold Rush',
    'Ticker Tape',
    'Tail Press',
    'Orbit Flip',
    'Summit',
  ],
  [
    'Pine Mist',
    'Riptide',
    'Moss Circuit',
    'Hornet',
    'Wild Mint',
    'Silver Arc',
    'Birch',
    'Signal',
    'Afterglow',
    'Honey Dust',
    'Night Market',
    'Manual',
    'Full Send',
    'Ridgeline',
  ],
  [
    'Dust Storm',
    'Cobalt',
    'Flameproof',
    'Supernova',
    'Clay',
    'Mercury',
    'Badlands',
    'Octane',
    'Live Wire',
    'Brass Rain',
    'Limit Line',
    'High Noon',
    'Overdrive',
    'Holeshot',
  ],
]
const colors = [
  ['95e0ff', 'ff4774', '8a75ff', 'ffac27', '35caff', 'ccf4ff', 'f5eddd', 'ff4338', '11ffd2'],
  ['aff7df', '00bed8', 'b5f254', 'ddff31', '34eb93', 'ffd773', 'f5c37e', 'ff5d3c', '89ff3c'],
  ['ffceb0', '5484ff', 'ff6632', 'ff4137', 'ff7d33', 'e0fbff', '97c6dd', 'ffe257', 'f764fd'],
]
const kinds: Slot[] = [
  'Outfit',
  'Outfit',
  'Outfit',
  'Outfit',
  'Helmet',
  'Helmet',
  'Skin',
  'Skin',
  'Skin',
  'Trail',
  'Trail',
  'Victory',
  'Victory',
  'Banner',
]
const premium = ['a12', 't2', 'm10', 'a2', 't12', 'm5', 'a10', 'm2', 't10', 'm12']
export const items: Item[] = riders.flatMap((rider, r) =>
  names[r].map((name, i) => {
    const id = 'atm'[r] + i,
      slot = kinds[i],
      variant = i - kinds.indexOf(slot),
      tier = premium.indexOf(id) + 1
    const grade =
      i === 3
        ? 'Legendary'
        : [0, 4, 6, 13].includes(i)
          ? 'Common'
          : tier || [5, 8, 9].includes(i)
            ? 'Epic'
            : 'Rare'
    const bound = !!tier || grade === 'Common' || id === 'a11'
    return {
      id,
      name,
      rider,
      slot,
      variant,
      rarity: grade as Item['rarity'],
      tier,
      bound,
      xp: tier
        ? tier * 100
        : id === 'a11'
          ? 350
          : i === 0
            ? 50
            : i === 4
              ? 100
              : i === 6
                ? 200
                : i === 13
                  ? 300
                  : 0,
      cents: bound ? 0 : i === 3 ? 1499 : slot === 'Outfit' ? 599 : 299,
      color: '#' + (colors[r][i] ?? ['ffc045', '49ffdb', '7cd7ff', 'dd99ff', 'c2ff46'][i - 9]),
    }
  }),
)
export const catalog = [...items, pass]
export const starter = ['a1', 'a7', 'a9']
export const sku = (id: string) => {
  const item = catalog.find((i) => i.id === id)
  if (!item) throw Error('Unknown item')
  return item
}
export function offer(id: string) {
  const goods = (id === 'starter' ? starter : [id]).map(sku)
  return {
    goods,
    cents: Math.round(goods.reduce((sum, i) => sum + i.cents, 0) * (id === 'starter' ? 0.8 : 1)),
  }
}
export function rotation(day: number) {
  const stock = items.filter((i) => i.cents && i.rarity !== 'Legendary')
  return Array.from({ length: 6 }, (_, i) => stock[(day * 5 + i * 7) % stock.length])
}
export const serialLabel = (n: number) => '#' + String(n).padStart(3, '0') + '/' + editionSize
export function outfit(ids: string[], rider: Mode, serial?: number): Look {
  const look: Look = {}
  for (const item of items)
    if (item.rider === rider && item.slot !== 'Pass' && ids.includes(item.id)) {
      look[item.slot] = item.id
      if (item.rarity === 'Legendary') look.serial = serial
    }
  return look
}
export type Inventory = { id: string; mint: string; account: string; amount: number; serial?: number; listing?: string }
export type Stock = {
  sold: Record<string, number>
  price?: number
  authority: string
  treasury: string
  usdc: string
  site: string
  genesis: string
}
export type Closet = { owned: Inventory[]; xp: number; trophies: number }
