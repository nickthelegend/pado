# Pado · Ride the market

[Play in your browser](https://pado-ride-blitz.vercel.app/) · [Watch the three-minute pitch and demo](https://pado-ride-blitz.vercel.app/demo/) · [Verify the settlement](https://explorer.solana.com/tx/5ZNPFtDoyVHBwm5d5xcGcPo6ySnkwA4wXp1yYUXNGS9XfQUJy1RE6JS5mHgw5r9c5qjdCRsvyLuAbfswxiY1pNGx?cluster=devnet)

The chart is your downhill course. Carve left to short, right to buy, or take the middle lane to hold. A crash forces an exit. Choose a snowboard, mountain bike or enduro motorcycle. Play as a guest or connect a Solana wallet. Both modes use recorded SOL prices and simulated positions. Guests can ride immediately.

### Wallet mode

Choose **Connect wallet** with your wallet set to Solana devnet. Your address separates ride records on this device. Each of the following actions requires explicit wallet approval and test SOL for fees. First-time account setup also needs devnet rent. [Get test SOL](https://faucet.solana.com/).

- **Register & claim** on the world screen creates your Pado Arena player and vault if needed and claims 1,000 test pUSD once per UTC day. These tokens stay separate from the simulated ride balance.
- **Publish ride** on the ride report writes a public signed Solana memo with your score, course, time, simulated fill count and PnL. This is a self-reported result, separate from ranked MagicBlock heat settlement. Use the Explorer link to check confirmation.

The web demo does not place mainnet orders.

![Pado gameplay](public/demo/ride.jpg)

**Controls** — Arrow keys steer, tuck and brake. Space jumps, T performs a trick, X cashes out and Escape pauses.

## Solana Blitz v11 · Play the Market

A wallet popup at every gate would stop the race. Riders authorize a session key and send their inputs to a MagicBlock Ephemeral Rollup. VRF seeds the course, a crank writes five-second candles and the TEE keeps positions private during the race. The Arena program checks rider motion and gate choices. After commit and undelegation a Magic Action settles the heat on Solana devnet.

The recorded heat used eight QA bots. Across 83 gate transactions, the median from send to confirmation was 99.6 ms. Including input batching, the median was 188.5 ms. [Heat measurements and signatures](docs/heat.json)

[Heat delegation](https://explorer.solana.com/tx/2muA4SUcDGq3FAcycdSm6cQEqyjMfndGuEwMpLvKQXnukcRc68WzmoE7uT4bQSJtbZUDY9HpuURZSYoTrnEUn8LX?cluster=devnet) · [VRF callback](https://explorer.solana.com/tx/yMnmHNEdwpy7pcyj1QcrnHAvhcF8aMMf2FH9J62ZwEGBwW5A1fY8FRcMRiCgVHt13CHtGFW3mShf67rzrJ7veSW?cluster=devnet) · [Magic Action payout](https://explorer.solana.com/tx/5ZNPFtDoyVHBwm5d5xcGcPo6ySnkwA4wXp1yYUXNGS9XfQUJy1RE6JS5mHgw5r9c5qjdCRsvyLuAbfswxiY1pNGx?cluster=devnet)

## Watch the run

- **00:05** — Steering, positions and a forced exit on a crash
- **00:23** — Phoenix fills and the chart showing the entry price
- **00:55** — An ETH reversal on the forest trail
- **01:44** — The eight-rider devnet replay
- **02:30** — Finish and settlement

The solo footage replays signed Phoenix orders executed on a Surfpool fork with read-only mainnet market data and test balances. Across 14 verification rides we measured 59 fills. No orders were sent to mainnet. The multiplayer sequence replays archived inputs from the devnet heat.

## Run locally

Use Node 22.18+ or newer with native TypeScript support. From the project root run the following commands for the static practice demo.

```sh
npm ci
npm run build:demo
npm test
npm run preview
```

The source also includes the full client in [src](src), the [arena program](programs/pado_arena/src), [chain bindings](chain), [referee](server) and [Phoenix fork tooling](tools/perps). The public deployment serves only the static practice build. Local validators, keys and RPC credentials are excluded.

[Game audio credits](docs/AUDIO.md) · [Cannon licence](docs/CANNON-ES-LICENSE.txt)
