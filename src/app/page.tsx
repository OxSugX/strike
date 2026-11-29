"use client";

// STRIKE — Day 2: live market list (read path) + quick buy YES/NO on devnet.
// Full trade UI lives on /market/[pda] (chart, buy/sell forms, claim).
// Portfolio: /portfolio. Stats: /stats.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { clientFromWallet, solscanTxUrl } from "@/lib/pmamm";
import { countdown, fetchMarkets, toMicro, type MarketView } from "@/lib/markets";
import { fetchStrikePrices, type PythPrice } from "@/lib/pyth";

const BUY_USDC = 5; // mUSDC per tap (devnet mock money)

export default function Home() {
  const wallet = useWallet();
  const [prices, setPrices] = useState<Record<"SOL" | "BTC", PythPrice> | null>(null);
  const [markets, setMarkets] = useState<MarketView[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastTx, setLastTx] = useState<string | null>(null);

  const refreshPrices = useCallback(async () => {
    try {
      setPrices(await fetchStrikePrices());
    } catch (e) {
      console.error("Pyth fetch failed", e);
    }
  }, []);

  const refreshMarkets = useCallback(async () => {
    try {
      const { live, total: t } = await fetchMarkets();
      setMarkets(live.slice(0, 20));
      setTotal(t);
    } catch (e) {
      console.error("fetchAllMarkets failed", e);
      setNotice("Could not load markets from devnet (public RPC is rate-limited — retry).");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshPrices();
    refreshMarkets();
    const t = setInterval(() => {
      refreshPrices();
      refreshMarkets();
    }, 15000);
    return () => clearInterval(t);
  }, [refreshPrices, refreshMarkets]);

  const buy = useCallback(
    async (market: MarketView, side: "yes" | "no") => {
      if (!wallet.publicKey) {
        setNotice("Connect a devnet wallet first (Phantom / Solflare, devnet mode).");
        return;
      }
      const client = clientFromWallet(wallet);
      if (!client) return;
      const key = `${market.pda}-${side}`;
      setBusy(key);
      setNotice(null);
      setLastTx(null);
      try {
        const price = side === "yes" ? market.yesPrice : market.noPrice;
        const amountInMicro = toMicro(BUY_USDC);
        // Naive output at the displayed price, minus the 2% fee, then take
        // 50% of it as minOutput (generous Day-1 slippage guard; the detail
        // page quotes exact slippage). Never 0.
        const naiveOut = (amountInMicro * 0.98) / price;
        const minOut = Math.floor(naiveOut * 0.5);
        const direction = side === "yes" ? "usdcToYes" : "usdcToNo";
        const sig = await client.send.swap(
          new PublicKey(market.pda),
          direction,
          amountInMicro,
          minOut,
        );
        setLastTx(sig);
        setNotice(`Bought ${side.toUpperCase()} — ${BUY_USDC} mUSDC in "${market.name}".`);
        await refreshMarkets();
      } catch (e) {
        console.error("swap failed", e);
        setNotice(`Swap failed: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setBusy(null);
      }
    },
    [wallet, refreshMarkets],
  );

  return (
    <div>
      {/* Pyth price strip */}
      <section className="mb-6 grid grid-cols-2 gap-3">
        {(["SOL", "BTC"] as const).map((asset) => (
          <div
            key={asset}
            className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="text-xs uppercase tracking-wide text-zinc-500">
              {asset}/USD · Pyth
            </div>
            <div className="text-2xl font-semibold tabular-nums">
              {prices
                ? `$${prices[asset].price.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
                : "…"}
            </div>
            <div className="text-xs text-zinc-500">
              {prices ? `±$${prices[asset].conf.toFixed(2)} conf` : "loading…"}
            </div>
          </div>
        ))}
      </section>

      {notice && (
        <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          {notice}
          {lastTx && (
            <span>
              {" "}
              <a
                className="underline"
                href={solscanTxUrl(lastTx)}
                target="_blank"
                rel="noopener noreferrer"
              >
                View on Solscan (devnet)
              </a>
            </span>
          )}
        </div>
      )}

      <section>
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-lg font-semibold">
            Live markets {total > 0 && <span className="text-sm font-normal text-zinc-500">({markets.length} of {total} on devnet)</span>}
          </h2>
          <button
            className="text-sm text-zinc-500 underline"
            onClick={() => {
              setLoading(true);
              refreshMarkets();
            }}
          >
            Refresh
          </button>
        </div>

        {loading && markets.length === 0 && (
          <p className="text-sm text-zinc-500">Loading markets from devnet…</p>
        )}
        {!loading && markets.length === 0 && (
          <div className="rounded-xl border border-dashed border-zinc-300 p-6 text-sm text-zinc-500 dark:border-zinc-700">
            No live markets right now. The keeper creates SOL/BTC markets every
            6 hours (strikes ±1% / ±2% / ±5%, 6h and 24h expiries). Check back soon
            — or run the keeper manually (see README).
          </div>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          {markets.map((m) => (
            <article
              key={m.pda}
              className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
            >
              <div className="flex items-start justify-between gap-2">
                <Link href={`/market/${m.pda}`} className="font-semibold leading-snug hover:underline">
                  {m.name}
                </Link>
                {m.isStrike && (
                  <span className="shrink-0 rounded-full bg-zinc-900 px-2 py-0.5 text-[11px] font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900">
                    STRIKE
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-zinc-500">{countdown(m.endTs)}</p>
              <div className="mt-3 grid grid-cols-2 gap-2 text-center">
                <div className="rounded-lg bg-emerald-50 p-2 dark:bg-emerald-950">
                  <div className="text-xs text-emerald-700 dark:text-emerald-300">YES</div>
                  <div className="text-lg font-bold text-emerald-700 dark:text-emerald-300">
                    {(m.yesPrice * 100).toFixed(0)}¢
                  </div>
                </div>
                <div className="rounded-lg bg-rose-50 p-2 dark:bg-rose-950">
                  <div className="text-xs text-rose-700 dark:text-rose-300">NO</div>
                  <div className="text-lg font-bold text-rose-700 dark:text-rose-300">
                    {(m.noPrice * 100).toFixed(0)}¢
                  </div>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  disabled={busy !== null || !wallet.publicKey}
                  onClick={() => buy(m, "yes")}
                  className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40"
                >
                  {busy === `${m.pda}-yes` ? "Buying…" : `Buy YES · ${BUY_USDC} mUSDC`}
                </button>
                <button
                  disabled={busy !== null || !wallet.publicKey}
                  onClick={() => buy(m, "no")}
                  className="rounded-lg bg-rose-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40"
                >
                  {busy === `${m.pda}-no` ? "Buying…" : `Buy NO · ${BUY_USDC} mUSDC`}
                </button>
              </div>
              {!wallet.publicKey && (
                <p className="mt-2 text-center text-xs text-zinc-500">
                  Connect a devnet wallet to trade.
                </p>
              )}
              <p className="mt-2 truncate font-mono text-[11px] text-zinc-400">
                <Link href={`/market/${m.pda}`} className="hover:underline">{m.pda}</Link>
              </p>
            </article>
          ))}
        </div>
      </section>

      <footer className="mt-10 border-t border-zinc-200 pt-4 text-xs text-zinc-500 dark:border-zinc-800">
        <p>
          Devnet only — mock USDC, no real value. Markets resolve from Pyth
          (SOL/USD, BTC/USD). 2% swap fee split 50% creator / 50% protocol.
          pm-AMM is unaudited with centralised resolution and a single-key
          upgrade authority — see README for the full risk disclosure.
        </p>
      </footer>
    </div>
  );
}
