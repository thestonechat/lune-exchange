import type { OrderStatus, TxLink } from "@lune-exchange/shared/contracts/quote";
import type { Money, Token } from "@lune-exchange/shared/contracts/tokens";
import { ArrowUpRight, OctagonX, Undo2 } from "lucide-react";
import { cn, formatMoney, formatQuantity, moneyValue, shortAddress } from "@/lib/format";
import { useTickNumber } from "@/lib/hooks";
import { TickUsd } from "../swap/swap-card";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { SuccessHero } from "./success-hero";
import { TxLinks } from "./tx-links";

/** A quiet link out: by default the swap's own tracking page. */
export function ExplorerLink({ href, label = "Track this swap" }: { href: string; label?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex min-h-11 items-center gap-1 px-3 text-[14px] font-medium text-muted transition-colors hover:text-ink"
    >
      {label}
      <ArrowUpRight className="size-4" aria-hidden />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

/**
 * The end of a swap: what left flows into what arrived, which is the star, with its transactions one tap away. The
 * `explorer` link shows only when there are no transaction links.
 */
export function SuccessView({
  from,
  received,
  sent,
  recipient,
  links,
  explorer,
  onNew,
  title = "Swapped",
}: {
  from: Token;
  received: Money;
  sent: Money | null;
  recipient: string | null;
  links: { label: string; links: TxLink[] }[];
  explorer: { href: string; label?: string };
  onNew: () => void;
  title?: string;
}) {
  const { symbol, priceUsd } = received.token;
  const value = useTickNumber(moneyValue(received), 900);
  const where = recipient ? ` at ${shortAddress(recipient, 5)}` : "";
  return (
    // Phones: a full-height stack, the buttons at the bottom. Larger screens: one card, sized to what it holds.
    <div className="flex min-h-[70dvh] flex-1 flex-col items-center text-center sm:mt-2 sm:min-h-0 sm:flex-none sm:rounded-card sm:border sm:border-line sm:bg-surface sm:px-10 sm:pb-8">
      <div className="flex w-full flex-1 flex-col items-center justify-center pt-8">
        <SuccessHero from={from} to={received.token} />
        <h2 className="mt-7 animate-rise font-display text-[28px] leading-tight [animation-delay:200ms]">{title}</h2>
        <p className="mt-1 max-w-full animate-rise font-display text-[54px] leading-none tracking-[-0.01em] break-words tabular-nums [animation-delay:260ms]">
          <span className="text-ok">+</span>
          {formatQuantity(value, symbol)}
          <small className="ml-2 font-mono text-[14px] tracking-normal text-muted">{symbol}</small>
        </p>
        <TickUsd
          value={priceUsd === null ? null : moneyValue(received) * priceUsd}
          className="mt-2.5 animate-rise text-[16px] text-muted [animation-delay:300ms]"
        />
        <p className="mt-6 animate-rise text-[14px] text-muted text-pretty [animation-delay:360ms]">
          {sent ? `Sent ${formatMoney(sent)} · ` : ""}arrived on {received.token.chain.name}
          {where}
        </p>
        <div className="mt-3 flex animate-rise flex-col items-center [animation-delay:400ms]">
          {links.map((group) => group.links.length > 0 && <TxLinks key={group.label} links={group.links} label={group.label} />)}
        </div>
      </div>
      <div className="mt-8 flex w-full animate-rise flex-col items-center gap-2 [animation-delay:440ms]">
        {!links.some((group) => group.links.length > 0) && <ExplorerLink href={explorer.href} label={explorer.label} />}
        <Button block onClick={onNew}>
          Start a new swap
        </Button>
      </div>
    </div>
  );
}

/** Refunded or failed: what happened in a sentence, in a card with a soft glow, and the way forward. */
export function EndedView({ status, onNew }: { status: OrderStatus; onNew: () => void }) {
  const { order } = status;
  const refunded = status.state === "refunded";
  const back = status.refunded ?? status.deposited;
  return (
    <div className="flex flex-col gap-4">
      <Card glow={refunded ? "warn" : "danger"} role="status" className="motion-safe:animate-rise">
        <p className="flex items-center gap-2 text-[16px] font-medium">
          {refunded ? <Undo2 aria-hidden className="size-4 text-warn" /> : <OctagonX aria-hidden className="size-4 text-danger" />}
          {refunded ? "Refunded" : "Swap didn't go through"}
        </p>
        <p className="mt-1 text-[14px] leading-snug text-muted text-pretty">
          {refunded
            ? `${back ? formatMoney(back) : `Your ${order.send.token.symbol}`} went back to ${shortAddress(order.refundTo, 6)} on ${order.send.token.chain.name}.`
            : `Nothing was delivered. If you sent ${order.send.token.symbol}, it is refunded to ${shortAddress(order.refundTo, 6)}.`}
          {status.refundReason &&
            ` ${status.refundReason
              .replace(/_/g, " ")
              .toLowerCase()
              .replace(/^./, (c) => c.toUpperCase())}.`}
        </p>
        {(status.depositTxs.length > 0 || status.deliveryTxs.length > 0) && (
          <div className={cn("mt-2")}>
            <TxLinks links={[...status.depositTxs, ...status.deliveryTxs]} label={refunded ? "Transaction" : "Deposit"} />
          </div>
        )}
      </Card>
      <div className="flex flex-col items-center gap-2">
        <ExplorerLink href={status.explorerUrl} />
        <Button block onClick={onNew}>
          Start a new swap
        </Button>
      </div>
    </div>
  );
}
