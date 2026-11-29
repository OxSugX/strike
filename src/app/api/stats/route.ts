// STRIKE — /api/stats: serves the indexer summary (indexer/data/summary.json).
// The indexer is the only writer; this route only reads. When no index
// exists yet it returns honest zeros with indexed: false — never invented.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { connection } from "next/server";

const ZERO_SUMMARY = {
  indexed: false,
  indexedAt: null,
  rpcUrl: null,
  network: "devnet",
  global: { totalMarkets: 0, liveMarkets: 0, resolvedMarkets: 0, expiredUnresolved: 0 },
  strike: {
    markets: 0,
    liveMarkets: 0,
    resolvedMarkets: 0,
    users: 0,
    trades: 0,
    volumeMicro: 0,
    volumeUsdc: 0,
    feesMicro: 0,
    feesUsdc: 0,
    claims: 0,
    claimedUsdc: 0,
    liquidityDeposits: 0,
    liquidityUsdc: 0,
  },
  leaderboard: [],
  markets: [],
  note: "The indexer has not run yet — run `node indexer/poll.cjs --backfill` to index STRIKE markets.",
};

export async function GET() {
  // Request-time API: with Cache Components this opts the handler into
  // per-request execution, so the summary file is read fresh (not baked
  // in at build time). `dynamic = "force-dynamic"` is not allowed here.
  await connection();
  try {
    const file = path.join(process.cwd(), "indexer", "data", "summary.json");
    const raw = await readFile(file, "utf8");
    return Response.json(JSON.parse(raw));
  } catch {
    return Response.json(ZERO_SUMMARY);
  }
}
