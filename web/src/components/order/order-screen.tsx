import type { OrderState } from "@lune-exchange/shared/contracts/quote";
import { useQuery } from "@tanstack/react-query";
import { RotateCw } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { isApiError, isRetryable } from "@/lib/api";
import { queries } from "@/lib/queries";
import { findRecent } from "@/lib/recent";
import { keyFragment, keyFromFragment, readRefundKey, refundKeysFor } from "@/lib/refund-link";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { DepositView } from "./deposit-view";
import { OrderSkeleton } from "./order-skeleton";
import { EndedView, SuccessView } from "./outcome-views";
import { ProgressView } from "./progress-view";

// The claim (and its signing code) loads only for a refund that waits for its key.
const RefundClaim = lazy(() => import("./refund-claim").then((m) => ({ default: m.RefundClaim })));
const OriginRefund = lazy(() => import("./origin-refund").then((m) => ({ default: m.OriginRefund })));

export const TITLE: Record<OrderState, string> = {
  awaiting_deposit: "Send the deposit",
  incomplete_deposit: "Send the deposit",
  deposit_seen: "Swapping",
  processing: "Swapping",
  success: "",
  refunded: "Swap",
  failed: "Swap",
};

/**
 * One order, followed live from 1Click by its deposit address (the URL holds it, so the page can be closed and
 * reopened anywhere). The order's own status is the only source: nothing about it is kept on our side, except its
 * refund key, which only the link (after `#`) and this browser hold.
 */
export function OrderScreen({ id, memo, onNew, onTitle }: { id: string; memo: string | null; onNew: () => void; onTitle: (title: string) => void }) {
  const status = useQuery(queries.order(id, memo));
  const [seen, setSeen] = useState<string | null>(null);
  useEffect(() => setSeen(findRecent(id)?.seenReceive ?? null), [id]);
  const state = status.data?.state;
  // A refund that waits for its key is claimed here (a failed swap's too: whatever came back sits in the same account).
  const ended = state === "refunded" || state === "failed";
  const claiming = ended && status.data?.order.refundType === "intents";
  // Relay refunds on the chain sent from: to a key made here for the order (sent on from this page), or a wallet.
  const onOrigin = ended && status.data?.order.provider === "relay" && status.data.order.refundType === "origin_chain";
  const keys = useRefundKeys(id, state ? state === "awaiting_deposit" || state === "incomplete_deposit" || claiming || onOrigin : null);
  useEffect(() => onTitle(claiming || onOrigin ? "Refund" : state ? TITLE[state] : "Swap"), [state, claiming, onOrigin, onTitle]);

  if (status.data) {
    const data = status.data;
    switch (data.state) {
      case "awaiting_deposit":
      case "incomplete_deposit":
        return <DepositView id={id} status={data} seenReceive={seen} refundLink={keys?.[0] ? window.location.href : null} onNew={onNew} />;
      case "deposit_seen":
      case "processing":
        return <ProgressView status={data} />;
      case "success":
        return (
          <SuccessView
            from={data.order.send.token}
            received={data.delivered ?? data.order.receive}
            sent={data.deposited ?? data.order.send}
            recipient={data.order.recipient}
            links={[
              { label: "Delivery", links: data.deliveryTxs },
              { label: "Deposit", links: data.depositTxs },
            ]}
            explorer={{ href: data.explorerUrl }}
            onNew={onNew}
          />
        );
      default:
        return claiming || onOrigin ? (
          <Suspense fallback={<OrderSkeleton />}>
            {claiming ? <RefundClaim status={data} keys={keys} onNew={onNew} /> : <OriginRefund status={data} keys={keys} onNew={onNew} />}
          </Suspense>
        ) : (
          <EndedView status={data} onNew={onNew} />
        );
    }
  }

  if (status.isError) {
    const missing = isApiError(status.error, "not_found");
    const retry = isRetryable(status.error);
    return (
      <Card glow={missing ? undefined : "warn"} role="alert" className="motion-safe:animate-rise">
        <p className="text-[16px] font-medium">{missing ? "No swap at this link" : "Couldn't check this swap"}</p>
        <p className="mt-1 text-[14px] text-muted text-pretty">{missing ? "Check the link, or start a new swap." : status.error.message}</p>
        <div className="mt-4 flex flex-col gap-2">
          {retry && (
            <Button block variant="secondary" onClick={() => status.refetch()}>
              <RotateCw aria-hidden />
              Try again
            </Button>
          )}
          <Button block onClick={onNew}>
            Start a new swap
          </Button>
        </div>
      </Card>
    );
  }

  return <OrderSkeleton wide />;
}

/**
 * The refund keys this browser has for the order (null until read): the link's, saved here when new, and the stored
 * one. The address bar carries the key only while the page is the one to keep (`keep`: a deposit awaited, a refund to
 * take; null: not known yet), so a link shared from any other page doesn't hand it over. A key this browser couldn't
 * store stays in the link.
 */
function useRefundKeys(id: string, keep: boolean | null): string[] | null {
  const [keys, setKeys] = useState<string[] | null>(null);
  useEffect(() => setKeys(refundKeysFor(id, window.location.hash)), [id]);
  useEffect(() => {
    if (keep === null) return;
    const { pathname, search, hash } = window.location;
    const linked = keyFromFragment(hash);
    const stored = readRefundKey(id);
    const next =
      keep && !linked && stored ? `${pathname}${search}${keyFragment(stored)}` : !keep && linked && linked === stored ? `${pathname}${search}` : null;
    if (next) window.history.replaceState(window.history.state, "", next);
  }, [id, keep]);
  return keys;
}
