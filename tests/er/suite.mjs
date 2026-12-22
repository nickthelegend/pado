process.env.VITE_API_URL = 'http://127.0.0.1:38181'
import { spawnSync } from 'node:child_process'
import { createServer } from 'vite'
import { base, setup, dir, assert, admin, ix, bn, pda, num, send, market, settings } from './common.mjs'
import { prep } from './heat.mjs'
import { invariants } from './invariants.mjs'
import { browserHeat } from './browser.mjs'
import { commerce } from './shop.mjs'
import { tapes } from './tapes.mjs'
import { verifyEvents } from './verify-events.mjs'
import { collect } from './evidence.mjs'
if (!process.argv.includes('--after-invariants')) {
  await setup(true)
  await invariants()
}
assert.equal(spawnSync('lsof', ['-nP', '-i:38180']).status, 1, 'Setup required: port 38180 unavailable')
process.env.VITE_PADO_CLUSTER = 'localnet'
process.env.VITE_RPC_URL = base.rpcEndpoint
const web = await createServer({
  cacheDir: '.tmp/v10/er-vite',
  server: { host: '127.0.0.1', port: 38180, strictPort: true, hmr: false, watch: null },
})
try {
  await web.listen()
  const stress = await prep(4, true)
  const nonce = Date.now(),
    heat = pda('heat', admin, num(nonce))
  await send(
    base,
    'stress heat',
    ix('openHeat', { host: admin, heat, medal: pda('medal', heat) }, bn(nonce), market, 0, 4),
  )
  await browserHeat(heat, stress, true)
  await send(base, 'normal maintenance', ix('configure', {}, false, { ...settings(7), maxAge: 60 }))
  const players = await prep(4)
  const film = await commerce((heat) => browserHeat(heat, players))
  await collect(film)
  await tapes(film + '/proof')
  await verifyEvents(film + '/proof')
  console.log(
    'PASS 4 browsers, closed ER candles, price and crash liquidation, reconnect, vault conservation, USDC checkout, escrow and redemption',
    dir,
  )
} finally {
  await web.close()
}
