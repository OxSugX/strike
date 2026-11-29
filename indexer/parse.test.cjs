// STRIKE indexer — parser regression tests (run: node indexer/parse.test.cjs).
// No network. The fixtures mirror the two shapes a parsed transaction
// can arrive in:
//   (a) raw JSON (all pubkeys are strings) — what the Day 3 tests used;
//   (b) web3.js v0 parsed output (instruction programId/accounts are
//       PublicKey instances, message.accountKeys are {pubkey, ...}
//       objects) — what poll.cjs actually receives.
//
// REGRESSION (29 Nov 2026): the proven first swap
// (tx 4RT6Vg92…, 5 mUSDC -> 9.511512 YES, slot 527617328) was fetched
// and marked "seen" but produced ZERO events, because parse.cjs compared
// a PublicKey object to the program-id string and never matched the
// swap instruction. The (b) fixtures below fail on the old code and
// pass on the fixed code.
"use strict";

const assert = require("node:assert/strict");
const { PublicKey } = require("@solana/web3.js");
const bs58 = require("bs58").default;
const { parseTransaction, parseSwapArgs } = require("./parse.cjs");

const PROGRAM_ID = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
const MARKET_PDA = "DY4F9FybPf6UMeQVAeXFu8Co1TM3vzQViVJGGYdy6SuT";
const BUILDER = "6o6TWUWrAmNh2DRGBc2NUAuZPcvuc2ii1aPXDXHiZGua";
const MUSDC_MINT = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
const MUSDC_ATA = "6fxDjQfKiGnFdqbFYnfW1v1junS1MHmoiB7FAerMiJZj";

// Real swap instruction data from tx 4RT6Vg92… (swap, UsdcToYes,
// amountIn 5,000,000 micro, minOutput 4,900,000 micro).
const REAL_SWAP_DATA = "2j6vnwYDURn8z4SUsbJWdywUagbrH4pnUDd";
// initialize_market discriminator bytes (35,35,189,193,155,48,170,203).
const INIT_MARKET_DATA = bs58.encode(Buffer.from([35, 35, 189, 193, 155, 48, 170, 203]));

const OPTS = { marketPda: MARKET_PDA, musdcMint: MUSDC_MINT, programId: PROGRAM_ID, marketAuthority: BUILDER };

function usdcBalances(preAmount, postAmount) {
  const bal = (amount) => ({
    accountIndex: 7,
    mint: MUSDC_MINT,
    owner: BUILDER,
    uiTokenAmount: { amount: String(amount), decimals: 6, uiAmount: amount / 1e6 },
  });
  return { preTokenBalances: [bal(preAmount)], postTokenBalances: [bal(postAmount)] };
}

// Real balances from tx 4RT6Vg92…: the builder paid 5,000,000 mUSDC as
// trader AND received the 50,000 creator fee share (1% of the leg) into
// the same ATA in the same tx, so the observed net is -4,950,000 while
// the true leg is 5,000,000. Any test using the net as the leg fails.
const REAL_PRE = 950_000_000;
const REAL_POST = 945_050_000;

// Build swap instruction data for an arbitrary direction/amounts.
function swapData(direction, amountIn, minOutput) {
  const buf = Buffer.alloc(25);
  Buffer.from([248, 198, 158, 145, 225, 117, 135, 200]).copy(buf, 0);
  buf[8] = direction;
  buf.writeBigUInt64LE(BigInt(amountIn), 9);
  buf.writeBigUInt64LE(BigInt(minOutput), 17);
  return bs58.encode(buf);
}

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

// (1) Raw-JSON shape: swap parses to a trade with the 5 mUSDC leg.
check("raw-json swap -> trade (5 mUSDC leg, 2% fee)", () => {
  const tx = {
    slot: 527617328,
    blockTime: 1795962585,
    transaction: {
      signatures: ["4RT6Vg92svGLxZDy5RHdGFybvczdQ9efFnddUHHmC7z8WANX7Y4NhcAhzBmWmFDbETEUKzQKx55xREcwMZeE8eyc"],
      message: {
        accountKeys: [BUILDER, MARKET_PDA],
        instructions: [
          { programId: PROGRAM_ID, data: REAL_SWAP_DATA, accounts: [BUILDER, MARKET_PDA, MUSDC_MINT] },
        ],
      },
    },
    meta: { err: null, innerInstructions: [], ...usdcBalances(REAL_PRE, REAL_POST) },
  };
  const { events, skipped } = parseTransaction(tx, OPTS);
  assert.equal(skipped, false);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "trade");
  assert.equal(events[0].direction, "UsdcToYes");
  assert.equal(events[0].amountInMicro, "5000000");
  // True leg is amountIn (5,000,000), NOT the observed net (-4,950,000:
  // the net mixes in the 50,000 creator fee share). Fee is 2% of leg.
  assert.equal(events[0].usdcLegMicro, 5000000);
  assert.equal(events[0].feeMicro, 100000);
  assert.equal(events[0].trader, BUILDER);
});

// (2) web3.js v0 shape: SAME swap, PublicKey programId/accounts —
// this is the exact shape poll.cjs receives from getParsedTransaction.
check("web3.js v0 swap -> trade (regression: PublicKey programId)", () => {
  const tx = {
    slot: 527617328,
    blockTime: 1795962585,
    transaction: {
      signatures: ["4RT6Vg92svGLxZDy5RHdGFybvczdQ9efFnddUHHmC7z8WANX7Y4NhcAhzBmWmFDbETEUKzQKx55xREcwMZeE8eyc"],
      message: {
        accountKeys: [
          { pubkey: BUILDER, signer: true, writable: true, source: "transaction" },
          { pubkey: MARKET_PDA, signer: false, writable: true, source: "transaction" },
        ],
        instructions: [
          {
            programId: new PublicKey(PROGRAM_ID),
            data: REAL_SWAP_DATA,
            accounts: [new PublicKey(BUILDER), new PublicKey(MARKET_PDA), new PublicKey(MUSDC_MINT)],
          },
        ],
      },
    },
    meta: { err: null, innerInstructions: [], ...usdcBalances(REAL_PRE, REAL_POST) },
  };
  const { events, skipped } = parseTransaction(tx, OPTS);
  assert.equal(skipped, false);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "trade");
  assert.equal(events[0].direction, "UsdcToYes");
  assert.equal(events[0].usdcLegMicro, 5000000);
  assert.equal(events[0].feeMicro, 100000);
  assert.equal(events[0].trader, BUILDER);
});

// (3) web3.js v0 shape: initialize_market -> market_created.
check("web3.js v0 initialize_market -> market_created", () => {
  const tx = {
    slot: 527616919,
    blockTime: 1795962500,
    transaction: {
      signatures: ["2LhoQxtJLz6fSYi9KPxhGZXawvro89Zg4mJZhyHnqFunBMWqBBA1umHg25QJ8SvRugXDpuDHauvWi2D3zff8cVib"],
      message: {
        accountKeys: [{ pubkey: BUILDER, signer: true, writable: true, source: "transaction" }],
        instructions: [
          {
            programId: new PublicKey(PROGRAM_ID),
            data: INIT_MARKET_DATA,
            accounts: [new PublicKey(BUILDER), new PublicKey(MARKET_PDA)],
          },
        ],
      },
    },
    meta: { err: null, innerInstructions: [], preTokenBalances: [], postTokenBalances: [] },
  };
  const { events, skipped } = parseTransaction(tx, OPTS);
  assert.equal(skipped, false);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "market_created");
});

// (4) Failed tx never counts.
check("failed tx -> skipped", () => {
  const tx = {
    slot: 1,
    blockTime: null,
    transaction: {
      signatures: ["x"],
      message: {
        accountKeys: [BUILDER],
        instructions: [{ programId: PROGRAM_ID, data: REAL_SWAP_DATA, accounts: [BUILDER, MARKET_PDA] }],
      },
    },
    meta: { err: { InstructionError: [0, "Custom"] }, innerInstructions: [] },
  };
  const { events, skipped } = parseTransaction(tx, OPTS);
  assert.equal(skipped, true);
  assert.equal(events.length, 0);
});

// (5) Swap for a DIFFERENT market is ignored for this market.
check("swap on another market -> skipped", () => {
  const other = "4ZayQNEEVgteDA2zknLcEG4Kp5Vi1QDWGPAjV69Gzmr1";
  const tx = {
    slot: 1,
    blockTime: null,
    transaction: {
      signatures: ["y"],
      message: {
        accountKeys: [BUILDER],
        instructions: [{ programId: PROGRAM_ID, data: REAL_SWAP_DATA, accounts: [BUILDER, other] }],
      },
    },
    meta: { err: null, innerInstructions: [], preTokenBalances: [], postTokenBalances: [] },
  };
  const { events, skipped } = parseTransaction(tx, OPTS);
  assert.equal(skipped, true);
  assert.equal(events.length, 0);
});

// (6) Sell-back by the market CREATOR: YesToUsdc, observed net is
// gross * 0.99 (0.98 payout + 0.01 creator share) -> gross 5,000,000.
check("YesToUsdc by creator -> gross leg via /0.99", () => {
  const tx = {
    slot: 2,
    blockTime: null,
    transaction: {
      signatures: ["sell-creator"],
      message: {
        accountKeys: [BUILDER],
        instructions: [{ programId: PROGRAM_ID, data: swapData(2, 9511512, 4600000), accounts: [BUILDER, MARKET_PDA] }],
      },
    },
    // Sells 9,511,512 YES; receives 4,950,000 mUSDC net (4,900,000 payout
    // + 50,000 creator share). True gross leg 5,000,000, fee 100,000.
    meta: { err: null, innerInstructions: [], ...usdcBalances(945_050_000, 950_000_000) },
  };
  const { events, skipped } = parseTransaction(tx, OPTS);
  assert.equal(skipped, false);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "trade");
  assert.equal(events[0].direction, "YesToUsdc");
  assert.equal(events[0].usdcLegMicro, 5000000);
  assert.equal(events[0].feeMicro, 100000);
});

// (7) Sell-back by a NON-creator: YesToUsdc, observed net is gross *
// 0.98 -> gross 5,000,000. marketAuthority differs from the trader.
check("YesToUsdc by non-creator -> gross leg via /0.98", () => {
  const other = "4ZayQNEEVgteDA2zknLcEG4Kp5Vi1QDWGPAjV69Gzmr1";
  const tx = {
    slot: 2,
    blockTime: null,
    transaction: {
      signatures: ["sell-other"],
      message: {
        accountKeys: [other],
        instructions: [{ programId: PROGRAM_ID, data: swapData(2, 9511512, 4600000), accounts: [other, MARKET_PDA] }],
      },
    },
    meta: {
      err: null,
      innerInstructions: [],
      preTokenBalances: [{ accountIndex: 7, mint: MUSDC_MINT, owner: other, uiTokenAmount: { amount: "100000000", decimals: 6, uiAmount: 100 } }],
      postTokenBalances: [{ accountIndex: 7, mint: MUSDC_MINT, owner: other, uiTokenAmount: { amount: "104900000", decimals: 6, uiAmount: 104.9 } }],
    },
  };
  const { events, skipped } = parseTransaction(tx, OPTS);
  assert.equal(skipped, false);
  assert.equal(events.length, 1);
  assert.equal(events[0].direction, "YesToUsdc");
  assert.equal(events[0].usdcLegMicro, 5000000);
  assert.equal(events[0].feeMicro, 100000);
});

// (8) parseSwapArgs decodes the real instruction bytes.
check("parseSwapArgs decodes real swap bytes", () => {
  const args = parseSwapArgs(bs58.decode(REAL_SWAP_DATA));
  assert.equal(args.direction, "UsdcToYes");
  assert.equal(args.amountIn, 5000000n);
  assert.equal(args.minOutput, 4900000n);
});

console.log(`\nparse.test.cjs: ${passed}/8 passed`);
