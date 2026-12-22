use super::*;
use anchor_lang::system_program as system;
use pyth_solana_receiver_sdk::price_update::{PriceUpdateV2, VerificationLevel};

const BPS: i128 = 10_000;
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace)]
pub struct Settings {
    pub max_age: u32,
    pub confidence_bps: u16,
    pub fee_bps: u16,
    pub spot_bps: u16,
    pub funding_bps: i16, // signed per eight hours, positive means longs pay shorts
    pub maintenance_bps: u16,
    pub enabled: u8,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            max_age: 60,
            confidence_bps: 50,
            fee_bps: 5,
            spot_bps: 10,
            funding_bps: 0,
            maintenance_bps: 50,
            enabled: 0,
        }
    }
}
impl Settings {
    pub fn validate(&self) -> Result<()> {
        require!(
            self.max_age > 0
                && (cfg!(feature = "local-snapshots") || self.max_age <= 300)
                && self.confidence_bps <= 100
                && self.fee_bps <= 25
                && self.spot_bps <= 25
                && self.funding_bps.unsigned_abs() <= 100
                && self.maintenance_bps < 200
                && self.enabled < 8,
            ArenaError::Invalid
        );
        Ok(())
    }
}

// Registry is immutable. The admin can suspend new exposure but cannot redirect a market.
pub const FEEDS: [(Pubkey, [u8; 32]); 3] = [
    // BTC/USD
    (
        pubkey!("4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo"),
        [
            230, 45, 246, 200, 180, 168, 95, 225, 166, 125, 180, 77, 193, 45, 229, 219, 51, 15,
            122, 198, 107, 114, 220, 101, 138, 254, 223, 15, 74, 65, 91, 67,
        ],
    ),
    // SOL/USD
    (
        pubkey!("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE"),
        [
            239, 13, 139, 111, 218, 44, 235, 164, 29, 161, 93, 64, 149, 209, 218, 57, 42, 13, 47,
            142, 208, 198, 199, 188, 15, 76, 250, 200, 194, 128, 181, 109,
        ],
    ),
    // ETH/USD
    (
        pubkey!("42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC"),
        [
            255, 97, 73, 26, 147, 17, 18, 221, 241, 189, 129, 71, 205, 27, 100, 19, 117, 247, 159,
            88, 37, 18, 109, 102, 84, 128, 135, 70, 52, 253, 10, 206,
        ],
    ),
];
fn price(a: &Gate, clock: &Clock) -> Result<u64> {
    base_price(&a.oracle, a.session.terms.market, a.config.settings, clock)
}
pub fn base_price(
    oracle: &AccountInfo,
    market: u8,
    settings: Settings,
    clock: &Clock,
) -> Result<u64> {
    Ok(base_observation(oracle, market, settings, clock)?.0)
}
pub fn base_observation(
    oracle: &AccountInfo,
    market: u8,
    settings: Settings,
    clock: &Clock,
) -> Result<(u64, i64)> {
    let (key, id) = FEEDS[market as usize];
    let update = PriceUpdateV2::try_deserialize(&mut &oracle.try_borrow_data()?[..])?;
    require!(
        update.verification_level == VerificationLevel::Full && update.price_message.feed_id == id,
        ArenaError::WrongFeed
    );
    // A pull account must have been posted in this slot. Receiver ownership, full
    // guardian verification and the immutable feed ID are required for both paths.
    let mirror = cfg!(feature = "local-er")
        && *oracle.owner == ID
        && oracle.key() == Pubkey::find_program_address(&[b"fork-pyth", &[market]], &ID).0;
    if !mirror && !cfg!(feature = "local-snapshots") && key != oracle.key() {
        require!(
            oracle.is_signer
                && update.posted_slot == clock.slot
                && update.price_message.publish_time >= clock.unix_timestamp - 10,
            ArenaError::WrongFeed
        );
    }

    let q = update
        .get_price_no_older_than(clock, settings.max_age as u64, &id)
        .map_err(|_| error!(ArenaError::StaleOracle))?;
    require!(
        q.publish_time <= clock.unix_timestamp + 5
            && q.price > 0
            && (-18..=6).contains(&q.exponent),
        ArenaError::WrongFeed
    );
    require!(
        (q.conf as u128) * 10000 <= (q.price as u128) * settings.confidence_bps as u128,
        ArenaError::LowConfidence
    );
    let exp = q.exponent + 6;
    let scale = 10u64.pow(exp.unsigned_abs());
    let v = if exp >= 0 {
        checked((q.price as u64).checked_mul(scale))?
    } else {
        q.price as u64 / scale
    };
    require!(
        (1..=1_000_000_000_000_000).contains(&v),
        ArenaError::WrongFeed
    );
    Ok((v, q.publish_time))
}
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace)]
pub struct Terms {
    pub run: [u8; 16],
    pub seed: u64,
    pub market: u8,
    pub kind: Kind,
    pub max_stake: u64,
    pub max_leverage: u8,
    pub expires: i64,
    pub nonce: u64,
}
#[account]
#[derive(InitSpace)]
pub struct Session {
    pub owner: Pubkey,
    pub key: Pubkey,
    pub terms: Terms,
    pub step: u16,
    pub entry: u64,
    pub liquidation: u64,
    pub exit: u64,
    pub stake: u64,
    pub adds: u8,
    pub leverage: u8,
    pub side: Side,
    pub opened: i64,
    pub closed: i64,
    pub settings: Settings,
    pub net: i64,
    pub fees: u64,
    pub funding: i64,
    pub deferred_stake_seconds: u64,
    pub status: u8,
    pub scored: bool,
    pub protected: bool,
    pub hold: bool,
}
#[derive(Accounts)]
#[instruction(terms:Terms)]
pub struct Register<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, constraint=key.key()!=owner.key() && key.data_is_empty() && key.lamports()==0)]
    pub key: Signer<'info>,
    #[account(seeds=[b"config"],bump)]
    pub config: Account<'info, Config>,
    #[account(mut,seeds=[b"player",owner.key().as_ref()],bump,has_one=owner)]
    pub player: Box<Account<'info, Player>>,
    #[account(init,payer=owner,space=8+Session::INIT_SPACE,seeds=[b"session",owner.key().as_ref(),&terms.run],bump)]
    pub session: Box<Account<'info, Session>>,
    #[account(seeds=[b"pusd"],bump)]
    pub mint: Account<'info, Mint>,
    #[account(init,payer=owner,seeds=[b"escrow",session.key().as_ref()],bump,token::mint=mint,token::authority=session)]
    pub escrow: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    /// CHECK: native nonce initialization and withdrawal sysvar
    #[account(address=solana_sdk_ids::sysvar::recent_blockhashes::ID)]
    pub recent_blockhashes: UncheckedAccount<'info>,
    pub rent: Sysvar<'info, Rent>,
    pub system_program: Program<'info, System>,
}
pub fn register(ctx: Context<Register>, terms: Terms) -> Result<()> {
    let a = ctx.accounts;
    let now = Clock::get()?.unix_timestamp;
    require!(!a.config.paused, ArenaError::Paused);
    require!(
        terms.market < 3 && a.config.settings.enabled & (1 << terms.market) != 0,
        ArenaError::Disabled
    );
    require!(
        terms.expires > now && terms.expires <= now + 900,
        ArenaError::SessionExpired
    );
    require!(
        (UNIT..=MAX_MARGIN).contains(&terms.max_stake) && (1..=50).contains(&terms.max_leverage),
        ArenaError::Limit
    );
    require!(
        a.player.active == Pubkey::default() && terms.nonce == a.player.session_nonce + 1,
        ArenaError::Nonce
    );
    a.player.active = a.session.key();
    a.player.session_nonce = terms.nonce;
    a.session.owner = a.owner.key();
    a.session.key = a.key.key();
    a.session.terms = terms;
    // Nonce accounts can pay transaction fees but cannot send ordinary system
    // transfers. The session PDA is the sole withdrawal authority, even after a lost tab.
    system::create_nonce_account(
        CpiContext::new(
            a.system_program.to_account_info(),
            system::CreateNonceAccount {
                from: a.owner.to_account_info(),
                nonce: a.key.to_account_info(),
                recent_blockhashes: a.recent_blockhashes.to_account_info(),
                rent: a.rent.to_account_info(),
            },
        ),
        10_000_000,
        &a.session.key(),
    )
}
#[derive(Accounts)]
pub struct Gate<'info> {
    pub signer: Signer<'info>,
    #[account(mut,seeds=[b"session",session.owner.as_ref(),&session.terms.run],bump)]
    pub session: Box<Account<'info, Session>>,
    #[account(mut,seeds=[b"player",session.owner.as_ref()],bump,constraint=player.active==session.key())]
    pub player: Box<Account<'info, Player>>,
    #[account(seeds=[b"config"],bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut,seeds=[b"vault",session.owner.as_ref()],bump)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut,seeds=[b"escrow",session.key().as_ref()],bump)]
    pub escrow: Account<'info, TokenAccount>,
    #[account(mut,seeds=[b"house"],bump)]
    pub house: Account<'info, TokenAccount>,
    /// CHECK: receiver ownership here, discriminator, freshness and full verification in price().
    #[account(owner=pyth_solana_receiver_sdk::ID @ ArenaError::WrongFeed)]
    pub oracle: UncheckedAccount<'info>,
    /// CHECK: fixed native sysvar
    #[account(address=instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}
fn check(a: &Gate, run: [u8; 16], step: u16, now: i64) -> Result<()> {
    let s = &a.session;
    require!(
        run == s.terms.run && a.signer.key() == s.key,
        ArenaError::WrongRun
    );
    require!(now < s.terms.expires, ArenaError::SessionExpired);
    require!(s.step == step && s.status == 0, ArenaError::Nonce);
    Ok(())
}
fn deposit(a: &mut Gate, bump: u8, stake: u64, fill: u64) -> Result<()> {
    let s = &mut a.session;
    require!(!a.config.paused, ArenaError::Paused);
    require!(
        a.config.settings.enabled & (1 << s.terms.market) != 0,
        ArenaError::Disabled
    );
    require!(
        stake >= UNIT && stake <= s.terms.max_stake - s.stake && s.adds <= 3,
        ArenaError::Limit
    );
    let total = s.stake + stake;
    // Harmonic mean with notional weights. Scale quantities before division.
    if s.stake == 0 {
        s.entry = fill
    } else {
        let scale = 1_000_000_000_000_000_000u128;
        let qty = s.stake as u128 * scale / s.entry as u128 + stake as u128 * scale / fill as u128;
        s.entry = (total as u128 * scale / qty) as u64;
    }
    s.stake = total;
    let l = s.leverage as u128;
    let m = s.settings.maintenance_bps as u128;
    s.liquidation = if s.terms.kind == Kind::Spot {
        0
    } else if s.side == Side::Long {
        (s.entry as u128 * (l - 1) * 10000 / (l * (10000 - m))) as u64
    } else {
        (s.entry as u128 * (l + 1) * 10000).div_ceil(l * (10000 + m)) as u64
    };
    s.step += 1;
    a.player.margin = total;
    transfer(
        &a.token_program,
        &a.vault,
        &a.escrow,
        a.player.to_account_info(),
        &[&[b"player", s.owner.as_ref(), &[bump]]],
        stake,
    )?;
    emit!(Filled {
        run: s.terms.run,
        step: s.step,
        price: fill,
        entry: s.entry,
        stake: total,
        liquidation: s.liquidation
    });
    Ok(())
}
#[event]
pub struct Filled {
    pub run: [u8; 16],
    pub step: u16,
    pub price: u64,
    pub entry: u64,
    pub stake: u64,
    pub liquidation: u64,
}
pub fn open(ctx: Context<Gate>, run: [u8; 16], side: Side, leverage: u8, stake: u64) -> Result<()> {
    let a = ctx.accounts;
    let clock = Clock::get()?;
    let now = clock.unix_timestamp;
    check(a, run, 0, now)?;
    let fill = price(a, &clock)?;
    let s = &mut a.session;
    require!(
        leverage > 0
            && leverage <= s.terms.max_leverage
            && (s.terms.kind == Kind::Perp || (leverage == 1 && side == Side::Long)),
        ArenaError::Limit
    );
    let direction = if side == Side::Long { 1 } else { 2 };
    require!(
        a.player.last_side == 0 || direction == a.player.last_side || now >= a.player.open_ts + 60,
        ArenaError::Hold
    );
    a.player.open_ts = now;
    a.player.last_side = direction;
    s.opened = now;
    s.side = side;
    s.leverage = leverage;
    s.settings = a.config.settings;
    deposit(a, ctx.bumps.player, stake, fill)
}
pub fn add(ctx: Context<Gate>, run: [u8; 16], step: u16, stake: u64) -> Result<()> {
    let a = ctx.accounts;
    let clock = Clock::get()?;
    check(a, run, step, clock.unix_timestamp)?;
    let fill = price(a, &clock)?;
    require!(
        a.session.stake > 0 && !a.session.crossed(fill),
        ArenaError::Invalid
    );
    a.session.deferred_stake_seconds = checked(a.session.deferred_stake_seconds.checked_add(
        checked(stake.checked_mul((clock.unix_timestamp - a.session.opened) as u64))?,
    ))?;
    a.session.adds += 1;
    deposit(a, ctx.bumps.player, stake, fill)
}
pub fn protect_gate(ctx: Context<Gate>, run: [u8; 16], step: u16, action: u8) -> Result<()> {
    let a = ctx.accounts;
    check(a, run, step, Clock::get()?.unix_timestamp)?;
    require!(a.session.stake > 0 && action <= 5, ArenaError::Invalid);
    a.session.step += 1;
    a.session.protected |= action == 0;
    emit!(Decision { run, step, action });
    Ok(())
}
#[event]
pub struct Decision {
    pub run: [u8; 16],
    pub step: u16,
    pub action: u8,
}
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy)]
pub struct Crash {
    pub nonce: u64,
    pub tape_hash: [u8; 32],
    pub tick: u32,
    pub expires: i64,
}

impl Session {
    fn crossed(&self, exit: u64) -> bool {
        self.terms.kind == Kind::Perp
            && if self.side == Side::Long {
                exit <= self.liquidation
            } else {
                exit >= self.liquidation
            }
    }
    fn payout(&mut self) -> Result<()> {
        if self.status != 1 {
            self.net = -(self.stake as i64);
            return Ok(());
        }
        let n = self.stake as i128 * self.leverage as i128;
        let direction = if self.side == Side::Long { 1 } else { -1 };
        let profit = n * (self.exit as i128 - self.entry as i128) * direction / self.entry as i128;
        let spot = self.terms.kind == Kind::Spot;
        let rate = if spot {
            self.settings.spot_bps
        } else {
            self.settings.fee_bps
        } as i128;
        let fees = (n * rate / BPS) + (n * self.exit as i128 / self.entry as i128 * rate / BPS);
        let funding = if spot {
            0
        } else {
            direction
                * (n * (self.closed - self.opened) as i128
                    - self.deferred_stake_seconds as i128 * self.leverage as i128)
                * self.settings.funding_bps as i128
                / (28800 * BPS)
        };
        self.fees = u64::try_from(fees).map_err(|_| ArenaError::Overflow)?;
        self.funding = i64::try_from(funding).map_err(|_| ArenaError::Overflow)?;
        self.net = i64::try_from((profit - fees - funding).max(-(self.stake as i128)))
            .map_err(|_| ArenaError::Overflow)?;
        Ok(())
    }
}
pub fn settle_gate(
    ctx: Context<Gate>,
    run: [u8; 16],
    step: Option<u16>,
    proof: Option<Crash>,
) -> Result<()> {
    let a = ctx.accounts;
    let clock = Clock::get()?;
    let now = clock.unix_timestamp;
    require!(
        a.session.terms.run == run && a.session.status == 0 && a.session.stake > 0,
        ArenaError::WrongRun
    );
    let (exit, status) = if let Some(crash) = proof {
        require!(
            crash.tick > 0 && crash.nonce == a.session.terms.nonce && crash.tape_hash != [0; 32],
            ArenaError::Invalid
        );
        attest(
            &a.instructions,
            &a.config,
            &a.session.owner,
            crash.expires,
            now,
        )?;
        // A crash has no exit fill. Do not invent a quote or depend on a live feed to report a crash.
        (0, 3)
    } else {
        let exit = price(a, &clock)?;
        if let Some(step) = step {
            if a.signer.key() != a.session.owner && now < a.session.terms.expires {
                check(a, run, step, now)?
            } else {
                require!(
                    step == a.session.step
                        && (a.signer.key() != a.session.key || now < a.session.terms.expires),
                    ArenaError::SessionExpired
                )
            }
        } else {
            require!(a.session.crossed(exit), ArenaError::Healthy)
        }
        (exit, if a.session.crossed(exit) { 2 } else { 1 })
    };
    let s = &mut a.session;
    s.exit = exit;
    s.closed = now;
    s.status = status;
    s.hold = now >= s.opened + 60;
    s.payout()?;
    let signer: &[&[&[u8]]] = &[&[
        b"session",
        s.owner.as_ref(),
        &s.terms.run,
        &[ctx.bumps.session],
    ]];
    if s.net > 0 {
        require!(a.house.amount >= s.net as u64, ArenaError::PoolInsolvent);
        transfer(
            &a.token_program,
            &a.house,
            &a.escrow,
            a.config.to_account_info(),
            &[&[b"config", &[ctx.bumps.config]]],
            s.net as u64,
        )?;
    } else if s.net < 0 {
        transfer(
            &a.token_program,
            &a.escrow,
            &a.house,
            s.to_account_info(),
            signer,
            s.net.unsigned_abs(),
        )?;
    }
    let payout = (s.stake as i128 + s.net as i128) as u64;
    if payout > 0 {
        transfer(
            &a.token_program,
            &a.escrow,
            &a.vault,
            s.to_account_info(),
            signer,
            payout,
        )?;
    }
    let p = &mut a.player;
    p.margin = 0;
    p.runs += 1;
    p.total_net = checked(p.total_net.checked_add(s.net))?;
    if status == 1 {
        p.survived += 1;
    }
    emit!(Closed {
        owner: s.owner,
        run,
        nonce: s.terms.nonce,
        status,
        entry: s.entry,
        exit,
        net: s.net,
        fees: s.fees,
        funding: s.funding,
        hold: s.hold
    });
    Ok(())
}
#[event]
pub struct Closed {
    pub owner: Pubkey,
    pub run: [u8; 16],
    pub nonce: u64,
    pub status: u8,
    pub entry: u64,
    pub exit: u64,
    pub net: i64,
    pub fees: u64,
    pub funding: i64,
    pub hold: bool,
}
#[derive(Accounts)]
pub struct CloseSession<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    /// CHECK: constrained to the system nonce account created during registration
    #[account(mut,address=session.key)]
    pub key: UncheckedAccount<'info>,
    /// CHECK: refund destination fixed at registration
    #[account(mut,address=session.owner)]
    pub owner: UncheckedAccount<'info>,
    #[account(mut,close=owner,seeds=[b"session",owner.key().as_ref(),&session.terms.run],bump)]
    pub session: Box<Account<'info, Session>>,
    #[account(mut,seeds=[b"player",owner.key().as_ref()],bump,constraint=player.active==session.key())]
    pub player: Box<Account<'info, Player>>,
    #[account(mut,seeds=[b"escrow",session.key().as_ref()],bump)]
    pub escrow: Account<'info, TokenAccount>,
    #[account(mut,seeds=[b"vault",owner.key().as_ref()],bump)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    /// CHECK: native nonce initialization and withdrawal sysvar
    #[account(address=solana_sdk_ids::sysvar::recent_blockhashes::ID)]
    pub recent_blockhashes: UncheckedAccount<'info>,
    pub rent: Sysvar<'info, Rent>,
    pub system_program: Program<'info, System>,
}
pub fn end(ctx: Context<CloseSession>) -> Result<()> {
    let a = ctx.accounts;
    let s = &a.session;
    require!(s.status != 0 || s.stake == 0, ArenaError::Locked);
    require!(
        a.signer.key() == s.key
            || a.signer.key() == s.owner
            || Clock::get()?.unix_timestamp >= s.terms.expires,
        ArenaError::WrongRun
    );
    let seeds: &[&[&[u8]]] = &[&[
        b"session",
        s.owner.as_ref(),
        &s.terms.run,
        &[ctx.bumps.session],
    ]];
    // Anyone can donate tokens to an escrow. Sweep dust to the player to avoid blocking cleanup.
    if a.escrow.amount > 0 {
        transfer(
            &a.token_program,
            &a.escrow,
            &a.vault,
            s.to_account_info(),
            seeds,
            a.escrow.amount,
        )?;
    }
    token::close_account(CpiContext::new_with_signer(
        a.token_program.to_account_info(),
        token::CloseAccount {
            account: a.escrow.to_account_info(),
            destination: a.owner.to_account_info(),
            authority: s.to_account_info(),
        },
        seeds,
    ))?;
    a.player.active = Pubkey::default();
    system::withdraw_nonce_account(
        CpiContext::new_with_signer(
            a.system_program.to_account_info(),
            system::WithdrawNonceAccount {
                nonce: a.key.to_account_info(),
                to: a.owner.to_account_info(),
                authorized: s.to_account_info(),
                recent_blockhashes: a.recent_blockhashes.to_account_info(),
                rent: a.rent.to_account_info(),
            },
            seeds,
        ),
        a.key.lamports(),
    )
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub struct Standing {
    pub owner: Pubkey,
    pub score: i32,
    pub run: [u8; 16],
    pub signature: [u8; 64],
}
#[account]
#[derive(InitSpace)]
pub struct Season {
    pub day: i64,
    #[max_len(50)]
    pub top: Vec<Standing>,
}
#[derive(Accounts)]
#[instruction(day:i64)]
pub struct InitSeason<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init,payer=payer,space=8+Season::INIT_SPACE,seeds=[b"season",day.to_le_bytes().as_ref()],bump)]
    pub season: Account<'info, Season>,
    pub system_program: Program<'info, System>,
}
#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ScoreProof {
    pub run: [u8; 16],
    pub nonce: u64,
    pub day: i64,
    pub score: i32,
    pub signature: [u8; 64],
    pub expires: i64,
}
#[derive(Accounts)]
pub struct Submit<'info> {
    pub signer: Signer<'info>,
    #[account(mut,seeds=[b"session",session.owner.as_ref(),&session.terms.run],bump)]
    pub session: Account<'info, Session>,
    #[account(mut,seeds=[b"player",session.owner.as_ref()],bump,constraint=player.active==session.key())]
    pub player: Account<'info, Player>,
    #[account(seeds=[b"config"],bump)]
    pub config: Account<'info, Config>,
    #[account(mut,seeds=[b"season",season.day.to_le_bytes().as_ref()],bump)]
    pub season: Account<'info, Season>,
    /// CHECK: native ed25519 instruction immediately preceding this one
    #[account(address=instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
}
// Disjoint season PDAs keep signed practice receipts and archived rankings
// readable without granting the referee any write path to the UTC board.
pub const PRACTICE: i64 = 1_000_000_000;
pub fn record_practice(ctx: Context<Submit>, entry: ScoreProof) -> Result<()> {
    let a = ctx.accounts;
    let s = &mut a.session;
    require!(
        s.status > 0 && !s.scored && s.terms.run == entry.run && entry.nonce == s.terms.nonce,
        ArenaError::WrongRun
    );
    require!(
        entry.day == s.closed / DAY
            && entry.day + PRACTICE == a.season.day
            && (0..=1000).contains(&entry.score)
            && entry.signature != [0; 64],
        ArenaError::Invalid
    );
    attest(
        &a.instructions,
        &a.config,
        &s.owner,
        entry.expires,
        Clock::get()?.unix_timestamp,
    )?;
    let top = &mut a.season.top;
    let i = top.partition_point(|x| x.score >= entry.score);
    if i < 50 {
        if top.len() == 50 {
            top.pop();
        }
        top.insert(
            i,
            Standing {
                owner: s.owner,
                score: entry.score,
                run: entry.run,
                signature: entry.signature,
            },
        );
    }
    s.scored = true;
    Ok(())
}
