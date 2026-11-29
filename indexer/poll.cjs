// STRIKE indexer — poller (READ-ONLY).
// One-shot backfill + incremental poll. No cron/systemd service is
// installed — run it by hand (or from the Day 4 keeper host); the
// scheduling decision is made on 1 Dec.
//
//   node indexer/poll.cjs            # incremental: new signatures only
//   node indexer/poll.cjs --backfill # full history for every STRIKE market
//   node indexer/poll.cjs --reparse  # re-fetch + re-parse ALL signatures
//                                    # for every STRIKE market (ignores the
//                                    # seen-signatures cursor; events are
//                                    # deduped). Use after a parser fix —
//                                    # a plain --backfill skips signatures
//                                    # already marked seen, so it can NOT
//                                    # recover transactions a buggy parser
//                                    # dropped (29 Nov 2026: the first swap
//                                    # was fetched but produced zero events).
//
// Env:
//   SOLANA_RPC_URL        RPC endpoint (default: public devnet;
//                         OrbitFlare free RPC replaces it on 1 Dec)
//   STRIKE_BUILDER_WALLET builder pubkey (default: keeper wallet)
//
// What it does, in order:
//   1. fetchAllMarkets -> global counts (total/live/resolved) + STRIKE
//      market detection (authority == builder wallet, or keeper name).
//   2. Per STRIKE market: getSignaturesForAddress, newest-first, stop
//      at the first already-indexed signature (incremental) or page
//      through everything (backfill, capped at 2,000 sigs/market).
//   3. getParsedTransaction per new signature -> parse into trade /
//      claim / liquidity / market events (see indexer/parse.cjs).
//   4. Append new events, recompute summary.json, save state.
// On any persistent RPC failure it exits non-zero with state intact —
// the next run resumes. It NEVER writes on-chain, NEVER signs, NEVER
// touches the faucet or the builder keypair (only the public address).
"use strict";

const { PublicKey } = require("@solana/web3.js");
const { PmAmmClient } = require("@pm-amm/sdk");
const { createConnection, withBackoff, sleep, getRpcUrl } = require("./rpc.cjs");
const {
  loadState,
  saveState,
  loadMarkets,
  saveMarkets,
  appendEvents,
  loadAllEvents,
  saveSummary,
  computeSummary,
} = require("./store.cjs");
const { parseTransaction } = require("./parse.cjs");
const { isStrikeMarket } = require("./markets.cjs");

const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const MUSDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const MUSDC_MINT_STR = MUSDC_MINT.toBase58();
const PROGRAM_ID_STR = PROGRAM_ID.toBase58();

const PAGE_LIMIT = 100;
const BACKFILL_SIG_CAP = 2000;
const SEEN_SIG_CAP = 5000;
const FETCH_DELAY_MS = 150;

async function main() {
  const backfill = process.argv.includes("--backfill");
  const reparse = process.argv.includes("--reparse");
  // Full scan (page through every signature) for --backfill and --reparse.
  // --reparse additionally IGNORES the seen-signatures cursor, so
  // transactions a previous (buggy) parser run fetched-but-dropped get
  // parsed again. Events are deduped by (signature, ixIndex, type).
  const fullScan = backfill || reparse;
  const rpcUrl = getRpcUrl();
  const conn = createConnection();
  const startedAt = new Date().toISOString();
  const mode = backfill ? "backfill" : reparse ? "reparse" : "incremental poll";
  console.log(`[indexer] ${mode} — rpc ${rpcUrl}`);

  // 1. All markets + STRIKE detection.
  const client = PmAmmClient.readOnly(conn, PROGRAM_ID, MUSDC_MINT);
  const all = await withBackoff(() => client.fetchAllMarkets(443), "fetchAllMarkets");
  const nowSec = Math.floor(Date.now() / 1000);
  let live = 0;
  let resolved = 0;
  const strikeMarkets = [];
  for (const m of all) {
    const a = m.account;
    const endTs = Number(a.endTs.toString());
    if (!a.resolved && endTs > nowSec) live++;
    if (a.resolved) resolved++;
    const id = isStrikeMarket(m.publicKey, a);
    if (id.isStrike) {
      strikeMarkets.push({
        pda: m.publicKey.toBase58(),
        name: id.name,
        asset: id.asset,
        strike: id.strike,
        endTs,
        resolved: a.resolved,
        winningSide: a.winningSide ?? 0,
        authority: id.authority,
        byAuthority: id.byAuthority,
        byName: id.byName,
      });
    }
  }
  const globalCounts = {
    totalMarkets: all.length,
    liveMarkets: live,
    resolvedMarkets: resolved,
    expiredUnresolved: all.length - live - resolved,
  };
  console.log(`[indexer] global: total=${all.length} live=${live} resolved=${resolved} expiredUnresolved=${globalCounts.expiredUnresolved}; STRIKE markets=${strikeMarkets.length}`);

  // 2–3. Per STRIKE market: signatures -> parsed transactions -> events.
  const state = loadState();
  const prevMarkets = loadMarkets();
  const prevEvents = loadAllEvents();
  const seenSigs = new Set(prevEvents.map((e) => e.signature));
  for (const pda of Object.keys(state.markets || {})) {
    for (const s of state.markets[pda].seenSignatures || []) seenSigs.add(s);
  }

  const newEvents = [];
  let fetchedTx = 0;
  let skippedTx = 0;
  for (const m of strikeMarkets) {
    const pdaKey = new PublicKey(m.pda);
    const cursor = state.markets[m.pda] || { seenSignatures: [], indexedTxCount: 0 };
    let before = undefined;
    let fetchedSigs = 0;
    let stop = false;
    while (!stop) {
      const sigs = await withBackoff(
        () => conn.getSignaturesForAddress(pdaKey, { limit: PAGE_LIMIT, ...(before ? { before } : {}) }),
        `getSignaturesForAddress ${m.pda.slice(0, 8)}`,
      );
      if (sigs.length === 0) break;
      for (const s of sigs) {
        fetchedSigs++;
        if (seenSigs.has(s.signature)) {
          // Incremental run: history is already indexed past this point.
          // --backfill / --reparse keep paging through everything.
          if (!fullScan) stop = true;
          if (!reparse) continue;
          // --reparse: fall through and parse this signature again.
        }
        if (fullScan && fetchedSigs > BACKFILL_SIG_CAP) {
          console.warn(`[indexer] ${m.pda.slice(0, 8)}: backfill cap ${BACKFILL_SIG_CAP} reached, stopping`);
          stop = true;
          break;
        }
        if (!seenSigs.has(s.signature)) {
          seenSigs.add(s.signature);
          cursor.seenSignatures.push(s.signature);
        }
        await sleep(FETCH_DELAY_MS);
        const tx = await withBackoff(
          () => conn.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }),
          `getParsedTransaction ${s.signature.slice(0, 12)}`,
        );
        fetchedTx++;
        if (!tx) {
          skippedTx++;
          console.warn(`[indexer] tx ${s.signature.slice(0, 12)}… unavailable (pruned?), skipped`);
          continue;
        }
        const { events, skipped } = parseTransaction(tx, {
          marketPda: m.pda,
          musdcMint: MUSDC_MINT_STR,
          programId: PROGRAM_ID_STR,
          marketAuthority: m.authority,
        });
        if (skipped) skippedTx++;
        for (const e of events) {
          // Dedupe against already-stored events (signature + ix + type).
          const dup = prevEvents.some(
            (p) => p.signature === e.signature && p.ixIndex === e.ixIndex && p.type === e.type,
          ) || newEvents.some(
            (p) => p.signature === e.signature && p.ixIndex === e.ixIndex && p.type === e.type,
          );
          if (!dup) newEvents.push(e);
        }
      }
      if (sigs.length < PAGE_LIMIT) break;
      before = sigs[sigs.length - 1].signature;
      if (fullScan && fetchedSigs >= BACKFILL_SIG_CAP) break;
    }
    cursor.indexedTxCount = (cursor.indexedTxCount || 0) + fetchedSigs;
    cursor.seenSignatures = cursor.seenSignatures.slice(-SEEN_SIG_CAP);
    state.markets[m.pda] = cursor;
    console.log(`[indexer] ${m.pda.slice(0, 8)} (${m.name}): ${fetchedSigs} sigs scanned`);
  }

  // 4. Persist: events, market snapshots, summary, state.
  appendEvents(newEvents);

  // Refresh market snapshots (keep createdSignature/createdSlot from events).
  const createdByMarket = new Map();
  for (const e of [...prevEvents, ...newEvents]) {
    if (e.type === "market_created" && !createdByMarket.has(e.market)) {
      createdByMarket.set(e.market, { signature: e.signature, slot: e.slot });
    }
  }
  const snapshots = strikeMarkets.map((m) => {
    const prev = prevMarkets.find((p) => p.pda === m.pda) || {};
    const created = createdByMarket.get(m.pda);
    return {
      ...m,
      createdSignature: created?.signature ?? prev.createdSignature ?? null,
      createdSlot: created?.slot ?? prev.createdSlot ?? null,
    };
  });
  saveMarkets(snapshots);

  const allEvents = [...prevEvents, ...newEvents];
  const summary = computeSummary({
    markets: snapshots,
    events: allEvents,
    globalCounts,
    rpcUrl,
    indexedAt: new Date().toISOString(),
  });
  saveSummary(summary);
  state.lastRunAt = new Date().toISOString();
  state.rpcUrl = rpcUrl;
  state.globalCounts = globalCounts;
  saveState(state);

  console.log(JSON.stringify({
    mode: backfill ? "backfill" : reparse ? "reparse" : "incremental",
    startedAt,
    finishedAt: new Date().toISOString(),
    globalCounts,
    strikeMarkets: snapshots.length,
    signaturesScanned: state.markets ? Object.values(state.markets).reduce((s, c) => s + (c.indexedTxCount || 0), 0) : 0,
    transactionsFetched: fetchedTx,
    transactionsSkipped: skippedTx,
    newEvents: newEvents.length,
    strike: summary.strike,
  }, null, 2));
}

main().catch((e) => {
  console.error("[indexer] FATAL:", e.message);
  process.exit(1);
});
