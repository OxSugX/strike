// STRIKE — resolve a market (DEVNET ONLY).
// Calls resolve_market as the market authority (builder wallet) with an
// explicitly verified side. Simulates first, then sends, polls HTTPS for
// finalization (WebSocket confirm fails from this VM), and re-reads the
// market account to prove resolved=true + winningSide.
//
// Usage: node scripts/resolve-market.cjs <marketPda> <yes|no>
//   NODE_USE_ENV_PROXY=1 node scripts/resolve-market.cjs DY4F9... no
//
// Safety: refuses unless (a) RPC is devnet, (b) market authority == builder,
// (c) market expired, (d) market not already resolved, (e) simulation clean.
// Writes the outcome to keeper/markets.json (resolveTx) + logs/step2-resolve.json.
"use strict";
const fs = require("fs");
const { PublicKey, Transaction } = require("@solana/web3.js");
const { buildResolveMarket } = require("@pm-amm/sdk");
const lib = require("../keeper/lib.cjs");

const PDA = process.argv[2];
const SIDE = (process.argv[3] || "").toLowerCase();
const BASE_FEE_LAMPORTS = 5000; // 1 signature on devnet

async function pollSig(conn, sig, tries = 24) {
  for (let i = 0; i < tries; i++) {
    const r = await conn.getSignatureStatuses([sig], { searchTransactionHistory: true });
    const s = r.value[0];
    if (s && s.confirmationStatus === "finalized") return s;
    if (s && s.err) throw new Error(`tx failed on-chain: ${JSON.stringify(s.err)}`);
    await new Promise((r2) => setTimeout(r2, 5000));
  }
  throw new Error(`tx ${sig} not finalized after ${tries * 5}s of polling`);
}

async function main() {
  if (!PDA || !["yes", "no"].includes(SIDE)) {
    console.error("usage: node scripts/resolve-market.cjs <marketPda> <yes|no>");
    process.exit(1);
  }
  const marketPda = new PublicKey(PDA);
  const { client, keypair } = lib.builderClient();
  const conn = lib.connection();

  // --- pre-flight: chain + program + authority ---
  const rpcUrl = lib.DEVNET_RPC;
  if (!rpcUrl.includes("devnet")) throw new Error(`REFUSED: RPC is not devnet: ${rpcUrl}`);
  if (!client.programId.equals(lib.PROGRAM_ID)) throw new Error("REFUSED: program id mismatch");
  console.log(`rpc      : ${rpcUrl} (devnet OK)`);
  console.log(`program  : ${lib.PROGRAM_ID.toBase58()}`);
  console.log(`wallet   : ${keypair.publicKey.toBase58()}`);

  const all = await client.fetchAllMarkets(443);
  const m = all.find((x) => x.publicKey.equals(marketPda));
  if (!m) throw new Error("market not found in fetchAllMarkets");
  const a = m.account;
  const name = Buffer.from(a.name).toString("utf8").replace(/\0.*$/, "");
  const endTs = Number(a.endTs.toString());
  const nowSec = Math.floor(Date.now() / 1000);
  console.log(`market   : #${a.marketId.toString()}  ${name}`);
  console.log(`authority: ${a.authority.toBase58()} (builder=${a.authority.equals(keypair.publicKey)})`);
  console.log(`expiry   : ${new Date(endTs * 1000).toISOString()} (expired=${nowSec >= endTs})`);
  console.log(`resolved : ${Boolean(a.resolved)}`);
  if (!a.authority.equals(keypair.publicKey)) throw new Error("REFUSED: builder is not the market authority");
  if (nowSec < endTs) throw new Error("REFUSED: market not expired yet");
  if (a.resolved) throw new Error("REFUSED: market already resolved");

  const sol = await conn.getBalance(keypair.publicKey);
  console.log(`SOL      : ${sol / 1e9} (fee budget: resolve ~${BASE_FEE_LAMPORTS} lamports)`);
  if (sol < 100000) throw new Error("REFUSED: SOL balance too low for fees");

  // --- simulate first ---
  const ix = await buildResolveMarket(client.ctx, { signer: keypair.publicKey, market: marketPda, side: SIDE });
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  const simTx = new Transaction({ feePayer: keypair.publicKey, blockhash, lastValidBlockHeight: 0 });
  simTx.add(ix);
  const sim = await conn.simulateTransaction(simTx);
  if (sim.value.err) throw new Error(`REFUSED: simulation failed: ${JSON.stringify(sim.value.err)}`);
  console.log(`simulate : OK (unitsConsumed=${sim.value.unitsConsumed})`);

  // --- send (1 signature => 5000 lamports baseline fee) ---
  let sig;
  try {
    sig = await client.send.resolveMarket(marketPda, SIDE);
    console.log(`sent     : ${sig}`);
  } catch (e) {
    if (e.signature) {
      console.log(`confirm timed out (known VM ws issue), polling sig ${e.signature}...`);
      sig = e.signature;
    } else throw e;
  }
  const st = await pollSig(conn, sig);
  console.log(`FINALIZED slot ${st.slot} err=${JSON.stringify(st.err)}`);
  console.log(`tx       : ${sig}  ${lib.solscanTxUrl(sig)}`);

  // --- verify on-chain state + fee ---
  const after = await client.fetchAllMarkets(443);
  const m2 = after.find((x) => x.publicKey.equals(marketPda));
  const a2 = m2.account;
  const resolved = Boolean(a2.resolved);
  const winningSide = resolved ? Number(a2.winningSide) : null; // stored u8 (IDL): 0=unset, 1=YES, 2=NO
  const expectedSide = SIDE === "yes" ? 1 : 2;
  console.log(`verified : resolved=${resolved} winningSide=${winningSide === 1 ? "YES" : winningSide === 2 ? "NO" : winningSide}`);
  if (!resolved || winningSide !== expectedSide) {
    throw new Error(`VERIFICATION FAILED: expected resolved=true winningSide=${expectedSide} (${SIDE}), got resolved=${resolved} winningSide=${winningSide}`);
  }
  const txDetail = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0 });
  const fee = txDetail?.meta?.fee ?? null;
  console.log(`fee      : ${fee} lamports (baseline ${BASE_FEE_LAMPORTS}; ${fee !== null && fee > 2 * BASE_FEE_LAMPORTS ? "ABOVE 2x BASELINE — flagging" : "within baseline"})`);

  // --- record ---
  const result = {
    step: "resolve",
    market: PDA,
    marketId: a.marketId.toString(),
    name,
    side: SIDE,
    winningSide,
    signature: sig,
    explorer: lib.solscanTxUrl(sig),
    slot: st.slot,
    feeLamports: fee,
    resolved,
    at: new Date().toISOString(),
  };
  fs.writeFileSync(`${__dirname}/../logs-step2-resolve.json`, JSON.stringify(result, null, 2) + "\n");
  const registry = lib.loadRegistry();
  const entry = registry.markets.find((x) => x.pda === PDA);
  if (entry) { entry.status = "resolved"; entry.winningSide = SIDE; entry.resolveTx = sig; }
  lib.saveRegistry(registry);
  console.log("recorded : logs-step2-resolve.json + keeper/markets.json");
}
main().catch((e) => { console.error("resolve-market failed:", e.message || e); process.exit(1); });
