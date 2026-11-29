"use client";

// STRIKE — public stats page (skeleton, Day 2).
// Market counts come live from devnet (fetchAllMarkets). Users / trades /
// volume / fees need the Day 3 indexer (on-chain trade history) — they are
// shown as "coming with the indexer", never invented.
import { useCallback, useEffect, useState } from "react";
import { fetchMarkets, type MarketLists } from "@/lib/markets";

export default function StatsPage() {
  const [lists, setLists] = useState<MarketLists | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setLists(await fetchMarkets());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 30000);
    return () => clearInterval(t);
  }, [refresh]);

  const strikeLive = lists?.live.filter((m) => m.isStrike).length ?? 0;
  const creators = lists
    ? new Set([...lists.live, ...lists.resolved].map((m) => m.authority)).size
    : 0;

  return (
    <div>
      <h1 className="text-lg font-semibold">Stats</h1>
      <p className="text-sm text-zinc-500">
        Live from devnet. This is the bounty evidence page — it shows real on-chain
        numbers only. Users, trades, volume and fees need the Day 3 indexer.
      </p>

      {loading && !lists && <p className="mt-4 text-sm text-zinc-500">Loading stats from devnet…</p>}
      {error && <p className="mt-4 text-sm text-rose-600">Could not load stats: {error}</p>}

      {lists && (
        <>
          <section className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              { label: "Total markets", value: String(lists.total) },
              { label: "Live markets", value: String(lists.live.length) },
              { label: "Resolved markets", value: String(lists.resolved.length) },
              { label: "STRIKE markets live", value: String(strikeLive) },
            ].map((s) => (
              <div
                key={s.label}
                className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div className="text-xs uppercase tracking-wide text-zinc-500">{s.label}</div>
                <div className="text-2xl font-semibold tabular-nums">{s.value}</div>
              </div>
            ))}
          </section>

          <section className="mt-4 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="font-semibold">Market creators</h2>
            <p className="mt-1 text-sm text-zinc-500">
              {creators} distinct market authorities across all devnet pm-AMM markets.
              (The devnet program is shared — most markets are not STRIKE&apos;s.)
            </p>
          </section>

          <section className="mt-4 rounded-xl border border-dashed border-zinc-300 p-4 dark:border-zinc-700">
            <h2 className="font-semibold">Coming with the Day 3 indexer</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-500">
              <li>Users — distinct wallets that traded STRIKE markets</li>
              <li>Trades — swap count + volume (mUSDC) on STRIKE markets</li>
              <li>Fees — 2% swap fees generated (50% creator / 50% protocol)</li>
              <li>Leaderboard — top traders by volume</li>
            </ul>
            <p className="mt-2 text-xs text-zinc-400">
              These are counted from on-chain signatures, never estimated. The indexer
              polls pm-AMM accounts and records every STRIKE trade.
            </p>
          </section>
        </>
      )}
    </div>
  );
}
