// STRIKE indexer — transaction parser (read-only).
// Turns a parsed devnet transaction touching a STRIKE market into
// structured events. Only SUCCESSFUL transactions count (meta.err null).
//
// Volume rule (USDC leg, micro units, 6dp):
//   UsdcToYes / UsdcToNo — trader pays USDC in: leg = the instruction's
//     amountIn arg (authoritative — the program transfers exactly that).
//     fee = 2% of the leg. DO NOT use the trader's net mUSDC balance
//     change here: when the trader is also the market creator, the same
//     tx pays them the creator fee share (50% of the 2% fee = 1% of the
//     leg) into the same ATA, so the net understates the leg by 1%.
//     Proven 29 Nov 2026 (tx 4RT6Vg92…): paid 5,000,000, received
//     50,000 creator share -> net -4,950,000, true leg 5,000,000.
//   YesToUsdc / NoToUsdc — trader receives USDC net of fee: gross leg =
//     received / 0.98 — BUT if the trader is the market creator they
//     also receive the 1% creator share in the same tx, so the observed
//     net is gross * 0.99 and the divisor is 0.99. The caller passes
//     marketAuthority for this; without it the 0.98 divisor is used.
//   YesToNo / NoToYes — no USDC leg (free per pm-AMM docs): leg = 0,
//     fee = 0. Still counts as a trade.
// Claims (claim_winnings) and liquidity (deposit/withdraw_liquidity)
// are separate event types — never counted as trades or volume.
"use strict";

const bs58 = require("bs58").default;
const {
  nameForDiscriminator,
  TRADE_INSTRUCTIONS,
  CLAIM_INSTRUCTIONS,
  LIQUIDITY_INSTRUCTIONS,
  MARKET_INSTRUCTIONS,
} = require("./discriminators.cjs");

const SWAP_DIRECTIONS = ["UsdcToYes", "UsdcToNo", "YesToUsdc", "NoToUsdc", "YesToNo", "NoToYes"];
const SIDES = ["Yes", "No"];

function readU64LE(bytes, offset) {
  let v = BigInt(0);
  for (let i = 0; i < 8; i++) v |= BigInt(bytes[offset + i]) << BigInt(8 * i);
  return v;
}

/** Decode a swap instruction's args: { direction, amountIn, minOutput }. */
function parseSwapArgs(bytes) {
  if (bytes.length < 25) return null;
  const dir = bytes[8];
  if (dir < 0 || dir >= SWAP_DIRECTIONS.length) return null;
  return {
    direction: SWAP_DIRECTIONS[dir],
    amountIn: readU64LE(bytes, 9),
    minOutput: readU64LE(bytes, 17),
  };
}

/** Decode a resolve_market instruction's args: { winningSide }. */
function parseResolveArgs(bytes) {
  if (bytes.length < 9) return null;
  const side = bytes[8];
  if (side < 0 || side >= SIDES.length) return null;
  return { winningSide: SIDES[side] };
}

/**
 * Normalize any account-key shape to a base58 string.
 *
 * web3.js `getParsedTransaction` returns THREE shapes depending on the
 * transaction version and the field:
 *   - string                    (raw JSON / legacy parsed accounts)
 *   - PublicKey instance        (instruction accounts in v0 parsed txs)
 *   - { pubkey, signer, ... }   (message.accountKeys in v0 parsed txs,
 *                                where pubkey is a string)
 * The original code only handled the string case, so every instruction
 * in a real v0 parsed transaction was silently dropped (programId
 * compared as PublicKey object !== program string). That is why the
 * proven first swap (tx 4RT6Vg92…) was fetched and marked "seen" but
 * produced zero events — the parser never saw the swap instruction.
 */
function accountKeyPubkey(key) {
  if (typeof key === "string") return key;
  if (!key) return key;
  if (typeof key.toBase58 === "function") return key.toBase58();
  const p = key.pubkey;
  if (typeof p === "string") return p;
  if (p && typeof p.toBase58 === "function") return p.toBase58();
  return String(key);
}

/** Normalize a program id (string or PublicKey) to a base58 string. */
function programIdString(pid) {
  if (typeof pid === "string") return pid;
  if (pid && typeof pid.toBase58 === "function") return pid.toBase58();
  return String(pid);
}

/**
 * Net mUSDC change (micro units, signed BigInt) for `owner` across all
 * their token accounts in this transaction. Negative = paid in.
 */
function traderUsdcNet(meta, owner, musdcMint) {
  if (!meta) return null;
  const pre = new Map();
  const post = new Map();
  for (const b of meta.preTokenBalances || []) {
    if (b.mint === musdcMint && b.owner === owner) {
      pre.set(b.accountIndex, BigInt(b.uiTokenAmount.amount));
    }
  }
  for (const b of meta.postTokenBalances || []) {
    if (b.mint === musdcMint && b.owner === owner) {
      post.set(b.accountIndex, BigInt(b.uiTokenAmount.amount));
    }
  }
  if (pre.size === 0 && post.size === 0) return null;
  let net = BigInt(0);
  const idxs = new Set([...pre.keys(), ...post.keys()]);
  for (const i of idxs) net += (post.get(i) || BigInt(0)) - (pre.get(i) || BigInt(0));
  return net;
}

/** Collect every instruction (top-level + inner) that targets the pm-AMM program. */
function pmAmmInstructions(tx, programId) {
  const out = [];
  const msg = tx.transaction.message;
  const top = msg.instructions || [];
  top.forEach((ix, i) => {
    const pid = programIdString(ix.programId);
    if (pid === programId && typeof ix.data === "string") {
      out.push({ data: ix.data, accounts: (ix.accounts || []).map(accountKeyPubkey), ixIndex: i, inner: false });
    }
  });
  for (const inner of tx.meta?.innerInstructions || []) {
    for (const ix of inner.instructions || []) {
      const pid = programIdString(ix.programId);
      if (pid === programId && typeof ix.data === "string") {
        out.push({ data: ix.data, accounts: (ix.accounts || []).map(accountKeyPubkey), ixIndex: inner.index, inner: true });
      }
    }
  }
  return out;
}

/**
 * Parse one parsed transaction into events for `marketPda`.
 * Returns { events, skipped } — skipped is true when the tx is failed,
 * unparseable, or irrelevant (no pm-AMM instruction for this market).
 */
function parseTransaction(tx, { marketPda, musdcMint, programId, marketAuthority = null }) {
  if (!tx || !tx.meta || tx.meta.err !== null) return { events: [], skipped: true };
  const msg = tx.transaction.message;
  const keys = msg.accountKeys || [];
  if (keys.length === 0) return { events: [], skipped: true };
  const trader = accountKeyPubkey(keys[0]);
  const signature = tx.transaction.signatures?.[0] || null;
  if (!signature) return { events: [], skipped: true };

  const net = traderUsdcNet(tx.meta, trader, musdcMint);
  // The trader is the market creator iff the market's on-chain authority
  // is their wallet — in that case every swap also pays them the 1%
  // creator fee share into the same ATA (see the volume rule above).
  const traderIsCreator = marketAuthority !== null && trader === marketAuthority;
  const events = [];

  for (const ix of pmAmmInstructions(tx, programId)) {
    // Only instructions that actually touch this market's account.
    if (!ix.accounts.includes(marketPda)) continue;
    let bytes;
    try {
      bytes = bs58.decode(ix.data);
    } catch {
      continue;
    }
    const name = nameForDiscriminator(bytes);
    if (!name) continue;

    const base = {
      signature,
      slot: tx.slot,
      blockTime: tx.blockTime ?? null,
      market: marketPda,
      trader,
      ixIndex: ix.ixIndex,
    };

    if (TRADE_INSTRUCTIONS.has(name)) {
      const args = parseSwapArgs(bytes);
      if (!args) continue;
      let usdcLeg = BigInt(0);
      let fee = BigInt(0);
      if (args.direction === "UsdcToYes" || args.direction === "UsdcToNo") {
        // amountIn is exact; the net balance mixes in the creator rebate.
        usdcLeg = args.amountIn;
        fee = (usdcLeg * BigInt(200)) / BigInt(10000);
      } else if (args.direction === "YesToUsdc" || args.direction === "NoToUsdc") {
        const received = net !== null && net > 0 ? net : BigInt(0);
        // Gross leg before the 2% fee. Observed net = gross * 0.98, or
        // gross * 0.99 when the trader is also the creator (+1% share).
        const divisor = traderIsCreator ? BigInt(9900) : BigInt(9800);
        usdcLeg = received === BigInt(0) ? BigInt(0) : (received * BigInt(10000)) / divisor;
        fee = (usdcLeg * BigInt(200)) / BigInt(10000);
      } else {
        // YesToNo / NoToYes: no USDC leg, fee-free.
        usdcLeg = BigInt(0);
        fee = BigInt(0);
      }
      events.push({
        ...base,
        type: "trade",
        direction: args.direction,
        amountInMicro: args.amountIn.toString(),
        usdcLegMicro: Number(usdcLeg),
        feeMicro: Number(fee),
      });
    } else if (CLAIM_INSTRUCTIONS.has(name)) {
      const claimed = net !== null && net > 0 ? net : BigInt(0);
      events.push({ ...base, type: "claim", usdcMicro: Number(claimed) });
    } else if (LIQUIDITY_INSTRUCTIONS.has(name)) {
      const moved = net !== null ? (net < 0 ? -net : net) : BigInt(0);
      events.push({
        ...base,
        type: "liquidity",
        direction: name === "deposit_liquidity" ? "deposit" : "withdraw",
        usdcMicro: Number(moved),
      });
    } else if (MARKET_INSTRUCTIONS.has(name)) {
      if (name === "resolve_market") {
        const args = parseResolveArgs(bytes);
        events.push({ ...base, type: "resolve", winningSide: args ? args.winningSide : null });
      } else if (name === "initialize_market" || name === "initialize_group_market") {
        events.push({ ...base, type: "market_created" });
      } else {
        events.push({ ...base, type: "market_event", instruction: name });
      }
    }
    // All other pm-AMM instructions (accrue, vaults, bets, groups) are
    // not STRIKE trade activity — ignored by design.
  }

  return { events, skipped: events.length === 0 };
}

module.exports = {
  SWAP_DIRECTIONS,
  parseSwapArgs,
  parseResolveArgs,
  traderUsdcNet,
  parseTransaction,
};
