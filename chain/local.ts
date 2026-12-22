import { readFileSync } from 'node:fs'
import { local, rpc, referee, signer, keeper } from './cluster.ts'
import { feeds } from './feeds.ts'
export { rpc, referee }
import anchor from '@coral-xyz/anchor'
import {
  PublicKey,
  Keypair,
  Transaction,
  Ed25519Program,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_RECENT_BLOCKHASHES_PUBKEY,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  sendAndConfirmTransaction,
  type TransactionInstruction,
} from '@solana/web3.js'
import {
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
} from '@solana/spl-token'
import nacl from 'tweetnacl'

export const bn = (n: number | string) => new anchor.BN(n)
export async function clock() {
  const account = await rpc.getAccountInfo(SYSVAR_CLOCK_PUBKEY)
  if (!account) throw Error('Missing validator clock')
  return Number(account.data.readBigInt64LE(32))
}
export function arena() {
  const idl = JSON.parse(
    readFileSync(process.env.PADO_LEGACY ? 'target/idl/pado_arena.json' : 'chain/pado_arena.json', 'utf8'),
  )
  const program = new anchor.Program(idl, { connection: rpc })
  const id = program.programId
  const pda = (label: string, ...seeds: Buffer[]) =>
    PublicKey.findProgramAddressSync([Buffer.from(label), ...seeds], id)[0]
  const mint = pda('pusd'),
    config = pda('config'),
    house = pda('house')
  function accounts(owner: PublicKey) {
    const wallet = getAssociatedTokenAddressSync(mint, owner)
    return {
      owner,
      config,
      mint,
      house,
      player: pda('player', owner.toBuffer()),
      vault: pda('vault', owner.toBuffer()),
      faucet: pda('faucet'),
      wallet,
      instructions: SYSVAR_INSTRUCTIONS_PUBKEY,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    }
  }
  function trophy(owner: PublicKey, category: number, event: number) {
    const trophy = pda(
      'trophy',
      owner.toBuffer(),
      Buffer.from([category]),
      bn(event).toArrayLike(Buffer, 'le', 8),
    )
    return {
      ...accounts(owner),
      trophy,
      recipient: getAssociatedTokenAddressSync(trophy, owner, false, TOKEN_2022_PROGRAM_ID),
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
    }
  }
  const season = (day: number) => pda('season', bn(day).toArrayLike(Buffer, 'le', 8))
  const session = (owner: PublicKey, run: number[] | Buffer, key: PublicKey, market = 1) => {
    const session = pda('session', owner.toBuffer(), Buffer.from(run))
    return {
      ...accounts(owner),
      key,
      recentBlockhashes: SYSVAR_RECENT_BLOCKHASHES_PUBKEY,
      rent: SYSVAR_RENT_PUBKEY,
      signer: key,
      session,
      escrow: pda('escrow', session.toBuffer()),
      oracle: feeds[market].address,
    }
  }
  const fetchState = (name: string, key: PublicKey) =>
    (program.account as any)[name].fetchNullable(key, 'confirmed')
  const player = (owner: PublicKey) =>
    (program.account as any).player.fetchNullable(accounts(owner).player, 'confirmed')
  const ix = (
    method: string,
    keys: Record<string, PublicKey>,
    ...args: any[]
  ): Promise<TransactionInstruction> =>
    program.methods[
      process.env.PADO_LEGACY === '1' && method === 'openPosition' ? 'legacyOpenPosition' : method
    ](...args)
      .accountsStrict(keys)
      .instruction()
  function signed(owner: PublicKey, instruction: TransactionInstruction, key = referee()) {
    const message = Buffer.concat([
      Buffer.from('PADO/ARENA/v4'),
      id.toBuffer(),
      owner.toBuffer(),
      instruction.data,
    ])
    return [
      Ed25519Program.createInstructionWithPublicKey({
        publicKey: key.publicKey.toBytes(),
        message,
        signature: nacl.sign.detached(message, key.secretKey),
      }),
      instruction,
    ]
  }
  async function init(owner: PublicKey) {
    const keys = accounts(owner)
    return [
      await ix('initPlayer', keys),
      createAssociatedTokenAccountIdempotentInstruction(owner, keys.wallet, owner, mint),
    ]
  }
  return {
    program,
    id,
    config,
    mint,
    house,
    accounts,
    trophy,
    player,
    ix,
    signed,
    init,
    season,
    session,
    fetchState,
  }
}
export const send = (payer: Keypair, ...ix: TransactionInstruction[]) =>
  sendAndConfirmTransaction(rpc, new Transaction().add(...ix), [payer], {
    commitment: 'confirmed',
    preflightCommitment: 'confirmed',
  })
export async function bootstrap(pool = 1_000_000_000_000_000) {
  while ((await rpc.getSlot()) < 2) await new Promise((resolve) => setTimeout(resolve, 250))
  const a = arena()
  if (!local) throw Error('Local bootstrap only')
  const payer = signer('keys/admin.json')
  const admin = payer.publicKey
  const programData = PublicKey.findProgramAddressSync(
    [a.id.toBuffer()],
    new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'),
  )[0]
  const instruction = await a.ix(
    'initialize',
    { ...a.accounts(admin), admin, program: a.id, programData },
    referee().publicKey,
    bn(pool),
  )
  const signature = await send(payer, instruction)
  console.log('Local arena initialized · pUSD play money, no value · tx', signature)
  if (!process.env.PADO_LEGACY) {
    const day = Math.floor((await clock()) / 86400)
    console.log(
      'Local season and keeper',
      await send(
        payer,
        await a.ix('configure', { admin, config: a.config }, false, settings()),
        await a.ix(
          'initSeason',
          { payer: admin, season: a.season(day), systemProgram: SystemProgram.programId },
          bn(day),
        ),
        SystemProgram.transfer({ fromPubkey: admin, toPubkey: keeper().publicKey, lamports: 100_000_000 }),
      ),
    )
  }
  return { a, payer }
}

export const settings = (enabled = 3) => ({
  maxAge: local ? 604800 : 60,
  confidenceBps: 50,
  feeBps: 5,
  spotBps: 10,
  fundingBps: 0,
  maintenanceBps: 50,
  enabled,
})
