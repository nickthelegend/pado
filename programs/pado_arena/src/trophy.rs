use super::*;
use anchor_lang::system_program::{create_account, CreateAccount};
use anchor_spl::{associated_token as ata, token_2022 as t, token_2022_extensions as ext};
use t::spl_token_2022::{
    extension::ExtensionType, instruction::AuthorityType, state::Mint as Mint22,
};

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct Award {
    pub nonce: u64,
    pub expires: i64,
    pub category: u8,
    pub event: u64,
    pub name: String,
    pub uri: String,
}
#[derive(Accounts)]
#[instruction(award: Award)]
pub struct Claim<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds=[b"player",owner.key().as_ref()],bump,has_one=owner)]
    pub player: Account<'info, Player>,
    #[account(seeds=[b"config"],bump)]
    pub config: Account<'info, Config>,
    /// CHECK: One canonical mint per wallet, achievement type and UTC day/event.
    #[account(mut,seeds=[b"trophy",owner.key().as_ref(), &[award.category], &award.event.to_le_bytes()],bump)]
    pub trophy: UncheckedAccount<'info>,
    /// CHECK: Associated token program derives and initializes the recipient ATA.
    #[account(mut)]
    pub recipient: UncheckedAccount<'info>,
    /// CHECK: Native instructions sysvar.
    #[account(address=instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
    pub token_program: Program<'info, t::Token2022>,
    pub associated_token_program: Program<'info, ata::AssociatedToken>,
    pub system_program: Program<'info, System>,
}
pub fn mint(ctx: Context<Claim>, award: Award) -> Result<()> {
    let a = ctx.accounts;
    require!(
        award.nonce > 0
            && award.nonce <= a.player.runs
            && award.category < 2
            && !award.name.is_empty()
            && award.name.len() <= 48
            && award.uri.len() <= 100,
        ArenaError::Invalid
    );
    // The signed achievement is a practice collectible. Ranked medals are
    // minted exclusively in settle_all, with no referee signature.
    #[cfg(not(feature = "legacy-tests"))]
    {
        let board = ctx.remaining_accounts.first().ok_or(ArenaError::Invalid)?;
        require_keys_eq!(*board.owner, ID);
        let season = Season::try_deserialize(&mut &board.try_borrow_data()?[..])?;
        require!(
            award.event < PRACTICE as u64
                && season.day == award.event as i64 + PRACTICE
                && season.top.iter().any(|v| v.owner == a.owner.key()
                    && v.score >= 400
                    && award.uri
                        == format!(
                            "urn:pado:run:{}",
                            v.run
                                .iter()
                                .map(|b| format!("{:02x}", b))
                                .collect::<String>()
                        )),
            ArenaError::Invalid
        );
    }
    attest(
        &a.instructions,
        &a.config,
        &a.owner.key(),
        award.expires,
        Clock::get()?.unix_timestamp,
    )?;
    let token = a.token_program.to_account_info();
    let mint = a.trophy.to_account_info();
    let authority = a.config.to_account_info();
    let signer: &[&[&[u8]]] = &[&[b"config", &[ctx.bumps.config]]];
    let size = ExtensionType::try_calculate_account_len::<Mint22>(&[
        ExtensionType::NonTransferable,
        ExtensionType::MetadataPointer,
    ])?;
    // TokenMetadata reallocates the mint. Fund its TLV header and Borsh payload upfront.
    let rent = Rent::get()?.minimum_balance(
        size + 4 + 32 + 32 + 4 + award.name.len() + 4 + 4 + 4 + award.uri.len() + 4,
    );
    create_account(
        CpiContext::new_with_signer(
            a.system_program.to_account_info(),
            CreateAccount {
                from: a.owner.to_account_info(),
                to: mint.clone(),
            },
            &[&[
                b"trophy",
                a.owner.key.as_ref(),
                &[award.category],
                &award.event.to_le_bytes(),
                &[ctx.bumps.trophy],
            ]],
        ),
        rent,
        size as u64,
        token.key,
    )?;
    ext::non_transferable_mint_initialize(CpiContext::new(
        token.clone(),
        ext::NonTransferableMintInitialize {
            token_program_id: token.clone(),
            mint: mint.clone(),
        },
    ))?;
    ext::metadata_pointer_initialize(
        CpiContext::new(
            token.clone(),
            ext::MetadataPointerInitialize {
                token_program_id: token.clone(),
                mint: mint.clone(),
            },
        ),
        None,
        Some(mint.key()),
    )?;
    t::initialize_mint2(
        CpiContext::new(token.clone(), t::InitializeMint2 { mint: mint.clone() }),
        0,
        authority.key,
        None,
    )?;
    ext::token_metadata_initialize(
        CpiContext::new_with_signer(
            token.clone(),
            ext::TokenMetadataInitialize {
                program_id: token.clone(),
                metadata: mint.clone(),
                update_authority: authority.clone(),
                mint: mint.clone(),
                mint_authority: authority.clone(),
            },
            signer,
        ),
        award.name,
        "PADO".into(),
        award.uri,
    )?;
    ata::create(CpiContext::new(
        a.associated_token_program.to_account_info(),
        ata::Create {
            payer: a.owner.to_account_info(),
            associated_token: a.recipient.to_account_info(),
            authority: a.owner.to_account_info(),
            mint: mint.clone(),
            system_program: a.system_program.to_account_info(),
            token_program: token.clone(),
        },
    ))?;
    t::mint_to(
        CpiContext::new_with_signer(
            token.clone(),
            t::MintTo {
                mint: mint.clone(),
                to: a.recipient.to_account_info(),
                authority: authority.clone(),
            },
            signer,
        ),
        1,
    )?;
    t::set_authority(
        CpiContext::new_with_signer(
            token,
            t::SetAuthority {
                current_authority: authority,
                account_or_mint: mint,
            },
            signer,
        ),
        AuthorityType::MintTokens,
        None,
    )
}
