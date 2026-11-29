// STRIKE — pm-AMM client factory (DEVNET ONLY).
// Browser: build the AnchorProvider from the wallet adapter.
// Node/keeper: build it from a Keypair (see keeper/lib.cjs, which uses require()).
import { AnchorProvider } from "@anchor-lang/core";
import { Connection, PublicKey } from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";
import { DEVNET_RPC, MUSDC_MINT, PM_AMM_PROGRAM_ID } from "./constants";

export function devnetConnection(): Connection {
  return new Connection(DEVNET_RPC, "confirmed");
}

/**
 * Build a PmAmmClient from a wallet-adapter Anchor wallet.
 * `wallet` is the object the adapter gives you (publicKey + signTransaction +
 * signAllTransactions). Returns null when no wallet is connected.
 */
export function clientFromWallet(wallet: {
  publicKey: PublicKey | null;
  signTransaction: <T>(tx: T) => Promise<T>;
  signAllTransactions: <T>(txs: T[]) => Promise<T[]>;
}): PmAmmClient | null {
  if (!wallet.publicKey) return null;
  const connection = devnetConnection();
  const provider = new AnchorProvider(connection, wallet as never, {
    commitment: "confirmed",
  });
  return PmAmmClient.fromProvider(provider, PM_AMM_PROGRAM_ID, MUSDC_MINT);
}

/** Read-only client (no wallet) for fetching markets. */
export function readOnlyClient(): PmAmmClient {
  const connection = devnetConnection();
  // A dummy provider is not needed for reads: use a no-op wallet.
  const provider = new AnchorProvider(
    connection,
    { publicKey: PublicKey.default } as never,
    { commitment: "confirmed" },
  );
  return PmAmmClient.fromProvider(provider, PM_AMM_PROGRAM_ID, MUSDC_MINT);
}

/** Solscan link for a devnet tx signature. */
export function solscanTxUrl(signature: string): string {
  return `https://solscan.io/tx/${signature}?cluster=devnet`;
}

/** Solscan link for a devnet account. */
export function solscanAccountUrl(address: string): string {
  return `https://solscan.io/account/${address}?cluster=devnet`;
}
