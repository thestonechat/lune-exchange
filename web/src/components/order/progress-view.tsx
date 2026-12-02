import type { OrderStatus, TxLink } from "@lune-exchange/shared/contracts/quote";
import { Check } from "lucide-react";
import { cn, formatEta, formatMoney } from "@/lib/format";
import { Card } from "../ui/card";
import { TxLinks } from "./tx-links";

type Step = { label: string; detail?: string; done: boolean; active: boolean; links?: TxLink[] };

/** Deposit seen → swapping → sending: three steps, the current one breathing. Calm, with how long it usually takes. */
export function ProgressView({ status }: { status: OrderStatus }) {
  const { order } = status;
  const swapping = status.state === "processing";
  const deposit: Step = swapping
    ? { label: "Deposit received", detail: formatMoney(status.deposited ?? order.send), done: true, active: false, links: status.depositTxs }
    : { label: "Deposit on its way", detail: "Waiting for the network to confirm it", done: false, active: true, links: status.depositTxs };
  const steps: Step[] = [
    deposit,
    { label: `Swapping to ${order.receive.token.symbol}`, done: false, active: swapping },
    { label: `Sending to you on ${order.receive.token.chain.name}`, done: false, active: false },
  ];
  return (
    <div className="flex flex-col gap-4">
      <Card glow="accent" className="motion-safe:animate-rise">
        <ol className="flex flex-col">
          {steps.map((step, i) => (
            <li key={step.label} className="relative flex gap-3 pb-5 last:pb-0">
              {i < steps.length - 1 && <span aria-hidden className={cn("absolute top-7 bottom-0 left-[13px] w-px", step.done ? "bg-ok/50" : "bg-line")} />}
              <span
                aria-hidden
                className={cn(
                  "relative inline-flex size-7 shrink-0 items-center justify-center rounded-full border",
                  step.done ? "border-ok/40 bg-ok/15 text-ok" : step.active ? "border-accent-deep bg-accent-soft" : "border-line bg-surface-2",
                )}
              >
                {step.done ? <Check className="size-4" strokeWidth={3} /> : step.active && <Pulse />}
              </span>
              <span className="min-w-0 flex-1 pt-0.5">
                <span className={cn("block text-[15px]", step.done || step.active ? "text-ink" : "text-muted")}>{step.label}</span>
                {step.detail && <span className="block text-[13px] text-muted">{step.detail}</span>}
                {step.links && step.links.length > 0 && <TxLinks links={step.links} label="Deposit" />}
              </span>
            </li>
          ))}
        </ol>
      </Card>
      <p className="px-1 text-center text-[13px] text-muted text-pretty">
        Usually done in {formatEta(order.etaSeconds)}. You can close this page; this link brings you back.
      </p>
    </div>
  );
}

export function Pulse() {
  return (
    <span className="relative inline-flex size-2.5">
      <span className="absolute inset-0 rounded-full bg-accent motion-safe:animate-halo" />
      <span className="relative size-2.5 rounded-full bg-accent" />
    </span>
  );
}
