import type { Metadata } from "next";
import { Suspense } from "react";
import "./globals.css";
import { WalletProvider } from "@/components/WalletProvider";
import { SiteHeader } from "@/components/SiteHeader";

export const metadata: Metadata = {
  title: "STRIKE — capped-loss price bets on Solana (devnet)",
  description:
    "Auto-generated short-horizon price-target prediction markets on the pm-AMM. Perps without liquidation: buy YES/NO on SOL and BTC with USDC, resolve from Pyth, claim 1:1. Solana Perps & Prediction Markets Hackathon, Dec 2026. Devnet only.",
};

// Theme init — runs before first paint so the correct theme (dark default,
// localStorage override, else prefers-color-scheme) is applied with no flash.
const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("strike-theme");if(!t){t=window.matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"}document.documentElement.classList.toggle("light",t==="light");document.documentElement.classList.toggle("dark",t!=="light")}catch(e){document.documentElement.classList.add("dark")}}())`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="dark h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col bg-background font-sans text-foreground">
        <WalletProvider>
          <Suspense fallback={null}>
            <SiteHeader />
          </Suspense>
          {/* pb leaves room for the mobile bottom nav; md:pb removes it on desktop. */}
          <main className="mx-auto w-full max-w-[1100px] px-4 pb-28 pt-5 md:pb-10 md:pt-7">
            {children}
          </main>
        </WalletProvider>
      </body>
    </html>
  );
}
