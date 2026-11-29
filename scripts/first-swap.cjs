// STRIKE — first test swap (DEVNET ONLY).
// Buys YES once (5 mUSDC) on a given market PDA and verifies finalization via
// HTTPS polling (WebSocket confirm fails from this VM — see AGENTS.md).
// Usage: node scripts/first-swap.cjs <marketPda> [amountMicroUsdc]
// Writes the swap into keeper/markets.json (firstSwapTx) when the market is listed there.
"use strict";
const { PublicKey, Connection } = require("@solana/web3.js");
const lib = require("../keeper/lib.cjs");
const PDA = "DY4F9FybPf6UMeQVAeXFu8Co1TM3vzQViVJGGYdy6SuT";
const CREATE_TX = "2LhoQxtJLz6fSYi9KPxhGZXawvro89Zg4mJZhyHnqFunBMWqBBA1umHg25QJ8SvRugXDpuDHauvWi2D3zff8cVib";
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
  const { client, keypair } = lib.builderClient();
  const conn = lib.connection();
  const marketPda = new PublicKey(PDA);
  // fetch market account for yesMint + marketId
  const all = await client.fetchAllMarkets(443);
  const m = all.find((x) => x.publicKey.equals(marketPda));
  if (!m) throw new Error("market not found in fetchAllMarkets");
  const yesMint = m.account.yesMint.toBase58();
  const marketId = m.account.marketId.toString();
  const name = Buffer.from(m.account.name).toString("utf8").replace(/\0.*$/, "");
  console.log(`market #${marketId}  ${name}`);
  console.log(`yesMint: ${yesMint}`);
  // YES balance before
  const before = await conn.getTokenAccountsByOwner(keypair.publicKey, { mint: new PublicKey(yesMint) }, { encoding: "jsonParsed" });
  console.log(`YES token accounts before: ${before.value.length}`);
  // swap 5 mUSDC -> YES
  const amountInMicro = 5_000_000;
  const minOut = Math.floor(((amountInMicro * 0.98) / 0.5) * 0.5);
  console.log(`swapping 5 mUSDC usdcToYes (minOut ${minOut})...`);
  let swapSig;
  try {
    swapSig = await client.send.swap(marketPda, "usdcToYes", amountInMicro, minOut);
    console.log(`swap returned: ${swapSig}`);
  } catch (e) {
    if (e.signature) {
      console.log(`confirm timed out (known VM ws issue), polling sig ${e.signature}...`);
      swapSig = e.signature;
    } else throw e;
  }
  const st = await pollSig(conn, swapSig);
  console.log(`swap FINALIZED slot ${st.slot} err=${JSON.stringify(st.err)}`);
  console.log(`swap tx ${swapSig}  ${lib.solscanTxUrl(swapSig)}`);
  // YES balance after
  const after = await conn.getTokenAccountsByOwner(keypair.publicKey, { mint: new PublicKey(yesMint) }, { encoding: "jsonParsed" });
  for (const a of after.value) {
    console.log(`YES balance: ${a.account.data.parsed.info.tokenAmount.uiAmount} (ATA ${a.pubkey.toBase58()})`);
  }
  // mUSDC balance after
  const usdc = await conn.getTokenAccountsByOwner(keypair.publicKey, { mint: lib.MUSDC_MINT }, { encoding: "jsonParsed" });
  for (const a of usdc.value) {
    console.log(`mUSDC balance: ${a.account.data.parsed.info.tokenAmount.uiAmount}`);
  }
  const sol = await conn.getBalance(keypair.publicKey);
  console.log(`SOL balance: ${sol / 1e9}`);
  // registry
  const registry = lib.loadRegistry();
  registry.markets.push({
    pda: PDA,
    marketId: Number(marketId),
    name,
    asset: "BTC",
    strike: 60800,
    expiryTs: Number(m.account.endTs.toString()),
    pythFeedId: lib.PYTH_FEEDS.BTC.id,
    status: "open",
    createdAt: new Date().toISOString(),
    createTx: CREATE_TX,
    firstSwapTx: swapSig,
  });
  lib.saveRegistry(registry);
  console.log("registry saved: keeper/markets.json");
}
main().catch((e) => { console.error("first-swap failed:", e.message || e); process.exit(1); });
