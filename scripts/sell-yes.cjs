// STRIKE — sell the builder's YES position after resolution (DEVNET ONLY).
// The market resolved NO, so YES is the losing side: any mUSDC the AMM
// still quotes for it beats holding a worthless token. minOut = 0 is
// deliberate here (losing token; devnet; no MEV). Simulates first; if the
// program rejects swaps on a resolved market, the simulation fails and
// the script stops WITHOUT sending (record that outcome instead).
//
// Usage: node scripts/sell-yes.cjs <marketPda>
// Writes logs-step3-sell.json + updates keeper/markets.json (sellTx).
"use strict";
const fs = require("fs");
const { PublicKey, Transaction } = require("@solana/web3.js");
const { getAssociatedTokenAddress } = require("@solana/spl-token");
const { buildSwap } = require("@pm-amm/sdk");
const lib = require("../keeper/lib.cjs");

const PDA = process.argv[2];
const BASE_FEE_LAMPORTS = 5000;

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

async function tokenBalance(conn, mint, owner) {
  const ata = await getAssociatedTokenAddress(mint, owner);
  try {
    const b = await conn.getTokenAccountBalance(ata);
    return { uiAmount: b.value.uiAmount, raw: b.value.amount };
  } catch (e) {
    if (/could not find account/i.test(e.message || "")) return { uiAmount: 0, raw: "0" };
    throw e;
  }
}

async function main() {
  if (!PDA) { console.error("usage: node scripts/sell-yes.cjs <marketPda>"); process.exit(1); }
  const marketPda = new PublicKey(PDA);
  const { client, keypair } = lib.builderClient();
  const conn = lib.connection();
  if (!lib.DEVNET_RPC.includes("devnet")) throw new Error(`REFUSED: RPC is not devnet: ${lib.DEVNET_RPC}`);
  if (!client.programId.equals(lib.PROGRAM_ID)) throw new Error("REFUSED: program id mismatch");

  const all = await client.fetchAllMarkets(443);
  const m = all.find((x) => x.publicKey.equals(marketPda));
  if (!m) throw new Error("market not found");
  const a = m.account;
  const name = Buffer.from(a.name).toString("utf8").replace(/\0.*$/, "");
  console.log(`market   : #${a.marketId.toString()}  ${name}`);
  console.log(`resolved : ${Boolean(a.resolved)} winningSide=${Number(a.winningSide)} (1=YES, 2=NO)`);
  if (!a.resolved) throw new Error("REFUSED: market not resolved yet — sell step runs only after resolution");
  if (Number(a.winningSide) !== 2) throw new Error("REFUSED: winning side is not NO — YES is not the losing side");

  const yesBefore = await tokenBalance(conn, a.yesMint, keypair.publicKey);
  const usdcBefore = await tokenBalance(conn, lib.MUSDC_MINT, keypair.publicKey);
  const solBefore = await conn.getBalance(keypair.publicKey);
  console.log(`YES before : ${yesBefore.uiAmount} (raw ${yesBefore.raw})`);
  console.log(`mUSDC before: ${usdcBefore.uiAmount}`);
  console.log(`SOL before : ${solBefore / 1e9}`);
  if (Number(yesBefore.raw) <= 0) throw new Error("REFUSED: no YES balance to sell");

  const amountIn = Number(yesBefore.raw); // raw base units
  const minOut = 0; // losing token post-resolution: accept whatever the AMM quotes
  console.log(`selling  : ${yesBefore.uiAmount} YES -> USDC (minOut 0, deliberate — losing side)`);

  // --- simulate first ---
  const ix = await buildSwap(client.ctx, { signer: keypair.publicKey, market: marketPda, direction: "yesToUsdc", amountIn, minOutput: minOut });
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  const simTx = new Transaction({ feePayer: keypair.publicKey, blockhash, lastValidBlockHeight: 0 });
  simTx.add(ix);
  const sim = await conn.simulateTransaction(simTx);
  if (sim.value.err) throw new Error(`SIMULATION FAILED (program likely rejects swaps on a resolved market): ${JSON.stringify(sim.value.err)}`);
  console.log(`simulate : OK (unitsConsumed=${sim.value.unitsConsumed})`);
  if (sim.value.logs) console.log(`sim logs : ${sim.value.logs.join(" | ").slice(0, 600)}`);

  // --- send ---
  let sig;
  try {
    sig = await client.send.swap(marketPda, "yesToUsdc", amountIn, minOut);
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

  // --- verify balances + fee ---
  const yesAfter = await tokenBalance(conn, a.yesMint, keypair.publicKey);
  const usdcAfter = await tokenBalance(conn, lib.MUSDC_MINT, keypair.publicKey);
  const solAfter = await conn.getBalance(keypair.publicKey);
  const proceeds = usdcAfter.uiAmount - usdcBefore.uiAmount;
  console.log(`YES after : ${yesAfter.uiAmount} (sold ${yesBefore.uiAmount - yesAfter.uiAmount})`);
  console.log(`mUSDC after: ${usdcAfter.uiAmount} (proceeds +${proceeds})`);
  console.log(`SOL after : ${solAfter / 1e9}`);
  const txDetail = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0 });
  const fee = txDetail?.meta?.fee ?? null;
  console.log(`fee      : ${fee} lamports (baseline ${BASE_FEE_LAMPORTS})`);

  const result = {
    step: "sell-yes",
    market: PDA,
    marketId: a.marketId.toString(),
    name,
    yesSold: yesBefore.uiAmount - yesAfter.uiAmount,
    yesRemaining: yesAfter.uiAmount,
    musdcProceeds: proceeds,
    musdcBefore: usdcBefore.uiAmount,
    musdcAfter: usdcAfter.uiAmount,
    signature: sig,
    explorer: lib.solscanTxUrl(sig),
    slot: st.slot,
    feeLamports: fee,
    at: new Date().toISOString(),
  };
  fs.writeFileSync(`${__dirname}/../logs-step3-sell.json`, JSON.stringify(result, null, 2) + "\n");
  const registry = lib.loadRegistry();
  const entry = registry.markets.find((x) => x.pda === PDA);
  if (entry) { entry.sellTx = sig; entry.yesSold = result.yesSold; entry.musdcProceeds = proceeds; }
  lib.saveRegistry(registry);
  console.log("recorded : logs-step3-sell.json + keeper/markets.json");
}
main().catch((e) => { console.error("sell-yes failed:", e.message || e); process.exit(1); });
