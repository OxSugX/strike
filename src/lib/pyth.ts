// STRIKE — Pyth price feeds via Hermes REST (read-only, no key needed).
import { HERMES_URL, PYTH_FEEDS } from "./constants";

export interface PythPrice {
  feedId: string;
  symbol: string;
  /** Human price (e.g. 70.42). */
  price: number;
  /** Confidence interval (human units). */
  conf: number;
  /** Publish timestamp (seconds). */
  publishTime: number;
}

/** Fetch the latest price for one feed ID from Hermes. */
export async function fetchPythPrice(feedId: string): Promise<PythPrice> {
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
}

/** Fetch both SOL + BTC prices in one call. */
export async function fetchStrikePrices(): Promise<Record<"SOL" | "BTC", PythPrice>> {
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
}

/** Round a price to a clean strike level (nearest 0.5 for SOL, nearest 100 for BTC). */
export function roundStrike(asset: "SOL" | "BTC", price: number, pct: number): number {
  const target = price * (1 + pct / 100);
  if (asset === "SOL") return Math.round(target * 2) / 2;
  return Math.round(target / 100) * 100;
}
