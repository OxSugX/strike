"use client";

// STRIKE — market detail: live odds, chart, buy YES/NO, sell back, claim.
// Swap + claim calls are wired to the connected wallet and run ONLY when the
// user clicks the button in their browser. No transaction is ever submitted
// by the app itself, and nothing here is tested on-chain without funds.
import { useCallback, useEffect, useMemo, useState } from "react";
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
import { PriceChart } from "@/components/PriceChart";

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
    return <p className="text-sm text-zinc-500">Loading market from devnet…</p>;
  }
  if (loadError || !market) {
    return (
      <div className="rounded-xl border border-dashed border-zinc-300 p-6 text-sm text-zinc-500 dark:border-zinc-700">
        {loadError ?? "Market not found."}
      </div>
    );
  }

  const expired = !market.resolved && market.endTs <= Math.floor(Date.now() / 1000);

  return (
    <div>
      {/* Question + status */}
      <div className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center gap-2">
          {market.isStrike && (
            <span className="rounded-full bg-zinc-900 px-2 py-0.5 text-[11px] font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900">
              STRIKE
            </span>
          )}
          {market.resolved ? (
            <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              Resolved — {market.winningSide === 1 ? "YES" : market.winningSide === 2 ? "NO" : "?"} won
            </span>
          ) : expired ? (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">
              Expired — awaiting resolution
            </span>
          ) : (
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
              Live · {countdown(market.endTs)}
            </span>
          )}
        </div>
        <h1 className="mt-2 text-xl font-bold leading-snug">{market.name}</h1>
        <p className="mt-1 font-mono text-[11px] text-zinc-400">{market.pda}</p>
        <div className="mt-4 grid grid-cols-2 gap-2 text-center">
          <div className="rounded-lg bg-emerald-50 p-3 dark:bg-emerald-950">
            <div className="text-xs text-emerald-700 dark:text-emerald-300">YES</div>
            <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-300">
              {(market.yesPrice * 100).toFixed(0)}¢
            </div>
            <div className="text-xs text-zinc-500">you hold {yesBal.toFixed(2)}</div>
          </div>
          <div className="rounded-lg bg-rose-50 p-3 dark:bg-rose-950">
            <div className="text-xs text-rose-700 dark:text-rose-300">NO</div>
            <div className="text-2xl font-bold text-rose-700 dark:text-rose-300">
              {(market.noPrice * 100).toFixed(0)}¢
            </div>
            <div className="text-xs text-zinc-500">you hold {noBal.toFixed(2)}</div>
          </div>
        </div>
      </div>

      {notice && (
        <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          {notice}
          {lastTx && (
            <span>
              {" "}
              <a className="underline" href={solscanTxUrl(lastTx)} target="_blank" rel="noopener noreferrer">
                View on Solscan (devnet)
              </a>
            </span>
          )}
        </div>
      )}

      {/* Chart */}
      {market.asset && (
        <section className="mt-4 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
          <PriceChart asset={market.asset} />
        </section>
      )}

      {/* Claim */}
      {market.resolved && (
        <section className="mt-4 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
          <h2 className="font-semibold">Claim winnings</h2>
          {claimable > 0 ? (
            <>
              <p className="mt-1 text-sm text-zinc-500">
                You hold {claimable.toFixed(2)} winning tokens — each pays 1 mUSDC.
                Claiming burns your YES + NO tokens for this market.
              </p>
              <button
                disabled={busy !== null || !wallet.publicKey}
                onClick={claim}
                className="mt-3 rounded-lg bg-zinc-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"
              >
                {busy === "claim" ? "Claiming…" : `Claim ${claimable.toFixed(2)} mUSDC`}
              </button>
            </>
          ) : (
            <p className="mt-1 text-sm text-zinc-500">
              No winning tokens in this wallet for this market.
            </p>
          )}
        </section>
      )}

      {/* Buy / Sell */}
      {!market.resolved && !expired && (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <section className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="font-semibold">Buy</h2>
            <div className="mt-3 flex gap-2">
              {(["yes", "no"] as const).map((s) => (
                <button
                  key={s}
                  onClick={() => setBuySide(s)}
                  className={`flex-1 rounded-lg px-3 py-2 text-sm font-semibold ${
                    buySide === s
                      ? s === "yes"
                        ? "bg-emerald-600 text-white"
                        : "bg-rose-600 text-white"
                      : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                  }`}
                >
                  {s.toUpperCase()} · {((s === "yes" ? market.yesPrice : market.noPrice) * 100).toFixed(0)}¢
                </button>
              ))}
            </div>
            <label className="mt-3 block text-xs text-zinc-500">
              Amount (mUSDC)
              <input
                type="number"
                min="0"
                step="0.1"
                value={buyAmount}
                onChange={(e) => setBuyAmount(e.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              />
            </label>
            <label className="mt-3 block text-xs text-zinc-500">
              Slippage tolerance
              <select
                value={slippage}
                onChange={(e) => setSlippage(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              >
                <option value={0.5}>0.5%</option>
                <option value={1}>1%</option>
                <option value={2}>2%</option>
              </select>
            </label>
            {buyQuote && (
              <dl className="mt-3 space-y-1 text-sm">
                <div className="flex justify-between">
                  <dt className="text-zinc-500">You receive (approx.)</dt>
                  <dd className="font-semibold tabular-nums">
                    ~{fromMicro(buyQuote.tokensMicro).toFixed(2)} {buySide.toUpperCase()}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Fee (2%)</dt>
                  <dd className="tabular-nums">{fromMicro(buyQuote.feeMicro).toFixed(2)} mUSDC</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Minimum received</dt>
                  <dd className="tabular-nums">{fromMicro(buyQuote.minOutMicro).toFixed(2)} {buySide.toUpperCase()}</dd>
                </div>
              </dl>
            )}
            <button
              disabled={busy !== null || !wallet.publicKey || !buyQuote}
              onClick={buy}
              className={`mt-3 w-full rounded-lg px-3 py-2 text-sm font-semibold text-white disabled:opacity-40 ${
                buySide === "yes" ? "bg-emerald-600" : "bg-rose-600"
              }`}
            >
              {busy === "buy" ? "Buying…" : `Buy ${buySide.toUpperCase()}`}
            </button>
            {!wallet.publicKey && (
              <p className="mt-2 text-center text-xs text-zinc-500">Connect a devnet wallet to trade.</p>
            )}
          </section>

          <section className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="font-semibold">Sell back</h2>
            <p className="mt-1 text-xs text-zinc-500">
              Sell YES/NO tokens back to mUSDC before expiry. You hold {yesBal.toFixed(2)} YES · {noBal.toFixed(2)} NO.
            </p>
            <div className="mt-3 flex gap-2">
              {(["yes", "no"] as const).map((s) => (
                <button
                  key={s}
                  onClick={() => setSellSide(s)}
                  className={`flex-1 rounded-lg px-3 py-2 text-sm font-semibold ${
                    sellSide === s
                      ? s === "yes"
                        ? "bg-emerald-600 text-white"
                        : "bg-rose-600 text-white"
                      : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                  }`}
                >
                  {s.toUpperCase()}
                </button>
              ))}
            </div>
            <label className="mt-3 block text-xs text-zinc-500">
              Tokens to sell
              <input
                type="number"
                min="0"
                step="0.1"
                value={sellAmount}
                onChange={(e) => setSellAmount(e.target.value)}
                placeholder={`max ${(sellSide === "yes" ? yesBal : noBal).toFixed(2)}`}
                className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              />
            </label>
            {sellQuote && (
              <dl className="mt-3 space-y-1 text-sm">
                <div className="flex justify-between">
                  <dt className="text-zinc-500">You receive (approx.)</dt>
                  <dd className="font-semibold tabular-nums">~{fromMicro(sellQuote.usdcMicro).toFixed(2)} mUSDC</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Fee (2%)</dt>
                  <dd className="tabular-nums">{fromMicro(sellQuote.feeMicro).toFixed(2)} mUSDC</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Minimum received</dt>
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
              className="mt-3 w-full rounded-lg bg-zinc-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"
            >
              {busy === "sell" ? "Selling…" : `Sell ${sellSide.toUpperCase()}`}
            </button>
            {sellQuote && Number(sellAmount) > (sellSide === "yes" ? yesBal : noBal) && (
              <p className="mt-2 text-xs text-rose-600">Amount exceeds your {sellSide.toUpperCase()} balance.</p>
            )}
          </section>
        </div>
      )}

      {expired && !market.resolved && (
        <p className="mt-4 rounded-xl border border-dashed border-zinc-300 p-4 text-sm text-zinc-500 dark:border-zinc-700">
          This market has expired and is waiting for the keeper to resolve it from the Pyth
          price at expiry. Resolution lands on Day 3 — your tokens stay claimable after it resolves.
        </p>
      )}
    </div>
  );
}
