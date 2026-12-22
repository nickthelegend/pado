use super::*;
use anchor_lang::{
    solana_program::instruction::{AccountMeta, Instruction},
    Discriminator, InstructionData,
};
#[allow(deprecated)]
use ephemeral_rollups_sdk::crank::{ScheduleCrankCpi, ScheduleTaskArgs};
use ephemeral_rollups_sdk::{
    anchor::{delegate, vrf, vrf_callback},
    cpi::DelegateConfig,
    vrf::{
        consts,
        instructions::{create_request_randomness_ix_const, RequestRandomnessParams},
        types::SerializableAccountMeta,
    },
};
use pyth_solana_receiver_sdk::price_update::{PriceUpdateV2, VerificationLevel};

pub const VALIDATOR: Pubkey = if cfg!(feature = "local-er") {
    pubkey!("mAGicPQYBMvcYveUZA5F5UNNwyHvfYh5xkLS2Fr1mev")
} else {
    pubkey!("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo")
};
pub const QUEUE: Pubkey = if cfg!(feature = "local-er") {
    consts::DEFAULT_TEST_QUEUE
} else {
    consts::DEFAULT_QUEUE
};
pub const ORACLES: [Pubkey; 3] = [
    pubkey!("71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr"),
    pubkey!("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu"),
    pubkey!("5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG"),
];
pub const VRF_IDENTITY: Pubkey =
    Pubkey::new_from_array(consts::scoped_vrf_identity_const(&crate::ID).0);
const PROGRAM_IDENTITY: Pubkey = consts::program_identity_pubkey(&crate::ID);

#[event]
pub struct Change {
    pub account: Pubkey,
    pub operation: String,
    pub amount: i64,
}
pub fn changed(account: Pubkey, op: &str, amount: i64) {
    emit!(Change {
        account,
        operation: op.into(),
        amount
    });
}
#[account]
#[derive(InitSpace)]
pub struct DropSeed {
    pub day: i64,
    pub random: [u8; 32],
    pub slot: u64,
}
#[vrf]
#[derive(Accounts)]
#[instruction(day:i64)]
pub struct RequestDrop<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init,payer=payer,space=8+DropSeed::INIT_SPACE,seeds=[b"drop",day.to_le_bytes().as_ref()],bump)]
    pub drop_seed: Account<'info, DropSeed>,
    /// CHECK: network-specific MagicBlock queue
    #[account(mut,address=QUEUE)]
    pub oracle_queue: UncheckedAccount<'info>,
}
pub fn request(ctx: Context<RequestDrop>, day: i64) -> Result<()> {
    let a = ctx.accounts;
    require!(
        day == Clock::get()?.unix_timestamp / DAY,
        ArenaError::Invalid
    );
    a.drop_seed.day = day;
    let key = a.drop_seed.key();
    let ix = create_request_randomness_ix_const(
        RequestRandomnessParams {
            payer: a.payer.key(),
            oracle_queue: QUEUE,
            callback_program_id: ID,
            callback_discriminator: crate::instruction::RevealDrop::DISCRIMINATOR.to_vec(),
            caller_seed: key.to_bytes(),
            accounts_metas: Some(vec![SerializableAccountMeta {
                pubkey: key,
                is_signer: false,
                is_writable: true,
            }]),
            callback_args: None,
        },
        PROGRAM_IDENTITY,
    );
    a.drop_seed.exit(&ID)?;
    a.invoke_signed_vrf(&a.payer.to_account_info(), &ix)?;
    changed(key, "requested", day);
    Ok(())
}
#[vrf_callback]
#[derive(Accounts)]
pub struct RevealDrop<'info> {
    #[account(address=VRF_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,
    #[account(mut,seeds=[b"drop",&drop_seed.day.to_le_bytes()],bump,constraint=drop_seed.slot==0)]
    pub drop_seed: Account<'info, DropSeed>,
}
#[account]
#[derive(InitSpace)]
pub struct StartRoll {
    pub heat: Pubkey,
    pub started: i64,
    pub random: [u8; 32],
}
// One new base-layer VRF request per locked grid. No rider or operator
// supplies a cue seed. Only the scoped callback may start this clock.
#[vrf]
#[derive(Accounts)]
pub struct RequestStart<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds=[b"config"],bump,has_one=admin)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: a grid can only be delegated after the lobby closes. StartHeat
    /// binds this receipt to the actual program-owned Heat inside the ER.
    #[account(owner=ephemeral_rollups_sdk::consts::DELEGATION_PROGRAM_ID)]
    pub heat: UncheckedAccount<'info>,
    #[account(init,payer=admin,space=8+StartRoll::INIT_SPACE,seeds=[b"roll",heat.key().as_ref()],bump)]
    pub roll: Account<'info, StartRoll>,
    /// CHECK: the VRF queue is pinned for this build.
    #[account(mut,address=QUEUE)]
    pub oracle_queue: UncheckedAccount<'info>,
}
pub fn request_start(ctx: Context<RequestStart>) -> Result<()> {
    let a = ctx.accounts;
    let key = a.roll.key();
    a.roll.heat = a.heat.key();
    let ix = create_request_randomness_ix_const(
        RequestRandomnessParams {
            payer: a.admin.key(),
            oracle_queue: QUEUE,
            callback_program_id: ID,
            callback_discriminator: crate::instruction::RevealStart::DISCRIMINATOR.to_vec(),
            caller_seed: key.to_bytes(),
            accounts_metas: Some(vec![SerializableAccountMeta {
                pubkey: key,
                is_signer: false,
                is_writable: true,
            }]),
            callback_args: None,
        },
        PROGRAM_IDENTITY,
    );
    a.roll.exit(&ID)?;
    a.invoke_signed_vrf(&a.admin.to_account_info(), &ix)?;
    changed(a.heat.key(), "requestStart", 0);
    Ok(())
}
#[vrf_callback]
#[derive(Accounts)]
pub struct RevealStart<'info> {
    #[account(address=VRF_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,
    #[account(mut,seeds=[b"roll",roll.heat.as_ref()],bump,constraint=roll.started==0)]
    pub roll: Account<'info, StartRoll>,
}
#[account]
#[derive(InitSpace)]
pub struct CrankKeeper {
    pub admin: Pubkey,
}
#[account(zero_copy)]
pub struct CandleRing {
    pub market: u64,
    pub count: u64,
    pub last: u64,
    pub published: i64,
    pub forming: [u64; 6],
    pub bars: [[u64; 6]; 16],
}
#[derive(Accounts)]
pub struct InitCrank<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds=[b"config"],bump,has_one=admin)]
    pub config: Account<'info, Config>,
    #[account(init,payer=admin,space=40,seeds=[b"keeper"],bump)]
    pub keeper: Account<'info, CrankKeeper>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
#[instruction(market:u8)]
pub struct InitRing<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds=[b"config"],bump,has_one=admin)]
    pub config: Account<'info, Config>,
    #[account(init,payer=admin,space=8+std::mem::size_of::<CandleRing>(),seeds=[b"ring",market.to_le_bytes().as_ref()],bump)]
    pub ring: AccountLoader<'info, CandleRing>,
    pub system_program: Program<'info, System>,
}
#[delegate]
#[derive(Accounts)]
pub struct ToRollup<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds=[b"config"],bump)]
    pub config: Account<'info, Config>,
    /// CHECK: discriminator, authority, state and canonical seeds verified before CPI
    #[account(mut,del,owner=ID)]
    pub target: AccountInfo<'info>,
}
pub fn delegate_target(ctx: Context<ToRollup>) -> Result<()> {
    let a = ctx.accounts;
    let key = a.target.key();
    let data = a.target.try_borrow_data()?;
    let mut bytes = &data[..];
    let seeds: Vec<Vec<u8>> = if bytes.starts_with(Heat::DISCRIMINATOR) {
        let h = Heat::try_deserialize(&mut bytes)?;
        require!(
            h.state == 0
                && h.count > 0
                && (h.count == h.capacity || Clock::get()?.unix_timestamp >= h.deadline),
            ArenaError::Invalid
        );
        vec![
            b"heat".to_vec(),
            h.host.to_bytes().to_vec(),
            h.nonce.to_le_bytes().to_vec(),
        ]
    } else if bytes.starts_with(Ride::DISCRIMINATOR) {
        let r = bytemuck::from_bytes::<Ride>(&bytes[8..]);
        require!(r.motion[7] == 0 && r.status == 0, ArenaError::Nonce);
        vec![b"ride".to_vec(), r.heat.to_vec(), r.owner.to_vec()]
    } else if bytes.starts_with(Position::DISCRIMINATOR) {
        let p = Position::try_deserialize(&mut bytes)?;
        require!(p.status == 0 && p.stake == 0, ArenaError::Nonce);
        vec![b"position".to_vec(), p.ride.to_bytes().to_vec()]
    } else {
        require_keys_eq!(a.config.admin, a.payer.key());
        if bytes.starts_with(CandleRing::DISCRIMINATOR) {
            vec![b"ring".to_vec(), vec![bytes[8]]]
        } else {
            require!(
                bytes.starts_with(CrankKeeper::DISCRIMINATOR),
                ArenaError::Invalid
            );
            vec![b"keeper".to_vec()]
        }
    };
    drop(data);
    let slices: Vec<&[u8]> = seeds.iter().map(Vec::as_slice).collect();
    require_keys_eq!(key, Pubkey::find_program_address(&slices, &ID).0);
    a.delegate_target(
        &a.payer,
        &slices,
        DelegateConfig {
            validator: Some(VALIDATOR),
            commit_frequency_ms: u32::MAX,
        },
    )?;
    changed(key, "delegated", 0);
    Ok(())
}
pub fn read_mb(data: &[u8], now: i64) -> Result<(u64, i64)> {
    require!(
        data.len() == 144 && data[..8] == [234, 161, 14, 36, 172, 239, 15, 232],
        ArenaError::WrongFeed
    );
    let u = PriceUpdateV2::deserialize(&mut &data[8..])?;
    let q = u.price_message;
    require!(
        u.verification_level == VerificationLevel::Full
            && q.exponent == 8
            && q.price >= 100
            && q.conf as u128 * 10000 <= q.price as u128 * 50,
        ArenaError::WrongFeed
    );
    require!(
        (-2..=5).contains(&(now - q.publish_time)),
        ArenaError::StaleOracle
    );
    Ok((q.price as u64 / 100, q.publish_time))
}
pub fn mark(r: &CandleRing, oracle: &AccountInfo, now: i64) -> Result<(u64, i64)> {
    require_keys_eq!(oracle.key(), ORACLES[r.market as usize]);
    #[cfg(feature = "local-er")]
    {
        require!(
            r.last > 0 && (-2..=5).contains(&(now - r.published)),
            ArenaError::StaleOracle
        );
        Ok((r.last, r.published))
    }
    #[cfg(not(feature = "local-er"))]
    {
        require_keys_eq!(
            *oracle.owner,
            pubkey!("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd")
        );
        read_mb(&oracle.try_borrow_data()?, now)
    }
}
#[derive(Accounts)]
pub struct RingTick<'info> {
    #[account(mut)]
    pub ring: AccountLoader<'info, CandleRing>,
    /// CHECK: mark pins the canonical address and owner
    pub oracle: UncheckedAccount<'info>,
}
pub fn candle(ctx: Context<RingTick>) -> Result<()> {
    let c = Clock::get()?;
    let mut r = ctx.accounts.ring.load_mut()?;
    // A failed scheduled transaction can retire its task. Skip unavailable
    // observations without publishing an artificial close or refreshing age.
    let Ok((price, ts)) = mark(&r, &ctx.accounts.oracle, c.unix_timestamp) else {
        return Ok(());
    };
    let bucket = (ts as u64 / 5) * 5;
    if bucket < r.forming[0] {
        return Ok(());
    }
    if bucket != r.forming[0] {
        if r.forming[0] + 5 == bucket && r.forming[5] > 0 {
            let idx = r.count as usize % 16;
            r.bars[idx] = r.forming;
            r.count += 1;
            changed(ctx.accounts.ring.key(), "candle", r.forming[4] as i64);
        }
        r.forming = [bucket, price, price, price, price, c.slot];
    } else {
        r.forming[2] = r.forming[2].max(price);
        r.forming[3] = r.forming[3].min(price);
        r.forming[4] = price;
        r.forming[5] = c.slot;
    }
    r.last = price;
    r.published = ts;
    Ok(())
}
#[derive(Accounts)]
pub struct StartTask<'info> {
    pub admin: Signer<'info>,
    #[account(mut,seeds=[b"keeper"],bump,has_one=admin)]
    pub keeper: Account<'info, CrankKeeper>,
    pub magic_program: Program<'info, MagicProgram>,
}
#[allow(deprecated)]
pub fn schedule<'info>(
    ctx: Context<'_, '_, '_, 'info, StartTask<'info>>,
    risk: bool,
    iterations: i64,
) -> Result<()> {
    require!((1..=86400).contains(&iterations), ArenaError::Limit);
    let rem = ctx.remaining_accounts;
    require!(rem.len() == if risk { 6 } else { 2 }, ArenaError::Invalid);
    let id = i64::from_le_bytes(rem[0].key.to_bytes()[..8].try_into().unwrap()) & i64::MAX;
    let accounts = rem
        .iter()
        .map(|a| AccountMeta {
            pubkey: a.key(),
            is_signer: false,
            is_writable: a.is_writable,
        })
        .collect();
    let data = if risk {
        crate::instruction::CheckRisk {}.data()
    } else {
        crate::instruction::TickCandle {}.data()
    };
    let payer = ctx.accounts.keeper.to_account_info();
    let magic = ctx.accounts.magic_program.to_account_info();
    let mut infos = vec![payer.clone(), magic.clone()];
    infos.extend_from_slice(rem);
    ScheduleCrankCpi {
        payer: Box::leak(Box::new(payer)),
        magic_program: Box::leak(Box::new(magic)),
        instruction_accounts: Box::leak(infos.into_boxed_slice()),
        args: ScheduleTaskArgs {
            task_id: id,
            execution_interval_millis: 250,
            iterations,
            instructions: vec![Instruction {
                program_id: ID,
                accounts,
                data,
            }],
        },
    }
    .invoke_signed(&[&[b"keeper", &[ctx.bumps.keeper]]])?;
    changed(rem[0].key(), "schedule", iterations);
    Ok(())
}
#[cfg(feature = "local-er")]
#[derive(Accounts)]
pub struct Mirror<'info> {
    pub admin: Signer<'info>,
    #[account(seeds=[b"config"],bump,has_one=admin)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub ring: AccountLoader<'info, CandleRing>,
}
#[cfg(feature = "local-er")]
#[derive(Accounts)]
#[instruction(market:u8)]
pub struct MirrorPyth<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds=[b"config"],bump,has_one=admin)]
    pub config: Account<'info, Config>,
    /// CHECK: test-only PDA holds the exact 134 receiver bytes
    #[account(init_if_needed,payer=admin,space=134,seeds=[b"fork-pyth",market.to_le_bytes().as_ref()],bump)]
    pub target: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

// Only the joined session and the rider may read a live Position. The keeper
// sponsors permission rent without gaining access to the trading account.
#[derive(Accounts)]
pub struct SealPosition<'info> {
    pub admin: Signer<'info>,
    #[account(mut,seeds=[b"keeper"],bump,has_one=admin)]
    pub keeper: Account<'info, CrankKeeper>,
    #[account(mut)]
    pub ride: AccountLoader<'info, Ride>,
    #[account(mut,seeds=[b"position",ride.key().as_ref()],bump,has_one=ride)]
    pub position: Account<'info, Position>,
    /// CHECK: the permission program owns and initializes this canonical PDA.
    #[account(mut,seeds=[b"permission:",position.key().as_ref()],bump,seeds::program=permission_program.key())]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: SDK constant for ephemeral rent.
    #[account(mut,address=ephemeral_rollups_sdk::consts::EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: SDK constant, invoked by signed CPI.
    #[account(address=ephemeral_rollups_sdk::consts::PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    pub magic_program: Program<'info, MagicProgram>,
}
pub fn seal(ctx: Context<SealPosition>) -> Result<()> {
    use ephemeral_rollups_sdk::access_control::{
        instructions::CreateEphemeralPermissionCpi,
        structs::{
            EphemeralMembersArgs, Member, ACCOUNT_SIGNATURES_FLAG, TX_BALANCES_FLAG, TX_LOGS_FLAG,
            TX_MESSAGE_FLAG,
        },
    };
    let a = ctx.accounts;
    let ride = a.ride.key();
    let mut r = a.ride.load_mut()?;
    require!(
        r.pad[0] == 0 && r.motion[7] == 0 && r.status == 0 && a.position.stake == 0,
        ArenaError::Locked
    );
    let members = [r.owner, r.session]
        .into_iter()
        .map(|key| Member {
            pubkey: Pubkey::new_from_array(key),
            flags: TX_LOGS_FLAG | TX_BALANCES_FLAG | TX_MESSAGE_FLAG | ACCOUNT_SIGNATURES_FLAG,
        })
        .collect();
    CreateEphemeralPermissionCpi {
        payer: a.keeper.to_account_info(),
        permissioned_account: a.position.to_account_info(),
        permission: a.permission.to_account_info(),
        vault: a.ephemeral_vault.to_account_info(),
        magic_program: a.magic_program.to_account_info(),
        permission_program: a.permission_program.to_account_info(),
        args: EphemeralMembersArgs {
            is_private: true,
            members,
        },
    }
    .invoke_signed(&[
        &[b"keeper", &[ctx.bumps.keeper]],
        &[b"position", ride.as_ref(), &[ctx.bumps.position]],
    ])?;
    r.pad[0] = 1;
    Ok(())
}
