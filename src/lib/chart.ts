// STRIKE — reference price history for charts (CoinGecko free API).
// This is DISPLAY ONLY. Resolution uses Pyth on-chain prices, never CoinGecko.
// CoinGecko free tier is rate-limited; callers should cache per asset+range.
export interface ChartPoint {
  /** Unix seconds. */
  time: number;
  value: number;
}

const COINGECKO_IDS = { SOL: "solana", BTC: "bitcoin" } as const;

/** Daily closes from CoinGecko market_chart (free, no key). */
export async function fetchChartPoints(
  asset: "SOL" | "BTC",
  days: 1 | 7,
): Promise<ChartPoint[]> {
  const id = COINGECKO_IDS[asset];
  const url = `https://api.coingecko.com/api/v3/coins/${id}/market_chart?vs_currency=usd&days=${days}`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`CoinGecko market_chart ${res.status}`);
  const data = (await res.json()) as { prices?: [number, number][] };
  const prices = data?.prices ?? [];
  if (prices.length === 0) throw new Error("CoinGecko returned no prices");
  // Downsample to at most ~240 points for the chart.
  const step = Math.max(1, Math.floor(prices.length / 240));
  const out: ChartPoint[] = [];
  for (let i = 0; i < prices.length; i += step) {
    const [ms, value] = prices[i];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    out.push({ time: Math.floor(ms / 1000), value });
  }
  return out;
}
