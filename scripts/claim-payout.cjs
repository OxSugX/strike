// STRIKE — claim the payout after resolution (DEVNET ONLY).
// Two claims, in order:
//   A. claimWinnings — 1 mUSDC per WINNING (NO) token held. The builder
//      holds 0 NO, so this is expected to fail simulation (nothing to
//      claim); that outcome is recorded, no tx is sent for it.
//   B. claimLpResiduals — the LP's share of the vault's remaining
//      collateral. The builder seeded the market (50 mUSDC) and is the
//      sole LP (1 trade, 1 user), so this is the real payout.
// Each claim simulates first; a failed simulation sends nothing.
// Usage: node scripts/claim-payout.cjs <marketPda>
// Writes logs-step4-claim.json + updates keeper/markets.json.
"use strict";
const fs = require("fs");
const { PublicKey, Transaction } = require("@solana/web3.js");
const { getAssociatedTokenAddress } = require("@solana/spl-token");
const { buildClaimWinnings, buildClaimLpResiduals } = require("@pm-amm/sdk");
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

async function readAll(conn, market, owner) {
  return {
    sol: (await conn.getBalance(owner)) / 1e9,
    musdc: (await tokenBalance(conn, lib.MUSDC_MINT, owner)).uiAmount,
    yes: (await tokenBalance(conn, market.yesMint, owner)).uiAmount,
    no: (await tokenBalance(conn, market.noMint, owner)).uiAmount,
  };
}

async function simulate(conn, keypair, ix, label) {
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: keypair.publicKey, blockhash, lastValidBlockHeight: 0 });
  tx.add(ix);
  const sim = await conn.simulateTransaction(tx);
  if (sim.value.err) return { ok: false, err: JSON.stringify(sim.value.err), logs: sim.value.logs || [] };
  return { ok: true, units: sim.value.unitsConsumed, logs: sim.value.logs || [] };
}

async function sendAndPoll(client, conn, sendFn, label) {
  let sig;
  try {
    sig = await sendFn();
    console.log(`${label} sent: ${sig}`);
  } catch (e) {
    if (e.signature) {
      console.log(`${label} confirm timed out (known VM ws issue), polling sig ${e.signature}...`);
      sig = e.signature;
    } else throw e;
  }
  const st = await pollSig(conn, sig);
  console.log(`${label} FINALIZED slot ${st.slot} err=${JSON.stringify(st.err)}`);
  console.log(`${label} tx: ${sig}  ${lib.solscanTxUrl(sig)}`);
  const detail = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0 });
  return { signature: sig, slot: st.slot, fee: detail?.meta?.fee ?? null, logs: detail?.meta?.logMessages ?? [] };
}

async function main() {
  if (!PDA) { console.error("usage: node scripts/claim-payout.cjs <marketPda>"); process.exit(1); }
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

  const result = {
    step: "claim",
    market: PDA,
    marketId: a.marketId.toString(),
    name,
    before,
    claimWinnings: null,
    claimLpResiduals: null,
    after: null,
    at: new Date().toISOString(),
  };

  // --- A. winner payout (expected: nothing — builder holds 0 NO) ---
  console.log("--- A. claimWinnings (winning NO tokens) ---");
  const ixA = await buildClaimWinnings(client.ctx, { signer: keypair.publicKey, market: marketPda });
  const simA = await simulate(conn, keypair, ixA, "claimWinnings");
  if (!simA.ok) {
    console.log(`claimWinnings simulation FAILED: ${simA.err} — no tx sent (expected: builder holds 0 NO)`);
    result.claimWinnings = { outcome: "NOTHING_TO_CLAIM", simulationError: simA.err, signature: null };
  } else {
    console.log(`claimWinnings simulate OK (units=${simA.units})`);
    const r = await sendAndPoll(client, conn, () => client.send.claimWinnings(marketPda), "claimWinnings");
    const mid = await readAll(conn, a, keypair.publicKey);
    result.claimWinnings = { outcome: "SENT", ...r, musdcReceived: mid.musdc - before.musdc, balancesAfter: mid };
    console.log(`claimWinnings mUSDC received: +${result.claimWinnings.musdcReceived}`);
  }

  // --- B. LP residual payout (the real payout: 50 mUSDC seed) ---
  console.log("--- B. claimLpResiduals (LP seed + fees) ---");
  const midBefore = result.claimWinnings?.balancesAfter || before;
  const ixB = await buildClaimLpResiduals(client.ctx, { signer: keypair.publicKey, market: marketPda });
  const simB = await simulate(conn, keypair, ixB, "claimLpResiduals");
  if (!simB.ok) throw new Error(`claimLpResiduals simulation FAILED: ${simB.err} — STOPPED, no tx sent`);
  console.log(`claimLpResiduals simulate OK (units=${simB.units})`);
  if (simB.logs.length) console.log(`sim logs : ${simB.logs.join(" | ").slice(0, 400)}`);
  const rB = await sendAndPoll(client, conn, () => client.send.claimLpResiduals(marketPda), "claimLpResiduals");
  const after = await readAll(conn, a, keypair.publicKey);
  result.claimLpResiduals = { outcome: "SENT", ...rB, musdcReceived: after.musdc - midBefore.musdc, balancesAfter: after };
  result.after = after;
  console.log(`claimLpResiduals mUSDC received: +${result.claimLpResiduals.musdcReceived}`);
  console.log(`after     : SOL ${after.sol} / mUSDC ${after.musdc} / YES ${after.yes} / NO ${after.no}`);
  console.log(`fee B    : ${rB.fee} lamports (baseline ${BASE_FEE_LAMPORTS})`);

  fs.writeFileSync(`${__dirname}/../logs-step4-claim.json`, JSON.stringify(result, null, 2) + "\n");
  const registry = lib.loadRegistry();
  const entry = registry.markets.find((x) => x.pda === PDA);
  if (entry) {
    entry.status = "claimed";
    if (result.claimWinnings?.signature) entry.claimWinningsTx = result.claimWinnings.signature;
    if (rB.signature) entry.claimLpTx = rB.signature;
    entry.musdcRecovered = after.musdc;
  }
  lib.saveRegistry(registry);
  console.log("recorded : logs-step4-claim.json + keeper/markets.json");
}
main().catch((e) => { console.error("claim-payout failed:", e.message || e); process.exit(1); });
