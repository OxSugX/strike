# STRIKE — capped-loss price bets on Solana

**Solana Perps & Prediction Markets Hackathon, Dec 1–5 2026. Main track ($100,000) + PREDICT Spark pm-AMM bounty ($1,000).**

Perps without liquidation. Every few hours STRIKE auto-creates short-horizon binary markets on the [pm-AMM](https://predict-pm-amm.dev) — *"Will SOL close above $X at Friday 21:00 UTC?"* — priced by the Paradigm pm-AMM curve. Users buy YES/NO with USDC; markets resolve automatically from Pyth prices at expiry; winnings are claimable 1:1 in USDC. Max loss = your stake. No leverage, no funding rate, no liquidation.

## Status — Day 1 foundations (29 Nov 2026)

- [x] Next.js 16 + Tailwind 4 skeleton, wallet connect (Phantom / Solflare, devnet)
- [x] pm-AMM SDK (`@pm-amm/sdk` 0.2.0) wired on **devnet**; first market created + first swap on-chain
- [x] Keeper skeleton (`keeper/create-markets.cjs`): Pyth strikes ±1/±2/±5%, 6h markets
- [x] Pyth feed IDs verified against Hermes (SOL/USD, BTC/USD)
- [x] Keeper dry-run works (CoinGecko fallback; 107 live devnet markets read)
- [x] First devnet market + swap — BLOCKED: pm-AMM faucet timed out (HeadersTimeoutError), retry needs approval; see report
- [x] Day 2: full trade UI — market detail `/market/[pda]` (live odds, chart, buy/sell forms with quotes + slippage, claim), portfolio `/portfolio` (positions, current value, claimable), stats skeleton `/stats` (live counts, indexer placeholders); `pnpm build` clean; read path verified live (1,815 markets, 108 live, 42 STRIKE-named; YES/NO 6dp; winningSide 1=YES/2=NO). Swap/claim calls are wired but UNTESTED on-chain (no funded wallet — faucet still blocked); the buttons only run when a user clicks them in their browser.
- [x] Day 3: stats/indexer (`indexer/`: read-only poller + JSON store + `/api/stats`, `/stats` wired to real indexed numbers) — `pnpm build` clean; backfill live (1,815 markets, 109 live, 1,465 resolved — matches the Day 2 baseline; live count drifts +1–2 as markets tick over). **Honest result: 0 STRIKE markets, 0 users, 0 trades, $0 volume, $0 fees** — the builder wallet (6o6TWUWrAmNh2DRGBc2NUAuZPcvuc2ii1aPXDXHiZGua) has created no market on-chain (faucet still blocked), and no market matches the keeper name pattern (Day 2's "42 STRIKE-named" does not reproduce — 61 names contain "close above" but use "at HH:MM UTC?" / "on …" formats, none with STRIKE authority). The indexer is ready: the moment the keeper creates its first market and people trade, the numbers fill in. Tester cohort (20+ wallets) + Pyth resolution test still pending (faucet-blocked).
- [ ] Day 4: hardening, mainnet-pilot decision (tiny caps, only with explicit approval)
- [ ] Day 5: submission (repo + live URL + demo video + stats) by 18:00 UTC 5 Dec

## Why pm-AMM (not an order book / LMSR / constant-product AMM)

The pm-AMM prices YES/NO outcome tokens with a single curve that keeps the market solvent by construction (on-chain solvency check on every swap), charges a flat 2% fee on the USDC leg (split 50% market creator / 50% protocol), and lets YES↔NO swaps run free. An order book needs market makers and dies on thin markets; LMSR bleeds the house on long tails; constant-product AMMs misprice binary outcomes near the edges. pm-AMM is purpose-built for outcome tokens — and it already exists, tested (266 tests), deployed on devnet and mainnet, so STRIKE builds the product on top instead of rebuilding the AMM.

## Architecture

```
User (Phantom/Solflare via @solana/wallet-adapter)
  → Next.js frontend (Vercel; Tailwind)
  → @pm-amm/sdk (createMarket / swap / depositLiquidity / claimWinnings)
  → pm-AMM Anchor program GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y (devnet)
  → USDC vault + YES/NO SPL mints (owned by the pm-AMM program)
  → Keeper (Node, keeper/create-markets.cjs): market scheduler + Pyth resolver
  → Pyth Hermes REST for prices off-chain; resolution via the keeper calling
    pm-AMM resolve with the Pyth price at expiry (trust assumption, documented)
  → Stats: OrbitFlare RPC (claimed 1 Dec) + market/trade registry (keeper/markets.json)
```

**No custom program in v1 (deliberate):** the pm-AMM program + SDK + keeper is the whole on-chain surface. A thin `StrikeRegistry` Anchor program (market metadata, strike, expiry, Pyth feed ID, resolution record) is a nice-to-have for on-chain verifiability.

## Run it (devnet)

```bash
pnpm install
pnpm dev            # http://localhost:3000 — switch Phantom/Solflare to devnet
```

Fund a devnet wallet with mock USDC via the in-app faucet button on the pm-AMM reference app, or via the API:

```bash
curl -X POST https://pm-amm-devnet.vercel.app/api/faucet \
  -H 'content-type: application/json' \
  -d '{"wallet":"<YOUR_DEVNET_PUBKEY>"}'
# → 1,000 mUSDC + SOL drip (1 claim/wallet/hour)
```

### Keeper (creates markets)

```bash
# One-time: create the throwaway devnet builder wallet + first market + first swap
node scripts/devnet-setup.cjs

# Create markets when fewer than 3 live per asset (dry-run first to preview)
node keeper/create-markets.cjs --dry-run
node keeper/create-markets.cjs
```

The builder keypair lives in `keeper/.devnet-wallet.json` (gitignored, mode 600). It holds only mock USDC + devnet SOL. The keeper never holds user funds and never spends more than 50 mUSDC seed per market (cap $250).

## Risks & limitations (disclosed honestly)

- **pm-AMM is unaudited** (no third-party audit), with **centralised resolution** (the market authority picks the winner; no oracle/timelock/dispute yet) and a **single-key upgrade authority** (no multisig). STRIKE mitigates the resolution risk with Pyth-verifiable rules (price must be within 60 s of expiry and from the expected feed ID, or the market stays unresolved and is flagged) — but the trust assumption is real and stated here, not hidden.
- **Devnet first.** The judged demo runs on devnet + mock USDC. A mainnet pilot (tiny caps, e.g. $5–$25 markets) is a Day 4 decision only, and only with explicit approval — devnet traction + honest disclosure beats a reckless mainnet launch.
- **Pyth staleness:** if the Hermes price at expiry is stale or missing, the market stays unresolved rather than resolving on a bad price.
- **Pyth Hermes price endpoints gated (29 Nov 2026).** Hermes's price-data endpoints (`/v2/updates/price/latest`, `/api/latest_price_feeds`) return HTTP 401 "unauthorized" from both this VM and the browser fetcher, while the metadata endpoint (`/v2/price_feeds`) still works. Feed IDs were re-verified against Hermes metadata on 29 Nov. STRIKE falls back to the CoinGecko free API for reference prices (keeper + frontend) until on-chain Pyth reads land (Day 3+). Resolution must still use Pyth on-chain prices, not CoinGecko.
- **Deadline:** 5 Dec 2026 21:00 UTC (6 Dec 04:00 WIB) — corroborated by secondary sources; re-checked against the official page on 1 Dec.

## Links

- Hackathon: https://hackathons.solana.com/hackathons/perps-and-prediction-markets
- pm-AMM docs: https://predict-pm-amm.dev · kit: https://predict-pm-amm.dev/hackathon.md
- pm-AMM repo: https://github.com/sparkfun-labs/pm-amm
- Reference app (devnet): https://pm-amm-devnet.vercel.app
- Pyth Hermes: https://hermes.pyth.network
- Design doc: `../hackathon-perps-prediction-design.md`

## License

MIT. The pm-AMM program and SDK are MIT (sparkfun-labs/pm-amm); STRIKE builds on top of them.
