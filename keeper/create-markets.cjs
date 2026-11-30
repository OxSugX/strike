// STRIKE keeper — create-markets job (DEVNET ONLY).
// Fetches SOL/BTC from Pyth, computes strikes (±1% / ±2% / ±5%), and creates
// a 6h binary market per asset when fewer than 3 live markets exist for it.
// Usage: node keeper/create-markets.cjs [--dry-run]
// The keeper never holds user funds; it only spends the builder wallet's
// mock USDC on seed liquidity (capped at $250/market).
"use strict";

const { PublicKey } = require("@solana/web3.js");
const lib = require("./lib.cjs");

const MAX_SEED_USDC = 250;
const MIN_LIVE_PER_ASSET = 3;
const DURATION_SECS = 6 * 60 * 60; // 6h

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const { client, keypair } = lib.builderClient();
  console.log(`Builder wallet: ${keypair.publicKey.toBase58()}`);

  const prices = await lib.fetchStrikePrices();
  console.log(
    `Pyth: SOL $${prices.SOL.price.toFixed(2)}  BTC $${prices.BTC.price.toFixed(2)}`,
  );

  // Live markets on-chain (unresolved, not expired).
  const all = await client.fetchAllMarkets(443);
  const now = Math.floor(Date.now() / 1000);
  const live = all.filter(
    (m) => !m.account.resolved && Number(m.account.endTs.toString()) > now,
  );
  console.log(`Live markets on devnet: ${live.length}`);

  const registry = lib.loadRegistry();
  let created = 0;

  const builder = keypair.publicKey.toBase58();
  for (const asset of ["SOL", "BTC"]) {
    // STRIKE-only filter: the pm-AMM program is shared, so fetchAllMarkets
    // returns other builders' markets too — including foreign markets that
    // reuse the "Will X close above $..." name pattern (found 30 Nov: 3
    // foreign live markets per asset matched the name pattern). Count ONLY
    // markets whose on-chain authority is the builder wallet AND whose
    // name matches the keeper pattern. (Name-only filtering over-counts;
    // the old "SOL >"/"SOL <" prefix filter under-counted STRIKE and
    // counted foreign "SOL < ..." markets — both wrong.)
    const liveForAsset = live.filter((m) => {
      const authority =
        m.account.authority instanceof PublicKey
          ? m.account.authority.toBase58()
          : String(m.account.authority);
      const name = Buffer.from(m.account.name).toString("utf8").replace(/\0.*$/, "");
      return authority === builder && name.startsWith(`Will ${asset} close above $`);
    });
    if (liveForAsset.length >= MIN_LIVE_PER_ASSET) {
      console.log(`${asset}: ${liveForAsset.length} live — skipping.`);
      continue;
    }

    // Pick the ±2% strike above the current price (the most traded level).
    const strike = lib.roundStrike(asset, prices[asset].price, 2);
    const expiry = new Date((now + DURATION_SECS) * 1000);
    const expiryLabel = expiry.toISOString().slice(0, 16).replace("T", " ");
    const name = `Will ${asset} close above $${strike} by ${expiryLabel} UTC?`;
    if (Buffer.byteLength(name, "utf8") > 64) {
      throw new Error(`Market name too long (${name.length}): ${name}`);
    }

    console.log(`${asset}: creating "${name}" (seed 50 mUSDC, 6h)`);
    if (dryRun) {
      console.log("  [dry-run] skipped on-chain create.");
      continue;
    }

    const { marketId, marketPda, signature } = await client.send.createMarket({
      name,
      durationSecs: DURATION_SECS,
      initialPriceBps: 5000,
      depositUsdc: 50,
    });
    console.log(`  market #${marketId}  PDA ${marketPda}`);
    console.log(`  tx ${signature}  ${lib.solscanTxUrl(signature)}`);

    registry.markets.push({
      pda: marketPda,
      marketId,
      name,
      asset,
      strike,
      expiryTs: now + DURATION_SECS,
      pythFeedId: lib.PYTH_FEEDS[asset].id,
      status: "open",
      createdAt: new Date().toISOString(),
      createTx: signature,
    });
    created += 1;
  }

  if (created > 0) lib.saveRegistry(registry);
  console.log(`Done. Created ${created} market(s).`);
}

main().catch((e) => {
  console.error("create-markets failed:", e);
  process.exit(1);
});
