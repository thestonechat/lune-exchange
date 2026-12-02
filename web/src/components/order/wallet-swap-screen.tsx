import { CHAINS } from "@lune-exchange/shared/chains";
import { useQuery } from "@tanstack/react-query";
import { OctagonX, RotateCw, Undo2 } from "lucide-react";
import { useEffect } from "react";
import { isRetryable } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { queries } from "@/lib/queries";
import { parseWalletSwapId } from "@/lib/route";
import { Button, Shimmer } from "../ui/button";
import { Card } from "../ui/card";
import { ExplorerLink, SuccessView } from "./outcome-views";

/** "View on Solscan" for Solscan; any other explorer (a chain's, a route's own) by its role. */
const explorerLabel = (url: string) => (/(^|\.)solscan\.io$/.test(new URL(url).hostname) ? "View on Solscan" : "View on explorer");

/**
 * A swap the user's wallet signed, followed by its wallet swap id (or a Jupiter swap's signature, from an older link).
 * On one chain it lands or fails within seconds, all at once; across chains the route delivers (or refunds) after a
 * few minutes. What moved is read from the transactions, so the page works from its URL alone.
 */
export function WalletSwapScreen({ id, until, onNew, onTitle }: { id: string; until: number; onNew: () => void; onTitle: (title: string) => void }) {
  const status = useQuery(queries.walletSwap(id, until));
  const state = status.data?.state;
  useEffect(() => onTitle(state === "success" ? "" : state === "processing" || !state ? "Swapping" : "Swap"), [state, onTitle]);
  const parsed = parseWalletSwapId(id);
  // Older links are Jupiter's, on Solana. A route across chains (Relay, Mayan) takes minutes.
  const chain = CHAINS[parsed?.chain ?? "sol"]?.name ?? "its chain";
  const acrossChains = parsed?.provider === "relay" || parsed?.provider === "mayan";
  const explorer = status.data ? { href: status.data.explorerUrl, label: explorerLabel(status.data.explorerUrl) } : null;

  if (status.data?.state === "success" && status.data.received) {
    const { received, sent, owner, recipient, explorerUrl } = status.data;
    return (
      <SuccessView
        from={sent?.token ?? received.token}
        received={received}
        sent={sent}
        recipient={recipient ?? owner}
        // The explorer link below opens the same page.
        links={[]}
        explorer={{ href: explorerUrl, label: explorerLabel(explorerUrl) }}
        onNew={onNew}
      />
    );
  }

  if (status.data?.state === "success" && explorer)
    return (
      <Card glow="ok" role="status" className="motion-safe:animate-rise">
        <p className="text-[16px] font-medium">Swapped</p>
        <p className="mt-1 text-[14px] text-muted">It's in your wallet.</p>
        <ExplorerLink {...explorer} />
      </Card>
    );

  if (status.data && status.data.state !== "processing" && explorer) {
    const { state: ended, sent } = status.data;
    const refunded = ended === "refunded";
    return (
      <div className="flex flex-col gap-4">
        <Card glow={refunded ? "warn" : "danger"} role="status" className="motion-safe:animate-rise">
          <p className="flex items-center gap-2 text-[16px] font-medium">
            {refunded ? <Undo2 aria-hidden className="size-4 text-warn" /> : <OctagonX aria-hidden className="size-4 text-danger" />}
            {refunded ? "Refunded" : "Swap didn't go through"}
          </p>
          <p className="mt-1 text-[14px] leading-snug text-muted text-pretty">
            {refunded
              ? `The swap couldn't be delivered, so ${sent ? formatMoney(sent) : "what you swapped"} went back to your wallet.`
              : ended === "expired"
                ? "The transaction didn't land in time, so nothing was swapped."
                : `It failed on ${chain}, usually because the price moved past your limit. Nothing was swapped; only the network fee was spent.`}
          </p>
        </Card>
        <div className="flex flex-col items-center gap-2">
          <ExplorerLink {...explorer} />
          <Button block onClick={onNew}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  if (status.isError)
    return (
      <Card glow="warn" role="alert" className="motion-safe:animate-rise">
        <p className="text-[16px] font-medium">Couldn't check this swap</p>
        <p className="mt-1 text-[14px] text-muted text-pretty">{status.error.message}</p>
        {isRetryable(status.error) && (
          <Button block variant="secondary" className="mt-4" onClick={() => status.refetch()}>
            <RotateCw aria-hidden />
            Try again
          </Button>
        )}
      </Card>
    );

  return (
    <div aria-busy className="flex flex-col items-center gap-3 pt-16 text-center motion-safe:animate-rise">
      <span className="relative inline-flex size-3">
        <span className="absolute inset-0 rounded-full bg-accent motion-safe:animate-halo" />
        <span className="relative size-3 rounded-full bg-accent" />
      </span>
      <p className="mt-3 font-display text-[28px] leading-tight">Swapping</p>
      <p className="text-[14px] text-muted text-pretty">
        {acrossChains
          ? "Swapping across chains. Most finish in under a minute."
          : `Confirming on ${chain}. Usually ${parsed && parsed.chain !== "sol" ? "under a minute" : "a second or two"}.`}
      </p>
      <Shimmer className="mt-6 h-4 w-40" />
    </div>
  );
}
