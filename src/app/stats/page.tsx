"use client";

// STRIKE — public stats page (Day 3: wired to the indexer).
// Market counts come live from devnet (fetchAllMarkets). Users / trades /
// volume / fees / leaderboard come from the indexer (/api/stats), which
// counts them from on-chain signatures on STRIKE markets only — never
// estimated, never invented. When the index is empty the page shows
// honest 0s and says why.
import { useCallback, useEffect, useState } from "react";
import { fetchMarkets, type MarketLists } from "@/lib/markets";

interface IndexedStats {
  indexed: boolean;
  indexedAt: string | null;
  strike: {
    markets: number;
    liveMarkets: number;
    resolvedMarkets: number;
    users: number;
    trades: number;
    volumeUsdc: number;
    feesUsdc: number;
    claims: number;
    claimedUsdc: number;
    liquidityDeposits: number;
    liquidityUsdc: number;
  };
  leaderboard: { wallet: string; trades: number; volumeUsdc: number; feesUsdc: number }[];
  markets: {
    pda: string;
    name: string;
    asset: string | null;
    strike: number | null;
    endTs: number;
    resolved: boolean;
    winningSide: number;
    trades: number;
    users: number;
    volumeUsdc: number;
    feesUsdc: number;
  }[];
  note: string;
}

function shortWallet(wallet: string) {
  return `${wallet.slice(0, 4)}…${wallet.slice(-4)}`;
}

export default function StatsPage() {
  const [lists, setLists] = useState<MarketLists | null>(null);
  const [stats, setStats] = useState<IndexedStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [l, res] = await Promise.all([
        fetchMarkets(),
        fetch("/api/stats").then((r) => r.json() as Promise<IndexedStats>),
      ]);
      setLists(l);
      setStats(res);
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
  const s = stats?.strike;

  return (
    <div>
      <h1 className="text-lg font-semibold">Stats</h1>
      <p className="text-sm text-zinc-500">
        Live from devnet. This is the bounty evidence page — it shows real on-chain
        numbers only. Traction (users, trades, volume, fees) is counted by the
        Day 3 indexer from on-chain signatures on STRIKE markets.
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

          {stats && s && (
            <>
              <section className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
                {[
                  { label: "Users", value: String(s.users) },
                  { label: "Trades", value: String(s.trades) },
                  { label: "Volume (mUSDC)", value: s.volumeUsdc.toFixed(2) },
                  { label: "Fees (mUSDC)", value: s.feesUsdc.toFixed(2) },
                ].map((card) => (
                  <div
                    key={card.label}
                    className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
                  >
                    <div className="text-xs uppercase tracking-wide text-zinc-500">{card.label}</div>
                    <div className="text-2xl font-semibold tabular-nums">{card.value}</div>
                  </div>
                ))}
              </section>

              <section className="mt-4 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
                <h2 className="font-semibold">STRIKE traction (indexed)</h2>
                <p className="mt-1 text-sm text-zinc-500">
                  {s.markets} STRIKE markets indexed ({s.liveMarkets} live, {s.resolvedMarkets} resolved)
                  · {s.claims} claims ({s.claimedUsdc.toFixed(2)} mUSDC claimed)
                  · {s.liquidityDeposits} liquidity deposits ({s.liquidityUsdc.toFixed(2)} mUSDC)
                  · fees split 50% creator / 50% protocol.
                </p>
                <p className="mt-2 text-sm text-zinc-500">{stats.note}</p>
                <p className="mt-1 text-xs text-zinc-400">
                  {stats.indexed
                    ? `Indexed ${stats.indexedAt ? new Date(stats.indexedAt).toLocaleString() : "unknown"} (devnet). Run \`node indexer/poll.cjs\` to refresh.`
                    : "Indexer has not run yet — these are zeros, not estimates."}
                </p>
              </section>

              <section className="mt-4 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
                <h2 className="font-semibold">Leaderboard — top traders by volume</h2>
                {stats.leaderboard.length === 0 ? (
                  <p className="mt-1 text-sm text-zinc-500">No traders yet — no trades on STRIKE markets.</p>
                ) : (
                  <table className="mt-2 w-full text-sm">
                    <thead>
                      <tr className="text-left text-zinc-500">
                        <th className="py-1">Wallet</th>
                        <th className="py-1 text-right">Trades</th>
                        <th className="py-1 text-right">Volume (mUSDC)</th>
                        <th className="py-1 text-right">Fees (mUSDC)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.leaderboard.map((row) => (
                        <tr key={row.wallet} className="border-t border-zinc-100 dark:border-zinc-800">
                          <td className="py-1 font-mono">{shortWallet(row.wallet)}</td>
                          <td className="py-1 text-right tabular-nums">{row.trades}</td>
                          <td className="py-1 text-right tabular-nums">{row.volumeUsdc.toFixed(2)}</td>
                          <td className="py-1 text-right tabular-nums">{row.feesUsdc.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>

              <section className="mt-4 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
                <h2 className="font-semibold">STRIKE markets</h2>
                {stats.markets.length === 0 ? (
                  <p className="mt-1 text-sm text-zinc-500">
                    No STRIKE market exists on-chain yet — the keeper has not created one
                    (the pm-AMM faucet is blocked). Markets appear here once the keeper
                    creates them.
                  </p>
                ) : (
                  <table className="mt-2 w-full text-sm">
                    <thead>
                      <tr className="text-left text-zinc-500">
                        <th className="py-1">Market</th>
                        <th className="py-1 text-right">Trades</th>
                        <th className="py-1 text-right">Users</th>
                        <th className="py-1 text-right">Volume (mUSDC)</th>
                        <th className="py-1 text-right">Fees (mUSDC)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.markets.map((m) => (
                        <tr key={m.pda} className="border-t border-zinc-100 dark:border-zinc-800">
                          <td className="py-1">{m.name}</td>
                          <td className="py-1 text-right tabular-nums">{m.trades}</td>
                          <td className="py-1 text-right tabular-nums">{m.users}</td>
                          <td className="py-1 text-right tabular-nums">{m.volumeUsdc.toFixed(2)}</td>
                          <td className="py-1 text-right tabular-nums">{m.feesUsdc.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}
