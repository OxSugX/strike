// STRIKE — market detail route. The detail UI is a client component that
// reads the PDA via useParams(), so it renders inside <Suspense> (Next 16
// prerendering requires client hooks to stream behind a Suspense boundary).
import { Suspense } from "react";
import { MarketDetail } from "@/components/MarketDetail";

export default function MarketPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading market from devnet…</p>}>
      <MarketDetail />
    </Suspense>
  );
}
