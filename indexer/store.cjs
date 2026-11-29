// STRIKE indexer — local JSON store.
// Store choice: JSON files under indexer/data/ (no new dependency, no
// native build, no cloud account — Supabase/Neon signup needs Mas's
// approval and is NOT done here). The poller only talks to this file
// through the functions below; a Postgres implementation later keeps the
// same signatures (loadState/saveState, loadMarkets/saveMarkets,
// appendEvents/loadAllEvents, computeSummary, loadSummary/saveSummary)
// and swaps this module out.
//
// Files (indexer/data/):
//   state.json    — cursors + run metadata (gitignored; resume state)
//   markets.json  — STRIKE market snapshots only (committed; small)
//   trades.jsonl  — one event per line, append-only (gitignored)
//   summary.json  — derived aggregates served by /api/stats (committed)
//
// All writes are atomic (tmp file + rename). A corrupted file never
// takes down a run: loaders fall back to an empty store and warn.
"use strict";

const fs = require("fs");
const path = require("path");

const DATA_DIR = path.join(__dirname, "data");
const STATE_PATH = path.join(DATA_DIR, "state.json");
const MARKETS_PATH = path.join(DATA_DIR, "markets.json");
const TRADES_PATH = path.join(DATA_DIR, "trades.jsonl");
const SUMMARY_PATH = path.join(DATA_DIR, "summary.json");

const SWAP_FEE_BPS = 200; // 2% on the USDC leg (pm-AMM docs).

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") console.warn(`[store] unreadable ${path.basename(file)}, using empty store: ${e.message}`);
    return fallback;
  }
}

function writeJsonAtomic(file, value) {
  ensureDataDir();
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n");
  fs.renameSync(tmp, file);
}

function loadState() {
  return readJson(STATE_PATH, {
    version: 1,
    lastRunAt: null,
    rpcUrl: null,
    markets: {}, // pda -> { lastSeenSignature, indexedTxCount }
  });
}

function saveState(state) {
  writeJsonAtomic(STATE_PATH, state);
}

/** STRIKE market snapshots: [{pda, name, asset, strike, endTs, resolved, winningSide, authority, createdSignature, createdSlot, trades, volumeMicro, feesMicro, users}] */
function loadMarkets() {
  return readJson(MARKETS_PATH, []);
}

function saveMarkets(markets) {
  writeJsonAtomic(MARKETS_PATH, markets);
}

/** Append events (one JSON object per line). Events are never rewritten. */
function appendEvents(events) {
  if (events.length === 0) return;
  ensureDataDir();
  const lines = events.map((e) => JSON.stringify(e)).join("\n") + "\n";
  fs.appendFileSync(TRADES_PATH, lines);
}

function loadAllEvents() {
  try {
    const raw = fs.readFileSync(TRADES_PATH, "utf8");
    return raw.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  } catch (e) {
    if (e.code !== "ENOENT") console.warn(`[store] unreadable trades.jsonl, using empty: ${e.message}`);
    return [];
  }
}

function loadSummary() {
  return readJson(SUMMARY_PATH, null);
}

function saveSummary(summary) {
  writeJsonAtomic(SUMMARY_PATH, summary);
}

function fromMicro(micro) {
  return micro / 1_000_000;
}

/**
 * Derive the public aggregates from STRIKE markets + events.
 * NEVER invents numbers: every figure is a count/sum over indexed
 * events. An empty index honestly reports 0.
 */
function computeSummary({ markets, events, globalCounts, rpcUrl, indexedAt }) {
  const trades = events.filter((e) => e.type === "trade");
  const claims = events.filter((e) => e.type === "claim");
  const deposits = events.filter((e) => e.type === "liquidity" && e.direction === "deposit");

  const users = new Set(trades.map((t) => t.trader)).size;
  const volumeMicro = trades.reduce((s, t) => s + (t.usdcLegMicro || 0), 0);
  const feesMicro = trades.reduce((s, t) => s + (t.feeMicro || 0), 0);
  const claimedMicro = claims.reduce((s, c) => s + (c.usdcMicro || 0), 0);
  const depositMicro = deposits.reduce((s, d) => s + (d.usdcMicro || 0), 0);

  // Leaderboard: top traders by USDC volume (ties: more trades first).
  const byWallet = new Map();
  for (const t of trades) {
    const row = byWallet.get(t.trader) || { wallet: t.trader, trades: 0, volumeMicro: 0, feesMicro: 0 };
    row.trades += 1;
    row.volumeMicro += t.usdcLegMicro || 0;
    row.feesMicro += t.feeMicro || 0;
    byWallet.set(t.trader, row);
  }
  const leaderboard = [...byWallet.values()]
    .map((r) => ({
      wallet: r.wallet,
      trades: r.trades,
      volumeUsdc: Math.round(fromMicro(r.volumeMicro) * 100) / 100,
      feesUsdc: Math.round(fromMicro(r.feesMicro) * 100) / 100,
    }))
    .sort((a, b) => b.volumeUsdc - a.volumeUsdc || b.trades - a.trades)
    .slice(0, 20);

  const marketRows = markets.map((m) => {
    const mt = trades.filter((t) => t.market === m.pda);
    const mv = mt.reduce((s, t) => s + (t.usdcLegMicro || 0), 0);
    const mf = mt.reduce((s, t) => s + (t.feeMicro || 0), 0);
    return {
      pda: m.pda,
      name: m.name,
      asset: m.asset,
      strike: m.strike,
      endTs: m.endTs,
      resolved: m.resolved,
      winningSide: m.winningSide,
      trades: mt.length,
      users: new Set(mt.map((t) => t.trader)).size,
      volumeUsdc: Math.round(fromMicro(mv) * 100) / 100,
      feesUsdc: Math.round(fromMicro(mf) * 100) / 100,
    };
  });

  return {
    indexed: true,
    indexedAt,
    rpcUrl,
    network: "devnet",
    global: globalCounts,
    strike: {
      markets: markets.length,
      liveMarkets: markets.filter((m) => !m.resolved && m.endTs * 1000 > Date.now()).length,
      resolvedMarkets: markets.filter((m) => m.resolved).length,
      users,
      trades: trades.length,
      volumeMicro,
      volumeUsdc: Math.round(fromMicro(volumeMicro) * 100) / 100,
      feesMicro,
      feesUsdc: Math.round(fromMicro(feesMicro) * 100) / 100,
      claims: claims.length,
      claimedUsdc: Math.round(fromMicro(claimedMicro) * 100) / 100,
      liquidityDeposits: deposits.length,
      liquidityUsdc: Math.round(fromMicro(depositMicro) * 100) / 100,
    },
    leaderboard,
    markets: marketRows,
    note:
      markets.length === 0
        ? "No STRIKE market exists on-chain yet (keeper has not created one — the pm-AMM faucet is blocked). These numbers fill in once STRIKE markets exist and people trade them."
        : "Counts cover STRIKE markets only (authority = STRIKE builder wallet, or name matches the keeper pattern). The devnet pm-AMM program is shared — other markets are not STRIKE's.",
  };
}

module.exports = {
  DATA_DIR,
  STATE_PATH,
  MARKETS_PATH,
  TRADES_PATH,
  SUMMARY_PATH,
  SWAP_FEE_BPS,
  loadState,
  saveState,
  loadMarkets,
  saveMarkets,
  appendEvents,
  loadAllEvents,
  loadSummary,
  saveSummary,
  computeSummary,
  fromMicro,
};
