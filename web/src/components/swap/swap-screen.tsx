import { isEvmChain } from "@lune-exchange/shared/chains";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { queries } from "@/lib/queries";
import { Sheet } from "../ui/sheet";
import { useWallet } from "../wallet/wallet-store";
import type { Side } from "./draft-store";
import { RecentSwaps } from "./recent-swaps";
import { SwapForm } from "./swap-form";
import { TokenPicker } from "./token-picker";
import { useQuote } from "./use-quote";
import { useStartSwap } from "./use-start-swap";
import { useSwapDraft } from "./use-swap-draft";

/** The swap form with its live prices → Swap starts it on the best route → `go` to follow it. */
export function SwapScreen({ go }: { go: (href: string) => void }) {
  const tokens = useQuery(queries.tokens());
  const draft = useSwapDraft(tokens.data);
  const quote = useQuote(draft.request);
  const swap = useStartSwap(draft, quote, go);
  const openWallet = useWallet((s) => s.setSheet);
  const setFocus = useWallet((s) => s.setFocus);
  const fromChain = draft.from?.chain.id;
  // The header shows first the wallet that can send this swap.
  useEffect(() => {
    if (fromChain) setFocus(fromChain === "sol" ? "solana" : isEvmChain(fromChain) ? "evm" : null);
  }, [fromChain, setFocus]);
  const [picking, setPicking] = useState<Side | null>(null);

  return (
    <>
      <SwapForm
        draft={draft}
        quote={quote}
        onPickToken={setPicking}
        onSwap={swap.start}
        onConnect={() => openWallet(true)}
        submitting={swap.pending}
        viaWallet={swap.viaWallet}
        orderError={swap.error}
        notice={tokens.isError && !tokens.data ? "Couldn't load tokens. Trying again…" : null}
      />
      <RecentSwaps />
      <Sheet wide open={picking !== null} onClose={() => setPicking(null)} title={picking === "to" ? "Token to receive" : "Token to send"}>
        <TokenPicker
          tokens={tokens.data}
          selected={(picking === "to" ? draft.to : draft.from)?.assetId ?? null}
          onPick={(assetId) => {
            if (picking) draft.pick(picking, assetId, quote.stale ? null : quote.data?.receive);
            setPicking(null);
          }}
        />
      </Sheet>
    </>
  );
}
