// STRIKE — pm-AMM client factory (DEVNET ONLY).
// Browser: build the AnchorProvider from the wallet adapter.
// Node/keeper: build it from a Keypair (see keeper/lib.cjs, which uses require()).
import { AnchorProvider } from "@anchor-lang/core";
import {
  Connection,
  PublicKey,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";
import { DEVNET_RPC, MUSDC_MINT, PM_AMM_PROGRAM_ID } from "./constants";

export function devnetConnection(): Connection {
  return new Connection(DEVNET_RPC, "confirmed");
}

/**
 * Build a PmAmmClient from a wallet-adapter wallet.
 * `wallet` is the object the adapter gives you (publicKey + signTransaction +
 * signAllTransactions). Returns null when no wallet is connected or the wallet
 * cannot sign (signTransaction is undefined until a wallet is connected).
 */
export function clientFromWallet(wallet: {
  publicKey: PublicKey | null;
  signTransaction?: <T extends Transaction | VersionedTransaction>(
    tx: T,
  ) => Promise<T>;
  signAllTransactions?: <T extends Transaction | VersionedTransaction>(
    txs: T[],
  ) => Promise<T[]>;
}): PmAmmClient | null {
  if (!wallet.publicKey || !wallet.signTransaction || !wallet.signAllTransactions)
    return null;
  const connection = devnetConnection();
  const provider = new AnchorProvider(connection, wallet as never, {
    commitment: "confirmed",
  });
  return PmAmmClient.fromProvider(provider, PM_AMM_PROGRAM_ID, MUSDC_MINT);
}

/** Read-only client (no wallet) for fetching markets. */
export function readOnlyClient(): PmAmmClient {
  return PmAmmClient.readOnly(
    devnetConnection(),
    PM_AMM_PROGRAM_ID,
    MUSDC_MINT,
  );
}

/** Solscan link for a devnet tx signature. */
export function solscanTxUrl(signature: string): string {
  return `https://solscan.io/tx/${signature}?cluster=devnet`;
}

/** Solscan link for a devnet account. */
export function solscanAccountUrl(address: string): string {
  return `https://solscan.io/account/${address}?cluster=devnet`;
}
