// STRIKE — claim LP residuals after resolution (DEVNET ONLY).
// The LP residual claim ("Claim pending YES+NO residuals accrued to an LP
// position. Allowed at any time, including after resolution.") needs the
// builder's YES/NO token accounts to exist — claimWinnings closed them
// (burned the losing YES + closed both ATAs). This script re-creates any
// missing ATAs first (standard Associated Token Program creation, rent
// ~0.00204 SOL each), then simulates + sends claimLpResiduals, polls HTTPS
// for finalization, and reports the balances after.
// Usage: node scripts/claim-lp-residuals.cjs <marketPda>
// Updates logs-step4-claim.json + keeper/markets.json.
"use strict";
const fs = require("fs");
const { PublicKey, Transaction } = require("@solana/web3.js");
const {
  getAssociatedTokenAddress,
  createAssociatedTokenAccountInstruction,
} = require("@solana/spl-token");
const { buildClaimLpResiduals } = require("@pm-amm/sdk");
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

async function sendTx(conn, keypair, ixs, label) {
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: keypair.publicKey, blockhash, lastValidBlockHeight: 0 });
  tx.add(...ixs);
  const sim = await conn.simulateTransaction(tx);
  if (sim.value.err) throw new Error(`${label} simulation FAILED: ${JSON.stringify(sim.value.err)} — no tx sent`);
  console.log(`${label} simulate OK`);
  tx.sign(keypair);
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false });
  console.log(`${label} sent: ${sig}`);
  const st = await pollSig(conn, sig);
  console.log(`${label} FINALIZED slot ${st.slot} err=${JSON.stringify(st.err)}`);
  const detail = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0 });
  return { signature: sig, slot: st.slot, fee: detail?.meta?.fee ?? null };
}

async function main() {
  if (!PDA) { console.error("usage: node scripts/claim-lp-residuals.cjs <marketPda>"); process.exit(1); }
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
  if (!a.resolved) throw new Error("REFUSED: market not resolved yet");

  const before = await readAll(conn, a, keypair.publicKey);
  console.log(`before   : SOL ${before.sol} / mUSDC ${before.musdc} / YES ${before.yes} / NO ${before.no}`);

  // --- re-create YES/NO ATAs closed by claimWinnings ---
  const ataCreations = [];
  for (const [label, mint] of [["YES", a.yesMint], ["NO", a.noMint]]) {
    const ata = await getAssociatedTokenAddress(mint, keypair.publicKey);
    const info = await conn.getAccountInfo(ata);
    if (!info) {
      console.log(`${label} ATA missing (closed by claimWinnings) — re-creating ${ata.toBase58()}`);
      ataCreations.push(createAssociatedTokenAccountInstruction(keypair.publicKey, ata, keypair.publicKey, mint));
    } else {
      console.log(`${label} ATA exists`);
    }
  }
  let ataTx = null;
  if (ataCreations.length > 0) {
    const solBeforeAta = await conn.getBalance(keypair.publicKey);
    ataTx = await sendTx(conn, keypair, ataCreations, "create-atas");
    const solAfterAta = await conn.getBalance(keypair.publicKey);
    ataTx.rentLockedSol = (solBeforeAta - solAfterAta) / 1e9;
    console.log(`ATA rent locked: ${ataTx.rentLockedSol} SOL (refundable if the ATAs are closed later)`);
  }

  // --- claim LP residuals ---
  const ix = await buildClaimLpResiduals(client.ctx, { signer: keypair.publicKey, market: marketPda });
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  const simTx = new Transaction({ feePayer: keypair.publicKey, blockhash, lastValidBlockHeight: 0 });
  simTx.add(ix);
  const sim = await conn.simulateTransaction(simTx);
  if (sim.value.err) throw new Error(`claimLpResiduals simulation FAILED: ${JSON.stringify(sim.value.err)} — no tx sent`);
  console.log(`claimLpResiduals simulate OK (units=${sim.value.unitsConsumed})`);
  if (sim.value.logs) console.log(`sim logs : ${sim.value.logs.join(" | ").slice(0, 500)}`);

  let sig;
  try {
    sig = await client.send.claimLpResiduals(marketPda);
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
  console.log(`after    : SOL ${after.sol} / mUSDC ${after.musdc} / YES ${after.yes} / NO ${after.no}`);
  console.log(`delta    : mUSDC ${after.musdc - before.musdc >= 0 ? "+" : ""}${after.musdc - before.musdc} / YES ${after.yes - before.yes >= 0 ? "+" : ""}${after.yes - before.yes} / NO ${after.no - before.no >= 0 ? "+" : ""}${after.no - before.no}`);
  console.log(`fee      : ${fee} lamports (baseline ${BASE_FEE_LAMPORTS})`);
  if (txDetail?.meta?.logMessages) {
    const relevant = txDetail.meta.logMessages.filter((l) => /ClaimLp|Residual|Settled|paid/i.test(l));
    relevant.forEach((l) => console.log(`tx log   : ${l}`));
  }

  // --- record (merge into step-4 log) ---
  let log = {};
  try { log = JSON.parse(fs.readFileSync(LOG_PATH, "utf8")); } catch { log = { step: "claim", market: PDA }; }
  log.claimLpResiduals = {
    outcome: "SENT_FINALIZED",
    ataRecreatedTx: ataTx,
    signature: sig,
    explorer: lib.solscanTxUrl(sig),
    slot: st.slot,
    feeLamports: fee,
    musdcReceived: after.musdc - before.musdc,
    yesReceived: after.yes - before.yes,
    noReceived: after.no - before.no,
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
    entry.claimWinningsTx = log.claimWinnings?.signature || entry.claimWinningsTx;
    entry.claimLpTx = sig;
    entry.musdcRecovered = after.musdc;
  }
  lib.saveRegistry(registry);
  console.log("recorded : logs-step4-claim.json + keeper/markets.json");
}
main().catch((e) => { console.error("claim-lp-residuals failed:", e.message || e); process.exit(1); });
