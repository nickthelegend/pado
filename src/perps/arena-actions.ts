import { Buffer } from 'buffer'
import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js'
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token'
import idl from '../../chain/pado_arena.json' with { type: 'json' }

export const arenaProgram = new PublicKey(idl.address)
const memo = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')
function pda(name: string, owner?: PublicKey) {
  const seeds: Uint8Array[] = [Buffer.from(name)]
  if (owner) seeds.push(owner.toBuffer())
  return PublicKey.findProgramAddressSync(seeds, arenaProgram)[0]
}
export function accounts(owner: PublicKey) {
  const mint = pda('pusd')
  return {
    owner,
    mint,
    player: pda('player', owner),
    vault: pda('vault', owner),
    faucet: pda('faucet'),
    wallet: getAssociatedTokenAddressSync(mint, owner),
    system_program: SystemProgram.programId,
    token_program: TOKEN_PROGRAM_ID,
  }
}
export function claimInstructions(owner: PublicKey, register: boolean) {
  const addresses = accounts(owner)
  const instruction = (name: 'init_player' | 'faucet') => {
    const ix = idl.instructions.find((entry) => entry.name === name)!
    return new TransactionInstruction({
      programId: arenaProgram,
      data: Buffer.from(ix.discriminator),
      keys: ix.accounts.map((key) => ({
        pubkey: addresses[key.name as keyof typeof addresses],
        isSigner: 'signer' in key && !!key.signer,
        isWritable: 'writable' in key && !!key.writable,
      })),
    })
  }
  return [
    ...(register ? [instruction('init_player')] : []),
    createAssociatedTokenAccountIdempotentInstruction(owner, addresses.wallet, owner, addresses.mint),
    instruction('faucet'),
  ]
}

export type RideSummary = {
  world: string
  finished: number
  score: { score: number }
  net: number
  log: { fill?: unknown }[]
}
export function rideMemo(owner: PublicKey, ride: RideSummary) {
  const world = ['Avalanche', 'Trail', 'Moto'].find((name) => name === ride.world)
  if (
    !world ||
    !Number.isSafeInteger(ride.finished) ||
    !Number.isFinite(ride.net) ||
    !Number.isFinite(ride.score.score)
  )
    throw Error('Invalid ride summary')
  const fills = ride.log.filter((r) => r.fill).length
  const text = [
    'Pado practice',
    world,
    new Date(ride.finished).toISOString(),
    Math.round(ride.score.score) + ' pts',
    fills + (fills === 1 ? ' simulated fill' : ' simulated fills'),
    ride.net.toFixed(6) + ' pUSD',
  ].join(' | ')
  return new TransactionInstruction({
    programId: memo,
    keys: [{ pubkey: owner, isSigner: true, isWritable: false }],
    data: Buffer.from(text),
  })
}
