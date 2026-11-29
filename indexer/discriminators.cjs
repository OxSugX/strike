// STRIKE indexer — pm-AMM instruction discriminators.
// Copied from the SDK IDL (node_modules/@pm-amm/sdk/src/idl/pm_amm.json,
// program GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y). Anchor
// discriminators are the first 8 bytes of sha256("global:<name>").
// Only the trade-relevant instructions are classified; the rest are
// recorded as "other" so new instruction types never crash the indexer.
"use strict";

const DISCRIMINATORS = {
  "23,76,128,149,229,247,72,228": "accrue",
  "28,153,111,127,89,110,164,253": "attach_leg_to_group",
  "235,172,63,85,225,13,148,42": "bet_commit",
  "165,237,140,189,29,120,203,131": "cancel_group_market",
  "60,61,185,215,180,119,174,126": "claim_bet",
  "69,50,5,130,100,35,107,68": "claim_committer",
  "167,235,88,38,127,145,253,198": "claim_committer_group",
  "245,137,197,230,204,93,183,28": "claim_lp_residuals",
  "161,215,24,59,14,236,242,221": "claim_winnings",
  "245,99,59,25,151,71,233,249": "deposit_liquidity",
  "50,239,133,55,197,177,13,206": "initialize_bet_vault",
  "117,158,140,184,36,187,244,215": "initialize_group_market",
  "35,35,189,193,155,48,170,203": "initialize_market",
  "48,191,163,44,71,129,63,164": "initialize_vault",
  "193,241,71,211,134,166,9,65": "initialize_vault_group",
  "57,68,247,163,22,165,60,200": "launch_bet_vault",
  "22,177,160,234,146,14,138,22": "launch_vault_group_leg",
  "48,135,81,146,113,91,118,148": "launch_vault_group_market",
  "1,156,237,172,168,32,92,222": "launch_vault_market",
  "157,102,125,192,31,48,165,114": "redeem_pair",
  "209,182,226,96,55,121,83,183": "refund_bet",
  "99,40,188,37,189,16,39,175": "refund_commit",
  "176,240,56,11,1,70,125,225": "refund_commit_group",
  "87,30,92,24,68,181,99,230": "resolve_bet_vault",
  "61,207,24,75,145,186,16,118": "resolve_group",
  "177,186,101,235,171,48,122,23": "resolve_group_leg",
  "155,23,80,173,46,74,23,239": "resolve_market",
  "65,23,212,137,78,241,94,127": "settle_bet_vault",
  "145,111,214,80,83,92,179,105": "suggest_l_zero",
  "248,198,158,145,225,117,135,200": "swap",
  "93,97,93,186,110,145,241,119": "vault_commit",
  "148,85,199,203,20,165,174,124": "vault_commit_group",
  "166,7,212,72,200,96,93,150": "void_bet_vault",
  "149,158,33,185,47,243,253,31": "withdraw_liquidity",
};

/** Instruction kinds the indexer treats as economic activity. */
const TRADE_INSTRUCTIONS = new Set(["swap"]);
const CLAIM_INSTRUCTIONS = new Set(["claim_winnings"]);
const LIQUIDITY_INSTRUCTIONS = new Set(["deposit_liquidity", "withdraw_liquidity"]);
const MARKET_INSTRUCTIONS = new Set([
  "initialize_market",
  "initialize_group_market",
  "launch_vault_market",
  "launch_vault_group_market",
  "resolve_market",
  "resolve_group",
]);

function nameForDiscriminator(bytes) {
  if (!bytes || bytes.length < 8) return null;
  return DISCRIMINATORS[Array.from(bytes.slice(0, 8)).join(",")] ?? null;
}

module.exports = {
  DISCRIMINATORS,
  TRADE_INSTRUCTIONS,
  CLAIM_INSTRUCTIONS,
  LIQUIDITY_INSTRUCTIONS,
  MARKET_INSTRUCTIONS,
  nameForDiscriminator,
};
