import type { OrderStatus } from "@lune-exchange/shared/contracts/quote";
import type { Money } from "@lune-exchange/shared/contracts/tokens";
import { Check, Undo2 } from "lucide-react";
import { isApiError } from "@/lib/api";
import { cn, formatMoney, shortAddress } from "@/lib/format";
import { AddressField } from "../swap/address-field";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { EndedView } from "./outcome-views";
import { Note, RefundSkeleton, Retry } from "./refund-note";
import { TxLinks } from "./tx-links";
import { type OriginRefundState, refusalText, useOriginRefund } from "./use-origin-refund";

/**
 * A Relay order refunded on the chain sent from, to a key this browser made for it: asks where to send the refund and
 * sends it from here. Without the key (another browser, or the link without its `#rk=`), says where the refund went.
 */
export function OriginRefund({ status, keys, onNew }: { status: OrderStatus; keys: readonly string[] | null; onNew: () => void }) {
  const refund = useOriginRefund(status, keys);
  const { order } = status;
  const chain = order.send.token.chain.name;
  const back = status.refunded ?? status.deposited;
  const amount = back ? formatMoney(back) : `Your ${order.send.token.symbol}`;
  const explorer = { href: status.explorerUrl };

  switch (refund.phase) {
    case "form":
      return refund.balance && <RefundForm refund={refund} balance={refund.balance} />;
    case "sent":
      return (
        refund.sent && (
          <Note
            glow="accent"
            icon={<Check aria-hidden className="size-4 text-ok" />}
            title="Refund sent"
            action={<TxLinks links={[{ hash: refund.sent.hash, url: refund.sent.url }]} label="Transaction" />}
            onNew={onNew}
          >
            {formatMoney({ token: order.send.token, amount: refund.sent.amount })} is on its way to {shortAddress(refund.sent.to, 5)} on {chain}. It usually
            arrives within a minute.
          </Note>
        )
      );
    case "wallet":
      return <EndedView status={status} onNew={onNew} />;
    case "no-key":
      return (
        <Note glow="warn" title="Your swap was refunded" explorer={explorer} onNew={onNew}>
          {amount} went back to {shortAddress(order.refundTo, 6)} on {chain}. If that isn't your wallet, it's an address made for this swap: only the browser
          you swapped from can send it on. Open this swap's original link there.
        </Note>
      );
    case "empty":
      return (
        <Note title="Nothing to send right now" explorer={explorer} onNew={onNew}>
          Your refund hasn't reached its address yet, or it was already sent on. This page checks again by itself.
        </Note>
      );
    case "error":
      return (
        <Note glow="warn" title="Couldn't check your refund" action={<Retry onClick={refund.reload} />}>
          {amount} is waiting for you on {chain}. Try again in a moment.
        </Note>
      );
    default:
      return <RefundSkeleton />;
  }
}

/** Where the refund should go (one address on the chain it's on), what arrives after the network fee, then "Send the refund". */
function RefundForm({ refund, balance }: { refund: OriginRefundState; balance: Money }) {
  const { token, previewed, preview, error } = refund;
  const refusal = preview.error && isApiError(preview.error) ? preview.error : null;
  const fieldError = error?.field === "recipient" ? error.message : refusal?.field === "recipient" ? refusal.message : null;
  const note = typeof previewed === "string" ? refusalText(previewed, token.chain.name) : refusal && !refusal.field ? refusal.message : null;
  const amounts = typeof previewed === "object" ? previewed : null;

  return (
    <div className="flex flex-col gap-3">
      <Card glow="warn" className="motion-safe:animate-rise">
        <p className="flex items-center gap-2 text-[16px] font-medium">
          <Undo2 aria-hidden className="size-4 text-warn" />
          Your swap was refunded
        </p>
        <p className="mt-1 text-[14px] leading-snug text-muted text-pretty">
          {formatMoney(balance)} came back to an address made for this swap on {token.chain.name}. Choose where to send it.
        </p>
      </Card>

      <div className="mt-1 motion-safe:animate-rise [animation-delay:60ms]">
        <AddressField
          label="Send to"
          token={token}
          value={refund.recipient}
          onChange={refund.setRecipient}
          check={refund.recipientCheck}
          hint={`Your ${token.chain.name} address, where your ${token.symbol} arrives.`}
          error={fieldError}
          inferred={refund.fromWallet ? "Your connected wallet" : null}
        />
      </div>

      {(amounts || (refund.recipientCheck === "valid" && preview.isFetching)) && (
        <Card className="flex flex-col gap-2 text-[14px] text-muted motion-safe:animate-rise [animation-delay:120ms]">
          <p className="flex items-center justify-between gap-3">
            <span>You get</span>
            <span className={cn("text-right text-ink", !amounts && "opacity-45")}>
              {amounts ? `≈ ${formatMoney({ token, amount: amounts.send.toString() })}` : "…"}
            </span>
          </p>
          <p className="flex items-center justify-between gap-3">
            <span>Network fee</span>
            <span className="text-right">{amounts ? `up to ${formatMoney({ token, amount: amounts.fee.toString() })}` : "…"}</span>
          </p>
        </Card>
      )}
      {note && <p className="px-1 text-[13px] text-warn text-pretty">{note}</p>}

      <Button block disabled={!refund.ready} onClick={refund.start} className="motion-safe:animate-rise [animation-delay:160ms]">
        {refund.pending ? "Sending your refund…" : "Send the refund"}
      </Button>
      {error && !error.field && (
        <p role="alert" className="text-center text-[13px] text-danger text-pretty motion-safe:animate-rise">
          {error.message}
        </p>
      )}
    </div>
  );
}
