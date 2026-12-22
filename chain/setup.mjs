import { existsSync, mkdirSync, writeFileSync, symlinkSync } from 'node:fs'
import { Keypair } from '@solana/web3.js'
mkdirSync('keys', { recursive: true, mode: 0o700 })
mkdirSync('target/deploy', { recursive: true })
for (const name of ['admin', 'pado_arena-keypair', 'referee', 'keeper']) {
  const path = 'keys/' + name + '.json'
  if (!existsSync(path))
    writeFileSync(path, JSON.stringify([...Keypair.generate().secretKey]), { flag: 'wx', mode: 0o600 })
}
const deploy = 'target/deploy/pado_arena-keypair.json'
if (!existsSync(deploy)) symlinkSync('../../keys/pado_arena-keypair.json', deploy)
