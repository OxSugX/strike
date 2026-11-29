// STRIKE indexer — RPC layer.
// The endpoint is CONFIGURABLE via env so the public devnet RPC can be
// swapped for the OrbitFlare free RPC on 1 Dec with a one-line change:
//
//   SOLANA_RPC_URL=https://<orbitflare-endpoint> node indexer/poll.cjs
//
// The public devnet RPC 429s on heavy methods (seen on Day 2 with
// getTokenLargestAccounts). Every call goes through withBackoff: retry
// 429 / 5xx / network errors with exponential backoff (1s, 2s, 4s, 8s,
// 16s), then fail loudly — never crash-loop, never silently skip.
"use strict";

const { Connection } = require("@solana/web3.js");

const DEFAULT_RPC_URL = "https://api.devnet.solana.com";
const MAX_ATTEMPTS = 5;
const BASE_DELAY_MS = 1000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getRpcUrl() {
  return process.env.SOLANA_RPC_URL || DEFAULT_RPC_URL;
}

function createConnection() {
  return new Connection(getRpcUrl(), "confirmed");
}

function isRetryable(error) {
  const msg = String((error && error.message) || error);
  return (
    /429|rate limit|too many requests/i.test(msg) ||
    /5\d\d|timeout|timed out|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up/i.test(msg)
  );
}

/**
 * Run fn() with exponential backoff on retryable errors.
 * Throws the last error after MAX_ATTEMPTS so the poller exits non-zero
 * with its state intact (resume on the next run) instead of looping.
 */
async function withBackoff(fn, label) {
  let lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastError = e;
      if (!isRetryable(e) || attempt === MAX_ATTEMPTS) throw e;
      const delay = BASE_DELAY_MS * 2 ** (attempt - 1);
      console.warn(`[rpc] ${label}: attempt ${attempt} failed (${e.message}), retrying in ${delay}ms`);
      await sleep(delay);
    }
  }
  throw lastError;
}

module.exports = { DEFAULT_RPC_URL, getRpcUrl, createConnection, withBackoff, sleep, isRetryable };
