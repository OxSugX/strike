// STRIKE — read-only portfolio (devnet).
// One getParsedTokenAccountsByOwner call returns every SPL balance for the
// wallet; we match mints against the markets from fetchMarkets(). No writes.
// Cost basis is NOT available on-chain (it needs trade history) — the Day 3
// indexer records it. Portfolio shows current value + claimable only, and
// says so.
import type { Connection, PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { MUSDC_MINT } from "./constants";
import type { MarketView } from "./markets";

export interface Position {
  market: MarketView;
  yesBalance: number; // human tokens (6dp)
  noBalance: number; // human tokens (6dp)
  /** Current value of the live position at displayed odds (mUSDC). */
  valueUsdc: number;
  /** Winnings claimable right now (resolved market, winning tokens held). */
  claimableUsdc: number;
}

export interface Portfolio {
  musdcBalance: number; // human mUSDC
  positions: Position[];
  positionsValueUsdc: number;
  claimableUsdc: number;
  totalValueUsdc: number;
}

/** All SPL token balances for a wallet, keyed by mint (human units). */
export async function fetchTokenBalances(
  connection: Connection,
  owner: PublicKey,
): Promise<Map<string, number>> {
  const res = await connection.getParsedTokenAccountsByOwner(owner, {
    programId: TOKEN_PROGRAM_ID,
  });
  const out = new Map<string, number>();
  for (const { account } of res.value) {
    const info = account.data.parsed?.info;
    const mint: string | undefined = info?.mint;
    const amount: string | undefined = info?.tokenAmount?.uiAmountString;
    if (!mint || amount === undefined) continue;
    out.set(mint, (out.get(mint) ?? 0) + Number(amount));
  }
  return out;
}

export async function fetchPortfolio(
  connection: Connection,
  owner: PublicKey,
  markets: MarketView[],
): Promise<Portfolio> {
  const balances = await fetchTokenBalances(connection, owner);
  const musdcBalance = balances.get(MUSDC_MINT.toBase58()) ?? 0;
  const positions: Position[] = [];
  for (const market of markets) {
    const yesBalance = balances.get(market.yesMint) ?? 0;
    const noBalance = balances.get(market.noMint) ?? 0;
    if (yesBalance <= 0 && noBalance <= 0) continue;
    let valueUsdc = 0;
    let claimableUsdc = 0;
    if (market.resolved) {
      // Winning side pays 1 USDC per token; losing side is worth 0.
      if (market.winningSide === 1) claimableUsdc = yesBalance;
      else if (market.winningSide === 2) claimableUsdc = noBalance;
    } else {
      valueUsdc = yesBalance * market.yesPrice + noBalance * market.noPrice;
    }
    positions.push({ market, yesBalance, noBalance, valueUsdc, claimableUsdc });
  }
  const positionsValueUsdc = positions.reduce((s, p) => s + p.valueUsdc, 0);
  const claimableUsdc = positions.reduce((s, p) => s + p.claimableUsdc, 0);
  return {
    musdcBalance,
    positions,
    positionsValueUsdc,
    claimableUsdc,
    totalValueUsdc: musdcBalance + positionsValueUsdc + claimableUsdc,
  };
}
