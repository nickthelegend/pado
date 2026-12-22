import { randomBytes } from 'node:crypto'
import { createSignInMessageText } from '@solana/wallet-standard-util'
import { PublicKey } from '@solana/web3.js'
import nacl from 'tweetnacl'
import bs58 from 'bs58'
import { cluster } from '../chain/cluster.ts'

const hex = () => randomBytes(32).toString('hex')
const challenges = new Map<string, { address: string; origin: string; message: string; until: number }>()
const sessions = new Map<string, { address: string; origin: string; until: number }>()
export const allowedOrigin = (origin: string) =>
  process.env.PADO_ORIGIN
    ? origin === process.env.PADO_ORIGIN
    : /^http:\/\/(localhost|127\.0\.0\.1):518\d$/.test(origin)
export function challenge(address: string, origin: string) {
  if (!allowedOrigin(origin) || new PublicKey(address).toBase58() !== address)
    throw Error('Untrusted wallet origin or address')
  const now = Date.now(),
    until = now + 120000,
    nonce = hex()
  for (const map of [challenges, sessions])
    for (const [key, value] of map) if (value.until <= now) map.delete(key)
  if (challenges.size >= 1024) throw Error('Too many pending sign-ins')
  const message = createSignInMessageText({
    domain: new URL(origin).host,
    address,
    nonce,
    uri: origin,
    version: '1',
    chainId: 'solana:' + cluster,
    statement: 'Sign in to Pado on ' + cluster + '. Play money, no value.',
    issuedAt: new Date(now).toISOString(),
    expirationTime: new Date(until).toISOString(),
  })
  challenges.set(nonce, { address, origin, message, until })
  return { nonce, message }
}
export function login(nonce: string, origin: string, signature: string) {
  const c = challenges.get(nonce)
  challenges.delete(nonce)
  if (
    !c ||
    c.origin !== origin ||
    c.until <= Date.now() ||
    !nacl.sign.detached.verify(
      Buffer.from(c.message),
      bs58.decode(signature),
      new PublicKey(c.address).toBytes(),
    )
  )
    throw Error('Invalid or expired sign-in')
  const token = hex()
  sessions.set(token, { address: c.address, origin, until: Date.now() + 12 * 3600_000 })
  return { token, address: c.address }
}
export function authenticate(cookie: string, origin: string, logout = false) {
  const token = /(?:^|; *)pado_session=([0-9a-f]{64})(?:;|$)/.exec(cookie)?.[1] ?? ''
  const session = sessions.get(token)
  if (!session || session.origin !== origin || session.until <= Date.now())
    throw Error('Sign in with Solana again')
  if (logout) sessions.delete(token)
  return new PublicKey(session.address)
}
