# STRIKE — Demo Video Script (60–90 seconds)

**Purpose:** hackathon submission demo (PREDICT Spark pm-AMM bounty + main track).
**Format:** screen recording, mobile portrait (360×800), English narration + on-screen captions.
**Target length:** 75–90 seconds. No music bed required; keep narration only.
**Status: SCRIPT ONLY — not recorded yet.** Record on Day 4 (1 Dec). The
resolution test **SUCCEEDED 30 Nov** (first market resolved NO, claim paid
+54.899999 mUSDC) — the claim shot (Shot 7) can now be recorded for real.

## Recording setup (read before recording)

- **Record on a real phone or laptop browser against the LIVE URL
  https://strike-psi-six.vercel.app — NOT from the VM's headless browser.**
  The VM browser cannot reach `api.devnet.solana.com` (egress proxy blocks it),
  so in the VM the home/market pages only show loading/error states. Only the
  `/stats` page renders fully in the VM, because it reads same-origin
  `/api/stats`. A real browser loads live devnet data fine.
- **Fallback if no real device is available:** record the `/stats` shots from
  the local dev server (`pnpm dev`, http://localhost:3000/stats) in the VM
  browser, and record the trading shots later on a real device. Do NOT ship a
  video that shows the "Live market counts unavailable" banner as if it were
  the product — that banner is a VM-only artifact.
- **Wallet:** use a throwaway devnet wallet funded with mock USDC from the
  pm-AMM faucet (1,000 mUSDC). Never show a seed phrase, private key, or
  mainnet wallet on screen. Blur the full wallet address if it appears;
  the short form (`6o6T…ZGua`) is fine.
- **Before recording:** confirm at least one live market exists on the home
  page (keeper creates markets when fewer than 3 are live per asset).
- **After recording:** check the video plays end-to-end, narration is audible,
  and every on-screen number matches `/stats` at recording time.

## Shots

### Shot 1 — Hook (0:00–0:06, 6s)
- **Visual:** Live app home page on mobile, BTC market card visible.
  On-screen text overlay: "STRIKE — perps without liquidation."
- **Narration:** "Perps without liquidation. STRIKE turns a price view into a
  capped-loss bet — max loss is your stake, nothing more."

### Shot 2 — The market (0:06–0:20, 14s)
- **Visual:** Scroll the home page, tap into the BTC market
  ("Will BTC close above $60,800…?"). Show strike, 6-hour expiry, live odds
  and the price chart.
- **Narration:** "Every few hours STRIKE auto-creates a short market — here,
  will Bitcoin close above sixty thousand eight hundred? You see the strike,
  the expiry, and the live odds before you risk anything."

### Shot 3 — Connect wallet (0:20–0:32, 12s)
- **Visual:** Tap "Select Wallet", pick Phantom (devnet), wallet connects.
  Show the connected state in the header.
- **Narration:** "Connect a wallet — Phantom or Solflare, devnet. No sign-up,
  no deposit to STRIKE itself. Your funds stay in your wallet until you trade."

### Shot 4 — Buy YES (0:32–0:55, 23s)
- **Visual:** Market detail → buy form. Enter 5 mUSDC, show the quote
  (tokens out, slippage), tap Buy YES, confirm in the wallet, wait for the
  confirmation toast. Cut to the Solscan transaction page for the swap
  (or show the tx signature on screen for 2s).
- **Narration:** "Five mock USDC buys YES. The quote is shown before you sign,
  the fee is two percent, and the trade settles on-chain on the pm-AMM — not
  in a database. This exact swap is on devnet, verifiable on Solscan."

### Shot 5 — Proof: the stats page (0:55–1:12, 17s)
- **Visual:** Open `/stats`. Show the cards: 1 trade, 5.00 volume,
  0.10 fees, 1 user, 1 resolved market, 2 claims, 54.90 claimed — then the
  market row and the leaderboard.
- **Narration:** "And here is the proof. Every trade, every fee, counted by a
  read-only indexer from on-chain signatures. Traction you can verify — that
  is what the bounty asks for."

### Shot 6 — Close (1:12–1:25, 13s)
- **Visual:** Back to the market page; on-screen text overlay with the three
  links: live app, GitHub repo, hackathon page.
- **Narration:** "Markets resolve from Pyth at expiry, winnings claim one-to-one
  in USDC. STRIKE — capped-loss price bets on Solana. Live now on devnet."

## Shot 7 — Claim (READY — record now)

- **What:** after a market resolves, open `/portfolio`, show the claimable
  amount, tap Claim, confirm, show the 1:1 USDC payout.
- **Proven 30 Nov:** the first BTC market expired 03:28 WIB, resolved NO
  (expiry price ~$60,270 vs $60,800 strike; resolve tx `32r1wuws…`), and the
  3-step claim paid **+54.899999 mUSDC** (claim txs `3ntNQutK…` /
  `n4VNB6vV…` / `3FHWPMJo…`, all on devnet Solscan). Record the real claim
  flow on `/portfolio` — either as a 10-second add-on clip spliced before
  Shot 6, or as a second version of the video.
- **Sell rule for the video:** a sell shot is only honest on a LIVE
  (unresolved) market. Selling **after** resolution is impossible by program
  design (Custom 6000 `marketAlreadyResolved`, proven 30 Nov) — so the sell
  step, if shown, must come BEFORE the resolve step in the video's flow.
- **Do NOT fake it:** do not record the claim button on an unresolved market
  and narrate it as a completed claim. The claim above is real; show its
  actual numbers.

## Honesty checklist (before submitting the video)

- [ ] Every number on screen matches `/api/stats` at recording time.
- [ ] No shot claims resolution, sell, or claim as tested unless it shows the
      real on-chain result (resolution + claim proven 30 Nov; a sell shot is
      only honest on a live, unresolved market — never after resolution).
- [ ] No mainnet wallet, seed phrase, or private key appears on screen.
- [ ] The video shows the live Vercel URL, not a localhost address
      (except the VM-fallback `/stats` shots, if used — label them as such
      in the edit, or re-record on a real device).
- [ ] Video plays end-to-end; narration audible; captions match narration.
