"use client";

// STRIKE — portfolio + PnL (read-only, devnet).
// Shows mUSDC balance, every YES/NO position with current value at live odds,
// and claimable winnings on resolved markets. Cost basis is NOT on-chain —
// the Day 3 indexer records entry prices, so PnL vs cost is not shown yet
// and is labelled as such (no invented numbers).
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useWallet } from "@solana/wallet-adapter-react";
import { clientFromWallet, devnetConnection, solscanTxUrl } from "@/lib/pmamm";
import { fetchMarkets } from "@/lib/markets";
import { fetchPortfolio, type Portfolio } from "@/lib/portfolio";
import { PublicKey } from "@solana/web3.js";

export default function PortfolioPage() {
  const wallet = useWallet();
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastTx, setLastTx] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!wallet.publicKey) {
      setLoading(false);
      setPortfolio(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { live, resolved } = await fetchMarkets();
      setPortfolio(
        await fetchPortfolio(devnetConnection(), wallet.publicKey, [...live, ...resolved]),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [wallet.publicKey]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 30000);
    return () => clearInterval(t);
  }, [refresh]);

  const claim = useCallback(
    async (pda: string) => {
      if (!wallet.publicKey) return;
      const client = clientFromWallet(wallet);
      if (!client) return;
      setBusy(pda);
      setNotice(null);
      setLastTx(null);
      try {
        const sig = await client.send.claimWinnings(new PublicKey(pda));
        setLastTx(sig);
        setNotice("Claim submitted on devnet.");
        await refresh();
      } catch (e) {
        setNotice(`Claim failed: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setBusy(null);
      }
    },
    [wallet, refresh],
  );

  if (!wallet.publicKey) {
    return (
      <div className="rounded-xl border border-dashed border-zinc-300 p-6 text-sm text-zinc-500 dark:border-zinc-700">
        Connect a devnet wallet (Phantom / Solflare, devnet mode) to see your portfolio.
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-lg font-semibold">Portfolio</h1>
      <p className="text-sm text-zinc-500">
        Devnet only — mock USDC, no real value. Values use live pm-AMM odds.
      </p>

      {notice && (
        <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          {notice}
          {lastTx && (
            <span>
              {" "}
              <a className="underline" href={solscanTxUrl(lastTx)} target="_blank" rel="noopener noreferrer">
                View on Solscan (devnet)
              </a>
            </span>
          )}
        </div>
      )}

      {loading && !portfolio && <p className="mt-4 text-sm text-zinc-500">Loading positions from devnet…</p>}
      {error && <p className="mt-4 text-sm text-rose-600">Could not load portfolio: {error}</p>}

      {portfolio && (
        <>
          <section className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              { label: "mUSDC balance", value: portfolio.musdcBalance.toFixed(2) },
              { label: "Live positions value", value: portfolio.positionsValueUsdc.toFixed(2) },
              { label: "Claimable winnings", value: portfolio.claimableUsdc.toFixed(2) },
              { label: "Total value", value: portfolio.totalValueUsdc.toFixed(2) },
            ].map((s) => (
              <div
                key={s.label}
                className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div className="text-xs uppercase tracking-wide text-zinc-500">{s.label}</div>
                <div className="text-2xl font-semibold tabular-nums">{s.value}</div>
                <div className="text-xs text-zinc-500">mUSDC</div>
              </div>
            ))}
          </section>

          <section className="mt-6">
            <h2 className="font-semibold">Positions</h2>
            {portfolio.positions.length === 0 ? (
              <p className="mt-2 text-sm text-zinc-500">
                No YES/NO tokens in this wallet yet. Buy a position from the Markets page.
              </p>
            ) : (
              <div className="mt-2 space-y-2">
                {portfolio.positions.map((p) => (
                  <article
                    key={p.market.pda}
                    className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <Link href={`/market/${p.market.pda}`} className="font-semibold hover:underline">
                        {p.market.name}
                      </Link>
                      <span className="text-xs text-zinc-500">
                        {p.market.resolved
                          ? `Resolved — ${p.market.winningSide === 1 ? "YES" : "NO"} won`
                          : "Live"}
                      </span>
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-2 text-sm">
                      <div>
                        <span className="text-emerald-700 dark:text-emerald-300">YES {p.yesBalance.toFixed(2)}</span>
                        <span className="text-zinc-400"> · </span>
                        <span className="text-rose-700 dark:text-rose-300">NO {p.noBalance.toFixed(2)}</span>
                      </div>
                      <div className="tabular-nums">
                        Value: {p.valueUsdc.toFixed(2)} mUSDC
                      </div>
                      <div className="tabular-nums">
                        {p.claimableUsdc > 0 ? (
                          <>
                            Claimable: {p.claimableUsdc.toFixed(2)} mUSDC{" "}
                            <button
                              disabled={busy !== null}
                              onClick={() => claim(p.market.pda)}
                              className="rounded-md bg-zinc-900 px-2 py-1 text-xs font-semibold text-white disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"
                            >
                              {busy === p.market.pda ? "Claiming…" : "Claim"}
                            </button>
                          </>
                        ) : (
                          <span className="text-zinc-500">Claimable: 0</span>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
            <p className="mt-4 text-xs text-zinc-500">
              PnL vs entry cost is not shown yet — cost basis needs the Day 3 indexer
              (trade history). Current values above are marked to live odds, not profit.
            </p>
          </section>
        </>
      )}
    </div>
  );
}
