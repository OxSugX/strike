// STRIKE keeper — shared helpers (CommonJS; @anchor-lang/core is CJS).
// DEVNET ONLY. The builder keypair is a throwaway devnet wallet created by
// scripts/devnet-setup.cjs and stored in keeper/.devnet-wallet.json (gitignored).
// It holds only mock USDC + devnet SOL — nothing of real value.
"use strict";

const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");

const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const MUSDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const DEVNET_RPC = "https://api.devnet.solana.com";
const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";
const HERMES_URL = "https://hermes.pyth.network";

const PYTH_FEEDS = {
  SOL: {
    id: "0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
    symbol: "SOL/USD",
  },
  BTC: {
    id: "0xe62df6c8b4a85fe1a67db44dc12de5db330f7a66b72dc658afedf0f4a415b43",
    symbol: "BTC/USD",
  },
};

const KEEPER_DIR = __dirname;
const WALLET_PATH = path.join(KEEPER_DIR, ".devnet-wallet.json");
const REGISTRY_PATH = path.join(KEEPER_DIR, "markets.json");

function connection() {
  return new Connection(DEVNET_RPC, "confirmed");
}

/** Load the builder keypair (throws if scripts/devnet-setup.cjs hasn't run). */
/* web3.js v1: Keypair.fromSecretKey() is synchronous. */
function loadBuilderKeypair() {
  const raw = JSON.parse(fs.readFileSync(WALLET_PATH, "utf8"));
  return Keypair.fromSecretKey(Uint8Array.from(raw.secretKey));
}

/** PmAmmClient signed by the builder keypair. */
function builderClient() {
  const keypair = loadBuilderKeypair();
  const provider = new AnchorProvider(connection(), new Wallet(keypair), {
    commitment: "confirmed",
  });
  return { client: PmAmmClient.fromProvider(provider, PROGRAM_ID, MUSDC_MINT), keypair };
}

/** Read-only client (no signing). */
function readOnlyClient() {
  const provider = new AnchorProvider(
    connection(),
    { publicKey: PublicKey.default },
    { commitment: "confirmed" },
  );
  return PmAmmClient.fromProvider(provider, PROGRAM_ID, MUSDC_MINT);
}

const COINGECKO_URL =
  "https://api.coingecko.com/api/v3/simple/price?ids=solana,bitcoin&vs_currencies=usd";

/** CoinGecko fallback (free, no key). Returns { SOL: {price, publishTime}, BTC: {...} }. */
async function fetchCoinGeckoPrices() {
  const res = await fetch(COINGECKO_URL);
  if (!res.ok) throw new Error(`CoinGecko ${res.status}`);
  const data = await res.json();
  const sol = data?.solana?.usd;
  const btc = data?.bitcoin?.usd;
  if (typeof sol !== "number" || typeof btc !== "number")
    throw new Error("CoinGecko missing SOL/BTC price");
  const now = Math.floor(Date.now() / 1000);
  return {
    SOL: { price: sol, conf: 0, publishTime: now },
    BTC: { price: btc, conf: 0, publishTime: now },
  };
}

/**
 * Latest SOL + BTC prices. Primary Pyth Hermes; fallback CoinGecko.
 * Hermes price endpoints started returning 401 on 29 Nov 2026, so the
 * fallback is what the keeper actually uses until on-chain Pyth reads land.
 */
async function fetchStrikePrices() {
  try {
    const ids = [PYTH_FEEDS.SOL.id, PYTH_FEEDS.BTC.id];
    const url = `${HERMES_URL}/v2/updates/price/latest?${ids.map((id) => `ids[]=${id}`).join("&")}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Hermes ${res.status}`);
    const data = await res.json();
    const out = {};
    for (const parsed of data?.parsed ?? []) {
      const p = parsed.price;
      const key = parsed.id === PYTH_FEEDS.SOL.id ? "SOL" : "BTC";
      out[key] = {
        price: Number(p.price) * 10 ** p.expo,
        conf: Number(p.conf) * 10 ** p.expo,
        publishTime: p.publish_time,
      };
    }
    if (!out.SOL || !out.BTC) throw new Error("Missing SOL or BTC price from Hermes");
    return out;
  } catch (e) {
    console.warn("Hermes failed, using CoinGecko fallback:", e.message);
    return fetchCoinGeckoPrices();
  }
}

/** Round a price to a clean strike level. */
function roundStrike(asset, price, pct) {
  const target = price * (1 + pct / 100);
  if (asset === "SOL") return Math.round(target * 2) / 2;
  return Math.round(target / 100) * 100;
}

/** Market registry (keeper/markets.json). */
function loadRegistry() {
  try {
    return JSON.parse(fs.readFileSync(REGISTRY_PATH, "utf8"));
  } catch {
    return { markets: [] };
  }
}

function saveRegistry(registry) {
  const tmp = `${REGISTRY_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(registry, null, 2) + "\n");
  fs.renameSync(tmp, REGISTRY_PATH);
}

function solscanTxUrl(signature) {
  return `https://solscan.io/tx/${signature}?cluster=devnet`;
}

module.exports = {
  PROGRAM_ID,
  MUSDC_MINT,
  DEVNET_RPC,
  FAUCET_URL,
  HERMES_URL,
  PYTH_FEEDS,
  WALLET_PATH,
  REGISTRY_PATH,
  connection,
  loadBuilderKeypair,
  builderClient,
  readOnlyClient,
  fetchStrikePrices,
  roundStrike,
  loadRegistry,
  saveRegistry,
  solscanTxUrl,
};
