import type { Money } from "@lune-exchange/shared/contracts/tokens";
import { Undo2 } from "lucide-react";
import { useState } from "react";
import { isApiError } from "@/lib/api";
import { cn, formatEta, formatMoney } from "@/lib/format";
import { AddressField } from "../swap/address-field";
import { QuotedAmount, SwapCard } from "../swap/swap-card";
import { TokenPicker } from "../swap/token-picker";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { Sheet } from "../ui/sheet";
import type { RefundClaimState } from "./use-refund-claim";

/**
 * Where a refund should go: one address, the token to get it as (the one sent, by default), what will arrive and the
 * network's fee, then "Send the refund". Nothing to sign elsewhere: the browser signs with the order's refund key.
 */
export function ClaimForm({ claim, balance }: { claim: RefundClaimState; balance: Money }) {
  const [picking, setPicking] = useState(false);
  const { to, preview, error } = claim;
  const refunded = balance.token;
  const quote = preview.data;
  // The price on screen belongs to the token picked (a change hides the old one's numbers until the new ones land).
  const shown = quote?.receive.token.assetId === to?.assetId ? quote : undefined;
  const refusal = preview.error && isApiError(preview.error) ? preview.error : null;
  const fieldError = (field: "recipient" | "amount") => (error?.field === field ? error.message : refusal?.field === field ? refusal.message : null);
  const tooSmall = fieldError("amount");
  // Too little for this chain, or no route: said calmly, with the way out (another token) one tap away.
  const note = tooSmall ?? (refusal && !refusal.field ? refusal.message : null);
  const offer = to?.assetId === refunded.assetId || !!note;

  return (
    <div className="flex flex-col gap-3">
      <Card glow="warn" className="motion-safe:animate-rise">
        <p className="flex items-center gap-2 text-[16px] font-medium">
          <Undo2 aria-hidden className="size-4 text-warn" />
          Your swap was refunded
        </p>
        <p className="mt-1 text-[14px] leading-snug text-muted text-pretty">Choose where to send your {formatMoney(balance)}.</p>
        {claim.retried && <p className="mt-2 text-[13px] text-warn text-pretty">Your last claim didn't go through, so the refund came back here. Try again.</p>}
      </Card>

      <div className="mt-1 motion-safe:animate-rise [animation-delay:60ms]">
        <AddressField
          label="Send to"
          token={to}
          value={claim.recipient}
          onChange={claim.setRecipient}
          check={claim.recipientCheck}
          hint={to ? `Your ${to.chain.name} address, where your ${to.symbol} arrives.` : ""}
          error={fieldError("recipient")}
          inferred={claim.fromWallet ? "Your connected wallet" : null}
        />
      </div>

      <div className="motion-safe:animate-rise [animation-delay:120ms]">
        <SwapCard
          label="You get"
          token={to}
          onPickToken={() => setPicking(true)}
          below={
            shown ? (
              <span className="truncate">
                {shown.deliveryFee ? `Network fee ${formatMoney(shown.deliveryFee)} · ` : ""}
                {formatEta(shown.etaSeconds)}
              </span>
            ) : null
          }
        >
          <QuotedAmount amount={shown?.receive.amount ?? null} token={to} loading={preview.isFetching && !shown} stale={!!tooSmall} />
        </SwapCard>
        {note && <p className={cn("mt-2 px-1 text-[13px] text-pretty", tooSmall ? "text-warn" : "text-muted")}>{note}</p>}
        {offer && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setPicking(true)}
              className="inline-flex min-h-11 items-center px-1 text-[13px] font-medium text-accent hover:text-accent-strong"
            >
              Get it as another token
            </button>
          </div>
        )}
      </div>

      <Button block disabled={!claim.ready} onClick={claim.start} className="motion-safe:animate-rise [animation-delay:160ms]">
        {claim.pending ? "Sending your refund…" : "Send the refund"}
      </Button>
      {error && !error.field && (
        <p role="alert" className="text-center text-[13px] text-danger text-pretty motion-safe:animate-rise">
          {error.message}
        </p>
      )}

      <Sheet wide open={picking} onClose={() => setPicking(false)} title="Get the refund as">
        <TokenPicker
          tokens={claim.tokens}
          selected={to?.assetId ?? null}
          onPick={(assetId) => {
            claim.pickToken(assetId);
            setPicking(false);
          }}
        />
      </Sheet>
    </div>
  );
}
