use super::*;
use anchor_lang::InstructionData;
use ephemeral_rollups_sdk::ephem::FoldableIntentBuilder;
use ephemeral_rollups_sdk::{
    anchor::commit,
    ephem::{CallHandler, MagicIntentBundleBuilder},
    ActionArgs, ShortAccountMeta,
};

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, Default)]
pub struct ResultRow {
    pub owner: Pubkey,
    pub score: i32,
    pub net: i64,
    pub cap: u64,
    pub status: u8,
    // Same eight bytes as v11's Unix seconds. The high word used to be zero.
    pub opened: u32,
    pub rank: u32,
    pub side: u8,
    pub exit: u64,
}
#[account]
#[derive(InitSpace)]
pub struct Heat {
    pub host: Pubkey,
    pub nonce: u64,
    pub market: u8,
    pub world: u8,
    pub capacity: u8,
    pub count: u8,
    pub day: i64,
    pub deadline: i64,
    pub start: i64,
    pub seed: u32,
    pub state: u8,
    pub rows: [ResultRow; 8],
    #[max_len(36)]
    pub title: String,
    pub banner: u8,
}
#[account(zero_copy)]
pub struct Ride {
    pub owner: [u8; 32],
    pub heat: [u8; 32],
    pub session: [u8; 32],
    pub oracle: [u8; 32],
    pub price: u64,
    pub slot: u64,
    pub age: i32,
    pub move_sum: u32,
    pub expires: i64,
    pub last_gate: u64,
    pub motion: [i32; 16],
    pub status: u8,
    pub verified_by: u8,
    pub pad: [u8; 6],
    pub tape: [u16; 1300],
}
#[account]
#[derive(InitSpace)]
pub struct Position {
    pub ride: Pubkey,
    pub limit: u64,
    pub leverage: u8,
    pub stake: u64,
    pub entry: u64,
    pub side: u8,
    pub adds: u8,
    pub opened: i64,
    pub exit: u64,
    pub net: i64,
    pub liquidation: u64,
    pub status: u8,
    pub used: u64,
    pub settings: Settings,
    pub previous: u8,
    pub previous_at: i64,
    pub deferred: u64,
    pub fees: u64,
    pub exit_quote: u64,
    pub published: i64,
    pub closed: i64,
}
#[derive(Accounts)]
#[instruction(nonce:u64)]
pub struct OpenHeat<'info> {
    #[account(mut)]
    pub host: Signer<'info>,
    #[account(seeds=[b"config"],bump,constraint=!config.paused @ ArenaError::Paused)]
    pub config: Account<'info, Config>,
    #[account(seeds=[b"drop",&drop_seed.day.to_le_bytes()],bump,constraint=drop_seed.slot>0)]
    pub drop_seed: Account<'info, DropSeed>,
    #[account(init,payer=host,space=8+Heat::INIT_SPACE,seeds=[b"heat",host.key().as_ref(),&nonce.to_le_bytes()],bump)]
    pub heat: Box<Account<'info, Heat>>,
    #[account(init,payer=host,seeds=[b"medal",heat.key().as_ref()],bump,mint::authority=config,mint::decimals=0)]
    pub medal: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}
pub fn create(
    ctx: Context<OpenHeat>,
    nonce: u64,
    market: u8,
    world: u8,
    capacity: u8,
) -> Result<()> {
    let a = ctx.accounts;
    let now = Clock::get()?.unix_timestamp;
    require!(
        a.drop_seed.day == now / DAY && market < 3 && world < 3 && (1..=8).contains(&capacity),
        ArenaError::Invalid
    );
    require!(
        a.config.settings.enabled & (1 << market) != 0,
        ArenaError::Disabled
    );
    let h = &mut a.heat;
    // A wallet has exactly one canonical Daily Drop PDA per UTC day.
    if nonce == a.drop_seed.day as u64 {
        require!(
            capacity == 1 && market == 1 && world == 0,
            ArenaError::Invalid
        );
    }
    h.host = a.host.key();
    h.day = a.drop_seed.day;
    h.nonce = nonce;
    h.market = market;
    h.world = world;
    h.capacity = capacity;
    h.deadline = now + 120;
    h.seed = 0;
    changed(h.key(), "openHeat", capacity as i64);
    Ok(())
}
#[derive(Accounts)]
pub struct JoinHeat<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    pub session: Signer<'info>,
    #[account(seeds=[b"config"],bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut)]
    pub heat: Box<Account<'info, Heat>>,
    #[account(mut,seeds=[b"player",owner.key().as_ref()],bump,has_one=owner)]
    pub player: Box<Account<'info, Player>>,
    #[account(mut,seeds=[b"vault",owner.key().as_ref()],bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut,seeds=[b"house"],bump)]
    pub house: Box<Account<'info, TokenAccount>>,
    #[account(init,payer=owner,space=8+std::mem::size_of::<Ride>(),seeds=[b"ride",heat.key().as_ref(),owner.key().as_ref()],bump)]
    pub ride: AccountLoader<'info, Ride>,
    #[account(init,payer=owner,space=8+Position::INIT_SPACE,seeds=[b"position",ride.key().as_ref()],bump)]
    pub position: Box<Account<'info, Position>>,
    #[account(seeds=[b"medal",heat.key().as_ref()],bump)]
    pub medal: Box<Account<'info, Mint>>,
    #[account(init,payer=owner,seeds=[b"winner",heat.key().as_ref(),owner.key().as_ref()],bump,token::mint=medal,token::authority=owner)]
    pub recipient: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}
pub fn join(ctx: Context<JoinHeat>, limit: u64, leverage: u8) -> Result<()> {
    let a = ctx.accounts;
    let h = &mut a.heat;
    let now = Clock::get()?.unix_timestamp;
    require!(
        !a.config.paused && a.config.settings.enabled & (1 << h.market) != 0,
        ArenaError::Paused
    );
    require!(
        a.player.active == Pubkey::default()
            && h.state == 0
            && (h.nonce != h.day as u64 || a.owner.key() == h.host)
            && h.count < h.capacity
            && now < h.deadline
            && a.session.key() != a.owner.key(),
        ArenaError::WrongRun
    );
    require!(
        (UNIT..=MAX_MARGIN).contains(&limit) && (1..=50).contains(&leverage),
        ArenaError::Limit
    );
    if h.nonce == h.day as u64 {
        require!(
            h.day == now / DAY && a.player.ranked(h.day),
            ArenaError::RankedAge
        );
    }
    let mut r = a.ride.load_init()?;
    r.owner = a.owner.key().to_bytes();
    r.session = a.session.key().to_bytes();
    r.heat = h.key().to_bytes();
    r.expires = now + 300;
    r.motion = motion::INITIAL;
    r.motion[14] = motion::V12 | motion::V13 | motion::V14;
    r.verified_by = 1;
    let p = &mut a.position;
    p.ride = a.ride.key();
    p.limit = limit;
    p.leverage = leverage;
    // The v14 ticket starts a new ride. The previous heat's direction
    // must never lock its gate trades.
    p.previous = 0;
    p.settings = a.config.settings;
    let i = h.count as usize;
    h.rows[i].owner = a.owner.key();
    h.rows[i].cap = limit;
    h.count += 1;
    a.player.active = a.ride.key();
    a.player.margin = limit;
    transfer(
        &a.token_program,
        &a.vault,
        &a.house,
        a.player.to_account_info(),
        &[&[b"player", a.owner.key.as_ref(), &[ctx.bumps.player]]],
        limit,
    )?;
    changed(a.ride.key(), "join", limit as i64);
    Ok(())
}
#[derive(Accounts)]
pub struct StartHeat<'info> {
    #[account(seeds=[b"roll",heat.key().as_ref()],bump,has_one=heat,constraint=roll.started>0)]
    pub roll: Account<'info, StartRoll>,
    #[account(mut,constraint=heat.state==0 && heat.count>0)]
    pub heat: Account<'info, Heat>,
    #[account(seeds=[b"keeper"],bump)]
    pub keeper: Account<'info, CrankKeeper>,
    pub magic_program: Program<'info, MagicProgram>,
}
#[derive(Accounts)]
pub struct RideChunk<'info> {
    pub session: Signer<'info>,
    #[account(seeds=[b"config"],bump)]
    pub config: Account<'info, Config>,
    #[account(constraint=heat.state==1)]
    pub heat: Box<Account<'info, Heat>>,
    #[account(mut)]
    pub ride: AccountLoader<'info, Ride>,
    #[account(mut,has_one=ride)]
    pub position: Box<Account<'info, Position>>,
    #[account(seeds=[b"ring",&[heat.market]],bump)]
    pub ring: AccountLoader<'info, CandleRing>,
    /// CHECK: mark checks oracle address, layout, owner and freshness
    pub oracle: UncheckedAccount<'info>,
    /// CHECK: canonical Pyth receiver, checked again when crystallising the exit.
    #[account(address=cross_account(heat.market))]
    pub base_oracle: UncheckedAccount<'info>,
}
#[derive(Accounts)]
pub struct Risk<'info> {
    #[account(mut)]
    pub ride: AccountLoader<'info, Ride>,
    #[account(mut,has_one=ride)]
    pub position: Box<Account<'info, Position>>,
    #[account(seeds=[b"ring",&[heat.market]],bump)]
    pub ring: AccountLoader<'info, CandleRing>,
    pub heat: Box<Account<'info, Heat>>,
    /// CHECK: mark verifies the oracle
    pub oracle: UncheckedAccount<'info>,
    /// CHECK: canonical Pyth receiver, checked again when crystallising the exit.
    #[account(address=cross_account(heat.market))]
    pub base_oracle: UncheckedAccount<'info>,
}
pub fn observe(r: &mut Ride, ring: &CandleRing, oracle: &AccountInfo, clock: &Clock) -> Result<()> {
    let (price, published) = mark(ring, oracle, clock.unix_timestamp)?;
    require!(
        r.oracle == [0; 32] || r.oracle == oracle.key.to_bytes(),
        ArenaError::WrongFeed
    );
    r.oracle = oracle.key.to_bytes();
    r.slot = clock.slot;
    r.age = (clock.unix_timestamp - published) as i32;
    r.price = price;
    Ok(())
}
pub fn liq(entry: u64, leverage: u8, maintenance: u16, side: u8) -> u64 {
    let l = leverage as u128;
    let m = maintenance as u128;
    if side == 1 {
        (entry as u128 * (l - 1) * 10000 / (l * (10000 - m))) as u64
    } else {
        (entry as u128 * (l + 1) * 10000).div_ceil(l * (10000 + m)) as u64
    }
}
impl Position {
    pub fn crossed(&self, q: u64) -> bool {
        self.stake > 0
            && if self.side == 1 {
                q <= self.liquidation
            } else {
                q >= self.liquidation
            }
    }
    fn fill(&mut self, side: u8, stake: u64, q: u64, now: i64) -> Result<()> {
        require!(
            self.status == 0
                && stake >= UNIT
                && stake <= self.limit - self.used
                && self.adds <= 3
                && (1..=2).contains(&side),
            ArenaError::Limit
        );
        if self.stake == 0 {
            require!(
                self.previous == 0 || side == self.previous || now >= self.previous_at + 60,
                ArenaError::Hold
            );
            self.opened = now;
            self.entry = q;
            self.side = side;
            self.adds = 0;
        } else {
            require!(self.adds < 3 && side == self.side, ArenaError::Limit);
            let scale = 1_000_000_000_000_000_000u128;
            self.entry = ((self.stake + stake) as u128 * scale
                / (self.stake as u128 * scale / self.entry as u128
                    + stake as u128 * scale / q as u128)) as u64;
            self.deferred += stake * (now - self.opened) as u64;
            self.adds += 1;
        }
        self.stake += stake;
        self.used += stake;
        self.liquidation = liq(
            self.entry,
            self.leverage,
            self.settings.maintenance_bps,
            self.side,
        );
        changed(self.ride, "fill", q as i64);
        Ok(())
    }
    // Each turn reuses released margin. Realized losses still reduce the
    // amount available, even if the next input never arrives.
    fn turn(&mut self, side: u8, q: u64, now: i64) -> Result<bool> {
        if self.stake > 0 {
            self.realize(q, now)?;
            changed(self.ride, "flipNet", self.net);
        }
        let available = (self.limit as i128 + self.net.min(0) as i128).max(0) as u64;
        if available < UNIT {
            return Ok(false);
        }
        let size = if self.stake == 0 {
            10 * UNIT
        } else {
            self.stake
        };
        self.previous = 0;
        self.stake = 0;
        self.used = self.limit - available;
        self.deferred = 0;
        self.fill(side, size.min(available), q, now)?;
        Ok(true)
    }
    fn realize(&mut self, q: u64, now: i64) -> Result<()> {
        let n = self.stake as i128 * self.leverage as i128;
        let direction = if self.side == 1 { 1 } else { -1 };
        let rate = self.settings.fee_bps as i128;
        let fees = n * rate / 10000 + n * q as i128 / self.entry as i128 * rate / 10000;
        let funding = direction
            * (n * (now - self.opened) as i128 - self.deferred as i128 * self.leverage as i128)
            * self.settings.funding_bps as i128
            / 288000000;
        let gross = direction * n * (q as i128 - self.entry as i128) / self.entry as i128;
        self.fees = checked(
            self.fees
                .checked_add(u64::try_from(fees).map_err(|_| ArenaError::Overflow)?),
        )?;
        self.net =
            i64::try_from(self.net as i128 + (gross - fees - funding).max(-(self.stake as i128)))
                .map_err(|_| ArenaError::Overflow)?;
        Ok(())
    }
    fn resolve(&mut self, r: &mut Ride, status: u8, now: i64) -> Result<()> {
        require!(self.status == 0 && r.status == 0, ArenaError::Nonce);
        if self.stake > 0 {
            if status == 1 {
                self.realize(r.price, now)?
            } else if (2..=4).contains(&status) {
                self.net = checked(self.net.checked_sub(self.stake as i64))?
            }
        }
        self.closed = now;
        self.exit = r.price;
        self.status = status;
        r.status = status;
        changed(
            self.ride,
            match status {
                1 => "cashOut",
                2 => "priceLiquidation",
                3 => "crash",
                _ => "abandoned",
            },
            self.net,
        );
        Ok(())
    }
}
fn expired(r: &Ride, h: &Heat, now: i64) -> bool {
    now >= r.expires || now >= h.start + 75 || (r.motion[7] == 0 && now >= h.start + 10)
}
fn checked_exit(p: &Position) -> bool {
    p.exit_quote > 0
        && (-5..=i64::from(p.settings.max_age.min(60))).contains(&(p.closed - p.published))
        && valid_exit(p.exit, p.exit_quote, p.entry, p.liquidation)
}
fn snapshot(p: &mut Position, r: &Ride, market: u8, base: &AccountInfo, c: &Clock) -> Result<()> {
    #[cfg(not(feature = "local-er"))]
    require_keys_eq!(*base.owner, pyth_solana_receiver_sdk::ID);
    let mut settings = p.settings;
    settings.max_age = settings.max_age.min(60);
    settings.confidence_bps = settings.confidence_bps.min(50);
    let (quote, published) = base_observation(base, market, settings, c)?;
    require!(
        valid_exit(r.price, quote, p.entry, p.liquidation),
        ArenaError::ExitDeviation
    );
    p.exit_quote = quote;
    p.published = published;
    Ok(())
}
// Once a fresh native mark crosses, stop accepting input even if the next
// tick rebounds. A pending liquidation cannot extend the inactivity deadline.
// Only paired, in-tolerance crossing marks may resolve as price liquidation.
fn breached(
    p: &mut Position,
    r: &mut Ride,
    h: &Heat,
    base: &AccountInfo,
    c: &Clock,
) -> Result<bool> {
    if p.crossed(r.price) {
        p.exit = r.price;
        if snapshot(p, r, h.market, base, c).is_ok() {
            p.resolve(r, 2, c.unix_timestamp)?;
        }
    }
    Ok(p.exit != 0)
}
pub fn risk(ctx: Context<Risk>) -> Result<()> {
    let a = ctx.accounts;
    let c = Clock::get()?;
    let p = &mut a.position;
    let h = &a.heat;
    let mut r = a.ride.load_mut()?;
    require!(r.heat == h.key().to_bytes(), ArenaError::WrongRun);
    if p.status != 0 || h.state != 1 || c.unix_timestamp < h.start {
        return Ok(());
    }
    if expired(&r, h, c.unix_timestamp) {
        return p.resolve(&mut r, 4, c.unix_timestamp);
    }
    if p.stake == 0 {
        return Ok(());
    }
    let ring = a.ring.load()?;
    if observe(&mut r, &ring, &a.oracle, &c).is_err() {
        return Ok(());
    }
    breached(p, &mut r, h, &a.base_oracle, &c)?;
    Ok(())
}
#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct Controls {
    pub offset: u16,
    pub words: Vec<u16>,
    pub order: u8,
    pub stake: u64,
    pub gate_slot: u64,
    pub direction: i8,
}
pub fn chunk(ctx: Context<RideChunk>, chunk: Controls) -> Result<()> {
    let a = ctx.accounts;
    let c = Clock::get()?;
    let now = c.unix_timestamp;
    let h = &a.heat;
    let mut r = a.ride.load_mut()?;
    let p = &mut a.position;
    require!(
        r.heat == h.key().to_bytes() && r.session == a.session.key().to_bytes(),
        ArenaError::WrongRun
    );
    require!(
        now >= h.start && !expired(&r, h, now),
        ArenaError::SessionExpired
    );
    require!(
        r.status == 0 && p.status == 0 && r.motion[7] == chunk.offset as i32,
        ArenaError::Nonce
    );
    let end = chunk.offset as usize + chunk.words.len();
    require!(
        !chunk.words.is_empty()
            && chunk.words.len() <= 5
            && end <= 1200
            && end as i64 <= (now - h.start + 1) * 20,
        ArenaError::Limit
    );
    let ring = a.ring.load()?;
    observe(&mut r, &ring, &a.oracle, &c)?;
    if breached(p, &mut r, h, &a.base_oracle, &c)? {
        return Ok(());
    }
    r.expires = now + 10;
    let level = motion::difficulty(p.leverage);
    let seed = motion::ride_seed(h.seed, &r.owner);
    // The ticket is the only discretionary opening order. Later trades
    // must come from the simulated lane, never a client-supplied side.
    if chunk.order == 5 {
        return err!(ArenaError::Hold);
    }
    require!(
        matches!(chunk.order, 0 | 4) || (chunk.offset == 0 && matches!(chunk.order, 1 | 2)),
        ArenaError::Invalid
    );
    let enabled = !a.config.paused && a.config.settings.enabled & (1 << h.market) != 0;
    if matches!(chunk.order, 1 | 2) {
        require!(enabled, ArenaError::Paused);
        p.fill(chunk.order, chunk.stake, r.price, now)?;
        // Reveal the initial side only in the private Position. The public
        // tape already determines every subsequent lane.
        p.previous = chunk.order;
    }
    let mut gate = false;
    for word in chunk.words {
        require!(
            word & 2047 <= 2000
                && (word < 16384 || word & 32768 != 0)
                && (r.motion[7] == 0 || (word & 32768 != 0) == (r.motion[15] != 0)),
            ArenaError::Invalid
        );
        let idx = r.motion[7] as usize;
        r.tape[idx] = word;
        let before = r.motion[13];
        let code = motion::section(&r.pad, before, 0);
        motion::descend(&mut r.motion, h.world as usize, level, seed, word, code);
        if r.motion[8] != 0 {
            return p.resolve(&mut r, 3, now);
        }
        if r.motion[13] != before {
            // Gate 1 at 3 seconds uses the last bar closed before launch.
            let expected = (h.start as u64 / 5 + before as u64 - 1) * 5;
            let bar = ring
                .bars
                .iter()
                .find(|b| b[0] == expected)
                .ok_or(ArenaError::StaleOracle)?;
            require!(
                bar[5] == chunk.gate_slot
                    && bar[5] > r.last_gate
                    && (bar[4] as i64 - bar[1] as i64).signum() == chunk.direction as i64,
                ArenaError::WrongFeed
            );
            r.last_gate = bar[5];
            r.move_sum = r.move_sum.saturating_add(motion::move_ppm(bar[1], bar[4]));
            gate = true;
            let i = before as usize;
            require!(i < 12, ArenaError::Limit);
            let code = motion::terrain(bar[1], bar[4], 0);
            let path = motion::unpack(&r.pad) | ((code as u64) << (1 + 3 * i));
            r.pad.copy_from_slice(&path.to_le_bytes()[..6]);
            let lane = r.motion[12];
            changed(p.ride, "gate", lane as i64);
            let side = motion::gate_side(p.side, lane);
            if side != p.side && (enabled || chunk.order != 4) {
                require!(enabled, ArenaError::Paused);
                if p.stake > 0 {
                    snapshot(p, &r, h.market, &a.base_oracle, &c)?;
                }
                let ticket = p.previous;
                if !p.turn(side, r.price, now)? {
                    // The last leg was already realized. Do not debit it twice.
                    p.closed = now;
                    p.exit = r.price;
                    p.status = 1;
                    r.status = 1;
                    changed(p.ride, "cashOut", p.net);
                    return Ok(());
                }
                p.previous = ticket;
            }
        }
    }
    require!(gate || chunk.gate_slot == 0, ArenaError::WrongFeed);
    if chunk.order == 4 || end == 1200 {
        snapshot(p, &r, h.market, &a.base_oracle, &c)?;
        return p.resolve(&mut r, 1, now);
    }
    changed(p.ride, "input", end as i64);
    Ok(())
}
pub fn points(r: &Ride, p: &Position, start: i64) -> i32 {
    if p.stake == 0 {
        return 0;
    }
    let held = r.motion[7] - (p.opened - start).clamp(0, 65) as i32 * 20;
    motion::run_score(
        motion::ride_points(&r.motion),
        p.status,
        p.entry,
        p.exit,
        p.side,
        motion::sigma(r.move_sum, r.motion[13]),
        held,
        p.leverage,
        p.net,
    )
}

fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &ID).0
}
fn short(key: Pubkey, writable: bool) -> ShortAccountMeta {
    ShortAccountMeta {
        pubkey: key.to_bytes().into(),
        is_writable: writable,
    }
}
fn rank_word(r: &Ride, p: &Position) -> u32 {
    let ride = if p.stake == 0 {
        0
    } else {
        motion::ride_points(&r.motion) / if (2..=4).contains(&p.status) { 2 } else { 1 }
    };
    let faults = ((r.motion[14] >> 13) & 15) + i32::from((2..=4).contains(&p.status));
    // Withholding the next (fatal) word cannot win the earlier-finish tie.
    let finish = if p.status == 4 {
        1301
    } else {
        r.motion[7] as u32
    };
    ride as u32 | (finish << 10) | ((faults as u32) << 21) | ((p.leverage as u32) << 26)
}
// Ascending lexicographic key, including all 32 raw PDA bytes. The heat
// program has no receipt signature at settlement, so store this in the
// reserved season signature field, leaving practice signatures untouched.
fn tie_key(rank: u32, ride: Pubkey) -> [u8; 64] {
    let mut key = [0u8; 64];
    key[..2].copy_from_slice(&(700 - (rank & 1023) as u16).to_be_bytes());
    key[2..4].copy_from_slice(&(((rank >> 10) & 2047) as u16).to_be_bytes());
    key[4] = ((rank >> 21) & 31) as u8;
    key[5..37].copy_from_slice(ride.as_ref());
    key
}
fn winner(h: &Heat, key: Pubkey) -> Pubkey {
    let rows = &h.rows[..h.count as usize];
    let best_score = rows.iter().map(|r| r.score).max().unwrap();
    rows.iter()
        .filter(|r| r.score == best_score)
        .min_by_key(|r| tie_key(r.rank, pda(&[b"ride", key.as_ref(), r.owner.as_ref()])))
        .unwrap()
        .owner
}
fn valid_exit(exit: u64, quote: u64, entry: u64, liquidation: u64) -> bool {
    let diff = exit.abs_diff(quote) as u128;
    diff * 100 <= quote as u128 && (entry == 0 || diff * 10 <= entry.abs_diff(liquidation) as u128)
}
#[commit]
#[derive(Accounts)]
pub struct ReturnHeat<'info> {
    #[account(mut,seeds=[b"keeper"],bump)]
    pub keeper: Account<'info, CrankKeeper>,
    #[account(mut,constraint=heat.state==1)]
    pub heat: Box<Account<'info, Heat>>,
    /// CHECK: canonical delegated fee vault
    #[account(mut,seeds=[b"magic-fee-vault",VALIDATOR.as_ref()],bump,seeds::program=ephemeral_rollups_sdk::consts::DELEGATION_PROGRAM_ID)]
    pub magic_fee_vault: UncheckedAccount<'info>,
}
// The committor rejects a nine-account intent before submission. Return each
// pair exactly once. The base action checks all the returned states together.
pub fn return_pair<'info>(
    ctx: Context<'_, '_, 'info, 'info, ReturnHeat<'info>>,
    index: u8,
) -> Result<()> {
    let a = ctx.accounts;
    let h = &mut a.heat;
    let key = h.key();
    let pair = ctx.remaining_accounts;
    require!(index < h.count && pair.len() == 2, ArenaError::Invalid);
    let start = h.start;
    let row = &mut h.rows[index as usize];
    require!(row.status == 0, ArenaError::Nonce);
    let ride = pda(&[b"ride", key.as_ref(), row.owner.as_ref()]);
    require_keys_eq!(ride, pair[0].key());
    require_keys_eq!(pda(&[b"position", ride.as_ref()]), pair[1].key());
    {
        let loader = AccountLoader::<Ride>::try_from(&pair[0])?;
        let r = loader.load()?;
        let p = Account::<Position>::try_from(&pair[1])?;
        require!(
            r.status > 0 && r.status == p.status && p.ride == ride && r.heat == key.to_bytes(),
            ArenaError::Locked
        );
        row.score = points(&r, &p, start);
        row.net = p.net;
        row.status = p.status;
        row.side = p.side;
        row.opened = u32::try_from(p.opened).map_err(|_| ArenaError::Overflow)?;
        row.rank = rank_word(&r, &p);
        row.exit = p.exit;
    }
    changed(ride, "return", index as i64);
    MagicIntentBundleBuilder::new(
        a.keeper.to_account_info(),
        a.magic_context.to_account_info(),
        a.magic_program.to_account_info(),
    )
    .magic_fee_vault(a.magic_fee_vault.to_account_info())
    .commit_and_undelegate(pair)
    .build_and_invoke_signed(&[&[b"keeper", &[ctx.bumps.keeper]]])?;
    Ok(())
}
pub fn finish<'info>(ctx: Context<'_, '_, 'info, 'info, ReturnHeat<'info>>) -> Result<()> {
    let a = ctx.accounts;
    let h = &mut a.heat;
    let key = h.key();
    require!(ctx.remaining_accounts.is_empty(), ArenaError::Invalid);
    let commit = [h.to_account_info()];
    let mut more = Vec::new();
    for row in &h.rows[..h.count as usize] {
        require!(row.status != 0, ArenaError::Locked);
        let owner = row.owner;
        let ride = pda(&[b"ride", key.as_ref(), owner.as_ref()]);
        more.extend([
            short(ride, false),
            short(pda(&[b"position", ride.as_ref()]), false),
            short(pda(&[b"player", owner.as_ref()]), true),
            short(pda(&[b"vault", owner.as_ref()]), true),
        ]);
    }
    h.state = 2;
    let mut accounts = vec![
        short(key, true),
        short(pda(&[b"config"]), false),
        short(pda(&[b"house"]), true),
        short(pda(&[b"season", &h.day.to_le_bytes()]), true),
        short(cross_account(h.market), false),
        short(pda(&[b"medal", key.as_ref()]), true),
        short(
            pda(&[b"winner", key.as_ref(), winner(h, h.key()).as_ref()]),
            true,
        ),
        short(token::ID, false),
    ];
    accounts.extend(more);
    let keeper = a.keeper.to_account_info();
    let action = CallHandler {
        destination_program: ID,
        accounts,
        args: ActionArgs::new(crate::instruction::SettleHeat {}.data()),
        escrow_authority: keeper.clone(),
        compute_units: 600000,
    };
    h.exit(&ID)?;
    changed(key, "commit", h.count as i64);
    MagicIntentBundleBuilder::new(
        keeper,
        a.magic_context.to_account_info(),
        a.magic_program.to_account_info(),
    )
    .magic_fee_vault(a.magic_fee_vault.to_account_info())
    .commit_and_undelegate(&commit)
    .add_post_undelegate_actions([action])
    .build_and_invoke_signed(&[&[b"keeper", &[ctx.bumps.keeper]]])?;
    Ok(())
}
fn cross_account(market: u8) -> Pubkey {
    if cfg!(feature = "local-er") {
        pda(&[b"fork-pyth", &[market]])
    } else {
        FEEDS[market as usize].0
    }
}
#[derive(Accounts)]
pub struct SettleHeat<'info> {
    #[account(mut,constraint=heat.state==2 @ ArenaError::Nonce)]
    pub heat: Box<Account<'info, Heat>>,
    #[account(seeds=[b"config"],bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut,seeds=[b"house"],bump)]
    pub house: Box<Account<'info, TokenAccount>>,
    #[account(mut,seeds=[b"season",&heat.day.to_le_bytes()],bump)]
    pub season: Box<Account<'info, Season>>,
    /// CHECK: canonical receiver-owned Pyth account, or the local-only fork mirror
    #[account(address=cross_account(heat.market))]
    pub oracle: UncheckedAccount<'info>,
    #[account(mut,seeds=[b"medal",heat.key().as_ref()],bump)]
    pub medal: Box<Account<'info, Mint>>,
    #[account(mut)]
    pub recipient: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}
pub fn settle_all<'info>(ctx: Context<'_, '_, 'info, 'info, SettleHeat<'info>>) -> Result<()> {
    let a = ctx.accounts;
    let h = &mut a.heat;
    require_keys_eq!(
        a.recipient.key(),
        pda(&[b"winner", h.key().as_ref(), winner(h, h.key()).as_ref()])
    );
    // Magic Actions append program, keeper and escrow. Read only the canonical rider groups.
    let groups = ctx
        .remaining_accounts
        .get(..4 * h.count as usize)
        .ok_or(ArenaError::Invalid)?;
    let signer: &[&[&[u8]]] = &[&[b"config", &[ctx.bumps.config]]];
    for (i, items) in groups.chunks_exact(4).enumerate() {
        let row = h.rows[i];
        let owner = row.owner;
        // The caller cannot substitute accounts, or settle while even one PDA is away.
        let ride = pda(&[b"ride", h.key().as_ref(), owner.as_ref()]);
        require_keys_eq!(items[0].key(), ride);
        require_keys_eq!(items[1].key(), pda(&[b"position", ride.as_ref()]));
        let loader = AccountLoader::<Ride>::try_from(&items[0])?;
        let r = loader.load()?;
        let p = Account::<Position>::try_from(&items[1])?;
        require!(
            r.status == row.status
                && p.status == r.status
                && p.net == row.net
                && p.limit == row.cap
                && p.exit == row.exit
                && p.side == row.side
                && p.opened == row.opened as i64
                && row.rank == rank_word(&r, &p)
                && row.score == points(&r, &p, h.start),
            ArenaError::Nonce
        );
        if matches!(row.status, 1 | 2) {
            require!(checked_exit(&p), ArenaError::ExitDeviation);
        }
        require_keys_eq!(items[2].key(), pda(&[b"player", owner.as_ref()]));
        require_keys_eq!(items[3].key(), pda(&[b"vault", owner.as_ref()]));
        let mut player = Account::<Player>::try_from(&items[2])?;
        let vault = Account::<TokenAccount>::try_from(&items[3])?;
        require!(
            player.active == ride && player.margin == row.cap,
            ArenaError::WrongRun
        );
        let payout =
            u64::try_from(row.cap as i128 + row.net as i128).map_err(|_| ArenaError::Overflow)?;
        if payout > 0 {
            transfer(
                &a.token_program,
                &a.house,
                &vault,
                a.config.to_account_info(),
                signer,
                payout,
            )?
        }
        player.margin = 0;
        player.active = Pubkey::default();
        player.total_net = checked(player.total_net.checked_add(row.net))?;
        if row.side != 0 {
            player.open_ts = row.opened as i64;
            player.last_side = row.side;
            if row.status != 4 {
                player.runs += 1;
                player.best_r = player.best_r.max(row.score as i64 * UNIT as i64);
                player.survived += u64::from(row.status == 1);
                let top = &mut a.season.top;
                let key = tie_key(row.rank, ride);
                let place = top.partition_point(|entry| {
                    entry.score > row.score || (entry.score == row.score && entry.signature <= key)
                });
                if place < 50 {
                    if top.len() == 50 {
                        top.pop();
                    }
                    // A settlement cannot read its own signature. Resolve the heat identifier in the event index.
                    top.insert(
                        place,
                        Standing {
                            owner,
                            run: ride.to_bytes()[..16].try_into().unwrap(),
                            score: row.score,
                            signature: key,
                        },
                    );
                }
            }
        }
        player.exit(&ID)?;
        changed(ride, "payout", payout as i64);
    }
    if h.rows[..h.count as usize]
        .iter()
        .any(|r| r.score >= 400 && r.side > 0)
    {
        token::mint_to(
            CpiContext::new_with_signer(
                a.token_program.to_account_info(),
                MintTo {
                    mint: a.medal.to_account_info(),
                    to: a.recipient.to_account_info(),
                    authority: a.config.to_account_info(),
                },
                signer,
            ),
            1,
        )?;
    }
    h.state = 3;
    changed(h.key(), "settled", h.count as i64);
    Ok(())
}

#[cfg(test)]
mod properties {
    use super::*;
    use bytemuck::Zeroable;

    #[test]
    fn gates_reuse_margin_without_erasing_losses() {
        let mut p = Position::deserialize(&mut &[0; Position::INIT_SPACE][..]).unwrap();
        p.settings = Settings::default();
        p.limit = 40 * UNIT;
        p.leverage = 10;
        assert!(p.turn(1, 100 * UNIT, 0).unwrap());
        for i in 1..=12 {
            assert_eq!(motion::gate_side(p.side, 0), p.side);
            let lane = if i % 2 == 1 { -1 } else { 1 };
            let side = motion::gate_side(p.side, lane);
            assert_ne!(p.side, side);
            assert!(p.turn(side, 100 * UNIT, i * 5).unwrap());
            assert_eq!(p.side, side);
            assert_eq!(p.stake, 10 * UNIT);
            assert!(p.used <= p.limit);
            assert_eq!(p.net, -100_000 * i);
        }
        let mut r = Ride::zeroed();
        p.resolve(&mut r, 3, 61).unwrap();
        assert_eq!(p.net, -11_200_000);
    }

    #[test]
    fn silence_cannot_improve_a_crash_even_on_a_tie() {
        let mut h = Heat::deserialize(&mut &[0; Heat::INIT_SPACE][..]).unwrap();
        h.start = 100;
        let mut r = Ride::zeroed();
        r.expires = 400;
        assert!(!expired(&r, &h, 109));
        assert!(expired(&r, &h, 110));
        r.motion[7] = 500;
        r.motion[14] = motion::V12 | motion::V13 | (72 << 4);
        r.expires = 135;
        assert!(!expired(&r, &h, 134));
        assert!(expired(&r, &h, 135));
        r.price = 99_000_000;
        let mut p = Position::deserialize(&mut &[0; Position::INIT_SPACE][..]).unwrap();
        p.leverage = 10;
        p.limit = 40 * UNIT;
        p.fill(1, 10 * UNIT, 100_000_000, 100).unwrap();
        p.net = -500_000; // realised loss on a previous leg
        let mut crash = p.clone();
        let mut impact = r;
        impact.motion[7] += 1;
        impact.motion[8] = 2;
        crash.resolve(&mut impact, 3, 125).unwrap();
        p.resolve(&mut r, 4, 135).unwrap();
        assert_eq!(p.net, -10_500_000);
        assert_eq!(p.net, crash.net);
        assert_eq!(points(&r, &p, h.start), motion::ride_points(&r.motion) / 2);
        assert_eq!(points(&r, &p, h.start), points(&impact, &crash, h.start));
        let key = Pubkey::new_unique();
        assert!(tie_key(rank_word(&r, &p), key) > tie_key(rank_word(&impact, &crash), key));
    }
    #[test]
    fn exit_quote_is_bound_to_close_even_after_two_percent_move() {
        let mut p = Position::deserialize(&mut &[0; Position::INIT_SPACE][..]).unwrap();
        p.settings = Settings::default();
        p.entry = 100_000_000;
        p.liquidation = liq(p.entry, 50, 50, 1);
        p.exit = 100_010_000;
        p.exit_quote = 100_000_000;
        p.closed = 160;
        p.published = 100;
        let at_settlement = 102_000_000;
        assert!(!valid_exit(p.exit, at_settlement, p.entry, p.liquidation));
        assert!(checked_exit(&p));
        p.published = 99;
        assert!(!checked_exit(&p));
        p.published = 166;
        assert!(!checked_exit(&p));
        p.published = 160;
        p.exit_quote = at_settlement;
        assert!(!checked_exit(&p));
    }
    #[test]
    fn one_claim_per_day_and_ranked_requires_an_earlier_claim() {
        let mut p = Player::deserialize(&mut &[0; Player::INIT_SPACE][..]).unwrap();
        p.last_day = -1;
        assert!(!p.ranked(20807));
        p.claim_day(20807).unwrap();
        assert!(!p.ranked(20807));
        assert!(p.claim_day(20807).is_err());
        assert!(p.ranked(20808));
        p.claim_day(20808).unwrap();
        assert!(p.ranked(20808));
        assert!(p.claim_day(20808).is_err());
        assert_eq!(p.first_day(), 20807);
    }
    #[test]
    fn leverage_tolerance_is_inclusive_and_uses_the_actual_side() {
        let entry = 100_000_000;
        for lev in [1, 10, 50] {
            for side in [1, 2] {
                let liquidation = liq(entry, lev, 50, side);
                let max = (entry / 100).min(entry.abs_diff(liquidation) / 10);
                assert!(valid_exit(entry + max, entry, entry, liquidation));
                assert!(valid_exit(entry - max, entry, entry, liquidation));
                assert!(!valid_exit(entry + max + 1, entry, entry, liquidation));
                assert!(!valid_exit(entry - max - 1, entry, entry, liquidation));
            }
        }
    }
    #[test]
    fn four_way_tie_survives_join_order_and_breaks_every_level() {
        let mut h = Heat::deserialize(&mut &[0; Heat::INIT_SPACE][..]).unwrap();
        let key = Pubkey::new_unique();
        h.count = 4;
        for row in &mut h.rows[..4] {
            row.owner = Pubkey::new_unique();
            row.score = 600;
            row.rank = 500 | (1200 << 10) | (2 << 21);
        }
        let first = h.rows[..4]
            .iter()
            .min_by_key(|r| pda(&[b"ride", key.as_ref(), r.owner.as_ref()]))
            .unwrap()
            .owner;
        for _ in 0..4 {
            h.rows[..4].rotate_left(1);
            assert_eq!(winner(&h, key), first);
        }
        h.rows[1].rank -= 1 << 21;
        assert_eq!(winner(&h, key), h.rows[1].owner);
        h.rows[2].rank -= 1 << 10;
        assert_eq!(winner(&h, key), h.rows[2].owner);
        h.rows[3].rank += 1;
        assert_eq!(winner(&h, key), h.rows[3].owner);
        h.rows[0].score += 1;
        assert_eq!(winner(&h, key), h.rows[0].owner);
    }
    #[test]
    fn pnl_liquidation_score_and_session_limits() {
        let mut bits = 0x171998fe1234_u64;
        let mut sample = || {
            bits ^= bits << 13;
            bits ^= bits >> 7;
            bits ^= bits << 17;
            bits
        };
        for n in 0..12000 {
            let entry = 1_000_000 + sample() % 100_000_000_000;
            let lev = [1, 50, 10, (sample() % 50 + 1) as u8][n % 4];
            let side = 1 + (sample() % 2) as u8;
            let margin = if n % 7 == 0 {
                MAX_MARGIN
            } else {
                UNIT + sample() % (MAX_MARGIN - UNIT)
            };
            let mut p = Position::deserialize(&mut &[0u8; Position::INIT_SPACE][..]).unwrap();
            p.settings = Settings::default();
            p.settings.maintenance_bps = (sample() % 200) as u16;
            p.leverage = lev;
            p.limit = margin;
            p.fill(side, margin, entry, 100).unwrap();
            assert!(p.fill(side, UNIT, entry, 101).is_err());
            let l = p.liquidation;
            assert!(p.crossed(l));
            assert!(!p.crossed(if side == 1 { l + 1 } else { l - 1 }));
            let q = [entry, 1, entry * 100, 1 + sample() % (entry * 2)][(n / 4) % 4];
            let mut r = Ride::zeroed();
            r.price = q;
            r.motion[7] = (sample() % 1301) as i32;
            r.motion[14] = (sample() % 13) as i32;
            let status = if p.crossed(q) { 2 } else { 1 };
            p.resolve(&mut r, status, 160).unwrap();
            assert!(p.resolve(&mut r, status, 161).is_err());
            let value = margin as i128 * lev as i128;
            let change = (q as i128 - entry as i128) * if side == 1 { 1 } else { -1 };
            let fees = value / 2000 + value * q as i128 / (entry as i128 * 2000);
            let expected = if status == 2 {
                -(margin as i128)
            } else {
                (value * change / entry as i128 - fees).max(-(margin as i128))
            };
            assert_eq!(p.net as i128, expected);
            let paid = margin as i128 + expected;
            assert!(paid >= 0);
            assert_eq!(paid - margin as i128, expected);
            assert!((0..=1000).contains(&points(&r, &p, 100)));
        }
    }
}
