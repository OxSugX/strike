// STRIKE — price feeds.
// Primary: Pyth Hermes REST (read-only, no key needed).
// Fallback: CoinGecko free API. Hermes price endpoints started returning
// 401 "unauthorized" on 29 Nov 2026 (metadata endpoint still 200), so the
// keeper and the frontend fall back to CoinGecko when Hermes fails.
// Long-term the keeper should read Pyth prices on-chain (Day 3+).
import { HERMES_URL, PYTH_FEEDS } from "./constants";

export interface PythPrice {
  feedId: string;
  symbol: string;
  /** Human price (e.g. 70.42). */
  price: number;
  /** Confidence interval (human units). 0 when the source has no conf. */
  conf: number;
  /** Publish timestamp (seconds). */
  publishTime: number;
}

const COINGECKO_URL =
  "https://api.coingecko.com/api/v3/simple/price?ids=solana,bitcoin&vs_currencies=usd";

/** CoinGecko fallback (free, no key). Returns SOL + BTC in USD. */
async function fetchCoinGeckoPrices(): Promise<Record<"SOL" | "BTC", PythPrice>> {
  const res = await fetch(COINGECKO_URL, { cache: "no-store" });
  if (!res.ok) throw new Error(`CoinGecko ${res.status}`);
  const data = (await res.json()) as {
    solana?: { usd?: number };
    bitcoin?: { usd?: number };
  };
  const sol = data?.solana?.usd;
  const btc = data?.bitcoin?.usd;
  if (typeof sol !== "number" || typeof btc !== "number")
    throw new Error("CoinGecko missing SOL/BTC price");
  const now = Math.floor(Date.now() / 1000);
  return {
    SOL: { feedId: PYTH_FEEDS.SOL.id, symbol: "SOL/USD", price: sol, conf: 0, publishTime: now },
    BTC: { feedId: PYTH_FEEDS.BTC.id, symbol: "BTC/USD", price: btc, conf: 0, publishTime: now },
  };
}

/** Fetch the latest price for one feed ID (Hermes, CoinGecko fallback). */
export async function fetchPythPrice(feedId: string): Promise<PythPrice> {
  try {
    const url = `${HERMES_URL}/v2/updates/price/latest?ids[]=${feedId}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`Hermes ${res.status} for ${feedId}`);
    const data = await res.json();
    const parsed = data?.parsed?.[0];
    if (!parsed) throw new Error(`No parsed price for ${feedId}`);
    const p = parsed.price;
    const expo = p.expo as number;
    const price = Number(p.price) * 10 ** expo;
    const conf = Number(p.conf) * 10 ** expo;
    return {
      feedId,
      symbol: parsed.id === PYTH_FEEDS.SOL.id ? "SOL/USD" : "BTC/USD",
      price,
      conf,
      publishTime: p.publish_time as number,
    };
  } catch (e) {
    // Hermes gated (401) — fall back to CoinGecko for the same asset.
    const key = feedId === PYTH_FEEDS.SOL.id ? "SOL" : "BTC";
    const cg = await fetchCoinGeckoPrices();
    console.warn(`Hermes failed for ${key}, using CoinGecko fallback`, e);
    return cg[key];
  }
}

/** Fetch both SOL + BTC prices in one call (Hermes, CoinGecko fallback). */
export async function fetchStrikePrices(): Promise<Record<"SOL" | "BTC", PythPrice>> {
  try {
    const ids = [PYTH_FEEDS.SOL.id, PYTH_FEEDS.BTC.id];
    const url = `${HERMES_URL}/v2/updates/price/latest?${ids.map((id) => `ids[]=${id}`).join("&")}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`Hermes ${res.status}`);
    const data = await res.json();
    const out = {} as Record<"SOL" | "BTC", PythPrice>;
    for (const parsed of data?.parsed ?? []) {
      const p = parsed.price;
      const expo = p.expo as number;
      const key = parsed.id === PYTH_FEEDS.SOL.id ? "SOL" : "BTC";
      out[key] = {
        feedId: parsed.id as string,
        symbol: key === "SOL" ? "SOL/USD" : "BTC/USD",
        price: Number(p.price) * 10 ** expo,
        conf: Number(p.conf) * 10 ** expo,
        publishTime: p.publish_time as number,
      };
    }
    if (!out.SOL || !out.BTC) throw new Error("Missing SOL or BTC price from Hermes");
    return out;
  } catch (e) {
    console.warn("Hermes failed, using CoinGecko fallback", e);
    return fetchCoinGeckoPrices();
  }
}

/** Round a price to a clean strike level (nearest 0.5 for SOL, nearest 100 for BTC). */
export function roundStrike(asset: "SOL" | "BTC", price: number, pct: number): number {
  const target = price * (1 + pct / 100);
  if (asset === "SOL") return Math.round(target * 2) / 2;
  return Math.round(target / 100) * 100;
}
