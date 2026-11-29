"use client";

// STRIKE — market detail: live odds, chart, buy YES/NO, sell back, claim.
// Swap + claim calls are wired to the connected wallet and run ONLY when the
// user clicks the button in their browser. No transaction is ever submitted
// by the app itself, and nothing here is tested on-chain without funds.
import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { useParams } from "next/navigation";
import { useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { clientFromWallet, devnetConnection, solscanTxUrl } from "@/lib/pmamm";
import {
  countdown,
  fetchMarket,
  fromMicro,
  quoteBuy,
  quoteSell,
  toMicro,
  type MarketView,
} from "@/lib/markets";
import { fetchTokenBalances } from "@/lib/portfolio";

// Chart is lazy-loaded: lightweight-charts only downloads when a detail
// view renders, never on the home page.
const PriceChart = dynamic(
  () => import("@/components/PriceChart").then((m) => m.PriceChart),
  {
    ssr: false,
    loading: () => (
      <div className="h-[220px] animate-pulse rounded-xl bg-surface-2" aria-label="Loading chart" />
    ),
  },
);

type Side = "yes" | "no";

export function MarketDetail() {
  const params = useParams<{ pda: string }>();
  const pda = params.pda;
  const wallet = useWallet();
  const [market, setMarket] = useState<MarketView | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [balances, setBalances] = useState<Map<string, number>>(new Map());
  const [buySide, setBuySide] = useState<Side>("yes");
  const [buyAmount, setBuyAmount] = useState("5");
  const [sellSide, setSellSide] = useState<Side>("yes");
  const [sellAmount, setSellAmount] = useState("");
  const [slippage, setSlippage] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastTx, setLastTx] = useState<string | null>(null);

  const refreshMarket = useCallback(async () => {
    if (!pda) return;
    try {
      const m = await fetchMarket(pda);
      if (!m) setLoadError("Market not found on devnet.");
      else setMarket(m);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [pda]);

  const refreshBalances = useCallback(async () => {
    if (!wallet.publicKey || !market) return;
    try {
      setBalances(
        await fetchTokenBalances(devnetConnection(), wallet.publicKey),
      );
    } catch (e) {
      console.error("balance fetch failed", e);
    }
  }, [wallet.publicKey, market]);

  useEffect(() => {
    refreshMarket();
    const t = setInterval(refreshMarket, 15000);
    return () => clearInterval(t);
  }, [refreshMarket]);

  useEffect(() => {
    refreshBalances();
  }, [refreshBalances]);

  const yesBal = market ? balances.get(market.yesMint) ?? 0 : 0;
  const noBal = market ? balances.get(market.noMint) ?? 0 : 0;
  const claimable =
    market?.resolved && market.winningSide === 1
      ? yesBal
      : market?.resolved && market.winningSide === 2
        ? noBal
        : 0;

  const buyQuote = useMemo(() => {
    if (!market) return null;
    const amount = Number(buyAmount);
    if (!Number.isFinite(amount) || amount <= 0) return null;
    const price = buySide === "yes" ? market.yesPrice : market.noPrice;
    return quoteBuy(toMicro(amount), price, slippage);
  }, [market, buyAmount, buySide, slippage]);

  const sellQuote = useMemo(() => {
    if (!market) return null;
    const amount = Number(sellAmount);
    if (!Number.isFinite(amount) || amount <= 0) return null;
    const price = sellSide === "yes" ? market.yesPrice : market.noPrice;
    return quoteSell(toMicro(amount), price, slippage);
  }, [market, sellAmount, sellSide, slippage]);

  const runSwap = useCallback(
    async (key: string, direction: "usdcToYes" | "usdcToNo" | "yesToUsdc" | "noToUsdc", amountMicro: number, minOutMicro: number, label: string) => {
      if (!market || !wallet.publicKey) return;
      const client = clientFromWallet(wallet);
      if (!client) {
        setNotice("Connect a devnet wallet first (Phantom / Solflare, devnet mode).");
        return;
      }
      setBusy(key);
      setNotice(null);
      setLastTx(null);
      try {
        const sig = await client.send.swap(new PublicKey(market.pda), direction, amountMicro, minOutMicro);
        setLastTx(sig);
        setNotice(`${label} — submitted on devnet.`);
        await refreshMarket();
        await refreshBalances();
      } catch (e) {
        console.error("swap failed", e);
        setNotice(`Swap failed: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setBusy(null);
      }
    },
    [market, wallet, refreshMarket, refreshBalances],
  );

  const buy = useCallback(async () => {
    if (!buyQuote) return;
    await runSwap(
      "buy",
      buySide === "yes" ? "usdcToYes" : "usdcToNo",
      toMicro(Number(buyAmount)),
      buyQuote.minOutMicro,
      `Bought ${buySide.toUpperCase()} — ${buyAmount} mUSDC in "${market?.name}".`,
    );
  }, [buyQuote, buySide, buyAmount, market, runSwap]);

  const sell = useCallback(async () => {
    if (!sellQuote) return;
    await runSwap(
      "sell",
      sellSide === "yes" ? "yesToUsdc" : "noToUsdc",
      toMicro(Number(sellAmount)),
      sellQuote.minOutMicro,
      `Sold ${sellAmount} ${sellSide.toUpperCase()} tokens back to mUSDC.`,
    );
  }, [sellQuote, sellSide, sellAmount, runSwap]);

  const claim = useCallback(async () => {
    if (!market || !wallet.publicKey) return;
    const client = clientFromWallet(wallet);
    if (!client) return;
    setBusy("claim");
    setNotice(null);
    setLastTx(null);
    try {
      const sig = await client.send.claimWinnings(new PublicKey(market.pda));
      setLastTx(sig);
      setNotice(`Claimed ${claimable.toFixed(2)} mUSDC in winnings.`);
      await refreshMarket();
      await refreshBalances();
    } catch (e) {
      console.error("claim failed", e);
      setNotice(`Claim failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  }, [market, wallet, claimable, refreshMarket, refreshBalances]);

  if (loading) {
    return (
      <div aria-label="Loading market">
        <div className="animate-pulse rounded-2xl border border-line bg-surface p-5">
          <div className="h-5 w-24 rounded-full bg-surface-2" />
          <div className="mt-3 h-6 w-3/4 rounded bg-surface-2" />
          <div className="mt-4 grid grid-cols-2 gap-2">
            <div className="h-20 rounded-xl bg-surface-2" />
            <div className="h-20 rounded-xl bg-surface-2" />
          </div>
        </div>
        <div className="mt-4 h-[220px] animate-pulse rounded-2xl border border-line bg-surface" />
      </div>
    );
  }
  if (loadError || !market) {
    return (
      <div className="rounded-2xl border border-dashed border-line bg-surface p-6 text-sm text-muted">
        {loadError ?? "Market not found."}
      </div>
    );
  }

  const expired = !market.resolved && market.endTs <= Math.floor(Date.now() / 1000);

  return (
    <div>
      {/* Question + status */}
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          {market.isStrike && (
            <span className="rounded-full bg-gradient-to-r from-[#6366f1] to-[#9945ff] px-2.5 py-1 text-[11px] font-bold text-white">
              STRIKE
            </span>
          )}
          {market.resolved ? (
            <span className="rounded-full bg-brand-soft px-2.5 py-1 text-[11px] font-bold text-brand">
              Resolved — {market.winningSide === 1 ? "YES" : market.winningSide === 2 ? "NO" : "?"} won
            </span>
          ) : expired ? (
            <span className="rounded-full bg-warn-soft px-2.5 py-1 text-[11px] font-bold text-warn">
              Expired — awaiting resolution
            </span>
          ) : (
            <span className="rounded-full bg-yes-soft px-2.5 py-1 text-[11px] font-bold text-yes">
              Live · {countdown(market.endTs)}
            </span>
          )}
        </div>
        <h1 className="mt-3 text-xl font-bold leading-snug md:text-2xl">{market.name}</h1>
        <p className="mt-1 break-all font-mono text-[11px] text-faint">{market.pda}</p>
        <div className="mt-4 grid grid-cols-2 gap-2 text-center">
          <div className="rounded-xl bg-yes-soft p-3">
            <div className="text-xs font-semibold text-yes">YES</div>
            <div className="text-2xl font-bold tabular-nums text-yes">
              {(market.yesPrice * 100).toFixed(0)}¢
            </div>
            <div className="text-xs text-muted">you hold {yesBal.toFixed(2)}</div>
          </div>
          <div className="rounded-xl bg-no-soft p-3">
            <div className="text-xs font-semibold text-no">NO</div>
            <div className="text-2xl font-bold tabular-nums text-no">
              {(market.noPrice * 100).toFixed(0)}¢
            </div>
            <div className="text-xs text-muted">you hold {noBal.toFixed(2)}</div>
          </div>
        </div>
      </div>

      {notice && (
        <div className="mt-4 rounded-xl border border-warn/40 bg-warn-soft px-4 py-3 text-sm text-warn">
          {notice}
          {lastTx && (
            <span>
              {" "}
              <a className="font-semibold underline" href={solscanTxUrl(lastTx)} target="_blank" rel="noopener noreferrer">
                View on Solscan (devnet)
              </a>
            </span>
          )}
        </div>
      )}

      {/* Chart */}
      {market.asset && (
        <section className="mt-4 rounded-2xl border border-line bg-surface p-4 shadow-sm">
          <PriceChart asset={market.asset} />
        </section>
      )}

      {/* Claim */}
      {market.resolved && (
        <section className="mt-4 rounded-2xl border border-line bg-surface p-4 shadow-sm">
          <h2 className="font-bold">Claim winnings</h2>
          {claimable > 0 ? (
            <>
              <p className="mt-1 text-sm text-muted">
                You hold {claimable.toFixed(2)} winning tokens — each pays 1 mUSDC.
                Claiming burns your YES + NO tokens for this market.
              </p>
              <button
                disabled={busy !== null || !wallet.publicKey}
                onClick={claim}
                className="mt-3 min-h-[44px] rounded-xl bg-gradient-to-r from-[#6366f1] to-[#9945ff] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40"
              >
                {busy === "claim" ? "Claiming…" : `Claim ${claimable.toFixed(2)} mUSDC`}
              </button>
            </>
          ) : (
            <p className="mt-1 text-sm text-muted">
              No winning tokens in this wallet for this market.
            </p>
          )}
        </section>
      )}

      {/* Buy / Sell */}
      {!market.resolved && !expired && (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <section className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
            <h2 className="font-bold">Buy</h2>
            <div className="mt-3 flex gap-2">
              {(["yes", "no"] as const).map((s) => (
                <button
                  key={s}
                  onClick={() => setBuySide(s)}
                  className={`min-h-[44px] flex-1 rounded-xl px-3 py-2.5 text-sm font-bold ${
                    buySide === s
                      ? s === "yes"
                        ? "bg-yes text-yes-ink"
                        : "bg-no text-no-ink"
                      : "bg-surface-2 text-muted"
                  }`}
                >
                  {s.toUpperCase()} · {((s === "yes" ? market.yesPrice : market.noPrice) * 100).toFixed(0)}¢
                </button>
              ))}
            </div>
            <label className="mt-3 block text-xs font-medium text-muted">
              Amount (mUSDC)
              <input
                type="number"
                min="0"
                step="0.1"
                value={buyAmount}
                onChange={(e) => setBuyAmount(e.target.value)}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-sm text-foreground"
              />
            </label>
            <label className="mt-3 block text-xs font-medium text-muted">
              Slippage tolerance
              <select
                value={slippage}
                onChange={(e) => setSlippage(Number(e.target.value))}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-sm text-foreground"
              >
                <option value={0.5}>0.5%</option>
                <option value={1}>1%</option>
                <option value={2}>2%</option>
              </select>
            </label>
            {buyQuote && (
              <dl className="mt-3 space-y-1 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted">You receive (approx.)</dt>
                  <dd className="font-semibold tabular-nums">
                    ~{fromMicro(buyQuote.tokensMicro).toFixed(2)} {buySide.toUpperCase()}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Fee (2%)</dt>
                  <dd className="tabular-nums">{fromMicro(buyQuote.feeMicro).toFixed(2)} mUSDC</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Minimum received</dt>
                  <dd className="tabular-nums">{fromMicro(buyQuote.minOutMicro).toFixed(2)} {buySide.toUpperCase()}</dd>
                </div>
              </dl>
            )}
            <button
              disabled={busy !== null || !wallet.publicKey || !buyQuote}
              onClick={buy}
              className={`mt-3 min-h-[44px] w-full rounded-xl px-3 py-2.5 text-sm font-bold disabled:opacity-40 ${
                buySide === "yes" ? "bg-yes text-yes-ink" : "bg-no text-no-ink"
              }`}
            >
              {busy === "buy" ? "Buying…" : `Buy ${buySide.toUpperCase()}`}
            </button>
            {!wallet.publicKey && (
              <p className="mt-2 text-center text-xs text-muted">Connect a devnet wallet to trade.</p>
            )}
          </section>

          <section className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
            <h2 className="font-bold">Sell back</h2>
            <p className="mt-1 text-xs text-muted">
              Sell YES/NO tokens back to mUSDC before expiry. You hold {yesBal.toFixed(2)} YES · {noBal.toFixed(2)} NO.
            </p>
            <div className="mt-3 flex gap-2">
              {(["yes", "no"] as const).map((s) => (
                <button
                  key={s}
                  onClick={() => setSellSide(s)}
                  className={`min-h-[44px] flex-1 rounded-xl px-3 py-2.5 text-sm font-bold ${
                    sellSide === s
                      ? s === "yes"
                        ? "bg-yes text-yes-ink"
                        : "bg-no text-no-ink"
                      : "bg-surface-2 text-muted"
                  }`}
                >
                  {s.toUpperCase()}
                </button>
              ))}
            </div>
            <label className="mt-3 block text-xs font-medium text-muted">
              Tokens to sell
              <input
                type="number"
                min="0"
                step="0.1"
                value={sellAmount}
                onChange={(e) => setSellAmount(e.target.value)}
                placeholder={`max ${(sellSide === "yes" ? yesBal : noBal).toFixed(2)}`}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-sm text-foreground"
              />
            </label>
            {sellQuote && (
              <dl className="mt-3 space-y-1 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted">You receive (approx.)</dt>
                  <dd className="font-semibold tabular-nums">~{fromMicro(sellQuote.usdcMicro).toFixed(2)} mUSDC</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Fee (2%)</dt>
                  <dd className="tabular-nums">{fromMicro(sellQuote.feeMicro).toFixed(2)} mUSDC</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Minimum received</dt>
                  <dd className="tabular-nums">{fromMicro(sellQuote.minOutMicro).toFixed(2)} mUSDC</dd>
                </div>
              </dl>
            )}
            <button
              disabled={
                busy !== null ||
                !wallet.publicKey ||
                !sellQuote ||
                Number(sellAmount) > (sellSide === "yes" ? yesBal : noBal)
              }
              onClick={sell}
              className="mt-3 min-h-[44px] w-full rounded-xl bg-brand px-3 py-2.5 text-sm font-bold text-brand-ink disabled:opacity-40"
            >
              {busy === "sell" ? "Selling…" : `Sell ${sellSide.toUpperCase()}`}
            </button>
            {sellQuote && Number(sellAmount) > (sellSide === "yes" ? yesBal : noBal) && (
              <p className="mt-2 text-xs font-medium text-no">Amount exceeds your {sellSide.toUpperCase()} balance.</p>
            )}
          </section>
        </div>
      )}

      {expired && !market.resolved && (
        <p className="mt-4 rounded-2xl border border-dashed border-line bg-surface p-4 text-sm text-muted">
          This market has expired and is waiting for the keeper to resolve it from the Pyth
          price at expiry. Resolution lands on Day 3 — your tokens stay claimable after it resolves.
        </p>
      )}
    </div>
  );
}
