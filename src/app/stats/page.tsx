"use client";

// STRIKE — public stats page (Day 3: wired to the indexer).
// Market counts come live from devnet (fetchAllMarkets). Users / trades /
// volume / fees / leaderboard come from the indexer (/api/stats), which
// counts them from on-chain signatures on STRIKE markets only — never
// estimated, never invented. When the index is empty the page shows
// honest 0s and says why.
// The two sources load independently: a slow/failed public RPC must not
// blank the indexer numbers (and vice versa) — each section renders as
// soon as its own data arrives.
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

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
      <div className="text-xs font-semibold uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums">{value}</div>
    </div>
  );
}

export default function StatsPage() {
  const [lists, setLists] = useState<MarketLists | null>(null);
  const [stats, setStats] = useState<IndexedStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [indexError, setIndexError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [l, s] = await Promise.allSettled([
      fetchMarkets(),
      fetch("/api/stats").then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<IndexedStats>;
      }),
    ]);
    if (l.status === "fulfilled") {
      setLists(l.value);
      setLiveError(null);
    } else {
      setLiveError(l.reason instanceof Error ? l.reason.message : String(l.reason));
    }
    if (s.status === "fulfilled") {
      setStats(s.value);
      setIndexError(null);
    } else {
      setIndexError(s.reason instanceof Error ? s.reason.message : String(s.reason));
    }
    setLoading(false);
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
      <h1 className="text-xl font-bold">Stats</h1>
      <p className="mt-1 text-sm text-muted">
        Live from devnet. This is the bounty evidence page — it shows real on-chain
        numbers only. Traction (users, trades, volume, fees) is counted by the
        Day 3 indexer from on-chain signatures on STRIKE markets.
      </p>

      {loading && !lists && !stats && (
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Loading stats">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-[92px] animate-pulse rounded-2xl border border-line bg-surface" />
          ))}
        </div>
      )}
      {!loading && !lists && !stats && (
        <p className="mt-4 text-sm font-medium text-no">
          Could not load stats: {liveError ?? indexError ?? "unknown error"} — retry shortly.
        </p>
      )}
      {liveError && lists === null && stats !== null && (
        <p className="mt-4 rounded-xl border border-warn/40 bg-warn-soft px-4 py-3 text-sm text-warn">
          Live market counts unavailable ({liveError}) — showing indexed numbers below.
        </p>
      )}
      {indexError && stats === null && lists !== null && (
        <p className="mt-4 rounded-xl border border-warn/40 bg-warn-soft px-4 py-3 text-sm text-warn">
          Indexer stats unavailable ({indexError}) — showing live market counts below.
        </p>
      )}

      {lists && (
        <>
          <section className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard label="Total markets" value={String(lists.total)} />
            <StatCard label="Live markets" value={String(lists.live.length)} />
            <StatCard label="Resolved markets" value={String(lists.resolved.length)} />
            <StatCard label="STRIKE markets live" value={String(strikeLive)} />
          </section>

          <section className="mt-4 rounded-2xl border border-line bg-surface p-4 shadow-sm">
            <h2 className="font-bold">Market creators</h2>
            <p className="mt-1 text-sm text-muted">
              {creators} distinct market authorities across all devnet pm-AMM markets.
              (The devnet program is shared — most markets are not STRIKE&apos;s.)
            </p>
          </section>
        </>
      )}

      {stats && s && (
        <>
          <section className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard label="Users" value={String(s.users)} />
            <StatCard label="Trades" value={String(s.trades)} />
            <StatCard label="Volume (mUSDC)" value={s.volumeUsdc.toFixed(2)} />
            <StatCard label="Fees (mUSDC)" value={s.feesUsdc.toFixed(2)} />
          </section>

          <section className="mt-4 rounded-2xl border border-line bg-surface p-4 shadow-sm">
            <h2 className="font-bold">STRIKE traction (indexed)</h2>
            <p className="mt-1 text-sm text-muted">
              {s.markets} STRIKE markets indexed ({s.liveMarkets} live, {s.resolvedMarkets} resolved)
              · {s.claims} claims ({s.claimedUsdc.toFixed(2)} mUSDC claimed)
              · {s.liquidityDeposits} liquidity deposits ({s.liquidityUsdc.toFixed(2)} mUSDC)
              · fees split 50% creator / 50% protocol.
            </p>
            <p className="mt-2 text-sm text-muted">{stats.note}</p>
            <p className="mt-1 text-xs text-faint">
              {stats.indexed
                ? `Indexed ${stats.indexedAt ? new Date(stats.indexedAt).toLocaleString() : "unknown"} (devnet). Run \`node indexer/poll.cjs\` to refresh.`
                : "Indexer has not run yet — these are zeros, not estimates."}
            </p>
          </section>

          <section className="mt-4 rounded-2xl border border-line bg-surface p-4 shadow-sm">
            <h2 className="font-bold">Leaderboard — top traders by volume</h2>
            {stats.leaderboard.length === 0 ? (
              <p className="mt-1 text-sm text-muted">No traders yet — no trades on STRIKE markets.</p>
            ) : (
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[480px] text-sm">
                  <thead>
                    <tr className="text-left text-muted">
                      <th className="py-1">Wallet</th>
                      <th className="py-1 text-right">Trades</th>
                      <th className="py-1 text-right">Volume (mUSDC)</th>
                      <th className="py-1 text-right">Fees (mUSDC)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.leaderboard.map((row) => (
                      <tr key={row.wallet} className="border-t border-line-soft">
                        <td className="py-1.5 font-mono">{shortWallet(row.wallet)}</td>
                        <td className="py-1.5 text-right tabular-nums">{row.trades}</td>
                        <td className="py-1.5 text-right tabular-nums">{row.volumeUsdc.toFixed(2)}</td>
                        <td className="py-1.5 text-right tabular-nums">{row.feesUsdc.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="mt-4 rounded-2xl border border-line bg-surface p-4 shadow-sm">
            <h2 className="font-bold">STRIKE markets</h2>
            {stats.markets.length === 0 ? (
              <p className="mt-1 text-sm text-muted">
                No STRIKE market exists on-chain yet — the keeper has not created one
                (the pm-AMM faucet is blocked). Markets appear here once the keeper
                creates them.
              </p>
            ) : (
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[480px] text-sm">
                  <thead>
                    <tr className="text-left text-muted">
                      <th className="py-1">Market</th>
                      <th className="py-1 text-right">Trades</th>
                      <th className="py-1 text-right">Users</th>
                      <th className="py-1 text-right">Volume (mUSDC)</th>
                      <th className="py-1 text-right">Fees (mUSDC)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.markets.map((m) => (
                      <tr key={m.pda} className="border-t border-line-soft">
                        <td className="py-1.5">{m.name}</td>
                        <td className="py-1.5 text-right tabular-nums">{m.trades}</td>
                        <td className="py-1.5 text-right tabular-nums">{m.users}</td>
                        <td className="py-1.5 text-right tabular-nums">{m.volumeUsdc.toFixed(2)}</td>
                        <td className="py-1.5 text-right tabular-nums">{m.feesUsdc.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
