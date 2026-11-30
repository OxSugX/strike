# STRIKE — capped-loss price bets on Solana

**Perps without liquidation.** STRIKE auto-creates short-horizon binary markets on the [pm-AMM](https://predict-pm-amm.dev) — *"Will BTC close above $60,800 by 20:28 UTC?"* — priced by the Paradigm pm-AMM curve. Buy YES/NO with USDC; markets resolve from Pyth prices at expiry; winnings claim 1:1 in USDC. Max loss = your stake. No leverage, no funding rate, no liquidation.

**Live:** https://strike-psi-six.vercel.app · **Hackathon:** [Perps & Prediction Markets](https://hackathons.solana.com/hackathons/perps-and-prediction-markets) ($101,000: main track $100,000 — 1st $50k / 2nd $30k / 3rd $20k — + $1,000 PREDICT Spark pm-AMM bounty) · **Status:** devnet, live and trading since 29 Nov 2026.

## Live proof — real on-chain numbers, not a mock

Last indexed 30 Nov 2026 11:55 WIB ([`/stats`](https://strike-psi-six.vercel.app/stats) · [`/api/stats`](https://strike-psi-six.vercel.app/api/stats)):

| | STRIKE (devnet) |
|---|---|
| Markets | 1 (0 live, 1 resolved) |
| Users | 1 |
| Trades | 1 |
| Volume | 5.00 USDC |
| Fees | 0.10 USDC (2% swap fee, split 50% creator / 50% protocol) |
| Liquidity | 50 USDC seeded |
| Claims | 2 |
| Claimed | 54.90 USDC |

**First market** — "Will BTC close above $60800 by 2026-11-29 20:28 UTC?", 6h, 50 mUSDC seed, PDA [`DY4F9FybPf6UMeQVAeXFu8Co1TM3vzQViVJGGYdy6SuT`](https://solscan.io/account/DY4F9FybPf6UMeQVAeXFu8Co1TM3vzQViVJGGYdy6SuT?cluster=devnet), market #278182470511502. Create tx [`2LhoQxtJ…`](https://solscan.io/tx/2LhoQxtJLz6fSYi9KPxhGZXawvro89Zg4mJZhyHnqFunBMWqBBA1umHg25QJ8SvRugXDpuDHauvWi2D3zff8cVib?cluster=devnet) (finalized).

**First swap** — 5 mUSDC → 9.511512 YES. Tx [`4RT6Vg92…`](https://solscan.io/tx/4RT6Vg92svGLxZDy5RHdGFybvczdQ9efFnddUHHmC7z8WANX7Y4NhcAhzBmWmFDbETEUKzQKx55xREcwMZeE8eyc?cluster=devnet) (finalized, slot 527617328). Builder wallet: [`6o6TWUWrAmNh2DRGBc2NUAuZPcvuc2ii1aPXDXHiZGua`](https://solscan.io/account/6o6TWUWrAmNh2DRGBc2NUAuZPcvuc2ii1aPXDXHiZGua?cluster=devnet).

**First market resolved + claimed** — "Will BTC close above $60800 by 2026-11-29 20:28 UTC?" expired 03:28 WIB 30 Nov. Price at expiry ≈ **$60,270–$60,275** (1m candle, 3 Pyth-publisher venues: Kraken / Coinbase / Bitstamp — Pyth Hermes price endpoints are gated behind an API key since 26 Aug 2026, see Risks), ~$525 below the $60,800 strike → winner **NO**. Resolve tx [`32r1wuws…`](https://solscan.io/tx/32r1wuwsTxjaKGQrSMkVYeUJkCTZ8nDDxQtDmp4RQdhae6Pr2qAi33KgTuvSnEBGBST5obuXZGFxBm9NjeSHtkrA?cluster=devnet) (finalized, slot 527830047; program log: "Market 278182470511502 resolved: winning_side=No"). Claim in 3 steps: claimWinnings #1 [`3ntNQutK…`](https://solscan.io/tx/3ntNQutKhgi8Upz2cEGwPnp1viLeKcwHACv3B72aAdwqVnw95LkTgMFnSZuybTZ5MAoYfuH3u2NNEhepZHsLHA4b?cluster=devnet) burned the 9.511512 losing YES (0 USDC — the builder held 0 NO); claimLpResiduals [`n4VNB6vV…`](https://solscan.io/tx/n4VNB6vVqA4Dz9bZqrsfJxcitgHr6ofkgy7KNUUXTKwkhf2qEG8XEjUAPmKyffUErto8MXGTaG3ChKwXz111pUB?cluster=devnet) paid YES +45.388487 / NO +54.899999 in tokens; claimWinnings #2 [`3FHWPMJo…`](https://solscan.io/tx/3FHWPMJoxdoHtEc9JLZ6coq6otFsn63XtVA9VwMFYMXMS41PtSXrU4KA2RRnZX8WtAQPrx34u8kKKjiDE8EscUhn?cluster=devnet) converted NO → **+54.899999 mUSDC**. Final builder balances: SOL 4.96458784 / mUSDC 999.949999 / YES 0 / NO 0 (net −0.050001 mUSDC vs the 1,000 mUSDC faucet: the protocol's half of the 0.1 swap fee + 1 unit dust).

Counts are produced by a read-only indexer (`indexer/`) that replays pm-AMM transactions on devnet — 1,869 total markets / 110 live / 1,511 resolved on the shared program at last index; STRIKE numbers count only STRIKE-authority markets.

## How it works end-to-end

1. **Connect wallet** — Phantom / Solflare (Mobile Wallet Adapter on real mobile), devnet.
2. **Pick a market** — home lists live markets with strike, expiry, live odds and a price chart. The keeper auto-creates SOL/BTC markets at strikes ±1% / ±2% / ±5% from the current price, 6h expiry, seeded with up to 50 mUSDC (cap 250 mUSDC per market).
3. **Buy YES or NO** — USDC in, outcome tokens out, quoted with slippage before you sign. Swap fee 2% on the USDC leg. ✅ Proven on-chain (see first swap above).
4. **Sell before expiry** — swap YES/NO back to USDC at the live price. ⚠️ Wired in the UI (`yesToUsdc` / `noToUsdc`). **Post-resolution sell is PROVEN IMPOSSIBLE by program design** (Custom 6000 `marketAlreadyResolved`, tested 30 Nov 2026 — the program rejects swaps on resolved markets, no tx sent, no fee paid) — **sell must happen BEFORE the market resolves**. Pre-expiry sell is wired but not yet tested on-chain.
5. **Resolve at expiry** — the market authority resolves with the Pyth price at expiry (price must be within 60 s of expiry and from the expected feed ID, or the market stays unresolved and is flagged). ✅ **Proven on-chain 30 Nov 2026** — first market resolved NO (tx [`32r1wuws…`](https://solscan.io/tx/32r1wuwsTxjaKGQrSMkVYeUJkCTZ8nDDxQtDmp4RQdhae6Pr2qAi33KgTuvSnEBGBST5obuXZGFxBm9NjeSHtkrA?cluster=devnet)); expiry price verified from 3 Pyth-publisher venues (Kraken / Coinbase / Bitstamp 1m candles) because Pyth Hermes price endpoints now require an API key (see Risks). The automated keeper resolve job is not built yet — resolution runs from `scripts/resolve-market.cjs` (simulate-first, devnet-guarded).
6. **Claim winnings** — 1 winning token = 1 USDC, no fee, one click in `/portfolio`. ✅ **Proven on-chain 30 Nov 2026** — 3-step claim recovered +54.899999 mUSDC (see "First market resolved + claimed" above). Note: `claimWinnings` pays only for winning-side tokens; a market creator also recovers LP residuals via `claimLpResiduals` (paid in YES/NO tokens, then converted to USDC by a second `claimWinnings`).

Honest status: steps 1–3, 5, and 6 are proven on-chain. Step 4 (sell) is proven impossible **after** resolution by program design — sell before resolving; pre-expiry sell is wired but not yet tested. Nothing in this README claims otherwise.

## Why pm-AMM (not an order book / LMSR / constant-product AMM)

The pm-AMM prices YES/NO outcome tokens with a single curve that keeps the market solvent by construction (on-chain solvency check on every swap), charges a flat 2% fee on the USDC leg (split 50% market creator / 50% protocol), and lets YES↔NO swaps run free. An order book needs market makers and dies on thin markets; LMSR bleeds the house on long tails; constant-product AMMs misprice binary outcomes near the edges. pm-AMM is purpose-built for outcome tokens — and it already exists, tested (266 tests), deployed on devnet and mainnet — so STRIKE builds the product on top instead of rebuilding the AMM.

pm-AMM is the **core** of STRIKE, not a side feature: every market, trade, and claim goes through the program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (same ID on devnet and mainnet) via `@pm-amm/sdk` 0.2.0.

## Architecture

```
User (Phantom/Solflare via @solana/wallet-adapter)
  → Next.js 16 + Tailwind 4 frontend (Vercel)
  → @pm-amm/sdk (createMarket / swap / depositLiquidity / claimWinnings)
  → pm-AMM Anchor program GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y (devnet)
  → USDC vault + YES/NO SPL mints (owned by the pm-AMM program)
  → Keeper (Node, keeper/create-markets.cjs): auto-creates markets when <3 live per asset
  → Pyth price feeds (SOL/USD, BTC/USD) for strikes + display; resolution from the
    Pyth price at expiry (see "How it works", step 5)
  → Indexer (Node, indexer/): read-only poller → JSON store → /api/stats → /stats
```

**No custom program in v1 (deliberate):** the pm-AMM program + SDK + keeper is the whole on-chain surface. A thin `StrikeRegistry` Anchor program (market metadata, strike, expiry, Pyth feed ID, resolution record) is a nice-to-have for on-chain verifiability.

| Piece | What it is |
|---|---|
| `src/app/` | Home (live markets), `/market/[pda]` (odds, chart, buy/sell, claim), `/portfolio` (positions, claimable), `/stats` (indexer numbers, leaderboard) |
| `src/lib/` | pm-AMM client, Pyth feeds (Hermes + CoinGecko fallback, display only), markets, portfolio |
| `keeper/` | `create-markets.cjs` — market scheduler (6h, strikes ±1/±2/±5%); `markets.json` — on-chain record of created markets |
| `indexer/` | `poll.cjs` (poller + `--reparse`), `parse.cjs` (34 pm-AMM instruction discriminators), `store.cjs`, `data/` (committed summary) |
| `scripts/` | `devnet-setup.cjs` (builder wallet + first market + first swap), `first-swap.cjs`, `check-resolution.cjs` (read-only resolution check) |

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

The builder keypair lives in `keeper/.devnet-wallet.json` (gitignored, mode 600). It holds only mock USDC + devnet SOL. The keeper never holds user funds and never seeds more than 50 mUSDC per market (cap 250 mUSDC).

### Indexer (stats)

```bash
node indexer/poll.cjs            # poll new signatures, update data/summary.json
node indexer/poll.cjs --reparse  # re-fetch + re-parse every seen signature (after a parser fix)
node indexer/parse.test.cjs      # parser unit tests (8/8)
```

## Status

- [x] **Day 1 (29 Nov, pre-hackathon):** Next.js skeleton, wallet connect, pm-AMM SDK wired on devnet, keeper skeleton, Pyth feed IDs verified against Hermes.
- [x] **Day 2 (29 Nov):** full trade UI — market detail (live odds, chart, buy/sell with quotes + slippage, claim), portfolio, stats skeleton; `pnpm build` clean.
- [x] **Day 3 (29 Nov):** read-only indexer + `/api/stats` + `/stats` wired to real indexed numbers; parser fixed for v0 transactions (commit `6c75ba9`); first market + first swap proven on-chain; deployed on Vercel; mobile-first UI (360px verified, bottom nav, dark/light).
- [ ] **Day 4 (1 Dec):** demo video (claim shot now recordable — see `docs/demo-video-script.md` Shot 7); OrbitFlare free RPC claim; mainnet-pilot decision (tiny caps, only with explicit approval — devnet is the default). Resolution + claim already proven 30 Nov (see "Live proof").
- [ ] **Day 5 (5 Dec):** submission (repo + live URL + demo video + stats) by 18:00 UTC at the latest (3 h buffer before the deadline).

**Traction plan:** the published bounty rubric weights traction highest, so Day 3–4 focus is a tester cohort (20+ wallets trading real devnet markets) — currently 1 user (the builder wallet). Recruiting is the open item.

## Risks & limitations (disclosed honestly)

- **pm-AMM is unaudited** (no third-party audit), with **centralised resolution** (the market authority picks the winner; no oracle/timelock/dispute yet) and a **single-key upgrade authority** (no multisig). STRIKE mitigates the resolution risk with Pyth-verifiable rules (price must be within 60 s of expiry and from the expected feed ID, or the market stays unresolved and is flagged) — but the trust assumption is real and stated here, not hidden.
- **Devnet first.** The judged demo runs on devnet + mock USDC. A mainnet pilot (tiny caps, e.g. $5–$25 markets) is a Day 4 decision only, and only with explicit approval — devnet traction + honest disclosure beats a reckless mainnet launch.
- **Pyth staleness:** if the price at expiry is stale or missing, the market stays unresolved rather than resolving on a bad price.
- **Pyth Hermes price endpoints gated (since 26 Aug 2026).** Hermes's price-data endpoints (`/v2/updates/price/latest`, `/api/latest_price_feeds`) return HTTP 401 "unauthorized" — all Pyth price calls now require `Authorization: Bearer $PYTH_API_KEY`, and no key is available. Feed IDs were re-verified against Hermes metadata on 29 Nov. STRIKE falls back to the CoinGecko free API for **display prices only** (keeper strikes + frontend); the 30 Nov resolution verified the expiry price from 3 Pyth-publisher venues (Kraken / Coinbase / Bitstamp 1m candles) instead of Hermes directly. A free Pyth API key (pyth.network/developers/benchmark-access) would restore direct Hermes verification.
- **Deadline:** 5 Dec 2026 21:00 UTC (6 Dec 04:00 WIB) — corroborated by secondary sources (KuCoin, Pyth forum); the official page does not print a deadline time, so this is re-checked against the official page on 1 Dec and the page wins if it disagrees.
- **Main-track judging criteria, submission format, and eligibility are not published** on the official page (only the PREDICT Spark bounty criteria are). This repo ships the full package — public repo + live demo + demo video + stats — to cover any rubric.

## Links

- Live app: https://strike-psi-six.vercel.app
- Hackathon: https://hackathons.solana.com/hackathons/perps-and-prediction-markets
- pm-AMM docs: https://predict-pm-amm.dev · kit: https://predict-pm-amm.dev/hackathon.md
- pm-AMM repo: https://github.com/sparkfun-labs/pm-amm
- Reference app (devnet): https://pm-amm-devnet.vercel.app
- Pyth Hermes: https://hermes.pyth.network
- Design doc: `../hackathon-perps-prediction-design.md`

## License

MIT. The pm-AMM program and SDK are MIT (sparkfun-labs/pm-amm); STRIKE builds on top of them.
