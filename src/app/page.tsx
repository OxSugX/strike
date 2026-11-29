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
            className="rounded-2xl border border-line bg-surface p-4 shadow-sm"
          >
            <div className="text-xs font-semibold uppercase tracking-wider text-muted">
              {asset}/USD · Pyth
            </div>
            <div className="mt-1 text-2xl font-bold tabular-nums">
              {prices ? (
                `$${prices[asset].price.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
              ) : (
                <span className="inline-block h-7 w-24 animate-pulse rounded-md bg-surface-2" />
              )}
            </div>
            {/* Confidence only exists on the Pyth feed; the CoinGecko
                fallback carries conf: 0 (no confidence data) — hiding the
                line instead of showing a fake ±$0.00. */}
            <div className="mt-0.5 text-xs text-muted">
              {!prices
                ? "loading…"
                : prices[asset].conf > 0
                  ? `±$${prices[asset].conf.toFixed(2)} conf`
                  : null}
            </div>
          </div>
        ))}
      </section>

      {notice && (
        <div className="mb-4 rounded-xl border border-warn/40 bg-warn-soft px-4 py-3 text-sm text-warn">
          {notice}
          {lastTx && (
            <span>
              {" "}
              <a
                className="font-semibold underline"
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
          <h2 className="text-lg font-bold">
            Live markets{" "}
            {total > 0 && (
              <span className="text-sm font-normal text-muted">
                ({markets.length} of {total} on devnet)
              </span>
            )}
          </h2>
          <button
            className="min-h-[44px] rounded-full px-3 text-sm font-semibold text-brand"
            onClick={() => {
              setLoading(true);
              refreshMarkets();
            }}
          >
            Refresh
          </button>
        </div>

        {loading && markets.length === 0 && (
          <div className="grid gap-3 md:grid-cols-2" aria-label="Loading markets">
            {[0, 1].map((i) => (
              <div
                key={i}
                className="animate-pulse rounded-2xl border border-line bg-surface p-4"
              >
                <div className="h-4 w-3/4 rounded bg-surface-2" />
                <div className="mt-3 h-3 w-1/3 rounded bg-surface-2" />
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <div className="h-14 rounded-xl bg-surface-2" />
                  <div className="h-14 rounded-xl bg-surface-2" />
                </div>
                <div className="mt-3 h-11 rounded-xl bg-surface-2" />
              </div>
            ))}
          </div>
        )}
        {!loading && markets.length === 0 && (
          <div className="rounded-2xl border border-dashed border-line bg-surface p-6 text-sm text-muted">
            No live markets right now. The keeper creates SOL/BTC markets every
            6 hours (strikes ±1% / ±2% / ±5%, 6h and 24h expiries). Check back soon
            — or run the keeper manually (see README).
          </div>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          {markets.map((m) => (
            <article
              key={m.pda}
              className="min-w-0 rounded-2xl border border-line bg-surface p-4 shadow-sm transition-colors hover:border-brand/60"
            >
              <div className="flex items-start justify-between gap-2">
                <Link href={`/market/${m.pda}`} className="font-semibold leading-snug hover:text-brand">
                  {m.name}
                </Link>
                {m.isStrike && (
                  <span className="shrink-0 rounded-full bg-gradient-to-r from-[#6366f1] to-[#9945ff] px-2.5 py-1 text-[11px] font-bold text-white">
                    STRIKE
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-muted">{countdown(m.endTs)}</p>
              <div className="mt-3 grid grid-cols-2 gap-2 text-center">
                <div className="rounded-xl bg-yes-soft p-2.5">
                  <div className="text-xs font-semibold text-yes">YES</div>
                  <div className="text-lg font-bold tabular-nums text-yes">
                    {(m.yesPrice * 100).toFixed(0)}¢
                  </div>
                </div>
                <div className="rounded-xl bg-no-soft p-2.5">
                  <div className="text-xs font-semibold text-no">NO</div>
                  <div className="text-lg font-bold tabular-nums text-no">
                    {(m.noPrice * 100).toFixed(0)}¢
                  </div>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  disabled={busy !== null || !wallet.publicKey}
                  onClick={() => buy(m, "yes")}
                  className="min-h-[44px] whitespace-nowrap rounded-xl bg-yes px-3 py-2.5 text-[13px] font-bold text-yes-ink transition-opacity disabled:opacity-40 sm:text-sm"
                >
                  {busy === `${m.pda}-yes` ? "Buying…" : `Buy YES · ${BUY_USDC} mUSDC`}
                </button>
                <button
                  disabled={busy !== null || !wallet.publicKey}
                  onClick={() => buy(m, "no")}
                  className="min-h-[44px] whitespace-nowrap rounded-xl bg-no px-3 py-2.5 text-[13px] font-bold text-no-ink transition-opacity disabled:opacity-40 sm:text-sm"
                >
                  {busy === `${m.pda}-no` ? "Buying…" : `Buy NO · ${BUY_USDC} mUSDC`}
                </button>
              </div>
              {!wallet.publicKey && (
                <p className="mt-2 text-center text-xs text-muted">
                  Connect a devnet wallet to trade.
                </p>
              )}
              <p className="mt-2 truncate font-mono text-[11px] text-faint" title={m.pda}>
                <Link href={`/market/${m.pda}`} className="hover:underline">{m.pda}</Link>
              </p>
            </article>
          ))}
        </div>
      </section>

      <footer className="mt-10 border-t border-line pt-4 text-xs leading-relaxed text-muted">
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
