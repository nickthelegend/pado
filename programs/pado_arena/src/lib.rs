use anchor_lang::prelude::*;
declare_id!("H381eRdi3eDgzZMCaUfCwahswDPw8FZ1LG3rMpRz4ye6");

#[cfg(feature = "legacy-tests")]
use anchor_spl::token::Burn;
use anchor_spl::token::{self, Mint, MintTo, Token, TokenAccount, Transfer};
use solana_instructions_sysvar as instructions;
mod heat;
mod shop;
use shop::*;
mod lines;
mod motion;
mod riding;
mod rollup;
mod trophy;
use ephemeral_rollups_sdk::anchor::ephemeral;
use heat::*;
use rollup::*;
#[cfg(not(feature = "no-entrypoint"))]
solana_security_txt::security_txt! {
 name: "Pado Arena", project_url: "https://explorer.solana.com/address/H381eRdi3eDgzZMCaUfCwahswDPw8FZ1LG3rMpRz4ye6?cluster=devnet",
 contacts: "link:https://explorer.solana.com/address/9nXVLakWwxkaeaeZGvVrBsQ7kXCUWMx1XW4zNxsfiQaX?cluster=devnet",
 policy: "Private disclosure to the project operator. Test currency only.",
 preferred_languages: "en",auditors: "None"
}
use riding::*;
use trophy::*;

const UNIT: u64 = 1_000_000;
const DAY: i64 = 86400;
const MAX_MARGIN: u64 = 1_000_000 * UNIT;

#[ephemeral]
#[program]
pub mod pado_arena {
    use super::*;

    pub fn init_shop(ctx: Context<InitShop>, issuer: Pubkey, treasury: Pubkey) -> Result<()> {
        shop::setup(ctx, issuer, treasury)
    }
    pub fn brand_heat(ctx: Context<BrandHeat>, title: String, banner: u8) -> Result<()> {
        shop::brand(ctx, title, banner)
    }
    pub fn book_slot(ctx: Context<BookSlot>, day: i64, slot: u8) -> Result<()> {
        shop::book(ctx, day, slot)
    }
    pub fn list_gear(ctx: Context<ListGear>, nonce: u64, code: String, ask: u64) -> Result<()> {
        shop::list(ctx, nonce, code, ask)
    }
    pub fn buy_gear(ctx: Context<BuyGear>, version: u64, ask: u64) -> Result<()> {
        shop::buy(ctx, version, ask)
    }
    pub fn reprice(ctx: Context<Reprice>, ask: u64) -> Result<()> {
        require!(
            (ask == 0 || ask >= 20) && ask <= 1_000_000 * UNIT,
            ArenaError::Invalid
        );
        let l = &mut ctx.accounts.listing;
        l.ask = ask;
        l.version += 1;
        changed(l.key(), "reprice", ask as i64);
        Ok(())
    }
    pub fn redeem_gear(ctx: Context<RedeemGear>) -> Result<()> {
        shop::redeem(ctx)
    }
    pub fn request_drop(ctx: Context<RequestDrop>, day: i64) -> Result<()> {
        rollup::request(ctx, day)
    }
    pub fn reveal_drop(ctx: Context<RevealDrop>, randomness: [u8; 32]) -> Result<()> {
        let d = &mut ctx.accounts.drop_seed;
        d.random = randomness;
        d.slot = Clock::get()?.slot;
        changed(d.key(), "revealed", d.day);
        Ok(())
    }
    pub fn init_crank(ctx: Context<InitCrank>) -> Result<()> {
        ctx.accounts.keeper.admin = ctx.accounts.admin.key();
        changed(ctx.accounts.keeper.key(), "keeper", 0);
        Ok(())
    }
    pub fn init_ring(ctx: Context<InitRing>, market: u8) -> Result<()> {
        require!(market < 3, ArenaError::Disabled);
        ctx.accounts.ring.load_init()?.market = market as u64;
        changed(ctx.accounts.ring.key(), "ring", market as i64);
        Ok(())
    }
    pub fn delegate_target(ctx: Context<ToRollup>) -> Result<()> {
        rollup::delegate_target(ctx)
    }
    pub fn seal_position(ctx: Context<SealPosition>) -> Result<()> {
        rollup::seal(ctx)
    }
    pub fn schedule_task<'info>(
        ctx: Context<'_, '_, '_, 'info, StartTask<'info>>,
        risk: bool,
        iterations: i64,
    ) -> Result<()> {
        rollup::schedule(ctx, risk, iterations)
    }
    pub fn tick_candle(ctx: Context<RingTick>) -> Result<()> {
        rollup::candle(ctx)
    }
    #[cfg(feature = "local-er")]
    pub fn mirror_tee(ctx: Context<Mirror>, data: Vec<u8>) -> Result<()> {
        let (price, ts) = read_mb(&data, Clock::get()?.unix_timestamp)?;
        let mut r = ctx.accounts.ring.load_mut()?;
        require!(ts >= r.published, ArenaError::StaleOracle);
        r.last = price;
        r.published = ts;
        changed(ctx.accounts.ring.key(), "tee", price as i64);
        Ok(())
    }
    pub fn open_heat(
        ctx: Context<OpenHeat>,
        nonce: u64,
        market: u8,
        world: u8,
        capacity: u8,
    ) -> Result<()> {
        heat::create(ctx, nonce, market, world, capacity)
    }
    pub fn join_heat(ctx: Context<JoinHeat>, limit: u64, leverage: u8) -> Result<()> {
        heat::join(ctx, limit, leverage)
    }
    pub fn request_start(ctx: Context<RequestStart>) -> Result<()> {
        rollup::request_start(ctx)
    }
    pub fn reveal_start(ctx: Context<RevealStart>, randomness: [u8; 32]) -> Result<()> {
        let roll = &mut ctx.accounts.roll;
        roll.random = randomness;
        roll.started = Clock::get()?.unix_timestamp;
        changed(roll.heat, "draw", roll.started);
        Ok(())
    }
    pub fn start_heat(ctx: Context<StartHeat>) -> Result<()> {
        let h = &mut ctx.accounts.heat;
        let roll = &ctx.accounts.roll;
        // The authenticated VRF callback starts the clock, even if the relay is late.
        h.start = roll.started;
        h.seed = u32::from_le_bytes(roll.random[..4].try_into().unwrap());
        h.state = 1;
        changed(h.key(), "start", h.start);
        Ok(())
    }
    pub fn ride_chunk(ctx: Context<RideChunk>, chunk: Controls) -> Result<()> {
        heat::chunk(ctx, chunk)
    }
    pub fn check_risk(ctx: Context<Risk>) -> Result<()> {
        heat::risk(ctx)
    }
    pub fn return_pair<'info>(
        ctx: Context<'_, '_, 'info, 'info, ReturnHeat<'info>>,
        index: u8,
    ) -> Result<()> {
        heat::return_pair(ctx, index)
    }
    pub fn return_heat<'info>(ctx: Context<'_, '_, 'info, 'info, ReturnHeat<'info>>) -> Result<()> {
        heat::finish(ctx)
    }
    pub fn settle_heat<'info>(ctx: Context<'_, '_, 'info, 'info, SettleHeat<'info>>) -> Result<()> {
        heat::settle_all(ctx)
    }
    #[cfg(feature = "local-er")]
    pub fn mirror_pyth(ctx: Context<MirrorPyth>, market: u8, data: Vec<u8>) -> Result<()> {
        require!(market < 3 && data.len() == 134, ArenaError::Invalid);
        ctx.accounts
            .target
            .try_borrow_mut_data()?
            .copy_from_slice(&data);
        let q = base_price(
            &ctx.accounts.target,
            market,
            ctx.accounts.config.settings,
            &Clock::get()?,
        )?;
        changed(ctx.accounts.target.key(), "pyth", q as i64);
        Ok(())
    }
    pub fn initialize(ctx: Context<Initialize>, referee: Pubkey, house: u64) -> Result<()> {
        changed(ctx.accounts.config.key(), "initialize", house as i64);
        require!(referee != Pubkey::default(), ArenaError::Invalid);
        ctx.accounts.config.set_inner(Config {
            admin: ctx.accounts.admin.key(),
            referee,
            version: 8,
            paused: false,
            settings: Settings::default(),
            reserved: [0; 64],
        });
        issue(
            &ctx.accounts.token_program,
            &ctx.accounts.mint,
            &ctx.accounts.house,
            &ctx.accounts.faucet,
            ctx.bumps.faucet,
            house,
        )
    }

    pub fn rotate_referee(ctx: Context<Rotate>, referee: Pubkey) -> Result<()> {
        changed(ctx.accounts.config.key(), "rotate_referee", 0);
        require!(referee != Pubkey::default(), ArenaError::Invalid);
        ctx.accounts.config.referee = referee;
        Ok(())
    }

    pub fn init_player(ctx: Context<InitPlayer>) -> Result<()> {
        changed(ctx.accounts.owner.key(), "init_player", 0);
        let p = &mut ctx.accounts.player;
        p.owner = ctx.accounts.owner.key();
        p.last_day = -1;
        Ok(())
    }

    pub fn faucet(ctx: Context<Funds>) -> Result<()> {
        changed(ctx.accounts.owner.key(), "faucet", 0);
        let day = Clock::get()?.unix_timestamp / DAY;
        let a = ctx.accounts;
        a.player.claim_day(day)?;
        issue(
            &a.token_program,
            &a.mint,
            &a.wallet,
            &a.faucet,
            ctx.bumps.faucet,
            if cfg!(feature = "legacy-tests") {
                10_000 * UNIT
            } else {
                1_000 * UNIT
            },
        )
    }

    pub fn deposit(ctx: Context<Funds>, amount: u64) -> Result<()> {
        changed(ctx.accounts.owner.key(), "deposit", amount as i64);
        let a = ctx.accounts;
        require!(amount > 0, ArenaError::Invalid);
        transfer(
            &a.token_program,
            &a.wallet,
            &a.vault,
            a.owner.to_account_info(),
            &[],
            amount,
        )
    }

    pub fn withdraw(ctx: Context<Funds>, amount: u64) -> Result<()> {
        changed(ctx.accounts.owner.key(), "withdraw", amount as i64);
        let a = ctx.accounts;
        require!(
            amount > 0
                && a.vault.amount
                    >= checked(amount.checked_add(if cfg!(feature = "legacy-tests") {
                        a.player.margin
                    } else {
                        0
                    }))?,
            ArenaError::Locked
        );
        transfer(
            &a.token_program,
            &a.vault,
            &a.wallet,
            a.player.to_account_info(),
            &[&[b"player", a.owner.key.as_ref(), &[ctx.bumps.player]]],
            amount,
        )
    }

    pub fn configure(ctx: Context<Rotate>, paused: bool, settings: Settings) -> Result<()> {
        changed(ctx.accounts.config.key(), "configure", paused as i64);
        settings.validate()?;
        ctx.accounts.config.paused = paused;
        ctx.accounts.config.settings = settings;
        Ok(())
    }
    pub fn init_season(ctx: Context<InitSeason>, day: i64) -> Result<()> {
        changed(ctx.accounts.season.key(), "init_season", day);
        require!(
            day == Clock::get()?.unix_timestamp / DAY
                || day == Clock::get()?.unix_timestamp / DAY + riding::PRACTICE,
            ArenaError::Invalid
        );
        ctx.accounts.season.day = day;
        Ok(())
    }
    pub fn register_session(ctx: Context<Register>, terms: Terms) -> Result<()> {
        changed(
            ctx.accounts.session.key(),
            "register_session",
            terms.max_stake as i64,
        );
        riding::register(ctx, terms)
    }
    pub fn open_position(
        ctx: Context<Gate>,
        run: [u8; 16],
        side: Side,
        leverage: u8,
        stake: u64,
    ) -> Result<()> {
        riding::open(ctx, run, side, leverage, stake)
    }
    pub fn add_to_position(ctx: Context<Gate>, run: [u8; 16], step: u16, stake: u64) -> Result<()> {
        riding::add(ctx, run, step, stake)
    }
    pub fn protect(ctx: Context<Gate>, run: [u8; 16], step: u16, action: u8) -> Result<()> {
        riding::protect_gate(ctx, run, step, action)
    }
    pub fn close_position(ctx: Context<Gate>, run: [u8; 16], step: u16) -> Result<()> {
        riding::settle_gate(ctx, run, Some(step), None)
    }
    pub fn liquidate(ctx: Context<Gate>, run: [u8; 16]) -> Result<()> {
        riding::settle_gate(ctx, run, None, None)
    }
    pub fn liquidate_by_crash(ctx: Context<Gate>, run: [u8; 16], proof: Crash) -> Result<()> {
        riding::settle_gate(ctx, run, None, Some(proof))
    }
    pub fn submit_score(ctx: Context<Submit>, entry: ScoreProof) -> Result<()> {
        changed(
            ctx.accounts.session.key(),
            "submit_score",
            entry.score as i64,
        );
        riding::record_practice(ctx, entry)
    }
    pub fn close_session(ctx: Context<CloseSession>) -> Result<()> {
        changed(ctx.accounts.session.key(), "close_session", 0);
        riding::end(ctx)
    }

    // Only compiled for the archived v4 integration suite. No quoted-price path in v8.
    #[cfg(feature = "legacy-tests")]
    pub fn legacy_open_position(ctx: Context<Trade>, order: Order) -> Result<()> {
        let a = ctx.accounts;
        let p = &mut a.player;
        require!(
            p.margin == 0 && order.nonce == checked(p.runs.checked_add(1))?,
            ArenaError::Nonce
        );
        let now = Clock::get()?.unix_timestamp;
        attest(&a.instructions, &a.config, &p.owner, order.expires, now)?;
        require!(
            order.quoted_at >= now - 45
                && order.quoted_at <= now + 5
                && order.entry > 0
                && order.time > 0,
            ArenaError::Expired
        );
        require!(
            order.market < 3
                && (1..=50).contains(&order.leverage)
                && (UNIT..=MAX_MARGIN).contains(&order.margin)
                && (order.kind == Kind::Perp || (order.side == Side::Long && order.leverage == 1)),
            ArenaError::Invalid
        );
        let fee = order.entry_fee()?;
        require!(
            a.vault.amount >= checked(order.margin.checked_add(fee))?,
            ArenaError::Locked
        );
        transfer(
            &a.token_program,
            &a.vault,
            &a.house,
            p.to_account_info(),
            &[&[b"player", a.owner.key.as_ref(), &[ctx.bumps.player]]],
            fee,
        )?;
        p.open_ts = now;
        p.margin = order.margin;
        p.order = order;
        emit!(Opened {
            owner: p.owner,
            order,
            open_ts: now
        });
        Ok(())
    }

    #[cfg(feature = "legacy-tests")]
    pub fn settle(ctx: Context<Trade>, result: Outcome) -> Result<()> {
        let a = ctx.accounts;
        let p = &mut a.player;
        let o = p.order;
        require!(p.margin > 0 && o.nonce == result.nonce, ArenaError::Nonce);
        let now = Clock::get()?.unix_timestamp;
        attest(&a.instructions, &a.config, &p.owner, result.expires, now)?;
        require!(
            result.exit > 0
                && result.time >= o.time
                && result.quoted_at >= now - 45
                && result.quoted_at <= now + 5,
            ArenaError::Expired
        );
        require!(
            result.bonus <= checked(o.margin.checked_mul(10))?
                && result.funding.unsigned_abs() <= o.margin
                && (o.kind == Kind::Perp
                    || (result.funding == 0 && result.status != Status::LiqPrice)),
            ArenaError::Invalid
        );
        let seeds: &[&[&[u8]]] = &[&[b"player", a.owner.key.as_ref(), &[ctx.bumps.player]]];
        let survived = result.status == Status::Survived;
        let entry_fee = o.entry_fee()?;
        let delta = if survived {
            require!(now >= checked(p.open_ts.checked_add(60))?, ArenaError::Hold);
            require!(
                !o.liquidated(result.exit, result.funding)?,
                ArenaError::Invalid
            );
            let pnl = o.pnl_after_exit_fee(result.exit)?;
            let net = checked(pnl.checked_sub(result.funding))?;
            checked(
                net.checked_add(i64::try_from(result.bonus).map_err(|_| ArenaError::Overflow)?),
            )?
        } else {
            token::burn(
                CpiContext::new_with_signer(
                    a.token_program.to_account_info(),
                    Burn {
                        mint: a.mint.to_account_info(),
                        from: a.vault.to_account_info(),
                        authority: p.to_account_info(),
                    },
                    seeds,
                ),
                p.margin,
            )?;
            result.bonus as i64 // only bonuses already banked survive a crash
        };
        if delta > 0 {
            require!(a.house.amount >= delta as u64, ArenaError::PoolInsolvent);
            transfer(
                &a.token_program,
                &a.house,
                &a.vault,
                a.config.to_account_info(),
                &[&[b"config", &[ctx.bumps.config]]],
                delta as u64,
            )?;
        } else if delta < 0 {
            require!(delta.unsigned_abs() <= p.margin, ArenaError::Invalid);
            transfer(
                &a.token_program,
                &a.vault,
                &a.house,
                p.to_account_info(),
                seeds,
                delta.unsigned_abs(),
            )?;
        }
        let cost = if survived {
            entry_fee
        } else {
            checked(entry_fee.checked_add(p.margin))?
        };
        let net = checked(delta.checked_sub(cost as i64))?;
        p.margin = 0;
        p.runs = o.nonce;
        p.total_net = checked(p.total_net.checked_add(net))?;
        if survived {
            p.survived = checked(p.survived.checked_add(1))?;
        }
        if p.runs == 1 || result.score > p.best_r {
            p.best_r = result.score;
        }
        p.shard = result.shard;
        emit!(Settled {
            owner: p.owner,
            net,
            result
        });
        Ok(())
    }

    pub fn claim_trophy(ctx: Context<Claim>, award: Award) -> Result<()> {
        changed(ctx.accounts.owner.key(), "claim_trophy", award.event as i64);
        trophy::mint(ctx, award)
    }

    // Pure view used by the integration suite to compare the deployed SBF
    // arithmetic with Account.close, including both execution fees.
    #[cfg(feature = "legacy-tests")]
    pub fn quote(_ctx: Context<Quote>, order: Order, exit: u64) -> Result<i64> {
        checked(
            order
                .pnl_after_exit_fee(exit)?
                .checked_sub(i64::try_from(order.entry_fee()?).map_err(|_| ArenaError::Overflow)?),
        )
    }
}

fn checked<T>(v: Option<T>) -> Result<T> {
    v.ok_or_else(|| error!(ArenaError::Overflow))
}

// The native precompile must have verified exactly this self-contained message.
// Bind the complete Anchor instruction (including discriminator) and reject CPI,
// offset redirection, other keys, extra signatures and trailing bytes.
fn attest(sys: &AccountInfo, config: &Config, owner: &Pubkey, expiry: i64, now: i64) -> Result<()> {
    require!(expiry >= now && expiry <= now + 60, ArenaError::Expired);
    let i = instructions::load_current_index_checked(sys)? as usize;
    let current = instructions::load_instruction_at_checked(i, sys)?;
    require!(
        i > 0
            && current.program_id == ID
            && anchor_lang::solana_program::instruction::get_stack_height() == 1,
        ArenaError::Signature
    );
    let prev = instructions::load_instruction_at_checked(i - 1, sys)?;
    let message = [
        b"PADO/ARENA/v4".as_slice(),
        ID.as_ref(),
        owner.as_ref(),
        &current.data,
    ]
    .concat();
    let d = prev.data;
    require!(
        prev.program_id == solana_sdk_ids::ed25519_program::ID
            && prev.accounts.is_empty()
            && d.len() == 112 + message.len()
            && d[..12] == [1, 0, 48, 0, 255, 255, 16, 0, 255, 255, 112, 0]
            && d[12..14] == (message.len() as u16).to_le_bytes()
            && d[14..16] == [255, 255]
            && d[16..48] == config.referee.to_bytes()
            && d[112..] == message,
        ArenaError::Signature
    );
    Ok(())
}

fn issue<'info>(
    program: &Program<'info, Token>,
    mint: &Account<'info, Mint>,
    to: &Account<'info, TokenAccount>,
    authority: &UncheckedAccount<'info>,
    bump: u8,
    amount: u64,
) -> Result<()> {
    token::mint_to(
        CpiContext::new_with_signer(
            program.to_account_info(),
            MintTo {
                mint: mint.to_account_info(),
                to: to.to_account_info(),
                authority: authority.to_account_info(),
            },
            &[&[b"faucet", &[bump]]],
        ),
        amount,
    )
}
fn transfer<'info>(
    program: &Program<'info, Token>,
    from: &Account<'info, TokenAccount>,
    to: &Account<'info, TokenAccount>,
    authority: AccountInfo<'info>,
    seeds: &[&[&[u8]]],
    amount: u64,
) -> Result<()> {
    token::transfer(
        CpiContext::new_with_signer(
            program.to_account_info(),
            Transfer {
                from: from.to_account_info(),
                to: to.to_account_info(),
                authority,
            },
            seeds,
        ),
        amount,
    )
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, PartialEq)]
pub enum Kind {
    Spot,
    Perp,
}
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, PartialEq)]
pub enum Side {
    Long,
    Short,
}
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, PartialEq)]
pub enum Status {
    Survived,
    LiqCrash,
    LiqPrice,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace)]
pub struct Order {
    pub market: u8,
    pub kind: Kind,
    pub side: Side,
    pub leverage: u8,
    pub margin: u64,
    pub seed: u64,
    pub run: [u8; 16],
    pub nonce: u64,
    pub entry: u64,
    /// Binance UTC close and its equivalent in validator Clock seconds.
    pub time: i64,
    pub quoted_at: i64,
    pub expires: i64,
}
#[cfg(feature = "legacy-tests")]
impl Order {
    fn notional(&self) -> Result<i128> {
        checked((self.margin as i128).checked_mul(self.leverage as i128))
    }
    fn rate(&self) -> i128 {
        if self.kind == Kind::Spot {
            1000
        } else {
            2000
        }
    }
    fn entry_fee(&self) -> Result<u64> {
        u64::try_from(self.notional()? / self.rate()).map_err(|_| error!(ArenaError::Overflow))
    }
    fn signed_move(&self, exit: u64) -> Result<i128> {
        let change = exit as i128 - self.entry as i128;
        checked(self.notional()?.checked_mul(if self.side == Side::Long {
            change
        } else {
            -change
        }))
    }
    fn pnl_after_exit_fee(&self, exit: u64) -> Result<i64> {
        let movement = checked(self.signed_move(exit)?.checked_div(self.entry as i128))?;
        let exit_cost = checked(
            checked(self.notional()?.checked_mul(exit as i128))?.checked_div(self.entry as i128),
        )? / self.rate();
        i64::try_from(checked(movement.checked_sub(exit_cost))?)
            .map_err(|_| error!(ArenaError::Overflow))
    }
    fn liquidated(&self, exit: u64, funding: i64) -> Result<bool> {
        if self.kind == Kind::Spot {
            return Ok(false);
        }
        let collateral =
            checked((self.margin as i128 - funding as i128).checked_mul(self.entry as i128))?;
        let equity = checked(collateral.checked_add(self.signed_move(exit)?))?;
        Ok(checked(equity.checked_mul(200))?
            <= checked(self.notional()?.checked_mul(exit as i128))?)
    }
}
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy)]
pub struct Outcome {
    pub nonce: u64,
    pub status: Status,
    pub exit: u64,
    /// Binance UTC close and its equivalent in validator Clock seconds.
    pub time: i64,
    pub quoted_at: i64,
    pub expires: i64,
    pub bonus: u64,
    pub funding: i64,
    pub score: i64,
    pub shard: bool,
    pub proof: [u8; 16],
}
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub referee: Pubkey,
    pub version: u8,
    pub paused: bool,
    pub settings: Settings,
    pub reserved: [u8; 64],
}
#[account]
#[derive(InitSpace)]
pub struct Player {
    pub owner: Pubkey,
    pub last_day: i64,
    pub runs: u64,
    pub survived: u64,
    pub best_r: i64,
    pub total_net: i64,
    pub shard: bool,
    pub open_ts: i64,
    pub margin: u64,
    pub order: Order,
    pub active: Pubkey,
    pub last_side: u8,
    pub session_nonce: u64,
}
// Existing Player PDAs store a single UTC day, or -1 before the first
// claim. Preserve the earliest proof in the high word on subsequent claims.
impl Player {
    fn first_day(&self) -> i64 {
        if self.last_day <= u32::MAX as i64 {
            self.last_day
        } else {
            self.last_day >> 32
        }
    }
    fn claim_day(&mut self, day: i64) -> Result<()> {
        let first = self.first_day();
        require!(
            first < 0 || day > self.last_day & 0xffff_ffff,
            ArenaError::DailyLimit
        );
        self.last_day = if first < 0 { day } else { (first << 32) | day };
        Ok(())
    }
    fn ranked(&self, day: i64) -> bool {
        (0..day).contains(&self.first_day())
    }
}
#[event]
pub struct Opened {
    pub owner: Pubkey,
    pub order: Order,
    pub open_ts: i64,
}
#[event]
pub struct Settled {
    pub owner: Pubkey,
    pub net: i64,
    pub result: Outcome,
}

#[derive(Accounts)]
pub struct Quote {}
#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(constraint=program.programdata_address()? == Some(program_data.key()))]
    pub program: Program<'info, PadoArena>,
    #[account(constraint=program_data.upgrade_authority_address == Some(admin.key()))]
    pub program_data: Account<'info, ProgramData>,
    #[account(init,payer=admin,space=8+Config::INIT_SPACE,seeds=[b"config"],bump)]
    pub config: Account<'info, Config>,
    /// CHECK: Seed-constrained mint authority, never stores data.
    #[account(seeds=[b"faucet"],bump)]
    pub faucet: UncheckedAccount<'info>,
    #[account(init,payer=admin,seeds=[b"pusd"],bump,mint::decimals=6,mint::authority=faucet)]
    pub mint: Account<'info, Mint>,
    #[account(init,payer=admin,seeds=[b"house"],bump,token::mint=mint,token::authority=config)]
    pub house: Account<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}
use crate::program::PadoArena;
#[derive(Accounts)]
pub struct Rotate<'info> {
    pub admin: Signer<'info>,
    #[account(mut,seeds=[b"config"],bump,has_one=admin)]
    pub config: Account<'info, Config>,
}
#[derive(Accounts)]
pub struct InitPlayer<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(init,payer=owner,space=8+Player::INIT_SPACE,seeds=[b"player",owner.key().as_ref()],bump)]
    pub player: Account<'info, Player>,
    #[account(seeds=[b"pusd"],bump)]
    pub mint: Account<'info, Mint>,
    #[account(init,payer=owner,seeds=[b"vault",owner.key().as_ref()],bump,token::mint=mint,token::authority=player)]
    pub vault: Account<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}
#[derive(Accounts)]
pub struct Funds<'info> {
    pub owner: Signer<'info>,
    #[account(mut,seeds=[b"player",owner.key().as_ref()],bump,has_one=owner)]
    pub player: Account<'info, Player>,
    /// CHECK: Seed-constrained mint authority.
    #[account(seeds=[b"faucet"],bump)]
    pub faucet: UncheckedAccount<'info>,
    #[account(mut,seeds=[b"pusd"],bump)]
    pub mint: Account<'info, Mint>,
    #[account(mut,token::mint=mint,token::authority=owner)]
    pub wallet: Account<'info, TokenAccount>,
    #[account(mut,seeds=[b"vault",owner.key().as_ref()],bump,token::mint=mint,token::authority=player)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}
#[derive(Accounts)]
pub struct Trade<'info> {
    pub owner: Signer<'info>,
    #[account(mut,seeds=[b"player",owner.key().as_ref()],bump,has_one=owner)]
    pub player: Account<'info, Player>,
    #[account(seeds=[b"config"],bump)]
    pub config: Account<'info, Config>,
    #[account(mut,seeds=[b"pusd"],bump)]
    pub mint: Account<'info, Mint>,
    #[account(mut,seeds=[b"vault",owner.key().as_ref()],bump,token::mint=mint,token::authority=player)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut,seeds=[b"house"],bump,token::mint=mint,token::authority=config)]
    pub house: Account<'info, TokenAccount>,
    /// CHECK: Only the native instructions sysvar is accepted.
    #[account(address=instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}
#[error_code]
pub enum ArenaError {
    #[msg("Invalid terms")]
    Invalid,
    #[msg("Already claimed this UTC day")]
    DailyLimit,
    #[msg("Insufficient unlocked balance")]
    Locked,
    #[msg("Wrong position nonce or state")]
    Nonce,
    #[msg("Stale or expired attestation")]
    Expired,
    #[msg("Missing or invalid referee instruction")]
    Signature,
    #[msg("Hold for at least 60 seconds")]
    Hold,
    #[msg("House cannot cover this payout")]
    PoolInsolvent,
    #[msg("Stale oracle")]
    StaleOracle,
    #[msg("Pyth confidence exceeds configured limit")]
    LowConfidence,
    #[msg("Invalid Pyth account, verification or feed id")]
    WrongFeed,
    #[msg("Market disabled")]
    Disabled,
    #[msg("Trading paused")]
    Paused,
    #[msg("Session expired")]
    SessionExpired,
    #[msg("Session stake, leverage or add limit")]
    Limit,
    #[msg("Wrong run or signer")]
    WrongRun,
    #[msg("Liquidation price not crossed")]
    Healthy,
    #[msg("Arithmetic overflow")]
    Overflow,
    #[msg(
        "ER exit differs from fresh Pyth by more than 1% or a tenth of the liquidation distance"
    )]
    ExitDeviation,
    #[msg("Ranked Drop unlocks the UTC day after your first pUSD claim")]
    RankedAge,
}
