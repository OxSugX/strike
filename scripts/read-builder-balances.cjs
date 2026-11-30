// STRIKE — builder balance read (READ-ONLY).
// Works around the web3.js jsonParsed validation bug ("Expected a Buffer
// instance, but received: [object Object]") by reading balances via
// getTokenAccountBalance on the derived ATAs (no account.data parsing).
// Usage: NODE_USE_ENV_PROXY=1 node scripts/read-builder-balances.cjs <marketPda>
"use strict";
const { PublicKey } = require("@solana/web3.js");
const { getAssociatedTokenAddress } = require("@solana/spl-token");
const { PmAmmClient } = require("@pm-amm/sdk");
const { createConnection, withBackoff } = require("../indexer/rpc.cjs");
const lib = require("../keeper/lib.cjs");

const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const MUSDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const BUILDER = new PublicKey("6o6TWUWrAmNh2DRGBc2NUAuZPcvuc2ii1aPXDXHiZGua");

async function ataBalance(conn, mint) {
  const ata = await getAssociatedTokenAddress(mint, BUILDER);
  try {
    const b = await withBackoff(() => conn.getTokenAccountBalance(ata), `getTokenAccountBalance ${mint.toBase58().slice(0, 8)}`);
    return { ata: ata.toBase58(), uiAmount: b.value.uiAmount, raw: b.value.amount, decimals: b.value.decimals, exists: true };
  } catch (e) {
    if (/could not find account/i.test(e.message || "")) return { ata: ata.toBase58(), uiAmount: 0, raw: "0", decimals: null, exists: false };
    throw e;
  }
}

async function main() {
  const pda = new PublicKey(process.argv[2]);
  const conn = createConnection();
  const client = PmAmmClient.readOnly(conn, PROGRAM_ID, MUSDC_MINT);
  const all = await withBackoff(() => client.fetchAllMarkets(443), "fetchAllMarkets");
  const m = all.find((x) => x.publicKey.equals(pda));
  if (!m) throw new Error("market not found");
  const a = m.account;
  const name = Buffer.from(a.name).toString("utf8").replace(/\0.*$/, "");
  const sol = await conn.getBalance(BUILDER);
  const yes = await ataBalance(conn, a.yesMint);
  const no = await ataBalance(conn, a.noMint);
  const usdc = await ataBalance(conn, MUSDC_MINT);
  const out = {
    market: pda.toBase58(),
    name,
    marketId: a.marketId.toString(),
    resolved: Boolean(a.resolved),
    winningSide: Boolean(a.resolved) ? Number(a.winningSide) : null,
    builder: BUILDER.toBase58(),
    sol: sol / 1e9,
    musdc: usdc,
    yes: { mint: a.yesMint.toBase58(), ...yes },
    no: { mint: a.noMint.toBase58(), ...no },
    rpc: process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com",
  };
  console.log(JSON.stringify(out, null, 2));
}
main().catch((e) => { console.error("[balances] FATAL:", e.message || e); process.exit(1); });
