import type { OrderStatus } from "@lune-exchange/shared/contracts/quote";
import type { Money } from "@lune-exchange/shared/contracts/tokens";
import { formatUnits } from "@lune-exchange/shared/contracts/units";
import { Clock, TriangleAlert } from "lucide-react";
import { cn, formatClock, formatMoney, formatQuantity, formatUsd, moneyValue, shortAddress } from "@/lib/format";
import { useSecondsLeft } from "@/lib/hooks";
import { movedAgainst } from "@/lib/quote-math";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { QrCode } from "../ui/qr-code";
import { TokenAvatar } from "../ui/token-avatar";
import { CopyButton, CopyRow, grouped } from "./copy-row";
import { canPayWithWallet, PayWithWallet } from "./pay-with-wallet";

/** Under five minutes left: the clock turns amber. */
const HURRY_SECONDS = 300;

/**
 * Where to send, and exactly what: the amount, the deposit address as text and QR, the memo where the chain needs
 * one, the time left and one clear warning. A partial deposit shows what is still missing instead. When a refund would
 * wait for its key (`refundLink`: this page's link, the key in it), the user is asked to keep the link.
 */
export function DepositView({
  id,
  status,
  seenReceive,
  refundLink,
  onNew,
}: {
  /** The id the page follows the order by. */
  id: string;
  status: OrderStatus;
  seenReceive: string | null;
  refundLink: string | null;
  onNew: () => void;
}) {
  const { order } = status;
  const { token } = order.send;
  const left = useSecondsLeft(order.deposit.deadline) ?? 0;
  const remaining: Money =
    status.state === "incomplete_deposit" && status.deposited
      ? {
          token,
          amount: (BigInt(order.send.amount) - BigInt(status.deposited.amount) > 0n
            ? BigInt(order.send.amount) - BigInt(status.deposited.amount)
            : 0n
          ).toString(),
        }
      : order.send;
  const exact = formatUnits(remaining.amount, token.decimals);
  const moved = seenReceive !== null && movedAgainst({ receive: { ...order.receive, amount: seenReceive } }, order);

  if (left === 0)
    return (
      <Card glow="danger" role="alert" className="motion-safe:animate-rise">
        <p className="text-[16px] font-medium">This deposit address has closed</p>
        <p className="mt-1 text-[14px] text-muted text-pretty">
          Don't send anything to it.{" "}
          {order.refundType === "intents" || refundLink
            ? `Anything that arrived is refunded, and you can ${order.provider === "relay" ? "send it to your wallet" : "claim it"} from this page.`
            : `Anything that arrived will be refunded to ${shortAddress(order.refundTo, 6)}.`}
        </p>
        <Button block className="mt-4" onClick={onNew}>
          Start a new swap
        </Button>
      </Card>
    );

  const payable = canPayWithWallet(order) && status.state === "awaiting_deposit";

  // Phones: one column. From `lg` (`data-wide` widens the page): the QR card on the left, the rest stacked on the right,
  // where the summary card takes the last row's spare height so both columns end together.
  return (
    <div
      data-wide
      className={cn(
        "flex flex-col gap-4 lg:grid lg:grid-cols-2 lg:gap-x-8 lg:gap-y-5 lg:pt-2",
        payable ? "lg:grid-rows-[auto_auto_auto_1fr]" : "lg:grid-rows-[auto_auto_1fr]",
      )}
    >
      <section
        aria-label="Amount to send"
        className="flex flex-col items-center pt-2 text-center motion-safe:animate-rise lg:col-start-2 lg:items-start lg:pt-0 lg:text-left"
      >
        <p className="text-[14px] text-muted">{status.state === "incomplete_deposit" ? "Send the rest" : "Send exactly"}</p>
        <p className="mt-1 flex max-w-full items-center gap-3 font-display text-[44px] leading-none tracking-[-0.01em] break-all tabular-nums lg:mt-2 lg:text-[56px]">
          <span className="size-10 shrink-0">
            <TokenAvatar token={token} size="xl" ring="ring-bg" />
          </span>
          {formatQuantity(moneyValue(remaining), token.symbol)}
          <small className="font-mono text-[14px] tracking-normal text-muted">{token.symbol}</small>
        </p>
        <p className="mt-2 text-[14px] text-muted">
          on {token.chain.name}
          {order.sendUsd !== null && status.state !== "incomplete_deposit" && ` · ${formatUsd(order.sendUsd)}`}
        </p>
        {status.state === "incomplete_deposit" && status.deposited && (
          <p className="mt-2 text-[13px] text-warn">
            {formatMoney(status.deposited)} arrived so far. Send the rest before the time runs out, or it's refunded.
          </p>
        )}
      </section>

      {payable && (
        <div className="motion-safe:animate-rise [animation-delay:60ms] lg:col-start-2">
          <PayWithWallet order={order} queryId={id} />
          <p className="mt-3 text-center text-[12px] text-muted">or send it from any wallet or exchange</p>
        </div>
      )}

      <Card className="flex flex-col gap-4 motion-safe:animate-rise [animation-delay:120ms] lg:col-start-1 lg:row-span-full lg:row-start-1 lg:gap-5 lg:p-6">
        <div className="mx-auto w-full max-w-[220px] lg:max-w-[260px]">
          <QrCode value={order.deposit.address} label={`Deposit address ${order.deposit.address}`} />
        </div>
        <CopyRow label="Deposit address" value={order.deposit.address} display={grouped(order.deposit.address)} />
        {order.deposit.memo && (
          <div>
            <CopyRow label="Memo" value={order.deposit.memo} />
            <p className="mt-1 text-[12px] text-warn">Include this memo, or the deposit can't be matched to your swap.</p>
          </div>
        )}
        <CopyRow label="Amount" value={exact} display={`${exact} ${token.symbol}`} />
      </Card>

      <p
        role="note"
        className="flex items-start gap-2.5 rounded-2xl border border-warn/25 bg-warn/8 px-3.5 py-3 text-[13px] leading-snug text-ink motion-safe:animate-rise [animation-delay:180ms] lg:col-start-2"
      >
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
        <span>
          Send only <strong className="font-medium">{token.symbol}</strong> on <strong className="font-medium">{token.chain.name}</strong> to this address.
          Anything else sent here is lost.
        </span>
      </p>

      <div className="flex flex-col gap-2 px-1 text-[13px] text-muted motion-safe:animate-rise [animation-delay:220ms] lg:col-start-2 lg:gap-3 lg:rounded-card lg:border lg:border-line lg:bg-surface lg:p-5 lg:text-[14px]">
        <p className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5">
            <Clock aria-hidden className="size-3.5" />
            Send within
          </span>
          <span className={cn("font-mono tabular-nums", left < HURRY_SECONDS ? "text-warn" : "text-ink")}>{formatClock(left)}</span>
        </p>
        <p className="flex items-center justify-between gap-3">
          <span>You get</span>
          <span className="text-right text-ink">
            ≈ {formatMoney(order.receive)} on {order.receive.token.chain.name}
          </span>
        </p>
        <p className="flex items-center justify-between gap-3">
          <span>To</span>
          <span className="font-mono text-ink">{shortAddress(order.recipient, 6)}</span>
        </p>
        {moved && <p className="text-warn">The price moved since you checked. This is the new amount.</p>}
        {refundLink && (
          <div className="mt-1 flex items-center gap-3 border-t border-line pt-3 lg:mt-0 lg:pt-4">
            <p className="min-w-0 flex-1 text-pretty">
              {order.provider === "relay"
                ? "Keep this page's link. If there's a refund, you send it to your wallet from this page."
                : "Keep this page's link. You need it to claim a refund."}
            </p>
            <CopyButton label="Link" value={refundLink} />
          </div>
        )}
      </div>
    </div>
  );
}
