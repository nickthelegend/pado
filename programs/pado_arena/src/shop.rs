use super::*;
use anchor_spl::{token_2022 as gear, token_interface as interface};
#[account]
#[derive(InitSpace)]
pub struct ShopPolicy {
    pub issuer: Pubkey,
    pub treasury: Pubkey,
    pub usdc: Pubkey,
}
#[derive(Accounts)]
pub struct InitShop<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds=[b"config"],bump,has_one=admin)]
    pub config: Account<'info, Config>,
    #[account(init,payer=admin,space=8+ShopPolicy::INIT_SPACE,seeds=[b"shop"],bump)]
    pub shop: Account<'info, ShopPolicy>,
    #[account(constraint=usdc.decimals==6)]
    pub usdc: Account<'info, Mint>,
    pub system_program: Program<'info, System>,
}
pub fn setup(ctx: Context<InitShop>, issuer: Pubkey, treasury: Pubkey) -> Result<()> {
    let a = ctx.accounts;
    if !cfg!(feature = "local-er") {
        require_keys_eq!(
            a.usdc.key(),
            pubkey!("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU")
        );
        require_keys_eq!(
            issuer,
            pubkey!("5eh8voT9oBaFGF5dpvo45UG1zh7PJtE51t9bxDtKCH9R")
        );
        require_keys_eq!(
            treasury,
            pubkey!("9nXVLakWwxkaeaeZGvVrBsQ7kXCUWMx1XW4zNxsfiQaX")
        );
    }
    a.shop.set_inner(ShopPolicy {
        issuer,
        treasury,
        usdc: a.usdc.key(),
    });
    changed(a.shop.key(), "store", 0);
    Ok(())
}
#[derive(Accounts)]
pub struct Payment<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(seeds=[b"shop"],bump)]
    pub shop: Account<'info, ShopPolicy>,
    #[account(mut,token::authority=buyer,constraint=source.mint==shop.usdc)]
    pub source: Box<Account<'info, TokenAccount>>,
    #[account(mut,constraint=treasury.owner==shop.treasury && treasury.mint==shop.usdc && treasury.key()!=source.key())]
    pub treasury: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}
impl<'info> Payment<'info> {
    fn charge(&self, amount: u64) -> Result<()> {
        transfer(
            &self.token_program,
            &self.source,
            &self.treasury,
            self.buyer.to_account_info(),
            &[],
            amount,
        )
    }
}
#[derive(Accounts)]
pub struct BrandHeat<'info> {
    pub payment: Payment<'info>,
    #[account(mut,constraint=heat.host==payment.buyer.key() && heat.title.is_empty() && heat.state==0 && heat.count==0)]
    pub heat: Box<Account<'info, Heat>>,
}
pub fn brand(ctx: Context<BrandHeat>, title: String, banner: u8) -> Result<()> {
    let a = ctx.accounts;
    require!(
        banner < 3
            && !title.trim().is_empty()
            && title.len() <= 36
            && !title.chars().any(char::is_control),
        ArenaError::Invalid
    );
    a.payment.charge(1_990_000)?;
    a.heat.title = title;
    a.heat.banner = banner;
    changed(a.heat.key(), "hosting", 1_990_000);
    Ok(())
}
#[account]
#[derive(InitSpace)]
pub struct Booking {
    pub owner: Pubkey,
    pub day: i64,
    pub slot: u8,
    pub amount: u64,
}
#[derive(Accounts)]
#[instruction(day:i64,slot:u8)]
pub struct BookSlot<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(init,payer=buyer,space=8+Booking::INIT_SPACE,seeds=[b"booking",day.to_le_bytes().as_ref(),slot.to_le_bytes().as_ref()],bump)]
    pub booking: Account<'info, Booking>,
    pub payment: Payment<'info>,
    pub system_program: Program<'info, System>,
}
pub fn book(ctx: Context<BookSlot>, day: i64, slot: u8) -> Result<()> {
    let a = ctx.accounts;
    let now = Clock::get()?.unix_timestamp / DAY;
    require!(
        slot < 2 && day > now && day <= now + 30 && a.buyer.key() == a.payment.buyer.key(),
        ArenaError::Invalid
    );
    let amount = [25_000_000, 15_000_000][slot as usize];
    a.payment.charge(amount)?;
    a.booking.set_inner(Booking {
        owner: a.buyer.key(),
        day,
        slot,
        amount,
    });
    changed(a.booking.key(), "sponsor", amount as i64);
    Ok(())
}
// Only the deposit and optional redemption transfer the Token-2022 asset.
// Title changes inside custody leave its spendable amount untouched.
#[account]
#[derive(InitSpace)]
pub struct Listing {
    pub owner: Pubkey,
    pub original: Pubkey,
    pub mint: Pubkey,
    pub nonce: u64,
    pub ask: u64,
    pub version: u64,
    pub units: u64,
    #[max_len(32)]
    pub code: String,
}
#[derive(Accounts)]
#[instruction(nonce:u64)]
pub struct ListGear<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,
    #[account(seeds=[b"shop"],bump)]
    pub shop: Account<'info, ShopPolicy>,
    #[account(init,payer=seller,space=8+Listing::INIT_SPACE,seeds=[b"listing",seller.key().as_ref(),&nonce.to_le_bytes()],bump)]
    pub listing: Box<Account<'info, Listing>>,
    #[account(mint::decimals=6,mint::token_program=gear_program)]
    pub mint: Box<InterfaceAccount<'info, interface::Mint>>,
    #[account(mut,token::mint=mint,token::authority=seller,token::token_program=gear_program)]
    pub source: Box<InterfaceAccount<'info, interface::TokenAccount>>,
    #[account(init,payer=seller,seeds=[b"custody",listing.key().as_ref()],bump,token::mint=mint,token::authority=listing,token::token_program=gear_program)]
    pub custody: Box<InterfaceAccount<'info, interface::TokenAccount>>,
    pub gear_program: Program<'info, gear::Token2022>,
    pub system_program: Program<'info, System>,
}
pub fn list(ctx: Context<ListGear>, nonce: u64, code: String, ask: u64) -> Result<()> {
    let a = ctx.accounts;
    require!(
        code.starts_with("s01") && code.len() <= 32 && ask >= 20 && ask <= 1_000_000 * UNIT,
        ArenaError::Invalid
    );
    require_keys_eq!(
        Pubkey::create_with_seed(&a.shop.issuer, &code, &gear::ID)
            .map_err(|_| ArenaError::Invalid)?,
        a.mint.key()
    );
    gear::transfer_checked(
        CpiContext::new(
            a.gear_program.to_account_info(),
            gear::TransferChecked {
                from: a.source.to_account_info(),
                to: a.custody.to_account_info(),
                mint: a.mint.to_account_info(),
                authority: a.seller.to_account_info(),
            },
        ),
        a.source.amount.min(UNIT),
        6,
    )?;
    a.custody.reload()?;
    let units = a.custody.amount;
    require!(units - units.div_ceil(20) > UNIT / 2, ArenaError::Limit);
    a.listing.set_inner(Listing {
        owner: a.seller.key(),
        original: a.seller.key(),
        mint: a.mint.key(),
        nonce,
        ask,
        version: 1,
        units,
        code,
    });
    changed(a.listing.key(), "listed", ask as i64);
    Ok(())
}
#[derive(Accounts)]
pub struct Reprice<'info> {
    pub owner: Signer<'info>,
    #[account(mut,has_one=owner)]
    pub listing: Account<'info, Listing>,
}
#[derive(Accounts)]
pub struct BuyGear<'info> {
    pub payment: Payment<'info>,
    #[account(mut)]
    pub listing: Box<Account<'info, Listing>>,
    #[account(mut,constraint=proceeds.owner==listing.owner && proceeds.mint==payment.shop.usdc)]
    pub proceeds: Box<Account<'info, TokenAccount>>,
}
pub fn buy(ctx: Context<BuyGear>, version: u64, ask: u64) -> Result<()> {
    let a = ctx.accounts;
    let l = &mut a.listing;
    let p = &a.payment;
    require!(
        l.owner != p.buyer.key() && l.version == version && ask >= 20 && ask == l.ask,
        ArenaError::Nonce
    );
    let fee = ask / 20;
    p.charge(fee)?;
    transfer(
        &p.token_program,
        &p.source,
        &a.proceeds,
        p.buyer.to_account_info(),
        &[],
        ask - fee,
    )?;
    l.version += 1;
    l.owner = p.buyer.key();
    l.ask = 0;
    changed(l.key(), "resaleFee", fee as i64);
    Ok(())
}
#[derive(Accounts)]
pub struct RedeemGear<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut,has_one=owner,has_one=mint,seeds=[b"listing",listing.original.as_ref(),&listing.nonce.to_le_bytes()],bump)]
    pub listing: Box<Account<'info, Listing>>,
    pub mint: Box<InterfaceAccount<'info, interface::Mint>>,
    #[account(mut,seeds=[b"custody",listing.key().as_ref()],bump)]
    pub custody: Box<InterfaceAccount<'info, interface::TokenAccount>>,
    #[account(mut,token::mint=mint,token::authority=owner,token::token_program=gear_program)]
    pub destination: Box<InterfaceAccount<'info, interface::TokenAccount>>,
    pub gear_program: Program<'info, gear::Token2022>,
}
pub fn redeem(ctx: Context<RedeemGear>) -> Result<()> {
    let a = ctx.accounts;
    let l = &mut a.listing;
    require!(l.units > 0, ArenaError::Nonce);
    gear::transfer_checked(
        CpiContext::new_with_signer(
            a.gear_program.to_account_info(),
            gear::TransferChecked {
                from: a.custody.to_account_info(),
                to: a.destination.to_account_info(),
                mint: a.mint.to_account_info(),
                authority: l.to_account_info(),
            },
            &[&[
                b"listing",
                l.original.as_ref(),
                &l.nonce.to_le_bytes(),
                &[ctx.bumps.listing],
            ]],
        ),
        l.units,
        6,
    )?;
    l.units = 0;
    l.ask = 0;
    l.version += 1;
    l.owner = Pubkey::default();
    changed(l.key(), "redeem", 0);
    Ok(())
}
