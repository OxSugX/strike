// STRIKE — shared market types + read-path helpers (devnet).
// All reads go through the pm-AMM SDK read-only client; no wallet needed.
import type { MarketAccount } from "@pm-amm/sdk";
import { PublicKey } from "@solana/web3.js";
import { readOnlyClient } from "./pmamm";

/** winningSide on-chain: 0 = unresolved, 1 = YES won, 2 = NO won (IDL docs). */
export type WinningSide = 0 | 1 | 2;

export interface MarketView {
  pda: string;
  name: string;
  endTs: number;
  startTs: number;
  resolved: boolean;
  winningSide: WinningSide;
  yesPrice: number; // 0..1
  noPrice: number; // 0..1
  yesMint: string;
  noMint: string;
  authority: string;
  /** STRIKE-created market? (name matches the keeper pattern.) */
  isStrike: boolean;
  /** Parsed from a STRIKE name, else null. */
  asset: "SOL" | "BTC" | null;
  strike: number | null;
}

export function decodeName(bytes: number[]): string {
  const end = bytes.indexOf(0);
  const slice = end === -1 ? bytes : bytes.slice(0, end);
  return new TextDecoder().decode(new Uint8Array(slice));
}

/**
 * YES price from reserves. Reserves are u128 internal units — use BigInt so
 * the ratio survives the magnitude. In the pm-AMM curve the marginal YES
 * price tracks reserveNo / (reserveYes + reserveNo).
 */
export function priceFromReserves(account: MarketAccount): { yes: number; no: number } {
  const yes = BigInt(account.reserveYes.toString());
  const no = BigInt(account.reserveNo.toString());
  const total = yes + no;
  if (total <= BigInt(0)) {
    const seed = account.initialPriceBps > 0 ? account.initialPriceBps / 10000 : 0.5;
    return { yes: seed, no: 1 - seed };
  }
  // Basis points with integer math, then to 0..1.
  const yesBps = Number((no * BigInt(10000)) / total) / 10000;
  const yesPrice = Math.min(0.99, Math.max(0.01, yesBps));
  return { yes: yesPrice, no: 1 - yesPrice };
}

/** Keeper names STRIKE markets "Will SOL close above $72.5 by Dec 4 21:00 UTC?" */
export function parseStrikeName(
  name: string,
): { asset: "SOL" | "BTC"; strike: number } | null {
  const m = /^Will (SOL|BTC) close above \$([\d.]+) by (.+) UTC\?$/.exec(name);
  if (!m) return null;
  return { asset: m[1] as "SOL" | "BTC", strike: Number(m[2]) };
}

export function toMarketView(pda: PublicKey, account: MarketAccount): MarketView {
  const { yes, no } = priceFromReserves(account);
  const name = decodeName(account.name);
  const parsed = parseStrikeName(name);
  return {
    pda: pda.toBase58(),
    name,
    endTs: Number(account.endTs.toString()),
    startTs: Number(account.startTs.toString()),
    resolved: account.resolved,
    winningSide: (account.winningSide ?? 0) as WinningSide,
    yesPrice: yes,
    noPrice: no,
    yesMint: account.yesMint.toBase58(),
    noMint: account.noMint.toBase58(),
    authority: account.authority.toBase58(),
    isStrike: parsed !== null,
    asset: parsed?.asset ?? null,
    strike: parsed?.strike ?? null,
  };
}

export interface MarketLists {
  live: MarketView[];
  resolved: MarketView[];
  total: number;
}

/** Fetch every market on devnet and split live / resolved. Read-only. */
export async function fetchMarkets(): Promise<MarketLists> {
  const client = readOnlyClient();
  const all = await client.fetchAllMarkets(443);
  const now = Math.floor(Date.now() / 1000);
  const views = all.map((m) => toMarketView(m.publicKey, m.account));
  const live = views
    .filter((m) => !m.resolved && m.endTs > now)
    .sort((a, b) => a.endTs - b.endTs);
  const resolved = views
    .filter((m) => m.resolved)
    .sort((a, b) => b.endTs - a.endTs);
  return { live, resolved, total: views.length };
}

/** Fetch one market by PDA. Read-only. Returns null when it does not exist. */
export async function fetchMarket(pda: string): Promise<MarketView | null> {
  const client = readOnlyClient();
  const account = await client.fetchMarket(new PublicKey(pda));
  if (!account) return null;
  return toMarketView(new PublicKey(pda), account);
}

/** Countdown label for an end timestamp. */
export function countdown(endTs: number, nowSec?: number): string {
  const s = Math.max(0, endTs - (nowSec ?? Math.floor(Date.now() / 1000)));
  if (s === 0) return "expired";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h left`;
  return `${h}h ${m}m left`;
}

/** pm-AMM swap fee: 2% on the USDC leg (SWAP_FEE_BPS = 200). */
export const SWAP_FEE_BPS = 200;

/**
 * Quote a BUY (USDC → YES/NO tokens) at the displayed marginal price.
 * Naive (no curve impact) — the on-chain quote moves with size; minOutput is
 * the slippage guard the user signs. Amounts in micro units (6dp).
 */
export function quoteBuy(
  usdcMicro: number,
  price: number,
  slippagePct: number,
): { tokensMicro: number; feeMicro: number; minOutMicro: number } {
  const feeMicro = Math.floor((usdcMicro * SWAP_FEE_BPS) / 10000);
  const afterFee = usdcMicro - feeMicro;
  const tokensMicro = Math.floor(afterFee / price);
  const minOutMicro = Math.max(1, Math.floor(tokensMicro * (1 - slippagePct / 100)));
  return { tokensMicro, feeMicro, minOutMicro };
}

/** Quote a SELL (YES/NO tokens → USDC) at the displayed marginal price. */
export function quoteSell(
  tokenMicro: number,
  price: number,
  slippagePct: number,
): { usdcMicro: number; feeMicro: number; minOutMicro: number } {
  const grossMicro = Math.floor(tokenMicro * price);
  const feeMicro = Math.floor((grossMicro * SWAP_FEE_BPS) / 10000);
  const usdcMicro = grossMicro - feeMicro;
  const minOutMicro = Math.max(1, Math.floor(usdcMicro * (1 - slippagePct / 100)));
  return { usdcMicro, feeMicro, minOutMicro };
}

/** Human units (6dp) → micro units. */
export function toMicro(human: number): number {
  return Math.floor(human * 1_000_000);
}

/** Micro units (6dp) → human units. */
export function fromMicro(micro: number): number {
  return micro / 1_000_000;
}
