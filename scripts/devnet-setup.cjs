// STRIKE — devnet setup (DEVNET ONLY, run once).
// 1. Creates a throwaway devnet builder keypair (keeper/.devnet-wallet.json, mode 600).
// 2. Funds it via the pm-AMM faucet (1,000 mUSDC + SOL drip).
// 3. Creates the first STRIKE market on devnet (1h, 50 mUSDC seed).
// 4. Buys YES once (5 mUSDC) to prove the trade path.
// Nothing here touches mainnet or real money. The keypair holds only test funds.
// Usage: node scripts/devnet-setup.cjs
"use strict";

const fs = require("fs");
const { Keypair, PublicKey, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const lib = require("../keeper/lib.cjs");

async function main() {
  const conn = lib.connection();

  // 1. Throwaway devnet keypair (refuse to overwrite an existing one).
  if (fs.existsSync(lib.WALLET_PATH)) {
    console.log(`Builder wallet already exists: ${lib.WALLET_PATH}`);
  } else {
    // web3.js v1: Keypair.generate() is synchronous.
    const kp = Keypair.generate();
    fs.writeFileSync(
      lib.WALLET_PATH,
      JSON.stringify({ secretKey: Array.from(kp.secretKey) }) + "\n",
      { mode: 0o600 },
    );
    console.log(`Created builder wallet: ${kp.publicKey.toBase58()}`);
    console.log(`  (devnet only, stored at ${lib.WALLET_PATH}, mode 600)`);
  }
  const { client, keypair } = lib.builderClient();
  const pubkey = keypair.publicKey.toBase58();

  // 2. Faucet: 1,000 mUSDC + SOL drip (1 claim/wallet/hour).
  console.log("Calling pm-AMM faucet…");
  const fres = await fetch(lib.FAUCET_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: pubkey }),
  });
  const fdata = await fres.json();
  console.log(`  faucet: ${JSON.stringify(fdata)}`);
  if (!fres.ok || !fdata.ok) {
    throw new Error(`Faucet failed: ${JSON.stringify(fdata)}`);
  }

  // 3. SOL balance — top up via devnet airdrop if the faucet didn't drip any.
  let sol = await conn.getBalance(keypair.publicKey);
  console.log(`  SOL balance: ${sol / LAMPORTS_PER_SOL}`);
  if (sol < 0.05 * LAMPORTS_PER_SOL) {
    console.log("Requesting devnet SOL airdrop (1 SOL)…");
    try {
      const sig = await conn.requestAirdrop(keypair.publicKey, LAMPORTS_PER_SOL);
      await conn.confirmTransaction(sig, "confirmed");
      sol = await conn.getBalance(keypair.publicKey);
      console.log(`  SOL balance after airdrop: ${sol / LAMPORTS_PER_SOL}`);
    } catch (e) {
      console.log(`  Airdrop failed (rate-limited?): ${e.message} — continuing anyway.`);
    }
  }

  // 4. First market: SOL ±2% strike, 1h duration (expires soon, for resolution testing).
  const prices = await lib.fetchStrikePrices();
  const strike = lib.roundStrike("SOL", prices.SOL.price, 2);
  const now = Math.floor(Date.now() / 1000);
  const expiry = new Date((now + 3600) * 1000);
  const expiryLabel = expiry.toISOString().slice(0, 16).replace("T", " ");
  const name = `Will SOL close above $${strike} by ${expiryLabel} UTC?`;
  console.log(`Creating market: "${name}"`);
  const { marketId, marketPda, signature } = await client.send.createMarket({
    name,
    durationSecs: 3600,
    initialPriceBps: 5000,
    depositUsdc: 50,
  });
  console.log(`  market #${marketId}  PDA ${marketPda}`);
  console.log(`  create tx ${signature}  ${lib.solscanTxUrl(signature)}`);

  // 5. Buy YES once (5 mUSDC) to prove the trade path.
  const amountInMicro = 5_000_000;
  const minOut = Math.floor(((amountInMicro * 0.98) / 0.5) * 0.5);
  const swapSig = await client.send.swap(
    new PublicKey(marketPda),
    "usdcToYes",
    amountInMicro,
    minOut,
  );
  console.log(`  swap tx ${swapSig}  ${lib.solscanTxUrl(swapSig)}`);

  // 6. Record in the registry.
  const registry = lib.loadRegistry();
  registry.markets.push({
    pda: marketPda,
    marketId,
    name,
    asset: "SOL",
    strike,
    expiryTs: now + 3600,
    pythFeedId: lib.PYTH_FEEDS.SOL.id,
    status: "open",
    createdAt: new Date().toISOString(),
    createTx: signature,
    firstSwapTx: swapSig,
  });
  lib.saveRegistry(registry);

  console.log("\nDone. First market live on devnet:");
  console.log(`  Market: https://pm-amm-devnet.vercel.app (search ${marketPda.slice(0, 8)}…)`);
  console.log(`  Registry: keeper/markets.json`);
}

main().catch((e) => {
  console.error("devnet-setup failed:", e);
  process.exit(1);
});
