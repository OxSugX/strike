"use client";

// STRIKE — reference price chart (lightweight-charts, CoinGecko data).
// DISPLAY ONLY: the chart shows the reference price so traders can judge a
// strike. Market RESOLUTION uses Pyth on-chain prices, never CoinGecko.
import { useEffect, useRef, useState } from "react";
import {
  AreaSeries,
  ColorType,
  createChart,
  type IChartApi,
  type ISeriesApi,
} from "lightweight-charts";
import { fetchChartPoints } from "@/lib/chart";

export function PriceChart({ asset }: { asset: "SOL" | "BTC" }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Area"> | null>(null);
  const [days, setDays] = useState<1 | 7>(1);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = createChart(el, {
      width: el.clientWidth,
      height: 220,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#71717a",
      },
      grid: { vertLines: { color: "rgba(0,0,0,0.06)" }, horzLines: { color: "rgba(0,0,0,0.06)" } },
      timeScale: { timeVisible: true, secondsVisible: false },
    });
    const series = chart.addSeries(AreaSeries, {
      lineColor: "#059669",
      topColor: "rgba(5,150,105,0.25)",
      bottomColor: "rgba(5,150,105,0)",
      lineWidth: 2,
    });
    chartRef.current = chart;
    seriesRef.current = series;
    const onResize = () => chart.applyOptions({ width: el.clientWidth });
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchChartPoints(asset, days)
      .then((points) => {
        if (cancelled) return;
        seriesRef.current?.setData(
          points.map((p) => ({ time: p.time as never, value: p.value })),
        );
        chartRef.current?.timeScale().fitContent();
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [asset, days]);

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs uppercase tracking-wide text-zinc-500">
          {asset}/USD reference · CoinGecko (display only)
        </span>
        <div className="flex gap-1 text-xs">
          {([1, 7] as const).map((d) => (
            <button
              key={d}
              onClick={() => setDays(d)}
              className={`rounded-md px-2 py-1 font-medium ${
                days === d
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                  : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
              }`}
            >
              {d === 1 ? "24h" : "7d"}
            </button>
          ))}
        </div>
      </div>
      <div ref={containerRef} className="w-full" />
      {loading && <p className="mt-1 text-xs text-zinc-500">Loading chart…</p>}
      {error && (
        <p className="mt-1 text-xs text-rose-600">
          Chart unavailable ({error}) — CoinGecko free tier is rate-limited. Prices above still load.
        </p>
      )}
      <p className="mt-1 text-[11px] text-zinc-400">
        Resolution uses Pyth on-chain prices at expiry, not this chart.
      </p>
    </div>
  );
}
