import type { Metadata } from "next";
import { Suspense } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { WalletProvider } from "@/components/WalletProvider";
import { SiteHeader } from "@/components/SiteHeader";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "STRIKE — capped-loss price bets on Solana (devnet)",
  description:
    "Auto-generated short-horizon price-target prediction markets on the pm-AMM. Perps without liquidation: buy YES/NO on SOL and BTC with USDC, resolve from Pyth, claim 1:1. Solana Perps & Prediction Markets Hackathon, Dec 2026. Devnet only.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <WalletProvider>
          <Suspense fallback={null}>
            <SiteHeader />
          </Suspense>
          <main className="mx-auto w-full max-w-5xl px-4 py-6">{children}</main>
        </WalletProvider>
      </body>
    </html>
  );
}
