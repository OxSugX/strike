// STRIKE — convert LP-claimed NO tokens to mUSDC (DEVNET ONLY).
// After claimLpResiduals the builder holds YES 45.388487 (losing, worth 0)
// + NO 54.899999 (winning, 1 mUSDC each). claimWinnings burns BOTH sides
// atomically and pays 1 mUSDC per winning token — this is the step that
// realizes the payout in mUSDC. Safety: simulate FIRST and parse the
// program's "Settled: X USDC paid" log — send ONLY if the simulated payout
// equals the NO balance (within dust tolerance). Explicit process.exit at
// the end (the Anchor provider's dangling ws handle can keep node alive).
// Usage: node scripts/claim-winnings-2.cjs <marketPda>
// Appends to logs-step4-claim.json (claimWinnings2) + keeper/markets.json.
"use strict";
const fs = require("fs");
const { PublicKey, Transaction } = require("@solana/web3.js");
const { getAssociatedTokenAddress } = require("@solana/spl-token");
const { buildClaimWinnings } = require("@pm-amm/sdk");
const lib = require("../keeper/lib.cjs");

const PDA = process.argv[2];
const BASE_FEE_LAMPORTS = 5000;
const LOG_PATH = `${__dirname}/../logs-step4-claim.json`;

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
    return { uiAmount: b.value.uiAmount, raw: b.value.amount, exists: true };
  } catch (e) {
    if (/could not find account/i.test(e.message || "")) return { uiAmount: 0, raw: "0", exists: false };
    throw e;
  }
}

async function readAll(conn, market, owner) {
  return {
    sol: (await conn.getBalance(owner)) / 1e9,
    musdc: (await tokenBalance(conn, lib.MUSDC_MINT, owner)).uiAmount,
    yes: (await tokenBalance(conn, market.yesMint, owner)).uiAmount,
    no: (await tokenBalance(conn, market.noMint, owner)).uiAmount,
  };
}

async function main() {
  if (!PDA) { console.error("usage: node scripts/claim-winnings-2.cjs <marketPda>"); process.exit(1); }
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
  if (!a.resolved || Number(a.winningSide) !== 2) throw new Error("REFUSED: market not resolved NO");

  const before = await readAll(conn, a, keypair.publicKey);
  console.log(`before   : SOL ${before.sol} / mUSDC ${before.musdc} / YES ${before.yes} / NO ${before.no}`);
  if (before.no <= 0) throw new Error("REFUSED: no winning NO balance to convert");

  // --- simulate + parse the Settled log BEFORE sending ---
  const ix = await buildClaimWinnings(client.ctx, { signer: keypair.publicKey, market: marketPda });
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  const simTx = new Transaction({ feePayer: keypair.publicKey, blockhash, lastValidBlockHeight: 0 });
  simTx.add(ix);
  const sim = await conn.simulateTransaction(simTx);
  if (sim.value.err) throw new Error(`simulation FAILED: ${JSON.stringify(sim.value.err)} — no tx sent`);
  const settledLine = (sim.value.logs || []).find((l) => /Settled:/.test(l));
  console.log(`sim logs : ${settledLine || "(no Settled line)"}`);
  const mm = /Settled:\s*(\d+)\s*USDC paid,\s*(\d+)\s*losing burned/.exec(settledLine || "");
  if (!mm) throw new Error("REFUSED: simulation did not produce a parseable Settled line — not sending blind");
  const simPaidRaw = Number(mm[1]);
  const simBurnedRaw = Number(mm[2]);
  const expectedPaidRaw = Math.round(before.no * 1e6);
  console.log(`sim payout: ${simPaidRaw / 1e6} mUSDC (expected ${before.no}); losing to burn: ${simBurnedRaw / 1e6} YES`);
  if (Math.abs(simPaidRaw - expectedPaidRaw) > 1000) {
    throw new Error(`REFUSED: simulated payout ${simPaidRaw} != expected ${expectedPaidRaw} raw units — investigate before sending`);
  }

  // --- send ---
  let sig;
  try {
    sig = await client.send.claimWinnings(marketPda);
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

  const after = await readAll(conn, a, keypair.publicKey);
  const txDetail = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0 });
  const fee = txDetail?.meta?.fee ?? null;
  const settledReal = (txDetail?.meta?.logMessages || []).find((l) => /Settled:/.test(l));
  console.log(`after    : SOL ${after.sol} / mUSDC ${after.musdc} / YES ${after.yes} / NO ${after.no}`);
  console.log(`tx log   : ${settledReal}`);
  console.log(`fee      : ${fee} lamports (baseline ${BASE_FEE_LAMPORTS})`);
  const musdcGain = after.musdc - before.musdc;
  if (Math.abs(musdcGain - before.no) > 0.001) {
    throw new Error(`VERIFICATION FAILED: mUSDC gain ${musdcGain} != NO balance ${before.no}`);
  }
  console.log(`verified : mUSDC +${musdcGain} = NO balance converted; YES+NO burned`);

  let log = {};
  try { log = JSON.parse(fs.readFileSync(LOG_PATH, "utf8")); } catch { log = { step: "claim", market: PDA }; }
  log.claimWinnings2 = {
    outcome: "SENT_FINALIZED",
    purpose: "convert LP-claimed NO (54.899999) to mUSDC; burn residual YES",
    signature: sig,
    explorer: lib.solscanTxUrl(sig),
    slot: st.slot,
    feeLamports: fee,
    musdcReceived: musdcGain,
    programLog: settledReal || null,
    balancesBefore: before,
    balancesAfter: after,
  };
  log.after = after;
  log.at = new Date().toISOString();
  fs.writeFileSync(LOG_PATH, JSON.stringify(log, null, 2) + "\n");
  const registry = lib.loadRegistry();
  const entry = registry.markets.find((x) => x.pda === PDA);
  if (entry) {
    entry.status = "claimed";
    entry.claimWinnings2Tx = sig;
    entry.musdcRecovered = after.musdc;
  }
  lib.saveRegistry(registry);
  console.log("recorded : logs-step4-claim.json + keeper/markets.json");
  process.exit(0);
}
main().catch((e) => { console.error("claim-winnings-2 failed:", e.message || e); process.exit(1); });
