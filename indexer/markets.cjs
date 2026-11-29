// STRIKE indexer — market identification (CJS mirror of src/lib/markets.ts).
// A market is STRIKE's when EITHER:
//   (a) its on-chain authority is the STRIKE builder wallet, or
//   (b) its name matches the keeper naming pattern.
// Both must be true for a market the keeper created; (a) is the strong
// signal (names can collide — the devnet program is shared), (b) catches
// a market if the builder wallet ever rotates. A market matching NEITHER
// is not STRIKE's and is never counted as STRIKE traction.
"use strict";

const { PublicKey } = require("@solana/web3.js");

/** Builder wallet pubkey (public address only — never a secret). Overridable via STRIKE_BUILDER_WALLET. Derived from keeper/.devnet-wallet.json on 29 Nov 2026. */
const DEFAULT_BUILDER_WALLET = "6o6TWUWrAmNh2DRGBc2NUAuZPcvuc2ii1aPXDXHiZGua";

function getBuilderWallet() {
  return process.env.STRIKE_BUILDER_WALLET || DEFAULT_BUILDER_WALLET;
}

function decodeName(bytes) {
  const end = bytes.indexOf(0);
  const slice = end === -1 ? bytes : bytes.slice(0, end);
  return new TextDecoder().decode(new Uint8Array(slice));
}

/** Keeper names STRIKE markets "Will SOL close above $72.5 by Dec 4 21:00 UTC?" */
function parseStrikeName(name) {
  const m = /^Will (SOL|BTC) close above \$([\d.]+) by (.+) UTC\?$/.exec(name);
  if (!m) return null;
  return { asset: m[1], strike: Number(m[2]) };
}

function isStrikeMarket(pda, account) {
  const name = decodeName(account.name);
  const parsed = parseStrikeName(name);
  const authority = account.authority instanceof PublicKey
    ? account.authority.toBase58()
    : String(account.authority);
  return {
    isStrike: authority === getBuilderWallet() || parsed !== null,
    byAuthority: authority === getBuilderWallet(),
    byName: parsed !== null,
    name,
    asset: parsed?.asset ?? null,
    strike: parsed?.strike ?? null,
    authority,
  };
}

module.exports = { DEFAULT_BUILDER_WALLET, getBuilderWallet, decodeName, parseStrikeName, isStrikeMarket };
