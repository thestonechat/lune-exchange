import type { OrderStatus } from "@lune-exchange/shared/contracts/quote";
import { formatEta, formatMoney, shortAddress } from "@/lib/format";
import { ClaimForm } from "./claim-form";
import { SuccessView } from "./outcome-views";
import { Pulse } from "./progress-view";
import { Note, RefundSkeleton, Retry } from "./refund-note";
import { useRefundClaim } from "./use-refund-claim";

/**
 * A refunded order whose refund waits for its key (`refundType: "intents"`): asks where to send it, sends it, and
 * follows it to the end. The key comes from this page's link or this browser's storage (`keys`, null while read).
 */
export function RefundClaim({ status, keys, onNew }: { status: OrderStatus; keys: readonly string[] | null; onNew: () => void }) {
  const claim = useRefundClaim(status, keys);
  const { order } = status;
  const waiting = status.refunded ?? status.deposited;
  const amount = waiting ? formatMoney(waiting) : `Your ${order.send.token.symbol}`;
  const sent = claim.claimStatus;

  switch (claim.phase) {
    case "form":
      return claim.balance && <ClaimForm claim={claim} balance={claim.balance} />;
    case "sent":
      return (
        sent && (
          <SuccessView
            title="Refund sent"
            from={order.send.token}
            received={sent.delivered ?? sent.order.receive}
            sent={sent.deposited ?? sent.order.send}
            recipient={sent.order.recipient}
            links={[{ label: "Delivery", links: sent.deliveryTxs }]}
            explorer={{ href: sent.explorerUrl, label: "Track this refund" }}
            onNew={onNew}
          />
        )
      );
    case "sending":
      return (
        <Note glow="accent" title="Sending your refund" icon={<Pulse />} explorer={sent ? { href: sent.explorerUrl, label: "Track this refund" } : undefined}>
          {sent
            ? `${formatMoney(sent.order.send)} to ${shortAddress(sent.order.recipient, 5)} on ${sent.order.receive.token.chain.name}. Usually done in ${formatEta(sent.order.etaSeconds)}.`
            : "On its way."}{" "}
          You can close this page; its link brings you back.
        </Note>
      );
    case "returning":
      return (
        <Note glow="warn" title="Your refund claim didn't go through" action={<Retry onClick={claim.reload} />}>
          It's on its way back to this page, so you can claim it again. Check again in a moment.
        </Note>
      );
    case "error":
      return (
        <Note glow="warn" title="Couldn't check your refund" action={<Retry onClick={claim.reload} />}>
          {amount} is waiting for you. Try again in a moment.
        </Note>
      );
    case "no-key":
      return (
        <Note glow="warn" title="Your swap was refunded" explorer={{ href: status.explorerUrl }} onNew={onNew}>
          {amount} is waiting for you. Open this swap's original link to claim your refund.
        </Note>
      );
    case "empty":
      return (
        <Note title="Nothing to claim right now" explorer={{ href: status.explorerUrl }} onNew={onNew}>
          This refund has already been claimed, or it's still on its way here. This page checks again by itself.
        </Note>
      );
    default:
      return <RefundSkeleton />;
  }
}
