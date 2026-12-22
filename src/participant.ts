import { short } from './rollup'

// Public QA wallets recorded in qa/v12b/riders.json. A spectator sees
// the same BOT designation even when no QA controller is running locally.
const bots = new Set([
  'B2eArPdYPXKfE97VMypCdrZ2Tv3isNHoHZT467L3nfq6',
  'HwD2jPXiKPAbCowofibrZNFA6Ps5KS8YK9oxRaNSRG1d',
  'AcMZaN1T1FsizViyLjkUtXMB2vVwfYzTVQCLZv1gkdZ3',
  'Fi366ELcgy7VugANd5zCykZkLVf5HHCaGRjf1MM3c9tj',
  '8vosB9j4iBNwnxc6kqF5RR3itgoztE2DtcvDuibfyds8',
  '3dqYQftoG2iTCrKuo6Rqca8JCJeFB2Y79CzcFj882Wgc',
  'BY5RyjDhidGtDWs6yHrJuMfAabZ2fBWp77jrdd6feAW1',
  'FBcTiULre8rgLgo8mzotkNAxBQ6xFTGSjGuh62FXEsWE',
])
export function participant(owner: unknown, me = false) {
  const bot = bots.has(String(owner)) || (import.meta.env.DEV && (window as any).padoBotRace)
  return (me ? 'You · ' : '') + (bot ? 'BOT ' : '') + short(owner)
}
