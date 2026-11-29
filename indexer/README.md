# STRIKE indexer (Day 3)

Read-only indexer for STRIKE's on-chain traction. It polls the pm-AMM
program on devnet and derives the numbers the public `/stats` page shows:
users, trades, volume, fees, leaderboard, per-market stats.

## Scope — what it counts (and what it does not)

- **STRIKE markets only.** A market is STRIKE's when its on-chain
  authority is the STRIKE builder wallet, or its name matches the keeper
  naming pattern (`Will SOL close above $X by … UTC?`). The devnet pm-AMM
  program is shared by many builders — other markets are not STRIKE's
  and are never counted as STRIKE traction.
- **Global counts** (total / live / resolved markets across the whole
  program) come from `fetchAllMarkets` and are reported alongside, for
  reconciliation against the Day 2 baseline (1,815 total / 108 live /
  1,465 resolved). They are not STRIKE numbers.
- **Volume** = the USDC leg of each swap, in micro units (6dp).
  YES↔NO swaps have no USDC leg (free) — they count as a trade with
  $0 volume. **Fees** = 2% of the USDC leg (pm-AMM `SWAP_FEE_BPS`).
  Claims and liquidity deposits are separate event types, never trades
  or volume.
- **Never invented.** An empty index honestly reports 0. If the
  backfill finds no STRIKE market and no trade, the stats page shows 0
  with the reason — not an estimate.

## Run it

```bash
node indexer/poll.cjs            # incremental: only new signatures
node indexer/poll.cjs --backfill # full history for every STRIKE market
```

No cron or systemd service is installed — run it by hand, or from the
keeper host once the Day 4 hosting decision is made. On a persistent
RPC failure it exits non-zero with state intact; the next run resumes
from the last indexed signature.

## Configuration

| Env | Default | Notes |
| --- | --- | --- |
| `SOLANA_RPC_URL` | `https://api.devnet.solana.com` | One-line swap to the OrbitFlare free RPC on 1 Dec. |
| `STRIKE_BUILDER_WALLET` | keeper wallet pubkey | Public address only; never a secret. |

The public devnet RPC 429s on heavy methods (seen on Day 2). Every
call retries with exponential backoff (1s → 16s, 5 attempts); signature
fetches are sequential with a 150 ms gap; backfill caps at 2,000
signatures per market.

## Files

| File | Purpose |
| --- | --- |
| `indexer/discriminators.cjs` | pm-AMM instruction discriminators (from the SDK IDL). |
| `indexer/rpc.cjs` | RPC endpoint + retry/backoff. |
| `indexer/markets.cjs` | STRIKE market identification (authority / name). |
| `indexer/parse.cjs` | Parsed-transaction → trade/claim/liquidity/market events. |
| `indexer/poll.cjs` | Backfill + incremental poll entrypoint. |
| `indexer/store.cjs` | JSON store + summary derivation (the swappable interface). |
| `indexer/data/state.json` | Cursors + run metadata (gitignored). |
| `indexer/data/markets.json` | STRIKE market snapshots (committed). |
| `indexer/data/trades.jsonl` | Append-only events (gitignored). |
| `indexer/data/summary.json` | Aggregates served by `/api/stats` (committed). |

## Store — swappable to Postgres later

The poller only uses `store.cjs` (`loadState/saveState`,
`loadMarkets/saveMarkets`, `appendEvents/loadAllEvents`,
`computeSummary`, `loadSummary/saveSummary`). A Postgres
implementation keeps those signatures and replaces this module — no
other file changes. No cloud account (Supabase/Neon) is created here;
that needs Mas's approval.

## Hard limits

- **Read-only.** No on-chain writes, no signing, no market creation,
  no swaps/claims, no faucet runs, no keypair access (only the builder
  wallet's public address is used, as a string).
- Failed transactions (`meta.err != null`) are skipped, never counted.
- A transaction that cannot be fetched (pruned) is logged and skipped,
  not retried forever.
