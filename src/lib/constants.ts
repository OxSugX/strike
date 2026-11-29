// STRIKE — shared constants (DEVNET ONLY).
// pm-AMM program ID is the same on devnet and mainnet — the network is chosen
// by the RPC endpoint + collateral mint below. This app is DEVNET ONLY for the
// hackathon; mainnet is never used here.

import { PublicKey } from "@solana/web3.js";

/** pm-AMM Anchor program (same ID on devnet + mainnet). */
export const PM_AMM_PROGRAM_ID = new PublicKey(
  "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
);

/** Mock USDC on devnet (mUSDC, 6 decimals). NEVER use real USDC here. */
export const MUSDC_MINT = new PublicKey(
  "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ",
);

/** Devnet RPC (public). OrbitFlare free Developer plan is claimed on 1 Dec. */
export const DEVNET_RPC = "https://api.devnet.solana.com";

/** pm-AMM devnet faucet (1,000 mUSDC + SOL drip, 1 claim/wallet/hour). */
export const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";

/** pm-AMM reference app (devnet) — for cross-checking markets. */
export const REFERENCE_APP = "https://pm-amm-devnet.vercel.app";

/** Pyth Hermes REST (price feeds). */
export const HERMES_URL = "https://hermes.pyth.network";

/**
 * Pyth price feed IDs — verified live against hermes.pyth.network
 * on 29 Nov 2026 (Crypto.SOL/USD, Crypto.BTC/USD).
 */
export const PYTH_FEEDS = {
  SOL: {
    id: "0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
    symbol: "SOL/USD",
  },
  BTC: {
    id: "0xe62df6c8b4a85fe1a67db44dc12de5db330f7a66b72dc658afedf0f4a415b43",
    symbol: "BTC/USD",
  },
} as const;

/** Max seed liquidity per market (devnet mock USDC). Keeper never exceeds this. */
export const MAX_MARKET_SEED_USDC = 250;

/** Default market duration (6h) and strike steps. */
export const DEFAULT_DURATION_SECS = 6 * 60 * 60;
export const STRIKE_STEPS_PCT = [1, 2, 5];
