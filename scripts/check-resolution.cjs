// STRIKE — Pyth resolution check (READ-ONLY, no signing, no transactions).
//
// Checks whether a STRIKE market resolved on-chain and whether the
// on-chain outcome matches the Pyth price at expiry.
//
//   node scripts/check-resolution.cjs <marketPda> [--json]
//   # from the VM: NODE_USE_ENV_PROXY=1 node scripts/check-resolution.cjs <marketPda>
//
// DO NOT RUN FOR A VERDICT BEFORE THE MARKET'S EXPIRY — the outcome is
// only meaningful after endTs. (Running it early is harmless: it is
// read-only and reports NOT_YET_EXPIRED, but the outcome it prints
// before expiry is not the resolution.)
//
// Target market: DY4F9FybPf6UMeQVAeXFu8Co1TM3vzQViVJGGYdy6SuT
// ("Will BTC close above $60800 by 2026-11-29 20:28 UTC?"),
// endTs 1795984085 = 2026-11-29 20:28:05 UTC = 2026-11-30 03:28:05 WIB.
//
// What it reports:
//   1. Market account: name, endTs, resolved, winningSide (Side enum:
//      0 = Yes, 1 = No), authority.
//   2. Pyth price AT expiry from the Hermes historical endpoint
//      (v2/updates/price/<endTs>) — the true expiry price. Fallbacks,
//      clearly labeled: latest Hermes price, then CoinGecko spot.
//      (Hermes has returned 401 from this VM before; a fallback price
//      is NOT the expiry price and is marked as such.)
//   3. Expected winner from the price (YES iff price > strike) vs the
//      on-chain winningSide: MATCH / MISMATCH / NOT_RESOLVED_YET /
//      EXPIRED_UNRESOLVED (expired, resolve_market not called yet).
//   4. Builder YES/NO token balances (read-only) so the claimable
//      winnings are visible once the market resolves.
//
// Exit code: 0 = check completed (any outcome — the outcome is data,
// not failure). 1 = could not check (bad PDA, market not found, RPC
// failure). Never resolves, never claims, never signs.
"use strict";

const { PublicKey } = require("@solana/web3.js");
const { PmAmmClient } = require("@pm-amm/sdk");
const { createConnection, withBackoff, getRpcUrl } = require("../indexer/rpc.cjs");

const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const MUSDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
// Builder wallet (PUBLIC address only — never a secret).
const BUILDER_WALLET = "6o6TWUWrAmNh2DRGBc2NUAuZPcvuc2ii1aPXDXHiZGua";

const PYTH_FEEDS = {
  SOL: { id: "0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d", symbol: "SOL/USD", cgId: "solana" },
  BTC: { id: "0xe62df6c8b4a85fe1a67db44dc12de5db330f7a66b72dc658afedf0f4a415b43", symbol: "BTC/USD", cgId: "bitcoin" },
};

const HERMES_URL = "https://hermes.pyth.network";
const COINGECKO_URL = "https://api.coingecko.com/api/v3/simple/price";

const SIDE_NAMES = ["UNSET", "YES", "NO"]; // stored u8 convention (IDL): 0 = unset, 1 = YES, 2 = NO

function wib(utcSeconds) {
  return new Date(utcSeconds * 1000).toLocaleString("en-GB", {
    timeZone: "Asia/Jakarta", hour12: false,
  }) + " WIB";
}

function utc(utcSeconds) {
  return new Date(utcSeconds * 1000).toISOString().replace("T", " ").replace(".000Z", " UTC");
}

/** Parse "Will SOL|BTC close above $X by ...?" -> { asset, strike }. */
function parseMarketName(name) {
  const m = /^Will (SOL|BTC) close above \$([\d.]+) by (.+) UTC\?$/.exec(name);
  if (!m) return null;
  return { asset: m[1], strike: Number(m[2]) };
}

async function fetchJson(url, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

/**
 * Pyth price at a unix timestamp (Hermes historical endpoint), with
 * labeled fallbacks. Returns { price, conf, publishTime, source } or
 * null when every source fails. `source` is one of:
 *   hermes-historical — the true price at expiry (publish_time ~ endTs)
 *   hermes-latest     — current price, NOT the expiry price
 *   coingecko-spot    — current spot price, NOT the expiry price
 */
async function pythPriceAt(feed, unixTs) {
  const id = feed.id.replace(/^0x/, "");
  try {
    const data = await fetchJson(`${HERMES_URL}/v2/updates/price/${unixTs}?ids[]=${id}`);
    const p = data?.parsed?.[0]?.price;
    if (p) {
      const price = Number(p.price) * 10 ** Number(p.expo);
      const conf = Number(p.conf) * 10 ** Number(p.expo);
      return { price, conf, publishTime: Number(p.publish_time), source: "hermes-historical" };
    }
  } catch (e) {
    console.warn(`[check] Hermes historical failed (${e.message}), trying latest…`);
  }
  try {
    const data = await fetchJson(`${HERMES_URL}/v2/updates/price/latest?ids[]=${id}`);
    const p = data?.parsed?.[0]?.price;
    if (p) {
      const price = Number(p.price) * 10 ** Number(p.expo);
      const conf = Number(p.conf) * 10 ** Number(p.expo);
      return { price, conf, publishTime: Number(p.publish_time), source: "hermes-latest" };
    }
  } catch (e) {
    console.warn(`[check] Hermes latest failed (${e.message}), trying CoinGecko…`);
  }
  try {
    const data = await fetchJson(`${COINGECKO_URL}?ids=${feed.cgId}&vs_currencies=usd`);
    const price = data?.[feed.cgId]?.usd;
    if (typeof price === "number") {
      return { price, conf: null, publishTime: null, source: "coingecko-spot" };
    }
  } catch (e) {
    console.warn(`[check] CoinGecko failed (${e.message})`);
  }
  return null;
}

async function main() {
  const args = process.argv.slice(2).filter((a) => a !== "--json");
  const wantJson = process.argv.includes("--json");
  const pdaStr = args[0];
  if (!pdaStr) {
    console.error("usage: node scripts/check-resolution.cjs <marketPda> [--json]");
    console.error("example: node scripts/check-resolution.cjs DY4F9FybPf6UMeQVAeXFu8Co1TM3vzQViVJGGYdy6SuT");
    process.exit(1);
  }
  let pda;
  try {
    pda = new PublicKey(pdaStr);
  } catch {
    console.error(`[check] not a valid Solana address: ${pdaStr}`);
    process.exit(1);
  }

  const conn = createConnection();
  const client = PmAmmClient.readOnly(conn, PROGRAM_ID, MUSDC_MINT);
  const all = await withBackoff(() => client.fetchAllMarkets(443), "fetchAllMarkets");
  const m = all.find((x) => x.publicKey.equals(pda));
  if (!m) {
    console.error(`[check] market ${pdaStr} not found on-chain (rpc ${getRpcUrl()})`);
    process.exit(1);
  }
  const a = m.account;
  const name = Buffer.from(a.name).toString("utf8").replace(/\0.*$/, "");
  const parsed = parseMarketName(name);
  const endTs = Number(a.endTs.toString());
  const nowSec = Math.floor(Date.now() / 1000);
  const resolved = Boolean(a.resolved);
  const winningSide = resolved ? SIDE_NAMES[Number(a.winningSide)] ?? `UNKNOWN(${a.winningSide})` : null;

  const result = {
    market: pdaStr,
    name,
    asset: parsed?.asset ?? null,
    strike: parsed?.strike ?? null,
    marketId: a.marketId.toString(),
    authority: a.authority.toBase58(),
    endTs,
    endUtc: utc(endTs),
    endWib: wib(endTs),
    expired: nowSec >= endTs,
    resolved,
    winningSide,
    price: null,
    expectedWinner: null,
    verdict: null,
    builderYes: null,
    builderNo: null,
  };

  // Pyth price at expiry (only meaningful once expired, but fetch it
  // anyway so the report shows what source would be used).
  if (parsed) {
    const feed = PYTH_FEEDS[parsed.asset];
    const px = await pythPriceAt(feed, endTs);
    if (px) {
      result.price = { ...px, symbol: feed.symbol, strike: parsed.strike };
      result.expectedWinner = px.price > parsed.strike ? "YES" : "NO";
    }
  }

  if (!result.expired) {
    result.verdict = "NOT_YET_EXPIRED";
  } else if (!resolved) {
    result.verdict = "EXPIRED_UNRESOLVED";
  } else if (!result.price || result.price.source !== "hermes-historical") {
    result.verdict = "RESOLVED_UNVERIFIED_PRICE";
  } else if (result.expectedWinner === winningSide) {
    result.verdict = "MATCH";
  } else {
    result.verdict = "MISMATCH";
  }

  // Builder outcome-token balances (read-only): what could be claimed.
  // NOTE (fixed 30 Nov 2026): getTokenAccountsByOwner with jsonParsed
  // throws in this web3.js version ("Expected a Buffer instance, but
  // received: [object Object]" at account.data). Read via
  // getTokenAccountBalance on the derived ATA instead — no account.data
  // parsing involved. A missing ATA means 0 balance.
  const { getAssociatedTokenAddress } = require("@solana/spl-token");
  const builder = new PublicKey(BUILDER_WALLET);
  for (const [mint, key] of [[a.yesMint, "builderYes"], [a.noMint, "builderNo"]]) {
    try {
      const ata = await getAssociatedTokenAddress(mint, builder);
      const bal = await withBackoff(() => conn.getTokenAccountBalance(ata), `getTokenAccountBalance ${key}`);
      result[key] = bal.value.uiAmount;
    } catch (e) {
      if (/could not find account/i.test(e.message || "")) {
        result[key] = 0;
      } else {
        console.warn(`[check] could not read ${key} balance (${e.message})`);
      }
    }
  }

  if (wantJson) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log("STRIKE — Pyth resolution check (read-only)");
  console.log(`market   : ${result.name}`);
  console.log(`pda      : ${result.market}  (#${result.marketId})`);
  console.log(`expiry   : ${result.endUtc}  /  ${result.endWib}`);
  console.log(`expired  : ${result.expired ? "yes" : "no"}`);
  console.log(`resolved : ${resolved ? `yes — winning side: ${winningSide}` : "no"}`);
  if (result.price) {
    const p = result.price;
    console.log(`pyth     : ${p.symbol} $${p.price.toLocaleString("en-US")} ` +
      `(conf ${p.conf === null ? "n/a" : "±$" + p.conf.toFixed(2)}, ` +
      `publish ${p.publishTime ? utc(p.publishTime) : "n/a"}, source: ${p.source})`);
    console.log(`strike   : $${parsed.strike} -> price says ${result.expectedWinner} wins`);
    if (p.source !== "hermes-historical") {
      console.log("note     : price is NOT the expiry price (Hermes historical " +
        "unavailable) — treat the expected winner as indicative only.");
    }
  } else {
    console.log("pyth     : UNAVAILABLE (all price sources failed)");
  }
  console.log(`builder  : YES ${result.builderYes ?? "?"} / NO ${result.builderNo ?? "?"}`);
  console.log(`verdict  : ${result.verdict}`);
  if (result.verdict === "NOT_YET_EXPIRED") {
    console.log("action   : wait until expiry, then re-run this script.");
  } else if (result.verdict === "EXPIRED_UNRESOLVED") {
    console.log("action   : market expired but resolve_market has not been called " +
      "on-chain yet. Resolution is a separate step (market authority).");
  } else if (result.verdict === "MATCH") {
    console.log("action   : on-chain resolution matches the Pyth expiry price. " +
      "Winners can claim (claim step needs Mas's approval).");
  } else if (result.verdict === "MISMATCH") {
    console.log("action   : WARNING — on-chain winner disagrees with the Pyth " +
      "expiry price. Do NOT claim/trade on this until investigated.");
  } else if (result.verdict === "RESOLVED_UNVERIFIED_PRICE") {
    console.log("action   : market resolved on-chain, but the expiry price " +
      "could not be verified from Hermes historical — re-check when " +
      "Hermes is reachable.");
  }
}

main().catch((e) => {
  console.error("[check] FATAL:", e.message || e);
  process.exit(1);
});
