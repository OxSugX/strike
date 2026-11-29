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

// Chart colors follow the active theme (dark = Solana green line, light =
// indigo line). Re-applied on the `strike-theme-change` event from the toggle.
function chartColors() {
  const light =
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("light");
  return light
    ? {
        text: "#5c5c78",
        grid: "rgba(23, 23, 43, 0.07)",
        line: "#4f46e5",
        top: "rgba(79, 70, 229, 0.22)",
        bottom: "rgba(79, 70, 229, 0)",
      }
    : {
        text: "#9b9bb5",
        grid: "rgba(255, 255, 255, 0.07)",
        line: "#14f195",
        top: "rgba(20, 241, 149, 0.28)",
        bottom: "rgba(20, 241, 149, 0)",
      };
}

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
    const colors = chartColors();
    const chart = createChart(el, {
      width: el.clientWidth,
      height: 220,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: colors.text,
      },
      grid: { vertLines: { color: colors.grid }, horzLines: { color: colors.grid } },
      timeScale: { timeVisible: true, secondsVisible: false },
    });
    const series = chart.addSeries(AreaSeries, {
      lineColor: colors.line,
      topColor: colors.top,
      bottomColor: colors.bottom,
      lineWidth: 2,
    });
    chartRef.current = chart;
    seriesRef.current = series;
    const onResize = () => chart.applyOptions({ width: el.clientWidth });
    const onTheme = () => {
      const c = chartColors();
      chart.applyOptions({
        layout: { textColor: c.text },
        grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      });
      series.applyOptions({ lineColor: c.line, topColor: c.top, bottomColor: c.bottom });
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("strike-theme-change", onTheme);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("strike-theme-change", onTheme);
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
        <span className="text-xs font-semibold uppercase tracking-wider text-muted">
          {asset}/USD reference · CoinGecko (display only)
        </span>
        <div className="flex gap-1 text-xs">
          {([1, 7] as const).map((d) => (
            <button
              key={d}
              onClick={() => setDays(d)}
              className={`min-h-[32px] rounded-lg px-3 py-1.5 font-semibold ${
                days === d
                  ? "bg-brand text-brand-ink"
                  : "bg-surface-2 text-muted"
              }`}
            >
              {d === 1 ? "24h" : "7d"}
            </button>
          ))}
        </div>
      </div>
      <div ref={containerRef} className="w-full" />
      {loading && <p className="mt-1 text-xs text-muted">Loading chart…</p>}
      {error && (
        <p className="mt-1 text-xs font-medium text-no">
          Chart unavailable ({error}) — CoinGecko free tier is rate-limited. Prices above still load.
        </p>
      )}
      <p className="mt-1 text-[11px] text-faint">
        Resolution uses Pyth on-chain prices at expiry, not this chart.
      </p>
    </div>
  );
}
